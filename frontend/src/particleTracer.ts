import { GridResponse } from "./types";

export interface Particle {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  trail: Array<[number, number]>;
  speedNorm: number;
}

const MAX_TRAIL_LENGTH = 26;

interface SeedingCDF {
  inletY: number[];
  inletCdf: number[];
  domainX: number[];
  domainY: number[];
  domainCdf: number[];
}

const cdfCache = new WeakMap<GridResponse, SeedingCDF>();

/**
 * Build (and cache per GridResponse) flux/speed-weighted cumulative distribution functions
 * for both the left inlet boundary and the full 2D domain so particle density naturally
 * reflects the underlying velocity distribution.
 */
function getSeedingCDF(grid: GridResponse): SeedingCDF {
  const cached = cdfCache.get(grid);
  if (cached) return cached;

  const { nx, ny, obstacle_radius, plate_half_gap } = grid.metadata;
  const maxSpeed = Math.max(grid.metadata.velocity_magnitude.max, 1e-6);

  // 1. Left-inlet 1D flux-weighted CDF (ix = 0)
  const inletY: number[] = [];
  let maxInletSpeed = 1e-6;
  const inletSpeeds: number[] = [];

  for (let iy = 0; iy < ny; iy++) {
    const pt = grid.points[iy * nx];
    if (plate_half_gap !== null && Math.abs(pt.y) >= plate_half_gap * 0.98) {
      continue;
    }
    const spd = Math.hypot(pt.velocity[0], pt.velocity[1]);
    inletY.push(pt.y);
    inletSpeeds.push(spd);
    if (spd > maxInletSpeed) maxInletSpeed = spd;
  }

  let inletSum = 0;
  const inletCdf: number[] = [];
  for (let i = 0; i < inletY.length; i++) {
    // 10% floor keeps slow boundary layers visible while fast core gets ~10x higher flux density
    const norm = inletSpeeds[i] / maxInletSpeed;
    const w = 0.1 + 0.9 * Math.pow(norm, 1.35);
    inletSum += w;
    inletCdf.push(inletSum);
  }
  for (let i = 0; i < inletCdf.length; i++) {
    inletCdf[i] /= inletSum || 1;
  }

  // 2. Full 2D domain speed-weighted CDF
  const domainX: number[] = [];
  const domainY: number[] = [];
  const domainCdf: number[] = [];
  let domainSum = 0;

  for (let i = 0; i < grid.points.length; i++) {
    const pt = grid.points[i];
    if (
      obstacle_radius !== null &&
      pt.x * pt.x + pt.y * pt.y < obstacle_radius * obstacle_radius * 1.1
    ) {
      continue;
    }
    if (plate_half_gap !== null && Math.abs(pt.y) >= plate_half_gap * 0.98) {
      continue;
    }
    const norm = Math.hypot(pt.velocity[0], pt.velocity[1]) / maxSpeed;
    const w = 0.06 + 0.94 * Math.pow(norm, 1.5);
    domainSum += w;
    domainX.push(pt.x);
    domainY.push(pt.y);
    domainCdf.push(domainSum);
  }
  for (let i = 0; i < domainCdf.length; i++) {
    domainCdf[i] /= domainSum || 1;
  }

  const result: SeedingCDF = { inletY, inletCdf, domainX, domainY, domainCdf };
  cdfCache.set(grid, result);
  return result;
}

function sampleCdfIndex(cdf: number[], u: number): number {
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid] < u) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export interface SampledFieldPoint {
  x: number;
  y: number;
  u: number;
  v: number;
  speed: number;
  pressure: number;
  kineticEnergy: number;
  insideObstacle: boolean;
}

/**
 * Bilinearly interpolate all fluid quantities (velocity, speed, pressure, kinetic energy)
 * at domain coordinates (x, y) from a row-major GridResponse.
 */
