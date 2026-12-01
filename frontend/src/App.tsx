import React, { useCallback, useEffect, useState } from "react";
import { fetchFlowGrid } from "./api";
import { ControlPanel } from "./components/ControlPanel";
import { FlowCanvas } from "./components/FlowCanvas";
import { FlowControlsState, GridResponse } from "./types";

const INITIAL_CONTROLS: FlowControlsState = {
  mode: "3d_cylinder",
  baseVelocity: 1.2,
  forceType: "none",
  forceStrength: 0.8,
  forceAngle: 270,
  plateDistance: 4.0,
  cylinderRadius: 0.65,
  timeT: 0.0,
  selfSimilarMode: false,
  scalarField: "velocity_magnitude",
};

function getViewportAspectRatio(): number {
  const h = Math.max(window.innerHeight, 1);
  const raw = window.innerWidth / h;
  return Math.round(Math.max(0.6, Math.min(2.4, raw)) * 20) / 20;
}

export const App: React.FC = () => {
  const [controls, setControls] = useState<FlowControlsState>(INITIAL_CONTROLS);
  const [grid, setGrid] = useState<GridResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlayingBlowup, setIsPlayingBlowup] = useState<boolean>(false);
  const [panelOpen, setPanelOpen] = useState<boolean>(true);
  const [aspectRatio, setAspectRatio] = useState<number>(getViewportAspectRatio);

  // Track viewport aspect ratio on window resize (debounced) so the full-screen field stays unstretched
  useEffect(() => {
    let timeoutId: number | undefined;
    const onResize = () => {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        setAspectRatio(getViewportAspectRatio());
      }, 150);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const handleControlChange = useCallback((patch: Partial<FlowControlsState>) => {
    setControls((prev) => {
      const next = { ...prev, ...patch };
      if (patch.mode && patch.mode !== "blowup") {
        setIsPlayingBlowup(false);
      }
      return next;
    });
  }, []);

  // Fetch grid data from FastAPI whenever simulation parameters or viewport aspect ratio change
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchFlowGrid(controls, aspectRatio, controller.signal)
      .then((data) => {
        setGrid(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to fetch flow data");
        setLoading(false);
      });

    return () => controller.abort();
  }, [
    controls.mode,
    controls.baseVelocity,
    controls.forceType,
    controls.forceStrength,
    controls.forceAngle,
    controls.plateDistance,
    controls.cylinderRadius,
    controls.timeT,
    controls.selfSimilarMode,
    aspectRatio,
  ]);

  // Optional smooth animation loop for t -> 0.99 in Blowup mode
  useEffect(() => {
    if (!isPlayingBlowup || controls.mode !== "blowup") return;

    const timer = window.setInterval(() => {
      setControls((prev) => {
        const nextT = prev.timeT >= 0.99 ? 0.0 : Math.min(0.99, +(prev.timeT + 0.02).toFixed(2));
        return { ...prev, timeT: nextT };
      });
    }, 140);

    return () => window.clearInterval(timer);
  }, [isPlayingBlowup, controls.mode]);

  return (
    <div className="app-shell">
      <ControlPanel
        controls={controls}
        onChange={handleControlChange}
        metadata={grid?.metadata ?? null}
        isPlayingBlowup={isPlayingBlowup}
        onTogglePlayBlowup={() => setIsPlayingBlowup((p) => !p)}
        isOpen={panelOpen}
        onClose={() => setPanelOpen(false)}
      />

      {!panelOpen && (
        <button
          type="button"
          className="panel-toggle-btn"
          onClick={() => setPanelOpen(true)}
          aria-label="Open controls panel"
        >
          <span className="toggle-icon">☰</span>
          <span>Controls</span>
        </button>
      )}

      <main className="workspace">
        <FlowCanvas
          grid={grid}
          scalarField={controls.scalarField}
          loading={loading}
          error={error}
        />
      </main>
    </div>
  );
};

export default App;
