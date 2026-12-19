const { app, BrowserWindow, dialog, shell } = require("electron");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

const APP_VERSION = require("./package.json").version;
const APP_BUILD = "2026.12.19";
const WINDOW_TITLE = `Ai Magic Grab v${APP_VERSION} · build ${APP_BUILD} — AI Object & Text Layer Studio`;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".traineddata": "application/octet-stream",
  ".gz": "application/gzip",
};

let mainWindow = null;
let backendProc = null;
let frontendServer = null;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function getBackendLaunchSpec(port, storageDir) {
  const args = [
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--storage-dir",
    storageDir,
    "--offline-engine",
    process.env.OFFLINE_ENGINE || "false",
  ];

  if (app.isPackaged) {
    const exePath = path.join(process.resourcesPath, "backend", "layercraft-backend.exe");
    return { command: exePath, args, cwd: path.dirname(exePath) };
  }

  const repoRoot = path.resolve(__dirname, "..");
  const venvPy = path.join(repoRoot, "backend", ".venv", "Scripts", "python.exe");
  const scriptPath = path.join(repoRoot, "backend", "run_server.py");
  return {
    command: fs.existsSync(venvPy) ? venvPy : "python",
    args: [scriptPath, ...args],
    cwd: path.join(repoRoot, "backend"),
  };
}

function getFrontendDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "frontend");
  }
  return path.resolve(__dirname, "..", "frontend", "out");
}

function startStaticFrontendServer(rootDir, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      // decodeURIComponent throws on malformed input such as "%"; an uncaught
      // exception here would take the whole main process down.
      let relPath;
      try {
        relPath = decodeURIComponent(reqUrl.pathname);
      } catch {
        res.writeHead(400);
        res.end("Bad request");
        return;
      }
      if (relPath === "/") relPath = "/index.html";

      const root = path.resolve(rootDir);
      let filePath = path.resolve(root, `.${relPath}`);
      // Prefix comparison alone accepts siblings such as "out-backup"; compare
      // the normalized relative path instead so every traversal is rejected.
      const relative = path.relative(root, filePath);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        const htmlCandidate = `${filePath}.html`;
        if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
          filePath = htmlCandidate;
        } else {
          filePath = path.join(rootDir, "index.html");
        }
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, {
          "Content-Type": contentType,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": [
            "default-src 'self'",
            "img-src 'self' data: blob: http://127.0.0.1:* http://localhost:*",
            "media-src 'self' data: blob: http://127.0.0.1:* http://localhost:*",
            "font-src 'self' data: blob:",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' data: blob: https://fonts.gstatic.com",
            "connect-src 'self' data: blob: http://127.0.0.1:* http://localhost:*",
            // Grab Text runs Tesseract in a Web Worker; without worker-src the
            // fallback to script-src blocks blob: workers and local OCR dies.
            "worker-src 'self' blob:",
            "script-src 'self' 'unsafe-eval' 'unsafe-inline' 'wasm-unsafe-eval'",
            "frame-ancestors 'none'",
            "object-src 'none'",
          ].join("; "),
        });
        res.end(data);
      });
    });

    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function waitForBackendHealth(port, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    const retry = () => {
      if (settled) return;
      setTimeout(check, 200);
    };
    const check = () => {
      if (settled) return;
      if (Date.now() - start > timeoutMs) {
        settled = true;
        reject(new Error("Timed out waiting for Ai Magic Grab AI backend to start."));
        return;
      }
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (settled) return;
        if (res.statusCode === 200) {
          settled = true;
          resolve();
        } else {
          retry();
        }
      });
      // A destroyed request also emits "error", so the two handlers below could
      // schedule two retries for one slow probe. One guard keeps the polling flat.
      req.on("error", retry);
      req.setTimeout(1500, () => {
        req.destroy();
        retry();
      });
    };
    check();
  });
}

function stopBackendProcess() {
  if (!backendProc || backendProc.killed) return;
  const pid = backendProc.pid;
  backendProc = null;
  if (!pid) return;

  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/t", "/f"], () => {});
  } else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // ignore
    }
  }
}

async function bootApplication() {
  try {
    const backendPort = await getFreePort();
    const frontendPort = await getFreePort();
    const storageDir = path.join(app.getPath("userData"), "storage");
    fs.mkdirSync(storageDir, { recursive: true });

    const spec = getBackendLaunchSpec(backendPort, storageDir);
    backendProc = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    backendProc.on("error", (err) => {
      // An unhandled "error" event on a ChildProcess throws and kills the main
      // process before the graceful startup dialog can be shown.
      backendProc = null;
      dialog.showErrorBox(
        "Ai Magic Grab Backend Error",
        `Could not start the AI backend: ${err instanceof Error ? err.message : String(err)}`
      );
      app.quit();
    });

    // The pipes must be drained: an unread 64 KB buffer would block the backend.
    backendProc.stdout?.on("data", () => {});
    backendProc.stderr?.on("data", () => {});

    backendProc.on("exit", (code) => {
      if (code !== null && code !== 0 && !app.isQuitting) {
        // Backend exited unexpectedly
      }
    });

    const frontendDir = getFrontendDir();
    frontendServer = await startStaticFrontendServer(frontendDir, frontendPort);

    await waitForBackendHealth(backendPort, 30000);

    mainWindow = new BrowserWindow({
      width: 1440,
      height: 920,
      minWidth: 1024,
      minHeight: 700,
      title: WINDOW_TITLE,
      backgroundColor: "#f6f7f9",
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        additionalArguments: [`--api-base-url=http://127.0.0.1:${backendPort}`],
      },
    });

    // Keep the version and build in the native title bar; the page title must not replace it.
    mainWindow.on("page-title-updated", (event) => {
      event.preventDefault();
      mainWindow.setTitle(WINDOW_TITLE);
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("http://") || url.startsWith("https://")) {
        shell.openExternal(url);
      }
      return { action: "deny" };
    });

    // The renderer may only stay on the app's own local page. Without this, any
    // script execution in the renderer could navigate the window to an arbitrary
    // origin while the preload bridge is still attached.
    mainWindow.webContents.on("will-navigate", (event, url) => {
      const allowedOrigin = `http://127.0.0.1:${frontendPort}`;
      if (!url.startsWith(allowedOrigin)) {
        event.preventDefault();
      }
    });

    mainWindow.once("ready-to-show", () => {
      mainWindow.show();
    });

    mainWindow.on("closed", () => {
      mainWindow = null;
    });

    await mainWindow.loadURL(`http://127.0.0.1:${frontendPort}/`);
  } catch (err) {
    dialog.showErrorBox(
      "Ai Magic Grab Startup Error",
      err instanceof Error ? err.message : String(err)
    );
    app.quit();
  }
}

// One instance only: a second launch would spawn a second backend and a second
// static server, and both would race for the same project storage.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(bootApplication);
}

app.on("before-quit", () => {
  app.isQuitting = true;
  stopBackendProcess();
  if (frontendServer) {
    frontendServer.close();
    frontendServer = null;
  }
});

app.on("window-all-closed", () => {
  stopBackendProcess();
  app.quit();
});
