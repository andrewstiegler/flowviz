from __future__ import annotations

import math
from typing import Literal, Optional

import numpy as np

from models import GridMetadata, GridResponse, PointPayload, ScalarBounds

# Reference thermodynamic constants for Bernoulli pressure approximation
P0 = 1.0
RHO = 1.0

# Default grid resolution (64x64 = 4,096 nodes)
DEFAULT_NX = 64
DEFAULT_NY = 64
DOMAIN_HALF_WIDTH = 2.0


def _compute_bounds(arr: np.ndarray, valid_mask: Optional[np.ndarray] = None) -> ScalarBounds:
    """Compute finite min/max bounds over valid grid points."""
    values = arr[valid_mask] if valid_mask is not None else arr.ravel()
    if values.size == 0:
        return ScalarBounds(min=0.0, max=1.0)
    v_min = float(np.min(values))
    v_max = float(np.max(values))
    if not math.isfinite(v_min):
        v_min = 0.0
    if not math.isfinite(v_max):
        v_max = 1.0
    return ScalarBounds(min=v_min, max=v_max)


def _pack_grid_response(
    X: np.ndarray,
    Y: np.ndarray,
    u: np.ndarray,
    v: np.ndarray,
    pressure: np.ndarray,
    kinetic_energy: np.ndarray,
    *,
    mode: str,
    coordinate_system: Literal["physical", "self_similar"] = "physical",
    time_t: Optional[float] = None,
    tau: Optional[float] = None,
    physical_scale: float = 1.0,
    obstacle_radius: Optional[float] = None,
    plate_half_gap: Optional[float] = None,
    force_type: Literal["none", "uniform", "sinusoidal", "rotational"] = "none",
    force_strength: float = 0.0,
    force_angle: float = 0.0,
    valid_mask: Optional[np.ndarray] = None,
) -> GridResponse:
    """Assemble Pydantic GridResponse from 2D NumPy arrays (shape: ny, nx)."""
    ny, nx = X.shape
    speed = np.hypot(u, v)

    metadata = GridMetadata(
        nx=nx,
        ny=ny,
        x_min=float(X[0, 0]),
        x_max=float(X[0, -1]),
        y_min=float(Y[0, 0]),
        y_max=float(Y[-1, 0]),
        velocity_magnitude=_compute_bounds(speed, valid_mask),
        pressure=_compute_bounds(pressure, valid_mask),
        kinetic_energy=_compute_bounds(kinetic_energy, valid_mask),
        mode=mode,
        coordinate_system=coordinate_system,
        time_t=time_t,
        tau=tau,
        physical_scale=physical_scale,
        obstacle_radius=obstacle_radius,
        plate_half_gap=plate_half_gap,
        force_type=force_type,
        force_strength=force_strength,
        force_angle=force_angle,
    )

    # Flatten in row-major order (y outer, x inner)
    xs = X.ravel().tolist()
    ys = Y.ravel().tolist()
    us = u.ravel().tolist()
    vs = v.ravel().tolist()
    ps = pressure.ravel().tolist()
    kes = kinetic_energy.ravel().tolist()

    points = [
        PointPayload(
            x=xs[i],
            y=ys[i],
            velocity=(us[i], vs[i]),
            pressure=ps[i],
            kinetic_energy=kes[i],
        )
        for i in range(len(xs))
    ]

    return GridResponse(metadata=metadata, points=points)


ForceType = Literal["none", "uniform", "sinusoidal", "rotational"]


