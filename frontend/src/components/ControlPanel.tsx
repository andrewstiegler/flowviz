import React from "react";
import { formatMetric } from "../colormap";
import {
  FlowControlsState,
  ForceType,
  GridMetadata,
  ScalarField,
  SimulationMode,
} from "../types";

interface ControlPanelProps {
  controls: FlowControlsState;
  onChange: (next: Partial<FlowControlsState>) => void;
  metadata: GridMetadata | null;
  isPlayingBlowup: boolean;
  onTogglePlayBlowup: () => void;
  isOpen: boolean;
  onClose: () => void;
}

const SCALAR_LABELS: Record<ScalarField, string> = {
  velocity_magnitude: "Velocity Magnitude |v|",
  pressure: "Relative Pressure P",
  kinetic_energy: "Kinetic Energy ½|v|²",
};

const DIRECTION_PRESETS: Array<{ label: string; angle: number }> = [
  { label: "↓ Gravity", angle: 270 },
  { label: "→ Right", angle: 0 },
  { label: "← Left", angle: 180 },
  { label: "↑ Up", angle: 90 },
];

export const ControlPanel: React.FC<ControlPanelProps> = ({
  controls,
  onChange,
  metadata,
  isPlayingBlowup,
  onTogglePlayBlowup,
  isOpen,
  onClose,
}) => {
  const activeBounds = metadata ? metadata[controls.scalarField] : null;
  const midValue = activeBounds ? 0.5 * (activeBounds.min + activeBounds.max) : null;

  return (
    <aside className={`control-panel ${isOpen ? "open" : "collapsed"}`} aria-hidden={!isOpen}>
      <div className="panel-brand">
        <div className="brand-left">
          <div className="brand-dot" />
          <div>
            <h1>FlowViz CFD</h1>
            <p>Analytical &amp; Self-Similar Blowup</p>
          </div>
        </div>
        <button
          type="button"
          className="collapse-btn"
          onClick={onClose}
          title="Collapse control panel"
          aria-label="Collapse control panel"
        >
          «
        </button>
      </div>

      <div className="control-section">
        <label className="control-label" htmlFor="mode-select">
          Geometry / Simulation Mode
        </label>
        <select
          id="mode-select"
          className="control-select"
          value={controls.mode}
          onChange={(e) => onChange({ mode: e.target.value as SimulationMode })}
        >
          <option value="2d_plates">2D Parallel Plates</option>
          <option value="3d_cylinder">3D Cylinder Cross-Section</option>
          <option value="blowup">OpenAI Finite-Time Blowup</option>
        </select>
      </div>

      <div className="control-section">
        <div className="label-row">
          <label className="control-label" htmlFor="velocity-slider">
            Base Velocity / Strength
          </label>
          <span className="value-badge">{controls.baseVelocity.toFixed(2)}</span>
        </div>
        <input
          id="velocity-slider"
          type="range"
          min={0.2}
          max={3.0}
          step={0.05}
          value={controls.baseVelocity}
          onChange={(e) => onChange({ baseVelocity: parseFloat(e.target.value) })}
          className="control-slider"
        />
      </div>

      <div className="control-section">
        <label className="control-label" htmlFor="force-select">
          External Force
        </label>
        <select
          id="force-select"
          className="control-select"
          value={controls.forceType}
          onChange={(e) => onChange({ forceType: e.target.value as ForceType })}
        >
          <option value="none">None (Unforced)</option>
          <option value="uniform">Uniform Directional (Gravity / Thrust)</option>
          <option value="sinusoidal">Sinusoidal Wave</option>
          <option value="rotational">Rotational Swirl (Magnus / Eddies)</option>
        </select>
      </div>

      {controls.forceType !== "none" && (
        <div className="force-container">
          <div className="control-section">
            <div className="label-row">
              <label className="control-label" htmlFor="force-strength-slider">
                Force Strength
              </label>
              <span className="value-badge">{controls.forceStrength.toFixed(2)}</span>
            </div>
            <input
              id="force-strength-slider"
              type="range"
              min={0.1}
              max={2.5}
              step={0.05}
              value={controls.forceStrength}
              onChange={(e) =>
                onChange({ forceStrength: parseFloat(e.target.value) })
              }
              className="control-slider"
            />
          </div>

          {(controls.forceType === "uniform" ||
            controls.forceType === "sinusoidal") && (
            <>
              <div className="control-section">
                <div className="label-row">
                  <label className="control-label" htmlFor="force-angle-slider">
                    {controls.forceType === "uniform"
                      ? "Force Direction"
                      : "Wave Orientation"}
                  </label>
                  <span className="value-badge">{Math.round(controls.forceAngle)}°</span>
                </div>
                <input
                  id="force-angle-slider"
                  type="range"
                  min={0}
                  max={360}
                  step={5}
                  value={controls.forceAngle}
                  onChange={(e) =>
                    onChange({ forceAngle: parseFloat(e.target.value) })
                  }
                  className="control-slider"
                />
              </div>

              {controls.forceType === "uniform" && (
                <div className="preset-grid">
                  {DIRECTION_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className={`preset-btn ${
                        Math.round(controls.forceAngle) % 360 === preset.angle
                          ? "active"
                          : ""
                      }`}
                      onClick={() => onChange({ forceAngle: preset.angle })}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {controls.mode === "2d_plates" && (
        <div className="control-section">
          <div className="label-row">
            <label className="control-label" htmlFor="plate-distance-slider">
              Plate Distance (2H)
            </label>
            <span className="value-badge">{controls.plateDistance.toFixed(2)}</span>
          </div>
          <input
            id="plate-distance-slider"
            type="range"
            min={0.6}
            max={4.0}
            step={0.05}
            value={controls.plateDistance}
            onChange={(e) => onChange({ plateDistance: parseFloat(e.target.value) })}
            className="control-slider"
          />
        </div>
      )}

      {controls.mode === "3d_cylinder" && (
        <div className="control-section">
          <div className="label-row">
            <label className="control-label" htmlFor="cylinder-radius-slider">
              Cylinder Radius (R)
            </label>
            <span className="value-badge">{controls.cylinderRadius.toFixed(2)}</span>
          </div>
          <input
            id="cylinder-radius-slider"
            type="range"
            min={0.2}
            max={1.4}
            step={0.05}
            value={controls.cylinderRadius}
            onChange={(e) => onChange({ cylinderRadius: parseFloat(e.target.value) })}
            className="control-slider"
          />
        </div>
      )}

      {controls.mode === "blowup" && (
        <div className="blowup-container">
          <div className="blowup-title-row">
            <span className="blowup-badge">SINGULARITY CONTROLS (T = 1.0)</span>
            <button
              type="button"
              className="play-button"
              onClick={onTogglePlayBlowup}
            >
              {isPlayingBlowup ? "Pause" : "Animate"}
            </button>
          </div>

          <div className="control-section">
            <div className="label-row">
              <label className="control-label" htmlFor="time-slider">
                Time (t)
              </label>
              <span className="value-badge mono">
                t = {controls.timeT.toFixed(2)} (τ = {(1 - controls.timeT).toFixed(2)})
              </span>
            </div>
            <input
              id="time-slider"
              type="range"
              min={0.0}
              max={0.99}
              step={0.01}
              value={controls.timeT}
              onChange={(e) => onChange({ timeT: parseFloat(e.target.value) })}
              className="control-slider blowup-slider"
            />
          </div>

          <label className="checkbox-row" htmlFor="self-similar-toggle">
            <input
              id="self-similar-toggle"
              type="checkbox"
              checked={controls.selfSimilarMode}
              onChange={(e) => onChange({ selfSimilarMode: e.target.checked })}
            />
            <span>Engage Self-Similar View Mode</span>
          </label>
          <p className="helper-text">
            {controls.selfSimilarMode
              ? "Grid dynamically rescales via (X, Y) = (x/√τ, y/√τ), freezing the vortex profile while velocity diverges as 1/τ."
              : "Fixed physical (x, y) grid: vortex core contracts toward the origin at rate √(T - t) while amplitude blows up."}
          </p>
        </div>
      )}

      <div className="control-section">
        <label className="control-label" htmlFor="scalar-select">
          View Render Scalar
        </label>
        <select
          id="scalar-select"
          className="control-select"
          value={controls.scalarField}
          onChange={(e) => onChange({ scalarField: e.target.value as ScalarField })}
        >
          <option value="velocity_magnitude">Velocity Magnitude</option>
          <option value="pressure">Pressure</option>
          <option value="kinetic_energy">Kinetic Energy</option>
        </select>
      </div>

      {/* Scalar Colorbar Legend */}
      <div className="colorbar-card">
        <div className="colorbar-title">{SCALAR_LABELS[controls.scalarField]}</div>
        <div className="colorbar-gradient" />
        <div className="colorbar-ticks">
          <span>{activeBounds ? formatMetric(activeBounds.min) : "Min"}</span>
          <span>{midValue !== null ? formatMetric(midValue) : "Mid"}</span>
          <span>{activeBounds ? formatMetric(activeBounds.max) : "Max"}</span>
        </div>
      </div>

      <div className="panel-footer">
        RK2 Midpoint Streamlines • 64×64 Analytical Grid
      </div>
    </aside>
  );
};