export function sampleFieldAt(
  grid: GridResponse,
  x: number,
  y: number
): SampledFieldPoint | null {
  const { nx, ny, x_min, x_max, y_min, y_max, obstacle_radius, plate_half_gap } =
    grid.metadata;

  if (x < x_min || x > x_max || y < y_min || y > y_max) {
    return null;
  }

  if (
    (obstacle_radius !== null && x * x + y * y < obstacle_radius * obstacle_radius) ||
    (plate_half_gap !== null && Math.abs(y) > plate_half_gap)
  ) {
    return {
      x,
      y,
      u: 0,
      v: 0,
      speed: 0,
      pressure: 1.0,
      kineticEnergy: 0,
      insideObstacle: true,
    };
  }

  const fx = ((x - x_min) / (x_max - x_min)) * (nx - 1);
  const fy = ((y - y_min) / (y_max - y_min)) * (ny - 1);

  const ix = Math.max(0, Math.min(nx - 2, Math.floor(fx)));
  const iy = Math.max(0, Math.min(ny - 2, Math.floor(fy)));

  const tx = fx - ix;
  const ty = fy - iy;

  const p00 = grid.points[iy * nx + ix];
  const p10 = grid.points[iy * nx + (ix + 1)];
  const p01 = grid.points[(iy + 1) * nx + ix];
  const p11 = grid.points[(iy + 1) * nx + (ix + 1)];

  const bilerp = (v00: number, v10: number, v01: number, v11: number) => {
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return a + (b - a) * ty;
  };

  const u = bilerp(p00.velocity[0], p10.velocity[0], p01.velocity[0], p11.velocity[0]);
  const v = bilerp(p00.velocity[1], p10.velocity[1], p01.velocity[1], p11.velocity[1]);
  const pressure = bilerp(p00.pressure, p10.pressure, p01.pressure, p11.pressure);
  const kineticEnergy = bilerp(
    p00.kinetic_energy,
    p10.kinetic_energy,
    p01.kinetic_energy,
    p11.kinetic_energy
  );

  return {
    x,
    y,
    u,
    v,
    speed: Math.hypot(u, v),
    pressure,
    kineticEnergy,
    insideObstacle: false,
  };
}

/**
 * Bilinearly interpolate the velocity vector (u, v) at domain coordinates (x, y)
 * from a row-major GridResponse.
 */
export function sampleVelocity(
  grid: GridResponse,
  x: number,
  y: number
): [number, number] | null {
  const { nx, ny, x_min, x_max, y_min, y_max, obstacle_radius, plate_half_gap } =
    grid.metadata;

  if (x < x_min || x > x_max || y < y_min || y > y_max) {
    return null;
  }

  if (obstacle_radius !== null && x * x + y * y < obstacle_radius * obstacle_radius * 1.03) {
    return null;
  }

  if (plate_half_gap !== null && Math.abs(y) >= plate_half_gap * 0.995) {
    return null;
  }

  const fx = ((x - x_min) / (x_max - x_min)) * (nx - 1);
  const fy = ((y - y_min) / (y_max - y_min)) * (ny - 1);

  const ix = Math.max(0, Math.min(nx - 2, Math.floor(fx)));
  const iy = Math.max(0, Math.min(ny - 2, Math.floor(fy)));

  const tx = fx - ix;
  const ty = fy - iy;

  const p00 = grid.points[iy * nx + ix].velocity;
  const p10 = grid.points[iy * nx + (ix + 1)].velocity;
  const p01 = grid.points[(iy + 1) * nx + ix].velocity;
  const p11 = grid.points[(iy + 1) * nx + (ix + 1)].velocity;

  const u0 = p00[0] + (p10[0] - p00[0]) * tx;
  const u1 = p01[0] + (p11[0] - p01[0]) * tx;
  const u = u0 + (u1 - u0) * ty;

  const v0 = p00[1] + (p10[1] - p00[1]) * tx;
  const v1 = p01[1] + (p11[1] - p01[1]) * tx;
  const v = v0 + (v1 - v0) * ty;

  return [u, v];
}

/**
 * Spawn a particle using flux/speed-weighted importance sampling so particle density
 * naturally concentrates in high-velocity regions while preserving slow boundary visibility.
 */
