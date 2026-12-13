import type { Metadata } from "next";
import "./globals.css";
import { APP_NAME } from "@/lib/version";

export const metadata: Metadata = {
  title: `${APP_NAME} — Image to editable layers`,
  description: "Turn any flat image into editable objects and text on a clean background.",
  icons: { icon: "./icon.png" },
};

const THEME_BOOT_SCRIPT = `document.documentElement.dataset.theme="light";`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Electron's preload injects the config first; this is the web fallback. */}
        <script src="./runtime-config.js" />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
