export type LayerKind = "background" | "object" | "text" | "shape";

export interface BaseLayer {
  id: string;
  kind: LayerKind;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
}

export interface BackgroundLayer extends BaseLayer {
  kind: "background";
  /** Data URL of the current clean-plate image. */
  dataUrl: string;
  /** Original image data URL (before any extraction). */
  originalUrl: string;
}

export interface ObjectLayer extends BaseLayer {
  kind: "object";
  /** Transparent RGBA PNG cutout at the object's own bounding box. */
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  tint: string | null;
  tintStrength: number;
}

export interface TextLayer extends BaseLayer {
  kind: "text";
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  fill: string;
  rotation: number;
}

export type ShapeType = "rectangle" | "ellipse" | "triangle" | "star" | "line";

export interface ShapeLayer extends BaseLayer {
  kind: "shape";
  shape: ShapeType;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
}

export type Layer = BackgroundLayer | ObjectLayer | TextLayer | ShapeLayer;

export interface Project {
  id: string;
  name: string;
  width: number;
  height: number;
  layers: Layer[];
  createdAt: string;
}

export type Tool =
  | "select"
  | "grab-object"
  | "box-grab"
  | "brush-grab"
  | "grab-text"
  | "erase"
  | "add-text"
  | "shape"
  | "pan";

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