export function spawnParticle(
  grid: GridResponse,
  index: number,
  _total: number,
  initialScatter = false
): Particle {
  const { x_min, x_max, y_min, y_max, nx, ny, mode } = grid.metadata;
  // Generous lifetime so slow flows (e.g. U0 = 0.2-0.3) traverse the full domain
  const maxAge = 650 + Math.floor(Math.random() * 450);

  const cdf = getSeedingCDF(grid);
  const dxCell = (x_max - x_min) / Math.max(nx - 1, 1);
  const dyCell = (y_max - y_min) / Math.max(ny - 1, 1);

  let x: number;
  let y: number;

  if (mode === "blowup") {
    // 65% speed-weighted vortex core seeding + 35% outer perimeter inflow seeding
    if (initialScatter || Math.random() < 0.65) {
      const idx = sampleCdfIndex(cdf.domainCdf, Math.random());
      x = Math.max(x_min + 0.03, Math.min(x_max - 0.03, cdf.domainX[idx] + (Math.random() - 0.5) * dxCell));
      y = Math.max(y_min + 0.03, Math.min(y_max - 0.03, cdf.domainY[idx] + (Math.random() - 0.5) * dyCell));
    } else {
      const edge = index % 4;
      const t = Math.random();
      if (edge === 0) {
        x = x_min + 0.04;
        y = y_min + t * (y_max - y_min);
      } else if (edge === 1) {
        x = x_max - 0.04;
        y = y_min + t * (y_max - y_min);
      } else if (edge === 2) {
        x = x_min + t * (x_max - x_min);
        y = y_min + 0.04;
      } else {
        x = x_min + t * (x_max - x_min);
        y = y_max - 0.04;
      }
    }
  } else if (mode === "3d_cylinder") {
    // Check if uniform directional force is active (e.g. gravity or headwind)
    const hasDirectionalForce =
      grid.metadata.force_type === "uniform" && grid.metadata.force_strength > 0.05;
    if (!initialScatter && !hasDirectionalForce && Math.random() < 0.7) {
      const row = sampleCdfIndex(cdf.inletCdf, Math.random());
      y = Math.max(y_min + 0.04, Math.min(y_max - 0.04, cdf.inletY[row] + (Math.random() - 0.5) * dyCell));
      x = x_min + 0.02 + Math.random() * 0.08;
    } else if (!initialScatter && hasDirectionalForce && Math.random() < 0.55) {
      // Seed on active inflow boundary edges (handles downward gravity, reverse flow, etc.)
      const centerSample = sampleVelocity(grid, x_min + 0.15, 0) ?? [1, 0];
      const useRightEdge = centerSample[0] < -0.15;
      const useTopEdge = centerSample[1] < -0.2;
      const useBottomEdge = centerSample[1] > 0.2;
      if ((useTopEdge || useBottomEdge) && Math.random() < 0.45) {
        x = x_min + Math.random() * (x_max - x_min);
        y = useTopEdge ? y_max - 0.04 : y_min + 0.04;
      } else {
        x = useRightEdge ? x_max - 0.04 : x_min + 0.04;
        y = y_min + 0.05 + Math.random() * (y_max - y_min - 0.1);
      }
    } else {
      const idx = sampleCdfIndex(cdf.domainCdf, Math.random());
      x = Math.max(x_min + 0.03, Math.min(x_max - 0.03, cdf.domainX[idx] + (Math.random() - 0.5) * dxCell));
      y = Math.max(y_min + 0.03, Math.min(y_max - 0.03, cdf.domainY[idx] + (Math.random() - 0.5) * dyCell));
    }
  } else {
    // 2D Parallel Plates: flux-weighted inlet seeding strictly inside +/- H
    const halfGap = grid.metadata.plate_half_gap ?? (y_max - y_min) * 0.5;
    const minY = -halfGap * 0.96;
    const maxY = halfGap * 0.96;
    const midVel = sampleVelocity(grid, 0, 0) ?? [1, 0];
    const hasVerticalForce = Math.abs(midVel[1]) > 0.12;

    if (!initialScatter && hasVerticalForce && Math.random() < 0.4) {
      // Replenish interior/upper channel when gravity or buoyancy pushes streamlines into a wall
      const idx = sampleCdfIndex(cdf.domainCdf, Math.random());
      x = Math.max(x_min + 0.04, Math.min(x_max - 0.04, cdf.domainX[idx] + (Math.random() - 0.5) * dxCell));
      y = Math.max(minY, Math.min(maxY, cdf.domainY[idx] + (Math.random() - 0.5) * dyCell));
    } else {
      const row = sampleCdfIndex(cdf.inletCdf, Math.random());
      const baseY = cdf.inletY.length > 0 ? cdf.inletY[row] : 0;
      y = Math.max(minY, Math.min(maxY, baseY + (Math.random() - 0.5) * dyCell));
      if (initialScatter) {
        x = x_min + Math.random() * (x_max - x_min);
      } else if (midVel[0] < -0.05) {
        x = x_max - 0.02 - Math.random() * 0.08;
      } else {
        x = x_min + 0.02 + Math.random() * 0.08;
      }
    }
  }

  return {
    x,
    y,
    age: initialScatter ? Math.floor(Math.random() * maxAge * 0.7) : 0,
    maxAge,
    trail: [[x, y]],
    speedNorm: 0,
  };
}

