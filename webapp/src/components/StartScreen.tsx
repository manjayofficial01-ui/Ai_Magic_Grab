import { useRef, useState } from "react";
import { ImagePlus, Layers3, ScanSearch, ShieldCheck, Sparkles, Upload } from "lucide-react";
import { useEditor } from "../store/useEditor";
import { readArchive } from "../lib/export";
import type { Project } from "../types";

export function StartScreen() {
  const inputRef = useRef<HTMLInputElement>(null);
  const archiveRef = useRef<HTMLInputElement>(null);
  const loadImage = useEditor((s) => s.loadImage);
  const loadProject = useEditor((s) => s.loadProject);
  const [drag, setDrag] = useState(false);
  const [loading, setLoading] = useState(false);

  const open = async (file?: File) => {
    if (!file) return;
    setLoading(true);
    await loadImage(file);
    setLoading(false);
  };

  return (
    <div className="start">
      <header className="start-header">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={18} /></span>
          Ai Magic Grab <span style={{ color: "var(--muted)", fontWeight: 500 }}>Web</span>
        </div>
        <button className="mini-btn" onClick={() => archiveRef.current?.click()}>Open project archive</button>
      </header>

      <main className="start-main">
        <div className="hero-badge"><ShieldCheck size={14} /> 100% in your browser · nothing uploaded</div>
        <h1 className="hero-title">Turn any image into <span>editable layers</span>.</h1>
        <p className="hero-sub">
          Grab objects, extract text and rebuild clean backgrounds — with a full canvas editor,
          offline engine and layered exports. No account, no server, no install.
        </p>

        <div
          className={`dropzone${drag ? " drag" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            void open(e.dataTransfer.files[0]);
          }}
        >
          <div className="drop-icon"><ImagePlus size={26} /></div>
          <h2>Drop an image here</h2>
          <p>PNG, JPG or WebP · up to 15 MB and 4096 px</p>
          <button className="btn-primary" onClick={() => inputRef.current?.click()} disabled={loading}>
            <Upload size={16} /> {loading ? "Opening…" : "Choose an image"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => void open(e.target.files?.[0])}
          />
        </div>

        <div className="feature-row">
          <div><ScanSearch size={16} /> Click, box or brush object grab</div>
          <div><Layers3 size={16} /> Independent editable layers</div>
          <div><ShieldCheck size={16} /> Private, offline processing</div>
        </div>
      </main>

      <footer className="start-footer">
        Author / VibeCoder: Manjay Dongol · Nepal · MIT License ·{" "}
        <a href="https://github.com/manjayofficial01-ui/Ai_Magic_Grab" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </footer>

      <input
        ref={archiveRef}
        type="file"
        accept=".json,.amgw.json,application/json"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            loadProject((await readArchive(file)) as Project);
          } catch (err) {
            useEditor.setState({ toast: err instanceof Error ? err.message : "Invalid archive." });
          }
          e.target.value = "";
        }}
      />
    </div>
  );
}
