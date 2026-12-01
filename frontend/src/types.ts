export type SimulationMode = "2d_plates" | "3d_cylinder" | "blowup";

export type ForceType = "none" | "uniform" | "sinusoidal" | "rotational";

export type ScalarField = "velocity_magnitude" | "pressure" | "kinetic_energy";

export interface PointPayload {
  x: number;
  y: number;
  velocity: [number, number];
  pressure: number;
  kinetic_energy: number;
}

export interface ScalarBounds {
  min: number;
  max: number;
}

export interface GridMetadata {
  nx: number;
  ny: number;
  x_min: number;
  x_max: number;
  y_min: number;
  y_max: number;
  velocity_magnitude: ScalarBounds;
  pressure: ScalarBounds;
  kinetic_energy: ScalarBounds;
  mode: string;
  coordinate_system: "physical" | "self_similar";
  time_t: number | null;
  tau: number | null;
  physical_scale: number;
  obstacle_radius: number | null;
  plate_half_gap: number | null;
  force_type: ForceType;
  force_strength: number;
  force_angle: number;
}

export interface GridResponse {
  metadata: GridMetadata;
  points: PointPayload[];
}

export interface FlowControlsState {
  mode: SimulationMode;
  baseVelocity: number;
  forceType: ForceType;
  forceStrength: number;
  forceAngle: number;
  plateDistance: number;
  cylinderRadius: number;
  timeT: number;
  selfSimilarMode: boolean;
  scalarField: ScalarField;
}