def compute_analytical_flow(
    geometry: Literal["2d_plates", "3d_cylinder"],
    base_velocity: float = 1.0,
    initial_condition_modifier: float = 0.0,
    plate_distance: float = 4.0,
    cylinder_radius: float = 0.65,
    force_type: ForceType = "none",
    force_strength: float = 0.0,
    force_angle: float = 270.0,
    aspect_ratio: float = 1.0,
    nx: Optional[int] = None,
    ny: int = DEFAULT_NY,
) -> GridResponse:
    """
    Compute exact analytical 2D velocity, kinetic energy, and Bernoulli pressure fields
    derived from algebraic stream functions psi(x, y) plus optional external forcing:
        u = d(psi)/dy,   v = -d(psi)/dx
        KE = 0.5 * (u^2 + v^2)
        P  = P0 - 0.5 * rho * (u^2 + v^2)
    """
    ar = max(0.5, min(2.5, float(aspect_ratio)))
    x_half = DOMAIN_HALF_WIDTH * ar
    resolved_nx = nx if nx is not None else max(32, min(160, int(round(ny * ar))))

    x = np.linspace(-x_half, x_half, resolved_nx)
    y = np.linspace(-DOMAIN_HALF_WIDTH, DOMAIN_HALF_WIDTH, ny)
    X, Y = np.meshgrid(x, y)

    U0 = float(base_velocity)
    # Backward compatibility: if legacy initial_condition_modifier is set without force_type
    if force_type == "none" and abs(initial_condition_modifier) > 1e-9:
        force_type = "sinusoidal"
        force_strength = float(initial_condition_modifier)

    F = 0.0 if force_type == "none" else float(force_strength)
    angle_rad = math.radians(float(force_angle))
    fx = F * math.cos(angle_rad)
    fy = F * math.sin(angle_rad)

    if geometry == "2d_plates":
        # Parallel shear layer / Poiseuille channel flow between plates at y = +/- H
        H = max(0.3, min(DOMAIN_HALF_WIDTH, float(plate_distance) * 0.5))
        outside = np.abs(Y) > H
        Y_safe = np.clip(Y, -H, H)
        wall_profile = 1.0 - (Y_safe / H) ** 2

        # Base Poiseuille flow
        u = U0 * wall_profile
        v = np.zeros_like(u)

        if force_type == "uniform" and abs(F) > 1e-9:
            # Horizontal force accelerates/opposes the channel flow like a pressure gradient;
            # Vertical force (e.g. gravity) deflects streamlines downward toward the lower wall.
            u = u + fx * wall_profile
            v = v + 0.75 * fy * wall_profile
        elif force_type == "sinusoidal" and abs(F) > 1e-9:
            # Exact divergence-free wall-bounded wave perturbation (v = 0 at y = +/- H)
            k = math.pi / 1.5
            phase = k * X + angle_rad
            u = u - 0.5 * F * U0 * np.sin(0.5 * math.pi * Y_safe / H) * np.sin(phase)
            v = v - F * U0 * (k * H / math.pi) * np.cos(0.5 * math.pi * Y_safe / H) * np.cos(phase)
        elif force_type == "rotational" and abs(F) > 1e-9:
            # Counter-rotating Taylor-Green cellular eddies bounded by the plates
            kx = math.pi / 1.25
            ky = math.pi / H
            u = u + 0.65 * F * np.sin(kx * X) * np.cos(ky * Y_safe)
            v = v - 0.65 * F * (kx / ky) * np.cos(kx * X) * np.sin(ky * Y_safe)

        u = np.where(outside, 0.0, u)
        v = np.where(outside, 0.0, v)

        speed_sq = u * u + v * v
        kinetic_energy = 0.5 * speed_sq
        pressure = np.where(outside, P0, P0 - 0.5 * RHO * speed_sq)

        return _pack_grid_response(
            X,
            Y,
            u,
            v,
            pressure,
            kinetic_energy,
            mode="2d_plates",
            plate_half_gap=H,
            force_type=force_type,
            force_strength=F,
            force_angle=float(force_angle),
            valid_mask=~outside,
        )

    if geometry == "3d_cylinder":
        # Mid-plane slice of ideal potential flow around a cylinder of radius R:
        # Uniform flow + doublet + optional external forcing
        R = max(0.2, min(1.4, float(cylinder_radius)))
        r2 = X * X + Y * Y
        inside = r2 < (R * R)
        safe_r2 = np.where(inside, R * R, r2)
        safe_r4 = safe_r2 * safe_r2

        # Effective freestream vector: uniform external force tilts/accelerates the oncoming stream
        Ux = U0 + (fx if force_type == "uniform" else 0.0)
        Uy = fy if force_type == "uniform" else 0.0

        # Exact potential flow (uniform stream + aligned doublet) so cylinder stays no-penetration
        u = Ux * (1.0 - (R * R) * (X * X - Y * Y) / safe_r4) - Uy * ((R * R) * (2.0 * X * Y) / safe_r4)
        v = Uy * (1.0 + (R * R) * (X * X - Y * Y) / safe_r4) - Ux * ((R * R) * (2.0 * X * Y) / safe_r4)

        if force_type == "rotational" and abs(F) > 1e-9:
            # Exact Magnus circulation vortex around cylinder
            gamma_over_2pi = F * max(U0, 0.5) * R
            u = u - gamma_over_2pi * (Y / safe_r2)
            v = v + gamma_over_2pi * (X / safe_r2)
        elif force_type == "sinusoidal" and abs(F) > 1e-9:
            # Smooth wave forcing damped at cylinder surface so boundary remains impermeable
            k = math.pi / 1.4
            damp = 1.0 - (R * R) / safe_r2
            wave = np.sin(k * (X * math.cos(angle_rad) + Y * math.sin(angle_rad)))
            u = u + 0.55 * F * U0 * damp * (-math.sin(angle_rad)) * wave
            v = v + 0.55 * F * U0 * damp * (math.cos(angle_rad)) * wave

        # Mask solid cylinder interior
        u = np.where(inside, 0.0, u)
        v = np.where(inside, 0.0, v)

        speed_sq = u * u + v * v
        kinetic_energy = 0.5 * speed_sq
        pressure = np.where(inside, P0, P0 - 0.5 * RHO * speed_sq)

        return _pack_grid_response(
            X,
            Y,
            u,
            v,
            pressure,
            kinetic_energy,
            mode="3d_cylinder",
            obstacle_radius=R,
            force_type=force_type,
            force_strength=F,
            force_angle=float(force_angle),
            valid_mask=~inside,
        )

    raise ValueError(f"Unsupported geometry: {geometry}")


