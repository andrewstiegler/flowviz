export type RGB = [number, number, number];

/**
 * Maps a normalized value t in [0, 1] onto a smooth Blue -> Cyan -> Green -> Yellow -> Red
 * scientific scalar gradient.
 */
export function sampleColormap(t: number): RGB {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));

  // 5-stop gradient: Blue (0.0) -> Cyan (0.25) -> Green (0.5) -> Yellow (0.75) -> Red (1.0)
  const stops: Array<[number, RGB]> = [
    [0.0, [16, 42, 168]],
    [0.25, [14, 165, 233]],
    [0.5, [34, 197, 94]],
    [0.75, [250, 204, 21]],
    [1.0, [239, 68, 68]],
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (clamped <= t1) {
      const f = (clamped - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function normalizeScalar(value: number, min: number, max: number): number {
  const span = max - min;
  if (Math.abs(span) < 1e-12) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, (value - min) / span));
}

export function formatMetric(value: number): string {
  if (!Number.isFinite(value)) return "∞";
  const abs = Math.abs(value);
  if (abs === 0) return "0.00";
  if (abs >= 1e4 || (abs > 0 && abs < 1e-2)) {
    return value.toExponential(2);
  }
  return value.toFixed(2);
}
