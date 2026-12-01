# FlowViz — Analytical CFD & Finite-Time Blowup Visualizer

A lightweight full-stack computational fluid dynamics (CFD) visualizer built with **FastAPI + NumPy + Pydantic** on the backend and **React + TypeScript + HTML5 Canvas** on the frontend.

## Features

- **Analytical Flows (`/api/flow/analytical`)**
  - **2D Parallel Plates**: Exact divergence-free Poiseuille shear channel flow with optional sinusoidal Kelvin-Helmholtz-style perturbation (`initial_condition_modifier`).
  - **3D Cylinder Cross-Section**: Mid-plane slice of ideal potential flow (uniform stream + doublet + optional Magnus circulation perturbation).
  - Computes velocity $(u, v) = (\partial\psi/\partial y, -\partial\psi/\partial x)$, kinetic energy $E_k = \frac{1}{2}(u^2 + v^2)$, and relative Bernoulli pressure $P = P_0 - \frac{1}{2}\rho(u^2 + v^2)$.
- **Finite-Time Self-Similar Blowup (`/api/flow/blowup`)**
  - Models a collapsing inward-spiraling modified Lamb-Oseen vortex as $t \to T = 1.0$ ($\tau = T - t$).
  - **Normal Mode**: Fixed physical $(x, y)$ grid where the vortex core contracts at rate $\sqrt{\tau}$ while velocity diverges as $1/\tau$.
  - **Self-Similar View Mode**: Dynamically rescales the grid to $(X, Y) = (x/\sqrt{\tau}, y/\sqrt{\tau})$, freezing the spatial vortex geometry while velocity/energy diverge.
- **Interactive HTML5 Canvas Pipeline**
  - Linear scalar heatmap normalization (`Velocity Magnitude`, `Pressure`, `Kinetic Energy`) with a Blue → Green → Red gradient.
  - Real-time 60fps **RK2 (Midpoint)** particle tracer with bilinear velocity interpolation and smooth color-mapped streamlines.
  - Live telemetry overlay displaying peak scalar values, current $t$, distance to singularity $(T - t)$, and active coordinate frame.

## Quick Start

### 1. Start the FastAPI Backend

```bash
cd backend
.venv/bin/uvicorn main:app --reload --port 8000
```

(Or install dependencies into your own environment via `pip install -r backend/requirements.txt`.)

### 2. Start the React Frontend

```bash
cd frontend
npm run dev
```

Open http://localhost:5173 in your browser. Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000`.