export function createParticlePool(grid: GridResponse, count: number): Particle[] {
  const pool: Particle[] = [];
  for (let i = 0; i < count; i++) {
    pool.push(spawnParticle(grid, i, count, true));
  }
  return pool;
}

/**
 * Advance all particles using a frame-rate-independent 2nd-order Runge-Kutta (Midpoint / RK2)
 * integrator with automatic sub-stepping for accuracy at high velocities.
 *
 * In analytical modes, dt is strictly physical so changing base_velocity from 0.3 to 3.0
 * produces an exact 10x change in visual particle speed. In blowup mode, extreme 1/tau
 * divergence (> 12 units/s) is smoothly compressed so streamlines remain legible near T = 1.0.
 */
export function stepParticlesRK2(
  particles: Particle[],
  grid: GridResponse,
  frameDtSeconds = 1 / 60
): void {
  const maxSpeed = Math.max(grid.metadata.velocity_magnitude.max, 1e-6);
  const minSpeed = grid.metadata.velocity_magnitude.min;
  const speedSpan = Math.max(maxSpeed - minSpeed, 1e-6);

  const SIM_TIME_SCALE = 0.85;
  let effectiveDt = frameDtSeconds * SIM_TIME_SCALE;

  // Only compress extreme blowup velocities (as tau -> 0) so analytical flows stay strictly 1:1
  if (grid.metadata.mode === "blowup" && maxSpeed > 12.0) {
    const compressedMax = 12.0 + 4.0 * Math.log(maxSpeed / 12.0);
    effectiveDt *= compressedMax / maxSpeed;
  }

  // Sub-step RK2 when fast particles would move > 0.045 domain units in one frame
  const maxDisplacement = maxSpeed * effectiveDt;
  const substeps = Math.min(8, Math.max(1, Math.ceil(maxDisplacement / 0.045)));
  const subDt = effectiveDt / substeps;

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];

    if (p.age >= p.maxAge) {
      particles[i] = spawnParticle(grid, i, particles.length, false);
      continue;
    }

    let respawned = false;
    let lastSpeed = 0;

    for (let s = 0; s < substeps; s++) {
      const k1 = sampleVelocity(grid, p.x, p.y);
      if (!k1) {
        respawned = true;
        break;
      }

      const speed1 = Math.hypot(k1[0], k1[1]);
      if (speed1 < maxSpeed * 0.004) {
        // Stagnation point or vortex center reached; respawn at boundary
        respawned = true;
        break;
      }

      // RK2 Midpoint step
      const midX = p.x + 0.5 * subDt * k1[0];
      const midY = p.y + 0.5 * subDt * k1[1];
      const k2 = sampleVelocity(grid, midX, midY);
      if (!k2) {
        respawned = true;
        break;
      }

      const nextX = p.x + subDt * k2[0];
      const nextY = p.y + subDt * k2[1];

      // Check if next position left domain or entered obstacle
      if (!sampleVelocity(grid, nextX, nextY)) {
        respawned = true;
        break;
      }

      p.x = nextX;
      p.y = nextY;
      lastSpeed = Math.hypot(k2[0], k2[1]);
      p.trail.push([nextX, nextY]);
      if (p.trail.length > MAX_TRAIL_LENGTH) {
        p.trail.shift();
      }
    }

    if (respawned) {
      particles[i] = spawnParticle(grid, i, particles.length, false);
      continue;
    }

    p.age += 1;
    p.speedNorm = Math.max(0, Math.min(1, (lastSpeed - minSpeed) / speedSpan));
  }
}
