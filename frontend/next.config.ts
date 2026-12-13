import type { NextConfig } from "next";

// The desktop app loads a static export, so a plain `next build` must produce `out`.
// A build writes `.next` too, so stop `next dev` before building.
const isStaticExport = process.env.NEXT_EXPORT !== "false";

const nextConfig: NextConfig = {
  // Relative assets let the exact same static export run at the Electron local
  // server root and under a GitHub Pages subpath (…/Ai_Magic_Grab/).
  ...(isStaticExport ? { assetPrefix: "./" } : {}),
  output: isStaticExport ? "export" : "standalone",
  images: {
    unoptimized: true,
  },
  webpack: (config) => {
    config.externals = [...(config.externals || []), { canvas: "canvas" }];
    return config;
  },
  turbopack: {
    resolveAlias: {
      canvas: "./src/lib/empty-stub.ts",
    },
  },
};

export default nextConfig;
