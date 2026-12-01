from __future__ import annotations

from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from models import GridResponse
from physics import DEFAULT_NY, ForceType, compute_analytical_flow, compute_blowup_flow

app = FastAPI(
    title="FlowViz CFD API",
    description="Lightweight analytical CFD and finite-time self-similar blowup visualizer backend.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/flow/analytical", response_model=GridResponse)
def get_analytical_flow(
    geometry: Literal["2d_plates", "3d_cylinder"] = Query(
        default="2d_plates",
        description="Flow geometry: '2d_plates' or '3d_cylinder'.",
    ),
    base_velocity: float = Query(
        default=1.0,
        ge=0.05,
        le=10.0,
        description="Characteristic base flow velocity U0.",
    ),
    initial_condition_modifier: float = Query(
        default=0.0,
        ge=-2.0,
        le=2.0,
        description="Initial condition perturbation strength (0.0 = smooth rest).",
    ),
    plate_distance: float = Query(
        default=4.0,
        ge=0.6,
        le=4.0,
        description="Distance between parallel plates (2H) for '2d_plates'.",
    ),
    cylinder_radius: float = Query(
        default=0.65,
        ge=0.2,
        le=1.4,
        description="Cylinder radius (R) for '3d_cylinder'.",
    ),
    force_type: ForceType = Query(
        default="none",
        description="External force profile: 'none', 'uniform', 'sinusoidal', or 'rotational'.",
    ),
    force_strength: float = Query(
        default=0.0,
        ge=0.0,
        le=3.0,
        description="External force amplitude.",
    ),
    force_angle: float = Query(
        default=270.0,
        ge=0.0,
        le=360.0,
        description="External force direction in degrees (0=Right, 90=Up, 180=Left, 270=Down/Gravity).",
    ),
    aspect_ratio: float = Query(
        default=1.0,
        ge=0.5,
        le=2.5,
        description="Viewport width/height aspect ratio so circles stay geometrically round.",
    ),
    nx: Optional[int] = Query(default=None, ge=16, le=192),
    ny: int = Query(default=DEFAULT_NY, ge=16, le=128),
) -> GridResponse:
    """Compute exact analytical 2D flow field from algebraic stream functions."""
    try:
        return compute_analytical_flow(
            geometry=geometry,
            base_velocity=base_velocity,
            initial_condition_modifier=initial_condition_modifier,
            plate_distance=plate_distance,
            cylinder_radius=cylinder_radius,
            force_type=force_type,
            force_strength=force_strength,
            force_angle=force_angle,
            aspect_ratio=aspect_ratio,
            nx=nx,
            ny=ny,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/flow/blowup", response_model=GridResponse)
def get_blowup_flow(
    time_t: float = Query(
        default=0.0,
        ge=0.0,
        lt=1.0,
        description="Time t in [0.0, 1.0), approaching blowup singularity T = 1.0.",
    ),
    self_similar_mode: bool = Query(
        default=False,
        description="When true, evaluates grid in dynamically rescaled similarity coordinates (X, Y) = (x/sqrt(tau), y/sqrt(tau)).",
    ),
    base_velocity: float = Query(
        default=1.0,
        ge=0.05,
        le=10.0,
        description="Characteristic vortex strength multiplier.",
    ),
    initial_condition_modifier: float = Query(
        default=0.0,
        ge=-2.0,
        le=2.0,
        description="Optional azimuthal perturbation strength.",
    ),
    force_type: ForceType = Query(
        default="none",
        description="External force profile: 'none', 'uniform', 'sinusoidal', or 'rotational'.",
    ),
    force_strength: float = Query(
        default=0.0,
        ge=0.0,
        le=3.0,
        description="External force amplitude.",
    ),
    force_angle: float = Query(
        default=270.0,
        ge=0.0,
        le=360.0,
        description="External force direction in degrees.",
    ),
    aspect_ratio: float = Query(
        default=1.0,
        ge=0.5,
        le=2.5,
        description="Viewport width/height aspect ratio so vortex stays circular.",
    ),
    nx: Optional[int] = Query(default=None, ge=16, le=192),
    ny: int = Query(default=DEFAULT_NY, ge=16, le=128),
) -> GridResponse:
    """Compute finite-time self-similar collapsing vortex blowup field."""
    return compute_blowup_flow(
        time_t=time_t,
        self_similar_mode=self_similar_mode,
        base_velocity=base_velocity,
        initial_condition_modifier=initial_condition_modifier,
        force_type=force_type,
        force_strength=force_strength,
        force_angle=force_angle,
        aspect_ratio=aspect_ratio,
        nx=nx,
        ny=ny,
    )
