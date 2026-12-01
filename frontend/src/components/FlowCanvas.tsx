import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMetric, normalizeScalar, sampleColormap } from "../colormap";
import {
  createParticlePool,
  Particle,
  SampledFieldPoint,
  sampleFieldAt,
  stepParticlesRK2,
} from "../particleTracer";
import { GridResponse, ScalarField } from "../types";

interface HoverProbe {
  px: number;
  py: number;
  stageW: number;
  stageH: number;
  sample: SampledFieldPoint;
}

interface FlowCanvasProps {
  grid: GridResponse | null;
  scalarField: ScalarField;
  loading: boolean;
  error: string | null;
}

const PARTICLE_COUNT = 320;

function extractScalarValue(
  grid: GridResponse,
  index: number,
  scalarField: ScalarField
): number {
  const pt = grid.points[index];
  if (scalarField === "velocity_magnitude") {
    return Math.hypot(pt.velocity[0], pt.velocity[1]);
  }
  if (scalarField === "pressure") {
    return pt.pressure;
  }
  return pt.kinetic_energy;
}

export const FlowCanvas: React.FC<FlowCanvasProps> = ({
  grid,
  scalarField,
  loading,
  error,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const lastModeRef = useRef<string | null>(null);
  const hoverCoordRef = useRef<[number, number] | null>(null);
  const [hoverProbe, setHoverProbe] = useState<HoverProbe | null>(null);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!grid) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const { x_min, x_max, y_min, y_max } = grid.metadata;
      const x = x_min + (px / Math.max(rect.width, 1)) * (x_max - x_min);
      const y = y_max - (py / Math.max(rect.height, 1)) * (y_max - y_min);
      const sample = sampleFieldAt(grid, x, y);
      if (!sample) {
        hoverCoordRef.current = null;
        setHoverProbe(null);
        return;
      }
      hoverCoordRef.current = [x, y];
      setHoverProbe({ px, py, stageW: rect.width, stageH: rect.height, sample });
    },
    [grid]
  );

  const handleMouseLeave = useCallback(() => {
    hoverCoordRef.current = null;
    setHoverProbe(null);
  }, []);

  // Re-sample hover tooltip immediately if grid updates (e.g. while animating t)
  useEffect(() => {
    if (!grid || !hoverCoordRef.current) return;
    const [x, y] = hoverCoordRef.current;
    const sample = sampleFieldAt(grid, x, y);
    if (sample) {
      setHoverProbe((prev) => (prev ? { ...prev, sample } : null));
    }
  }, [grid]);

  // Build offscreen scalar heatmap whenever grid or selected scalar changes
  const heatmapCanvas = useMemo(() => {
    if (!grid) return null;
    const { nx, ny, obstacle_radius, plate_half_gap } = grid.metadata;
    const offscreen = document.createElement("canvas");
    offscreen.width = nx;
    offscreen.height = ny;
    const ctx = offscreen.getContext("2d");
    if (!ctx) return null;

    const imageData = ctx.createImageData(nx, ny);
    const data = imageData.data;
    const bounds = grid.metadata[scalarField];

    for (let iy = 0; iy < ny; iy++) {
      // Flip Y so mathematical +y points upward on canvas
      const canvasRow = ny - 1 - iy;
      for (let ix = 0; ix < nx; ix++) {
        const ptIdx = iy * nx + ix;
        const pt = grid.points[ptIdx];
        const pixelIdx = (canvasRow * nx + ix) * 4;

        if (
          (obstacle_radius !== null &&
            pt.x * pt.x + pt.y * pt.y < obstacle_radius * obstacle_radius) ||
          (plate_half_gap !== null && Math.abs(pt.y) > plate_half_gap)
        ) {
          data[pixelIdx] = 15;
          data[pixelIdx + 1] = 23;
          data[pixelIdx + 2] = 42;
          data[pixelIdx + 3] = 255;
          continue;
        }

        const val = extractScalarValue(grid, ptIdx, scalarField);
        const norm = normalizeScalar(val, bounds.min, bounds.max);
        const [r, g, b] = sampleColormap(norm);

        data[pixelIdx] = r;
        data[pixelIdx + 1] = g;
        data[pixelIdx + 2] = b;
        data[pixelIdx + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return offscreen;
  }, [grid, scalarField]);

  // Reset particle pool when switching simulation mode or initializing
  useEffect(() => {
    if (!grid) return;
    if (lastModeRef.current !== grid.metadata.mode || particlesRef.current.length === 0) {
      particlesRef.current = createParticlePool(grid, PARTICLE_COUNT);
      lastModeRef.current = grid.metadata.mode;
    }
  }, [grid]);

  // Main 60fps Canvas render & RK2 particle integration loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !grid || !heatmapCanvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    let lastTimestamp: number | null = null;
    const {
      x_min,
      x_max,
      y_min,
      y_max,
      obstacle_radius,
      plate_half_gap,
      mode,
      coordinate_system,
    } = grid.metadata;

    const domainToCanvas = (
      x: number,
      y: number,
      width: number,
      height: number
    ): [number, number] => {
      const cx = ((x - x_min) / (x_max - x_min)) * width;
      const cy = (1 - (y - y_min) / (y_max - y_min)) * height;
      return [cx, cy];
    };

    const renderFrame = (timestamp: number) => {
      const rawDt = lastTimestamp === null ? 1 / 60 : (timestamp - lastTimestamp) / 1000;
      lastTimestamp = timestamp;
      const frameDtSeconds = Math.min(0.05, Math.max(0.001, rawDt));
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(1, Math.floor(rect.width * dpr));
      const targetH = Math.max(1, Math.floor(rect.height * dpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const w = canvas.width;
      const h = canvas.height;

      // 1. Draw smooth scalar field heatmap
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(heatmapCanvas, 0, 0, w, h);

      // Subtle vignette tint so streamlines pop cleanly against bright heatmap regions
      ctx.fillStyle = "rgba(8, 13, 25, 0.24)";
      ctx.fillRect(0, 0, w, h);

      // 2. Draw subtle coordinate axes
      const [originX, originY] = domainToCanvas(0, 0, w, h);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = Math.max(1, dpr);
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.beginPath();
      ctx.moveTo(0, originY);
      ctx.lineTo(w, originY);
      ctx.moveTo(originX, 0);
      ctx.lineTo(originX, h);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw solid parallel plate walls at y = +/- plate_half_gap
      if (mode === "2d_plates") {
        const halfGap = plate_half_gap ?? (y_max - y_min) * 0.5;
        const [, topWallY] = domainToCanvas(0, halfGap, w, h);
        const [, bottomWallY] = domainToCanvas(0, -halfGap, w, h);

        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, w, Math.max(6 * dpr, topWallY));
        ctx.fillRect(0, Math.min(h - 6 * dpr, bottomWallY), w, h - Math.min(h - 6 * dpr, bottomWallY));

        ctx.strokeStyle = "rgba(226, 232, 240, 0.8)";
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.moveTo(0, Math.max(6 * dpr, topWallY));
        ctx.lineTo(w, Math.max(6 * dpr, topWallY));
        ctx.moveTo(0, Math.min(h - 6 * dpr, bottomWallY));
        ctx.lineTo(w, Math.min(h - 6 * dpr, bottomWallY));
        ctx.stroke();
      }

      // 3. Advance RK2 particle tracer and draw colored streamlines
      stepParticlesRK2(particlesRef.current, grid, frameDtSeconds);
      const particles = particlesRef.current;

      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (p.trail.length < 2) continue;

        const [r, g, b] = sampleColormap(p.speedNorm);
        // Brighten streamline tint for high legibility over scalar background
        const sr = Math.min(255, Math.round(r * 0.45 + 165));
        const sg = Math.min(255, Math.round(g * 0.45 + 165));
        const sb = Math.min(255, Math.round(b * 0.45 + 165));

        const [startX, startY] = domainToCanvas(p.trail[0][0], p.trail[0][1], w, h);
        const head = p.trail[p.trail.length - 1];
        const [hx, hy] = domainToCanvas(head[0], head[1], w, h);

        // Tapered gradient from transparent tail to bright leading head, modulated by local speed
        const headAlpha = 0.45 + 0.45 * p.speedNorm;
        const grad = ctx.createLinearGradient(startX, startY, hx, hy);
        grad.addColorStop(0, `rgba(${sr}, ${sg}, ${sb}, 0.0)`);
        grad.addColorStop(1, `rgba(${sr}, ${sg}, ${sb}, ${headAlpha.toFixed(2)})`);

        ctx.beginPath();
        ctx.moveTo(startX, startY);
        for (let j = 1; j < p.trail.length; j++) {
          const [px, py] = domainToCanvas(p.trail[j][0], p.trail[j][1], w, h);
          ctx.lineTo(px, py);
        }
        ctx.strokeStyle = grad;
        ctx.lineWidth = (1.1 + 0.9 * p.speedNorm) * dpr;
        ctx.stroke();

        // Particle head dot
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.55 + 0.4 * p.speedNorm).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(hx, hy, (1.2 + 0.8 * p.speedNorm) * dpr, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Draw cylinder obstacle cross-section if present
      if (obstacle_radius !== null) {
        const rx = (obstacle_radius / (x_max - x_min)) * w;
        const ry = (obstacle_radius / (y_max - y_min)) * h;
        ctx.fillStyle = "#0f172a";
        ctx.strokeStyle = "rgba(226, 232, 240, 0.85)";
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.ellipse(originX, originY, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // 5. Draw subtle hover probe crosshair if pointer is over canvas
      if (hoverCoordRef.current) {
        const [hx, hy] = domainToCanvas(
          hoverCoordRef.current[0],
          hoverCoordRef.current[1],
          w,
          h
        );
        ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.arc(hx, hy, 5.5 * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "rgba(56, 189, 248, 0.95)";
        ctx.beginPath();
        ctx.arc(hx, hy, 2 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Axis corner labels
      ctx.font = `${11 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = "rgba(226, 232, 240, 0.75)";
      const xAxisLabel = coordinate_system === "self_similar" ? "X = x / √τ" : "x";
      const yAxisLabel = coordinate_system === "self_similar" ? "Y = y / √τ" : "y";
      ctx.fillText(xAxisLabel, w - 76 * dpr, originY - 8 * dpr);
      ctx.fillText(yAxisLabel, originX + 8 * dpr, 18 * dpr);

      ctx.restore();
      animId = window.requestAnimationFrame(renderFrame);
    };

    animId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(animId);
  }, [grid, heatmapCanvas]);

  const meta = grid?.metadata;
  const isBlowup = meta?.mode === "blowup";

  // Position tooltip cleanly near pointer without overflowing the canvas stage
  const tooltipStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!hoverProbe) return undefined;
    const offset = 16;
    const tooltipW = 215;
    const tooltipH = 148;
    const flipX = hoverProbe.px + offset + tooltipW > hoverProbe.stageW;
    const flipY = hoverProbe.py + offset + tooltipH > hoverProbe.stageH;
    return {
      left: flipX ? Math.max(8, hoverProbe.px - tooltipW - offset) : hoverProbe.px + offset,
      top: flipY ? Math.max(8, hoverProbe.py - tooltipH - offset) : hoverProbe.py + offset,
    };
  }, [hoverProbe]);

  return (
    <div className="canvas-stage">
      <canvas
        ref={canvasRef}
        className="flow-canvas"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      />

      {/* Interactive Cursor Probe Tooltip */}
      {hoverProbe && meta && (
        <div className="field-tooltip" style={tooltipStyle}>
          <div className="tooltip-coords">
            {meta.coordinate_system === "self_similar"
              ? `(X, Y) = (${hoverProbe.sample.x.toFixed(2)}, ${hoverProbe.sample.y.toFixed(2)})`
              : `(x, y) = (${hoverProbe.sample.x.toFixed(2)}, ${hoverProbe.sample.y.toFixed(2)})`}
          </div>

          {hoverProbe.sample.insideObstacle ? (
            <div className="tooltip-obstacle">
              {meta.mode === "2d_plates"
                ? "Solid Plate Wall (|y| > H)"
                : "Solid Cylinder Interior (r < R)"}
            </div>
          ) : (
            <div className="tooltip-grid">
              <div className="tooltip-row">
                <span className="metric-label">|v|</span>
                <span className="metric-value">
                  {formatMetric(hoverProbe.sample.speed)}
                </span>
              </div>
              <div className="tooltip-row">
                <span className="metric-label">(u, v)</span>
                <span className="metric-value">
                  ({formatMetric(hoverProbe.sample.u)}, {formatMetric(hoverProbe.sample.v)})
                </span>
              </div>
              <div className="tooltip-row">
                <span className="metric-label">Pressure</span>
                <span className="metric-value">
                  {formatMetric(hoverProbe.sample.pressure)}
                </span>
              </div>
              <div className="tooltip-row">
                <span className="metric-label">Kinetic Energy</span>
                <span className="metric-value">
                  {formatMetric(hoverProbe.sample.kineticEnergy)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Metrics Overlay HUD */}
      <div className="metrics-overlay" aria-live="polite">
        <div className="metrics-header">
          <span className="metrics-title">FIELD TELEMETRY</span>
          {loading && <span className="status-pill updating">Updating</span>}
        </div>

        {meta ? (
          <div className="metrics-grid">
            <div className="metric-row">
              <span className="metric-label">Peak |v|</span>
              <span className="metric-value">
                {formatMetric(meta.velocity_magnitude.max)}
              </span>
            </div>
            <div className="metric-row">
              <span className="metric-label">Peak KE</span>
              <span className="metric-value">
                {formatMetric(meta.kinetic_energy.max)}
              </span>
            </div>
            <div className="metric-row">
              <span className="metric-label">Pressure [min, max]</span>
              <span className="metric-value">
                [{formatMetric(meta.pressure.min)}, {formatMetric(meta.pressure.max)}]
              </span>
            </div>
            <div className="metric-divider" />
            <div className="metric-row">
              <span className="metric-label">Current t</span>
              <span className="metric-value">
                {isBlowup && meta.time_t !== null ? meta.time_t.toFixed(3) : "Steady"}
              </span>
            </div>
            <div className="metric-row">
              <span className="metric-label">Distance to Singularity (T - t)</span>
              <span
                className={`metric-value ${
                  isBlowup && meta.tau !== null && meta.tau < 0.1 ? "metric-alert" : ""
                }`}
              >
                {isBlowup && meta.tau !== null ? meta.tau.toFixed(4) : "N/A"}
              </span>
            </div>
            <div className="metric-row">
              <span className="metric-label">Frame</span>
              <span className="metric-value">
                {meta.coordinate_system === "self_similar"
                  ? `Self-Similar (√τ = ${meta.physical_scale.toFixed(3)})`
                  : "Physical (x, y)"}
              </span>
            </div>
          </div>
        ) : (
          <div className="metrics-empty">Waiting for backend data...</div>
        )}
      </div>

      {meta && meta.force_type === "uniform" && meta.force_strength > 0 && (
        <div className="force-indicator" aria-label="External force vector">
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            style={{ transform: `rotate(${-meta.force_angle}deg)` }}
          >
            <line
              x1="4"
              y1="14"
              x2="22"
              y2="14"
              stroke="#38bdf8"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <polyline
              points="16,8 23,14 16,20"
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div>
            <div className="force-ind-title">FORCE VECTOR</div>
            <div className="force-ind-val">
              F = {meta.force_strength.toFixed(2)} @ {Math.round(meta.force_angle)}°
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="error-banner" role="alert">
          <strong>Backend Connection Error:</strong> {error}
        </div>
      )}
    </div>
  );
};
