import { FlowControlsState, GridResponse } from "./types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

export async function fetchFlowGrid(
  controls: FlowControlsState,
  aspectRatio: number,
  signal?: AbortSignal
): Promise<GridResponse> {
  const effectiveStrength = controls.forceType === "none" ? 0 : controls.forceStrength;
  const clampedAr = Math.max(0.5, Math.min(2.5, aspectRatio));

  let url: string;
  if (controls.mode === "blowup") {
    const params = new URLSearchParams({
      time_t: controls.timeT.toFixed(4),
      self_similar_mode: String(controls.selfSimilarMode),
      base_velocity: controls.baseVelocity.toFixed(3),
      force_type: controls.forceType,
      force_strength: effectiveStrength.toFixed(3),
      force_angle: controls.forceAngle.toFixed(1),
      aspect_ratio: clampedAr.toFixed(2),
    });
    url = `${API_BASE}/api/flow/blowup?${params.toString()}`;
  } else {
    const params = new URLSearchParams({
      geometry: controls.mode,
      base_velocity: controls.baseVelocity.toFixed(3),
      plate_distance: controls.plateDistance.toFixed(3),
      cylinder_radius: controls.cylinderRadius.toFixed(3),
      force_type: controls.forceType,
      force_strength: effectiveStrength.toFixed(3),
      force_angle: controls.forceAngle.toFixed(1),
      aspect_ratio: clampedAr.toFixed(2),
    });
    url = `${API_BASE}/api/flow/analytical?${params.toString()}`;
  }

  const response = await fetch(url, { signal });
  if (!response.ok) {
    const detail = await response.text().catch(() => response.statusText);
    throw new Error(`API error (${response.status}): ${detail}`);
  }

  return (await response.json()) as GridResponse;
}
