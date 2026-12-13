import {
  Brush, Eraser, Hand, Lasso, MousePointer2, ScanSearch, Shapes, SquareDashed, Type,
} from "lucide-react";
import { useEditor } from "../store/useEditor";
import type { Tool } from "../types";

const tools: { id: Tool; label: string; icon: typeof MousePointer2 }[] = [
  { id: "select", label: "Select (V)", icon: MousePointer2 },
  { id: "grab-object", label: "Grab object — click an object (G)", icon: ScanSearch },
  { id: "box-grab", label: "Box grab — drag a box (B)", icon: SquareDashed },
  { id: "brush-grab", label: "Brush grab — paint an object (R)", icon: Brush },
  { id: "grab-text", label: "Grab all text (T)", icon: Lasso },
  { id: "erase", label: "Magic eraser (E)", icon: Eraser },
  { id: "add-text", label: "Add text (N)", icon: Type },
  { id: "shape", label: "Add shape (S)", icon: Shapes },
  { id: "pan", label: "Pan / add include point (Shift-click)", icon: Hand },
];

export function ToolRail() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const brushPoints = useEditor((s) => s.brushPoints);
  const applyBrush = useEditor((s) => s.applyBrush);

  return (
    <nav className="toolrail">
      {tools.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          className={`icon-btn${tool === id ? " active" : ""}`}
          title={label}
          aria-label={label}
          onClick={() => setTool(id)}
        >
          <Icon size={17} />
        </button>
      ))}
      {tool === "brush-grab" && brushPoints.length > 1 && (
        <button className="btn-primary" style={{ marginTop: 8, padding: "7px 9px", fontSize: 11 }} onClick={() => void applyBrush()}>
          Grab
        </button>
      )}
    </nav>
  );
}
