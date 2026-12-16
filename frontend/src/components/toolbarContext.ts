import type { EditorTool, ToolMode } from "@/store/editorStore";

export type ExtractionAction = "autoDetect" | "grabText" | "extractAll" | "batch";

export type PropertiesContext =
  | { kind: "editor"; tool: EditorTool }
  | { kind: "capture"; tool: ToolMode }
  | { kind: "action"; action: ExtractionAction };

export const EDITOR_TOOL_LABELS: Record<EditorTool, string> = {
  select: "Select",
  text: "Add text",
  image: "Add image",
  rectangle: "Rectangle",
  ellipse: "Circle",
  triangle: "Triangle",
  star: "Star",
  line: "Line",
};

export const CAPTURE_TOOL_LABELS: Record<ToolMode, string> = {
  select: "Select",
  click_grab: "Click Grab",
  box_grab: "Box Grab",
  brush_grab: "Brush Grab",
  free_lasso: "Free Lasso",
  polygon_lasso: "Polygon Lasso",
  ai_select: "AI Select",
  hotspot_edit: "Object Hotspots",
  text_grab: "Grab Text in Box",
  eraser_click: "Erase Object",
  style_copy: "Style Copy",
  pan: "Pan",
};

/**
 * One vocabulary for the extraction actions.
 *
 * These strings are the canonical names of the three extraction commands, and
 * they match the labels on the canvas header buttons exactly, so the panel
 * title, the command palette and the toolbar never disagree about what a
 * command is called.
 */
export const EXTRACTION_ACTION_LABELS: Record<ExtractionAction, string> = {
  autoDetect: "Auto grab",
  grabText: "Grab text",
  extractAll: "Extract all",
  batch: "Batch extraction",
};

export function contextTitle(context: PropertiesContext): string {
  if (context.kind === "editor") return EDITOR_TOOL_LABELS[context.tool];
  if (context.kind === "capture") return CAPTURE_TOOL_LABELS[context.tool];
  return EXTRACTION_ACTION_LABELS[context.action];
}
