import { useEffect } from "react";
import { StartScreen } from "./components/StartScreen";
import { TopBar } from "./components/TopBar";
import { ToolRail } from "./components/ToolRail";
import { CanvasStage } from "./components/CanvasStage";
import { SidePanel } from "./components/SidePanel";
import { Dialogs } from "./components/Dialogs";
import { useEditor } from "./store/useEditor";

export default function App() {
  const project = useEditor((s) => s.project);
  const status = useEditor((s) => s.status);
  const compare = useEditor((s) => s.compare);
  const toast = useEditor((s) => s.toast);
  const clearToast = useEditor((s) => s.clearToast);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(clearToast, 4200);
    return () => clearTimeout(timer);
  }, [toast, clearToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? s.redo() : s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); if (s.selectedId) s.duplicateLayer(s.selectedId); return; }
      if (e.key === "Delete" || e.key === "Backspace") { if (s.selectedId) s.removeLayer(s.selectedId); return; }
      if (e.key === "Escape") { s.select(null); s.setExportOpen(false); s.setDialog(null); return; }
      if (e.key === "+" || e.key === "=") { s.setZoom(s.zoom + 0.25); return; }
      if (e.key === "-") { s.setZoom(s.zoom - 0.25); return; }
      const map: Record<string, string> = {
        v: "select", g: "grab-object", b: "box-grab", r: "brush-grab",
        t: "grab-text", e: "erase", n: "add-text", s: "shape",
      };
      const tool = map[e.key.toLowerCase()];
      if (tool) s.setTool(tool as never);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!project) return <StartScreen />;

  return (
    <div className="editor">
      <TopBar />
      <div className="workspace">
        <ToolRail />
        <CanvasStage />
        <SidePanel />
      </div>
      <footer className="statusbar">
        <span className="status-dot" />
        <span>{status}</span>
        <span>·</span>
        <span>{project.width} × {project.height} px</span>
        <span>·</span>
        <span>{project.layers.length} layers</span>
        <span style={{ flex: 1 }} />
        {compare && <span style={{ color: "var(--primary)", fontWeight: 600 }}>Compare original</span>}
        <span>100% local · MIT License · Manjay Dongol</span>
      </footer>
      <Dialogs />
    </div>
  );
}
