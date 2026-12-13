import { Copy, Eye, EyeOff, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { useEditor } from "../store/useEditor";
import type { Layer, ObjectLayer, TextLayer, ShapeLayer } from "../types";

const tag = (l: Layer) => l.kind;

export function SidePanel() {
  const project = useEditor((s) => s.project);
  const selectedId = useEditor((s) => s.selectedId);
  const select = useEditor((s) => s.select);
  const updateLayer = useEditor((s) => s.updateLayer);
  const removeLayer = useEditor((s) => s.removeLayer);
  const reorderLayer = useEditor((s) => s.reorderLayer);
  const duplicateLayer = useEditor((s) => s.duplicateLayer);
  const detectAllText = useEditor((s) => s.detectAllText);

  const selected = project?.layers.find((l) => l.id === selectedId) ?? null;

  return (
    <aside className="side">
      <div className="side-section">
        <div className="side-title"><span>Layers</span><span>{project?.layers.length ?? 0}</span></div>
        <div className="layer-list">
          {[...(project?.layers ?? [])].reverse().map((layer) => (
            <div
              key={layer.id}
              className={`layer-row${selectedId === layer.id ? " selected" : ""}`}
              onClick={() => select(layer.id)}
            >
              <span className="layer-tag" style={{ width: 28, textAlign: "center" }}>{tag(layer).slice(0, 2)}</span>
              <span className="layer-name">{layer.name}</span>
              <button
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                title={layer.visible ? "Hide layer" : "Show layer"}
                onClick={(e) => { e.stopPropagation(); updateLayer(layer.id, { visible: !layer.visible }); }}
              >
                {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="side-section">
        <div className="side-title"><span>Actions</span></div>
        <div style={{ padding: "0 12px 12px", display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="mini-btn" onClick={() => void detectAllText()}>Grab all text</button>
          <button className="mini-btn" disabled={!selected || selected.id === "background"} onClick={() => selected && duplicateLayer(selected.id)}><Copy size={12} /> Duplicate</button>
          <button className="mini-btn" disabled={!selected} onClick={() => selected && reorderLayer(selected.id, "up")}><ArrowUp size={12} /></button>
          <button className="mini-btn" disabled={!selected} onClick={() => selected && reorderLayer(selected.id, "down")}><ArrowDown size={12} /></button>
          <button className="mini-btn" disabled={!selected || selected.id === "background"} onClick={() => selected && removeLayer(selected.id)}><Trash2 size={12} /></button>
        </div>
      </div>

      <div className="side-title"><span>Properties</span></div>
      <div className="inspector">
        {!selected && <p className="empty-hint">Select a layer to edit its properties. Double-click text on the canvas to change its content.</p>}
        {selected && (
          <>
            <div className="field">
              <label>Name</label>
              <input type="text" value={selected.name} onChange={(e) => updateLayer(selected.id, { name: e.target.value })} />
            </div>
            <div className="field">
              <label>Opacity · {Math.round(selected.opacity * 100)}%</label>
              <input type="range" min="0" max="1" step="0.01" value={selected.opacity} onChange={(e) => updateLayer(selected.id, { opacity: Number(e.target.value) })} />
            </div>
            {(selected.kind === "object" || selected.kind === "text" || selected.kind === "shape") && (
              <div className="row">
                <div className="field"><label>X</label><input type="number" value={Math.round((selected as ObjectLayer).x)} onChange={(e) => updateLayer(selected.id, { x: Number(e.target.value) })} /></div>
                <div className="field"><label>Y</label><input type="number" value={Math.round((selected as ObjectLayer).y)} onChange={(e) => updateLayer(selected.id, { y: Number(e.target.value) })} /></div>
              </div>
            )}
            {(selected.kind === "object" || selected.kind === "shape") && (
              <div className="row">
                <div className="field"><label>Width</label><input type="number" value={Math.round((selected as ObjectLayer).width)} onChange={(e) => updateLayer(selected.id, { width: Number(e.target.value) })} /></div>
                <div className="field"><label>Height</label><input type="number" value={Math.round((selected as ObjectLayer).height)} onChange={(e) => updateLayer(selected.id, { height: Number(e.target.value) })} /></div>
              </div>
            )}
            {selected.kind === "object" && (
              <>
                <div className="field"><label>Confidence</label><div className="empty-hint">{Math.round((selected as ObjectLayer).confidence * 100)}% match</div></div>
                <div className="field">
                  <label>Tint colour</label>
                  <div className="swatch-row">
                    <input type="color" className="swatch" value={(selected as ObjectLayer).tint ?? "#ffffff"} onChange={(e) => updateLayer(selected.id, { tint: e.target.value })} />
                    <button className="mini-btn" onClick={() => updateLayer(selected.id, { tint: null })}>None</button>
                  </div>
                </div>
                <div className="field"><label>Tint strength</label><input type="range" min="0" max="1" step="0.05" value={(selected as ObjectLayer).tintStrength} onChange={(e) => updateLayer(selected.id, { tintStrength: Number(e.target.value) })} /></div>
              </>
            )}
            {selected.kind === "text" && (
              <>
                <div className="field"><label>Content</label><input type="text" value={(selected as TextLayer).text} onChange={(e) => updateLayer(selected.id, { text: e.target.value })} /></div>
                <div className="field"><label>Font size</label><input type="number" value={(selected as TextLayer).fontSize} onChange={(e) => updateLayer(selected.id, { fontSize: Number(e.target.value) })} /></div>
                <div className="field"><label>Fill</label><input type="color" className="swatch" value={(selected as TextLayer).fill} onChange={(e) => updateLayer(selected.id, { fill: e.target.value })} /></div>
              </>
            )}
            {selected.kind === "shape" && (
              <>
                <div className="field"><label>Fill</label><input type="color" className="swatch" value={(selected as ShapeLayer).fill} onChange={(e) => updateLayer(selected.id, { fill: e.target.value })} /></div>
                <div className="field"><label>Stroke</label><input type="color" className="swatch" value={(selected as ShapeLayer).stroke} onChange={(e) => updateLayer(selected.id, { stroke: e.target.value })} /></div>
              </>
            )}
            <p className="empty-hint">Changes are local to this browser tab. Use Export for a portable file.</p>
          </>
        )}
      </div>
    </aside>
  );
}
