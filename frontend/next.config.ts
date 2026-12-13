import type { NextConfig } from "next";

// The desktop app loads a static export, so a plain `next build` must produce `out`.
// A build writes `.next` too, so stop `next dev` before building.
const isStaticExport = process.env.NEXT_EXPORT !== "false";

const nextConfig: NextConfig = {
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
