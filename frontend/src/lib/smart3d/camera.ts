import type { Smart3DCamera } from "@/types/project";

export interface OrbitState {
  /** Degrees around Y. */
  azimuth: number;
  /** Degrees above the horizon. */
  elevation: number;
  distance: number;
}

/** Derives azimuth / elevation / distance from a camera position around its target. */
export function orbitFromCamera(camera: Smart3DCamera): OrbitState {
  const dx = camera.position[0] - camera.target[0];
  const dy = camera.position[1] - camera.target[1];
  const dz = camera.position[2] - camera.target[2];
  const distance = Math.max(0.01, Math.hypot(dx, dy, dz));
  const azimuth = (Math.atan2(dx, dz) * 180) / Math.PI;
  const elevation = (Math.asin(Math.max(-1, Math.min(1, dy / distance))) * 180) / Math.PI;
  return { azimuth, elevation, distance };
}

/** Rebuilds the camera position from orbit angles around the existing target. */
export function cameraFromOrbit(camera: Smart3DCamera, orbit: OrbitState): Smart3DCamera {
  const az = (orbit.azimuth * Math.PI) / 180;
  const el = (orbit.elevation * Math.PI) / 180;
  const d = Math.max(0.05, orbit.distance);
  return {
    ...camera,
    position: [
      camera.target[0] + d * Math.cos(el) * Math.sin(az),
      camera.target[1] + d * Math.sin(el),
      camera.target[2] + d * Math.cos(el) * Math.cos(az),
    ],
  };
}