def compute_blowup_flow(
    time_t: float,
    self_similar_mode: bool = False,
    base_velocity: float = 1.0,
    initial_condition_modifier: float = 0.0,
    force_type: ForceType = "none",
    force_strength: float = 0.0,
    force_angle: float = 270.0,
    aspect_ratio: float = 1.0,
    nx: Optional[int] = None,
    ny: int = DEFAULT_NY,
) -> GridResponse:
    """
    Analytical visualization of a finite-time self-similar collapsing vortex blowup
    inspired by forced Navier-Stokes blowup constructions.

    Let T = 1.0 and tau = T - t > 0.
    Self-similar spatial scale: ell(tau) = sqrt(tau).
    Velocity amplitude scaling: V(tau) ~ U0 / tau.

    - Normal Mode: Grid coordinates (x, y) remain fixed; profile is evaluated
      at similarity coordinates (xi, eta) = (x / sqrt(tau), y / sqrt(tau)), so the vortex
      core visibly contracts toward the origin while velocity/energy diverge.
    - Self-Similar Mode: Grid is directly in rescaled coordinates (X, Y) = (x/sqrt(tau), y/sqrt(tau)),
      visually freezing the spatial structure while amplitude scales as 1/tau.
    """
    T = 1.0
    tau = max(T - float(time_t), 1e-4)
    sqrt_tau = math.sqrt(tau)

    U0 = float(base_velocity)
    if force_type == "none" and abs(initial_condition_modifier) > 1e-9:
        force_type = "sinusoidal"
        force_strength = float(initial_condition_modifier)

    F = 0.0 if force_type == "none" else float(force_strength)
    angle_rad = math.radians(float(force_angle))
    fx = F * math.cos(angle_rad)
    fy = F * math.sin(angle_rad)

    ar = max(0.5, min(2.5, float(aspect_ratio)))
    x_half = DOMAIN_HALF_WIDTH * ar
    resolved_nx = nx if nx is not None else max(32, min(160, int(round(ny * ar))))

    grid_1d = np.linspace(-x_half, x_half, resolved_nx)
    grid_y = np.linspace(-DOMAIN_HALF_WIDTH, DOMAIN_HALF_WIDTH, ny)
    GX, GY = np.meshgrid(grid_1d, grid_y)

    if self_similar_mode:
        # Similarity coordinates directly on the displayed grid
        xi = GX
        eta = GY
        coord_sys: Literal["physical", "self_similar"] = "self_similar"
    else:
        # Fixed physical coordinates; vortex collapses as sqrt(tau) -> 0
        xi = GX / sqrt_tau
        eta = GY / sqrt_tau
        coord_sys = "physical"

    r = np.hypot(xi, eta)
    theta = np.arctan2(eta, xi)

    # Modified Lamb-Oseen inward-spiraling vortex profile with smooth exponential core cutoff
    r_c = 0.65
    r_norm = r / r_c
    r_norm_sq = r_norm * r_norm
    safe_r = np.where(r < 1e-9, 1e-9, r)

    # Azimuthal wave modulation for sinusoidal forcing
    wave_mod = (
        1.0 + 0.4 * F * np.cos(2.0 * (theta - angle_rad))
        if force_type == "sinusoidal"
        else 1.0
    )

    # Swirl multiplier for rotational forcing
    swirl_mult = (1.0 + 0.85 * F) if force_type == "rotational" else 1.0

    # Tangential swirl velocity (Lamb-Oseen core + Gaussian outer confinement)
    v_theta = ((1.0 - np.exp(-r_norm_sq)) / safe_r) * np.exp(-0.22 * r_norm_sq) * wave_mod * swirl_mult
    v_theta = np.where(r < 1e-9, 0.0, v_theta)

    # Inward radial collapse velocity (spiraling toward origin)
    alpha_inflow = 0.55
    v_r = -alpha_inflow * r_norm * np.exp(-0.5 * r_norm_sq) * wave_mod

    # Project polar profile to Cartesian and apply 1/tau blowup amplitude scaling
    scale = U0 / tau
    cos_t = np.cos(theta)
    sin_t = np.sin(theta)

    u = scale * (v_r * cos_t - v_theta * sin_t)
    v = scale * (v_r * sin_t + v_theta * cos_t)

    if force_type == "uniform" and abs(F) > 1e-9:
        # Directional body force sweeps/tilts the collapsing vortex
        drift_scale = 0.75 / tau
        u = u + drift_scale * fx
        v = v + drift_scale * fy

    speed_sq = u * u + v * v
    kinetic_energy = 0.5 * speed_sq
    pressure = P0 - 0.5 * RHO * speed_sq

    return _pack_grid_response(
        GX,
        GY,
        u,
        v,
        pressure,
        kinetic_energy,
        mode="blowup",
        coordinate_system=coord_sys,
        time_t=float(time_t),
        tau=tau,
        physical_scale=sqrt_tau,
        force_type=force_type,
        force_strength=F,
        force_angle=float(force_angle),
    )
