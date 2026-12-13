import { useRef } from "react";
import {
  ChevronDown, Columns2, Download, FileArchive, HelpCircle, Image, Minus,
  Plus, Redo2, RotateCcw, ScanLine, Sparkles, Undo2,
} from "lucide-react";
import { useEditor } from "../store/useEditor";
import { exportArchive, exportImage, exportSvg, readArchive } from "../lib/export";
import { composite } from "../lib/engine";
import type { Project } from "../types";

export function TopBar() {
  const project = useEditor((s) => s.project);
  const zoom = useEditor((s) => s.zoom);
  const setZoom = useEditor((s) => s.setZoom);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const history = useEditor((s) => s.history);
  const future = useEditor((s) => s.future);
  const compare = useEditor((s) => s.compare);
  const toggleCompare = useEditor((s) => s.toggleCompare);
  const newProject = useEditor((s) => s.newProject);
  const setDialog = useEditor((s) => s.setDialog);
  const exportOpen = useEditor((s) => s.exportOpen);
  const setExportOpen = useEditor((s) => s.setExportOpen);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const doExport = async (format: "png" | "jpeg" | "webp" | "svg" | "archive") => {
    if (!project) return;
    setExportOpen(false);
    if (format === "archive") return exportArchive(project, project.name);
    if (format === "svg") return exportSvg(project.width, project.height, project.layers, project.name);
    const canvas = await composite(project.width, project.height, project.layers);
    await exportImage(canvas, format, project.name);
  };

  return (
    <header className="topbar">
      <div className="brand" style={{ fontSize: 14 }}>
        <span className="brand-mark" style={{ width: 26, height: 26 }}><Sparkles size={14} /></span>
        Ai Magic Grab <span style={{ color: "var(--muted)", fontWeight: 500 }}>Web</span>
      </div>
      <div className="divider" />
      <button className="icon-btn" title="New project" onClick={newProject}><FileArchive size={16} /></button>
      <button className="icon-btn" title="Open image" onClick={() => inputRef.current?.click()}><Image size={16} /></button>
      <button className="icon-btn" title="Open project archive" onClick={() => fileRef.current?.click()}><RotateCcw size={16} /></button>
      <div className="divider" />
      <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!history.length} onClick={undo}><Undo2 size={16} /></button>
      <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!future.length} onClick={redo}><Redo2 size={16} /></button>
      <div className="divider" />
      <button className={`icon-btn${compare ? " active" : ""}`} title="Compare with original (hold)" onClick={toggleCompare}><Columns2 size={16} /></button>
      <button className="icon-btn" title="Pre-flight check" onClick={() => setDialog("preflight")}><ScanLine size={16} /></button>
      <div className="spacer" />
      {project && <span className="top-name">{project.name}</span>}
      <div className="divider" />
      <button className="icon-btn" title="Zoom out (5%)" onClick={() => setZoom(zoom - 0.05)}><Minus size={16} /></button>
      <button className="mini-btn" title="Reset zoom" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button className="icon-btn" title="Zoom in (5%)" onClick={() => setZoom(zoom + 0.05)}><Plus size={16} /></button>
      <div className="divider" />
      <button className="icon-btn" title="Shortcuts and help" onClick={() => setDialog("shortcuts")}><HelpCircle size={16} /></button>
      <button className="btn-primary" style={{ position: "relative", padding: "8px 12px" }} onClick={() => setExportOpen(!exportOpen)} disabled={!project}>
        <Download size={15} /> Export <ChevronDown size={13} />
      </button>
      {exportOpen && (
        <div className="popover">
          {(["png", "jpeg", "webp", "svg", "archive"] as const).map((f) => (
            <button key={f} className="menu-item" onClick={() => void doExport(f)}>
              {f === "png" ? "Flattened PNG" : f === "jpeg" ? "Flattened JPG" : f === "webp" ? "Flattened WebP" : f === "svg" ? "Editable SVG" : "Project archive (.json)"}
            </button>
          ))}
        </div>
      )}
      <input
        ref={fileRef} type="file" accept="application/json,.amgw.json" hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try { useEditor.getState().loadProject((await readArchive(file)) as Project); }
          catch (err) { useEditor.setState({ toast: err instanceof Error ? err.message : "Invalid archive." }); }
          e.target.value = "";
        }}
      />
      <input
        ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void useEditor.getState().loadImage(f); e.target.value = ""; }}
      />
    </header>
  );
}
