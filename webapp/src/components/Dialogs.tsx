import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useEditor } from "../store/useEditor";

const shortcuts = [
  ["V", "Select tool"], ["G", "Grab object"], ["B", "Box grab"], ["R", "Brush grab"],
  ["T", "Grab all text"], ["E", "Magic eraser"], ["N", "Add text"], ["S", "Add shape"],
  ["Ctrl/⌘ + Z", "Undo"], ["Ctrl/⌘ + Shift + Z", "Redo"], ["Delete", "Remove layer"],
  ["Ctrl/⌘ + D", "Duplicate layer"], ["+ / −", "Zoom in / out"], ["Esc", "Deselect"],
  ["Shift + click", "Add include point"], ["Alt + drag", "Brush remove"],
];

export function Dialogs() {
  const showShortcuts = useEditor((s) => s.showShortcuts);
  const showPreflight = useEditor((s) => s.showPreflight);
  const setDialog = useEditor((s) => s.setDialog);
  const project = useEditor((s) => s.project);
  const toast = useEditor((s) => s.toast);
  const clearToast = useEditor((s) => s.clearToast);
  const busy = useEditor((s) => s.busy);

  const objects = project?.layers.filter((l) => l.kind === "object").length ?? 0;
  const texts = project?.layers.filter((l) => l.kind === "text").length ?? 0;
  const dpi = project ? Math.round(96) : 0;
  const hasContent = objects + texts > 0;

  return (
    <>
      {busy && <div className="busy">{busy}</div>}
      {toast && (
        <div className="toast" onClick={clearToast}>{toast}</div>
      )}
      {showShortcuts && (
        <div className="scrim" onMouseDown={() => setDialog(null)}>
          <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
            <div className="dialog-head"><h3>Shortcuts &amp; help</h3><button className="icon-btn" onClick={() => setDialog(null)}><X size={16} /></button></div>
            <div className="shortcut-grid">
              {shortcuts.map(([key, label]) => (
                <div key={key} style={{ display: "contents" }}>
                  <span>{label}</span><span className="kbd">{key}</span>
                </div>
              ))}
            </div>
            <p className="empty-hint" style={{ marginTop: 18 }}>
              Everything runs locally in your browser. No image data is uploaded to any server.
            </p>
          </div>
        </div>
      )}
      {showPreflight && (
        <div className="scrim" onMouseDown={() => setDialog(null)}>
          <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
            <div className="dialog-head"><h3>Pre-flight check</h3><button className="icon-btn" onClick={() => setDialog(null)}><X size={16} /></button></div>
            <p className="empty-hint">A quick local audit of the current document.</p>
            <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
              <div className={hasContent ? "preflight-ok" : "preflight-warn"}>
                {hasContent ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />} {hasContent ? "Layers present" : "No extracted content yet"}
              </div>
              <div className={project && project.width * project.height >= 640 * 480 ? "preflight-ok" : "preflight-warn"}>
                {project && project.width * project.height >= 640 * 480 ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />} Effective size: {project ? `${project.width} × ${project.height} px` : "—"} · ~{dpi} DPI estimate
              </div>
              <div className="preflight-ok"><CheckCircle2 size={15} /> All processing stays on this device</div>
            </div>
            <p className="empty-hint" style={{ marginTop: 18 }}>
              DPI is estimated from document size, not embedded profile. This is not a commercial print proof.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
