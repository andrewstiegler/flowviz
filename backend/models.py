from __future__ import annotations

from typing import List, Literal, Optional, Tuple
from pydantic import BaseModel, Field


class PointPayload(BaseModel):
    """Single grid node payload containing coordinates and computed fluid quantities."""

    x: float
    y: float
    velocity: Tuple[float, float] = Field(
        ..., description="2D velocity vector (u, v)"
    )
    pressure: float
    kinetic_energy: float


class ScalarBounds(BaseModel):
    """Min/max bounds for a scalar field used for linear color normalization."""

    min: float
    max: float


class GridMetadata(BaseModel):
    """Metadata describing grid dimensions, domain extent, scalar bounds, and mode info."""

    nx: int
    ny: int
    x_min: float
    x_max: float
    y_min: float
    y_max: float
    velocity_magnitude: ScalarBounds
    pressure: ScalarBounds
    kinetic_energy: ScalarBounds
    mode: str
    coordinate_system: Literal["physical", "self_similar"] = "physical"
    time_t: Optional[float] = None
    tau: Optional[float] = None
    physical_scale: float = 1.0
    obstacle_radius: Optional[float] = None
    plate_half_gap: Optional[float] = None
    force_type: Literal["none", "uniform", "sinusoidal", "rotational"] = "none"
    force_strength: float = 0.0
    force_angle: float = 0.0


class GridResponse(BaseModel):
    """Complete 2D grid response with row-major flat list of Point payloads."""

    metadata: GridMetadata
    points: List[PointPayload]
