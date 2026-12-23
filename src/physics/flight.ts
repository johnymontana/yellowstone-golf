/** Aerodynamics of a golf ball (docs/research/golf-physics.md, sections 2 and 3). SI units. */
import type { Air, V3 } from './types.ts';

export const MASS = 0.04593;
export const RADIUS = 0.02135;
export const G = 9.80665;
/** acceleration = KF * rho * v^2 * coefficient */
export const KF = (0.5 * Math.PI * RADIUS * RADIUS) / MASS;
const SPIN_DECAY = 2.0e-5;

/** Air at an elevation in metres and a temperature in Celsius. 35% humidity: Yellowstone in summer. */
export function airFor(elevM: number, tempC: number, humidity = 0.35): Air {
  const p = 101325 * Math.pow(1 - 2.25577e-5 * elevM, 5.25588);
  const T = tempC + 273.15;
  const e = humidity * 611.2 * Math.exp((17.67 * tempC) / (tempC + 243.5));
  return {
    rho: (p - e) / (287.058 * T) + e / (461.495 * T),
    mu: (1.458e-6 * Math.pow(T, 1.5)) / (T + 110.4),
    ball: 1 + 0.0004 * (tempC * 1.8 + 32 - 70),
  };
}

/** A ball in motion: centre, velocity, spin vector (rad/s). */
export class Ball {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  wx = 0;
  wy = 0;
  wz = 0;
}

// Numbers passed to a function that is not inlined are put on the heap, so the inner loop hands them over in arrays.
/** Velocity against the air, and the spin rate. */
const U = new Float64Array(4);
/** Acceleration. */
const A = new Float64Array(3);
export const CALM = new Float64Array(3);

/** Acceleration of a ball that moves through the air as U says, written to A. */
function accelerate(b: Ball, air: Air): void {
  const ux = U[0]!;
  const uy = U[1]!;
  const uz = U[2]!;
  const om = U[3]!;
  const s = Math.max(Math.sqrt(ux * ux + uy * uy + uz * uz), 0.1);
  const re = (air.rho * s * 2 * RADIUS) / air.mu;
  const spin = (om * RADIUS) / s;
  const c = spin < 0.05 ? 0.05 : spin > 0.9 ? 0.9 : spin;
  const cd =
    0.1231 + 0.2414 / (1 + Math.exp((re / 1e5 - 0.6678) / 0.05)) + 0.2085 * (1 - Math.exp(-7.7569 * c));
  const cl = (0.3951 * (1 - Math.exp(-c / 0.1683)) - 0.0664 * c) * (spin < 0.05 ? spin / 0.05 : 1);
  const k = KF * air.rho * s;
  const l = om > 1 ? cl / om : 0;
  A[0] = k * (l * (b.wy * uz - b.wz * uy) - cd * ux);
  A[1] = k * (l * (b.wz * ux - b.wx * uz) - cd * uy) - G;
  A[2] = k * (l * (b.wx * uy - b.wy * ux) - cd * uz);
}

/**
 * One Runge-Kutta step of free flight in a wind (x, y, z). Wind and spin are held over the step: at 1/120 s
 * neither changes enough to matter.
 */
export function fly(b: Ball, dt: number, air: Air, wind: Float64Array): void {
  U[3] = Math.sqrt(b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);
  const h = dt / 2;
  const ux = b.vx - wind[0]!;
  const uy = b.vy - wind[1]!;
  const uz = b.vz - wind[2]!;
  U[0] = ux;
  U[1] = uy;
  U[2] = uz;
  accelerate(b, air);
  const ax = A[0]!;
  const ay = A[1]!;
  const az = A[2]!;
  U[0] = ux + h * ax;
  U[1] = uy + h * ay;
  U[2] = uz + h * az;
  accelerate(b, air);
  const bx = A[0]!;
  const by = A[1]!;
  const bz = A[2]!;
  U[0] = ux + h * bx;
  U[1] = uy + h * by;
  U[2] = uz + h * bz;
  accelerate(b, air);
  const cx = A[0]!;
  const cy = A[1]!;
  const cz = A[2]!;
  U[0] = ux + dt * cx;
  U[1] = uy + dt * cy;
  U[2] = uz + dt * cz;
  accelerate(b, air);
  const q = (dt * dt) / 6;
  b.x += dt * b.vx + q * (ax + bx + cx);
  b.y += dt * b.vy + q * (ay + by + cy);
  b.z += dt * b.vz + q * (az + bz + cz);
  b.vx += (dt / 6) * (ax + 2 * (bx + cx) + A[0]!);
  b.vy += (dt / 6) * (ay + 2 * (by + cy) + A[1]!);
  b.vz += (dt / 6) * (az + 2 * (bz + cz) + A[2]!);
  const d = 1 - ((SPIN_DECAY * Math.sqrt(ux * ux + uy * uy + uz * uz)) / RADIUS) * dt;
  b.wx *= d;
  b.wy *= d;
  b.wz *= d;
}

const RAD = Math.PI / 180;

/** Put a ball at `p` with the launch's velocity and spin. */
export function strike(
  b: Ball,
  p: V3,
  speed: number,
  launchDeg: number,
  azDeg: number,
  spinRpm: number,
  axisDeg: number,
): void {
  const a = azDeg * RAD;
  const l = launchDeg * RAD;
  const t = axisDeg * RAD;
  const om = (spinRpm * Math.PI) / 30;
  // Heading (sin a, -cos a) in x, z; its right-hand side is (cos a, sin a).
  b.x = p[0];
  b.y = p[1];
  b.z = p[2];
  b.vx = speed * Math.cos(l) * Math.sin(a);
  b.vy = speed * Math.sin(l);
  b.vz = -speed * Math.cos(l) * Math.cos(a);
  b.wx = om * Math.cos(t) * Math.cos(a);
  b.wy = -om * Math.sin(t);
  b.wz = om * Math.cos(t) * Math.sin(a);
}
