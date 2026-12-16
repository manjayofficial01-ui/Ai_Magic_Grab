import type { ObjectLayer, ProjectDocument, TextLayer } from "@/types/project";

type Layer = ObjectLayer | TextLayer;

interface MergedLayers<T extends Layer> {
  layers: T[];
  removed: Set<string>;
  added: string[];
}

/**
 * Three-way merge for one layer list (objects or texts).
 *
 * `before` is the document sent to the backend when the job started, `latest`
 * is the editor state when the result arrived, and `job` is the backend's
 * returned list. Layers the user changed while the job ran win over the
 * backend's older copy; layers the user added are appended; layers the user
 * deleted stay deleted. Everything else comes from the job.
 */
function mergeLayerList<T extends Layer>(before: T[], latest: T[], job: T[]): MergedLayers<T> {
  const beforeById = new Map(before.map((layer) => [layer.id, layer]));
  const latestById = new Map(latest.map((layer) => [layer.id, layer]));
  const jobIds = new Set(job.map((layer) => layer.id));

  let layers = job.map((layer) => {
    const prior = beforeById.get(layer.id);
    const current = latestById.get(layer.id);
    return prior && current && current !== prior ? current : layer;
  });

  const added: string[] = [];
  for (const [id, layer] of latestById) {
    if (!beforeById.has(id) && !jobIds.has(id)) {
      layers.push(layer);
      added.push(id);
    }
  }

  const removed = new Set<string>();
  for (const id of beforeById.keys()) {
    if (!latestById.has(id)) removed.add(id);
  }
  if (removed.size > 0) {
    layers = layers.filter((layer) => !removed.has(layer.id));
  }
  return { layers, removed, added };
}

/**
 * Apply a job result without discarding edits the user made while it ran.
 *
 * The backend pipeline works on its own copy of the document and returns a
 * whole ProjectDocument. The editor pushes the current document to the backend
 * before starting a job, so the returned project already carries earlier moves
 * and edits. This merge covers the remaining window: a layer the user moved,
 * edited, added or deleted while the job was in flight keeps the editor's
 * version instead of snapping back to the backend's snapshot. New layers, the
 * clean plate, steps and job status always come from the job.
 */
export function mergeJobProject(
  jobProject: ProjectDocument,
  before: ProjectDocument | null | undefined,
  latest: ProjectDocument | null | undefined,
): ProjectDocument {
  if (
    !before ||
    !latest ||
    latest === before ||
    before.id !== jobProject.id ||
    latest.id !== jobProject.id
  ) {
    return jobProject;
  }

  const objects = mergeLayerList(before.objects, latest.objects, jobProject.objects);
  const texts = mergeLayerList(before.texts, latest.texts, jobProject.texts);
  const removed = new Set<string>([...objects.removed, ...texts.removed]);
  const layerOrder = jobProject.layerOrder.filter((id) => !removed.has(id));
  for (const id of [...objects.added, ...texts.added]) {
    if (!layerOrder.includes(id)) layerOrder.push(id);
  }
  return {
    ...jobProject,
    objects: objects.layers,
    texts: texts.layers,
    layerOrder,
  };
}
