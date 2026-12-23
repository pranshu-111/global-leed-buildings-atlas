import * as THREE from 'three';

/**
 * Shared projection constants mirrored identically in GLSL shaders.
 * Sphere radius = 1.0, Flat Mercator spans X in [-MERC_HALF_W, +MERC_HALF_W]
 * and Y (before X-tilt onto XZ table) in [-MERC_HALF_H, +MERC_HALF_H].
 */
export const GLOBE_RADIUS = 1.0;
export const MERC_LON_CENTER_DEG = 10; // Slight shift puts Americas left, Europe center, Asia/Australia right cleanly
export const MERC_SCALE_X = 0.81; // Width = 2 * pi * 0.81 = 5.09 units
export const MERC_SCALE_Y = 0.81;
export const MERC_MAX_LAT_DEG = 74;
export const MERC_MIN_LAT_DEG = -58;

const DEG2RAD = Math.PI / 180;

export function wrapLonDeg(lonDeg: number, centerDeg = MERC_LON_CENTER_DEG): number {
  let d = lonDeg - centerDeg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

export function clampMercLatRad(latRad: number): number {
  const minR = MERC_MIN_LAT_DEG * DEG2RAD;
  const maxR = MERC_MAX_LAT_DEG * DEG2RAD;
  return Math.max(minR, Math.min(maxR, latRad));
}

function mercatorYNormalized(latRad: number): number {
  const clamped = clampMercLatRad(latRad);
  const raw = Math.log(Math.tan(Math.PI / 4 + clamped / 2));
  // Center vertically so equator sits nicely slightly south of visual midpoint (matches land distribution)
  return raw - 0.16;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Exact continuous Globe -> Unrolled Vertical Mercator -> Tilted Horizontal XZ Map Table.
 * Zero singularities via sinc Taylor limit as k -> 0.
 * Zero self-intersection: peels cleanly from antimeridian (+/- 180 deg).
 */
export function projectGeoToBasis(
  latDeg: number,
  lonDeg: number,
  morph: number,
  tilt: number,
  outPos: THREE.Vector3,
  outRight: THREE.Vector3,
  outNorth: THREE.Vector3,
  outUp: THREE.Vector3
): void {
  const latR = Math.max(-89.5, Math.min(89.5, latDeg)) * DEG2RAD;
  const lam = wrapLonDeg(lonDeg) * DEG2RAD;

  const m = Math.max(0, Math.min(1, morph));
  const tl = Math.max(0, Math.min(1, tilt));

  // Unroll curvature factor k: 1 (sphere) -> 0 (flat sheet)
  const k = Math.pow(1 - m, 1.15);
  const lamK = lam * k;

  // Taylor-safe sin(lam * k) / k and (cos(lam * k) - 1) / k
  const sincLam = Math.abs(lamK) < 1e-4 ? lam * (1 - (lamK * lamK) / 6) : Math.sin(lamK) / k;
  const coscLam = Math.abs(lamK) < 1e-4 ? -0.5 * lam * lamK : (Math.cos(lamK) - 1) / k;

  // Smooth radial blend from sphere radius * cos(lat) to flat Mercator X scale
  const rSphere = GLOBE_RADIUS * Math.cos(latR);
  const rTarget = Math.min(rSphere + (MERC_SCALE_X - rSphere) * smoothstep(0, 0.85, m), MERC_SCALE_X * 1.15);
  const xLocal = rTarget * sincLam;

  // Spherical Y -> Mercator Y
  const ySphere = GLOBE_RADIUS * Math.sin(latR);
  const yMerc = MERC_SCALE_Y * mercatorYNormalized(latR);
  const yLocal = ySphere + (yMerc - ySphere) * smoothstep(0.05, 1.0, m);

  // Spherical Z -> flat sheet Z = 0
  const zLocal = rTarget * coscLam + rSphere * k;

  // Exact tangent basis (east, north, outward normal) before X-tilt
  const phiK = latR * k;
  const sinPhi = Math.sin(phiK);
  const cosPhi = Math.cos(phiK);
  const sinLam = Math.sin(lamK);
  const cosLam = Math.cos(lamK);

  // Outward normal
  let ux = cosPhi * sinLam;
  let uy = sinPhi;
  let uz = cosPhi * cosLam;

  // East tangent (d/dlam)
  let rx = cosLam;
  let ry = 0;
  let rz = -sinLam;

  // North tangent = up x east
  let nx = uy * rz - uz * ry;
  let ny = uz * rx - ux * rz;
  let nz = ux * ry - uy * rx;

  // Global tilt around X axis by -90 deg * tl: maps local +Y (North) -> -Z, local +Z (Normal) -> +Y (Up!)
  const ang = -tl * (Math.PI / 2);
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);

  const rotX = (vx: number, vy: number, vz: number, target: THREE.Vector3) => {
    target.set(vx, vy * ca - vz * sa, vy * sa + vz * ca);
  };

  rotX(xLocal, yLocal, zLocal, outPos);
  rotX(rx, ry, rz, outRight);
  rotX(nx, ny, nz, outNorth);
  rotX(ux, uy, uz, outUp);

  outRight.normalize();
  outNorth.normalize();
  outUp.normalize();
}

export function getMercatorFrameBounds(): { halfW: number; minZ: number; maxZ: number } {
  const halfW = Math.PI * MERC_SCALE_X;
  const yNorth = MERC_SCALE_Y * mercatorYNormalized(MERC_MAX_LAT_DEG * DEG2RAD);
  const ySouth = MERC_SCALE_Y * mercatorYNormalized(MERC_MIN_LAT_DEG * DEG2RAD);
  // After rotateX(-90°): world Z = -yLocal
  return {
    halfW,
    minZ: -yNorth,
    maxZ: -ySouth,
  };
}

/**
 * Calibrated visual bar height mapping so US is clearly tallest,
 * China #2, India #3, Canada #4, Korea #5, while secondary markets
 * remain crisp, readable architectural columns on screen.
 */
export function computeBarHeight(
  value: number,
  maxReference: number,
  maxWorldHeight: number,
  tierIsFiltered: boolean
): number {
  if (value <= 0 || maxReference <= 0) return 0.008;
  const ratio = Math.min(1.0, value / maxReference);
  const exponent = tierIsFiltered ? 0.56 : 0.60;
  return 0.032 + Math.pow(ratio, exponent) * maxWorldHeight;
}

/**
 * Shared GLSL snippet matching projectGeoToBasis exactly.
 */
export const PROJECT_GEO_GLSL = /* glsl */ `
const float GLOBE_R = ${GLOBE_RADIUS.toFixed(4)};
const float MERC_CX = ${MERC_SCALE_X.toFixed(4)};
const float MERC_CY = ${MERC_SCALE_Y.toFixed(4)};
const float MERC_MIN_LAT = ${(MERC_MIN_LAT_DEG * DEG2RAD).toFixed(6)};
const float MERC_MAX_LAT = ${(MERC_MAX_LAT_DEG * DEG2RAD).toFixed(6)};

float mercYNorm(float latR) {
  float c = clamp(latR, MERC_MIN_LAT, MERC_MAX_LAT);
  return log(tan(0.78539816 + c * 0.5)) - 0.16;
}

void projectGeoVertex(
  float latR,
  float lam,
  float morph,
  float tilt,
  out vec3 outPos,
  out vec3 outNorm
) {
  float m = clamp(morph, 0.0, 1.0);
  float tl = clamp(tilt, 0.0, 1.0);
  float k = pow(max(1.0 - m, 0.0), 1.15);
  float lamK = lam * k;

  float sincLam = abs(lamK) < 0.0001
    ? lam * (1.0 - (lamK * lamK) / 6.0)
    : sin(lamK) / k;
  float coscLam = abs(lamK) < 0.0001
    ? -0.5 * lam * lamK
    : (cos(lamK) - 1.0) / k;

  float rSphere = GLOBE_R * cos(latR);
  float rTarget = min(rSphere + (MERC_CX - rSphere) * smoothstep(0.0, 0.85, m), MERC_CX * 1.15);

  float xLocal = rTarget * sincLam;
  float ySphere = GLOBE_R * sin(latR);
  float yMerc = MERC_CY * mercYNorm(latR);
  float yLocal = mix(ySphere, yMerc, smoothstep(0.05, 1.0, m));
  float zLocal = rTarget * coscLam + rSphere * k;

  float phiK = latR * k;
  vec3 nLocal = normalize(vec3(cos(phiK) * sin(lamK), sin(phiK), cos(phiK) * cos(lamK)));

  float ang = -tl * 1.57079633;
  float ca = cos(ang);
  float sa = sin(ang);

  outPos = vec3(xLocal, yLocal * ca - zLocal * sa, yLocal * sa + zLocal * ca);
  outNorm = normalize(vec3(nLocal.x, nLocal.y * ca - nLocal.z * sa, nLocal.y * sa + nLocal.z * ca));
}
`;
