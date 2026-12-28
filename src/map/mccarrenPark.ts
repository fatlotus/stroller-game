import * as THREE from 'three';
import { lngLatToLocal, localToLngLat } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

export interface McCarrenSubZone {
  object: THREE.Object3D;
  bounds: THREE.Box3;
  kind: 'track' | 'lawn' | 'crowd';
}

export interface McCarrenParkHandle {
  group: THREE.Group;
  subZones: McCarrenSubZone[];
  animate: (dt: number, time: number, playerX: number, playerZ: number, cameraMode: string) => void;
  dispose: () => void;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
}

interface Pt2 {
  u: number;
  v: number;
}

// ---------------------------------------------------------------------------
// Surveyed Geographic Coordinates & Regulation 400m Track Geometry
// ---------------------------------------------------------------------------
// Bounded by Lorimer St (E), Bayard St (S), Union Ave (W), Driggs Ave (NW).
const TRACK_CENTER: readonly [number, number] = [-73.951356, 40.720045];

// Street grid basis aligned with Lorimer St & Union Ave (~7.16° W of N).
// Right-handed in Three.js XZ (+X = East, +Z = South): ux*vz - uz*vx = +1.
const PARK_UX = 0.9922; // East-by-North (Union Ave -> Lorimer St)
const PARK_UZ = -0.1246;
const PARK_VX = 0.1246; // South-by-East (Driggs Ave -> Bayard St)
const PARK_VZ = 0.9922;

// Regulation 400m 8-lane stadium oval (lane 1 centerline ≈ 401.97m)
const STRAIGHT_HALF = 42.2;
const STRAIGHT_LEN = STRAIGHT_HALF * 2;
const INNER_R = 36.5;
const LANE_WIDTH = 1.22;
const LANE_COUNT = 8;
const TRACK_WIDTH = LANE_WIDTH * LANE_COUNT; // 9.76m
const OUTER_R = INNER_R + TRACK_WIDTH; // 46.26m
const APRON_R = OUTER_R + 3.6; // 49.86m
const FENCE_R = APRON_R + 0.35; // 50.21m
const SEGS_PER_SEMI = 32;

// Farmers market anchor along Union Ave & Driggs Ave (wb-mccarren-mkt)
const MARKET_ORIGIN: readonly [number, number] = [-73.95248, 40.72038];

// Turf-edge stretching / yoga mats (reused by static mesh + seated yogis)
const YOGA_MAT_SPOTS: ReadonlyArray<readonly [number, number, string, string]> = [
  [-31.2, 22.0, '#7c62b5', '#2a333c'],
  [-31.2, 24.1, '#4fa69d', '#b85042'],
  [-31.2, 26.2, '#e08b55', '#3d5875'],
  [-29.0, 32.0, '#5c93c4', '#4a4e54'],
];

const _tmpColor = new THREE.Color();

function hexRgb(hex: string, shade = 1.0): [number, number, number] {
  _tmpColor.set(hex);
  return [_tmpColor.r * shade, _tmpColor.g * shade, _tmpColor.b * shade];
}

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], col: [] };
}

function uvToLocal(
  originX: number,
  originZ: number,
  u: number,
  v: number,
): { x: number; z: number } {
  return {
    x: originX + PARK_UX * u + PARK_VX * v,
    z: originZ + PARK_UZ * u + PARK_VZ * v,
  };
}

function localToUv(
  originX: number,
  originZ: number,
  x: number,
  z: number,
): Pt2 {
  const dx = x - originX;
  const dz = z - originZ;
  return {
    u: dx * PARK_UX + dz * PARK_UZ,
    v: dx * PARK_VX + dz * PARK_VZ,
  };
}

function uvToLngLat(
  originX: number,
  originZ: number,
  u: number,
  v: number,
): { lng: number; lat: number } {
  const p = uvToLocal(originX, originZ, u, v);
  return localToLngLat(p.x, p.z);
}

/**
 * Signed distance from (u, v) to the stadium centerline segment (u=0, v in [-STRAIGHT_HALF, +STRAIGHT_HALF]).
 */
function distToStadiumSpine(u: number, v: number): number {
  const clampedV = Math.max(-STRAIGHT_HALF, Math.min(STRAIGHT_HALF, v));
  return Math.hypot(u, v - clampedV);
}

/**
 * Returns true if (lng, lat) lies inside McCarren Park's running track, apron,
 * bleachers, calisthenics pad, Farmers Market strip, or picnic lawns where
 * random grove trees must NOT spawn.
 */
export function isMcCarrenParkClearZone(lng: number, lat: number): boolean {
  if (lat < 40.7186 || lat > 40.7222 || lng < -73.9536 || lng > -73.9498) {
    return false;
  }
  const c = lngLatToLocal(TRACK_CENTER[0], TRACK_CENTER[1]);
  const pt = lngLatToLocal(lng, lat);
  const { u, v } = localToUv(c.x, c.z, pt.x, pt.z);

  // Track + promenade apron + 6m framing buffer
  if (distToStadiumSpine(u, v) <= APRON_R + 6.5) return true;

  // East bleachers + calisthenics pad + east approach along Lorimer St
  if (u >= OUTER_R + 1 && u <= OUTER_R + 20 && v >= -64 && v <= 42) return true;

  // West sunny picnic lawn strip between track and Union Ave (plus NW & SW grass lawns)
  if (u >= -82 && u <= -44 && v >= -28 && v <= 36) return true;
  if (u >= -72 && u <= -38 && ((v >= -52 && v <= -26) || (v >= 48 && v <= 76))) return true;

  // Union Ave & Driggs Ave Farmers Market strip
  if (u >= -108 && u <= -52 && v >= -56 && v <= 16) return true;

  // Diagonal NW corner approach paths toward Driggs & Lorimer
  if (u >= -26 && u <= 30 && v >= -106 && v <= -70) return true;

  return false;
}

/**
 * Returns the active HUD sub-zone label when the player is inside McCarren Park.
 */
export function getMcCarrenSubZone(lng: number, lat: number): string | null {
  if (lat < 40.7187 || lat > 40.7234 || lng < -73.9550 || lng > -73.9493) {
    return null;
  }
  const c = lngLatToLocal(TRACK_CENTER[0], TRACK_CENTER[1]);
  const pt = lngLatToLocal(lng, lat);
  const { u, v } = localToUv(c.x, c.z, pt.x, pt.z);
  const dSpine = distToStadiumSpine(u, v);

  if (dSpine <= INNER_R) return 'McCarren Turf Field';
  if (dSpine <= APRON_R + 7.5) return 'McCarren Track';

  // Farmers market strip near Union Ave & Driggs Ave
  const dm = Math.hypot(lng - MARKET_ORIGIN[0], (lat - MARKET_ORIGIN[1]) * 1.32);
  if (dm < 0.00055) return 'McCarren Greenmarket';

  if (lat >= 40.7189 && lat <= 40.7232 && lng >= -73.9548 && lng <= -73.9495) {
    return 'McCarren Park';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Geometry Accumulator Helpers (auto-CCW winding protection)
// ---------------------------------------------------------------------------

function pushTri(
  acc: GeomAccum,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const crossX = uy * vz - uz * vy;
  const crossY = uz * vx - ux * vz;
  const crossZ = ux * vy - uy * vx;
  if (crossX * nx + crossY * ny + crossZ * nz < 0) {
    acc.pos.push(ax, ay, az, cx, cy, cz, bx, by, bz);
  } else {
    acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  }
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b);
}

function pushQuad(
  acc: GeomAccum,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  nx: number, ny: number, nz: number,
  r: number, g: number, bl: number,
): void {
  pushTri(acc, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], nx, ny, nz, r, g, bl);
  pushTri(acc, a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, r, g, bl);
}

function pushBox(
  acc: GeomAccum,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
  ux: number, uz: number,
  vx: number, vz: number,
  hex: string,
  topShade = 1.07,
  includeBottom = false,
): void {
  const [r, g, b] = hexRgb(hex, 1.0);
  const [rt, gt, bt] = hexRgb(hex, topShade);
  const [rs, gs, bs] = hexRgb(hex, 0.90);

  const pt = (su: number, sy: number, sv: number): [number, number, number] => [
    cx + ux * su + vx * sv,
    cy + sy,
    cz + uz * su + vz * sv,
  ];

  const p000 = pt(-hx, -hy, -hz);
  const p100 = pt(hx, -hy, -hz);
  const p101 = pt(hx, -hy, hz);
  const p001 = pt(-hx, -hy, hz);
  const p010 = pt(-hx, hy, -hz);
  const p110 = pt(hx, hy, -hz);
  const p111 = pt(hx, hy, hz);
  const p011 = pt(-hx, hy, hz);

  pushQuad(acc, p010, p011, p111, p110, 0, 1, 0, rt, gt, bt);
  pushQuad(acc, p001, p101, p111, p011, vx, 0, vz, r, g, b);
  pushQuad(acc, p100, p000, p010, p110, -vx, 0, -vz, r, g, b);
  pushQuad(acc, p101, p100, p110, p111, ux, 0, uz, rs, gs, bs);
  pushQuad(acc, p000, p001, p011, p010, -ux, 0, -uz, rs, gs, bs);
  if (includeBottom) {
    const [rb, gb, bb] = hexRgb(hex, 0.72);
    pushQuad(acc, p000, p100, p101, p001, 0, -1, 0, rb, gb, bb);
  }
}

function pushCylinder(
  acc: GeomAccum,
  cx: number, y0: number, cz: number,
  rBot: number, rTop: number, height: number,
  segs: number,
  hex: string,
  capTop = true,
): void {
  const [rt, gt, bt] = hexRgb(hex, 1.08);
  const [r, g, b] = hexRgb(hex, 1.0);
  const y1 = y0 + height;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const am = (a0 + a1) * 0.5;
    const p00: [number, number, number] = [cx + c0 * rBot, y0, cz + s0 * rBot];
    const p10: [number, number, number] = [cx + c1 * rBot, y0, cz + s1 * rBot];
    const p11: [number, number, number] = [cx + c1 * rTop, y1, cz + s1 * rTop];
    const p01: [number, number, number] = [cx + c0 * rTop, y1, cz + s0 * rTop];
    pushQuad(acc, p00, p10, p11, p01, Math.cos(am), 0.08, Math.sin(am), r, g, b);
    if (capTop && rTop > 0.008) {
      pushTri(acc, cx, y1, cz, p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], 0, 1, 0, rt, gt, bt);
    }
  }
}

function pushPyramidRoof(
  acc: GeomAccum,
  cx: number, y0: number, cz: number,
  hu: number, hv: number, height: number,
  hex: string,
): void {
  const pt = (su: number, sy: number, sv: number): [number, number, number] => [
    cx + PARK_UX * su + PARK_VX * sv,
    y0 + sy,
    cz + PARK_UZ * su + PARK_VZ * sv,
  ];
  const p0 = pt(-hu, 0, -hv);
  const p1 = pt(hu, 0, -hv);
  const p2 = pt(hu, 0, hv);
  const p3 = pt(-hu, 0, hv);
  const apex = pt(0, height, 0);
  const [r1, g1, b1] = hexRgb(hex, 1.04);
  const [r2, g2, b2] = hexRgb(hex, 0.90);
  const [r3, g3, b3] = hexRgb(hex, 0.97);
  const [r4, g4, b4] = hexRgb(hex, 0.86);
  pushTri(acc, p0[0], p0[1], p0[2], p3[0], p3[1], p3[2], apex[0], apex[1], apex[2], -PARK_UX, 0.65, -PARK_UZ, r4, g4, b4);
  pushTri(acc, p3[0], p3[1], p3[2], p2[0], p2[1], p2[2], apex[0], apex[1], apex[2], PARK_VX, 0.65, PARK_VZ, r1, g1, b1);
  pushTri(acc, p2[0], p2[1], p2[2], p1[0], p1[1], p1[2], apex[0], apex[1], apex[2], PARK_UX, 0.65, PARK_UZ, r3, g3, b3);
  pushTri(acc, p1[0], p1[1], p1[2], p0[0], p0[1], p0[2], apex[0], apex[1], apex[2], -PARK_VX, 0.65, -PARK_VZ, r2, g2, b2);
}

function accumToGeometry(acc: GeomAccum): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function accumToMesh(acc: GeomAccum, mat: THREE.Material, name: string): THREE.Mesh | null {
  if (acc.pos.length === 0) return null;
  const geo = accumToGeometry(acc);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

function pushLocalBox(
  acc: GeomAccum,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
  hex: string,
  topShade = 1.07,
): void {
  pushBox(acc, cx, cy, cz, hx, hy, hz, 1, 0, 0, 1, hex, topShade, true);
}

// ---------------------------------------------------------------------------
// Analytical Stadium Curve Sampling (Counter-Clockwise)
// ---------------------------------------------------------------------------

function buildStadiumPoints(radius: number, segsPerSemi = SEGS_PER_SEMI): Pt2[] {
  const pts: Pt2[] = [];
  const straightSegs = 6;
  // 1. East straightaway: v from +STRAIGHT_HALF -> -STRAIGHT_HALF
  for (let i = 0; i < straightSegs; i++) {
    const t = i / straightSegs;
    pts.push({ u: radius, v: STRAIGHT_HALF - STRAIGHT_LEN * t });
  }
  // 2. North semicircle: theta 0 -> PI
  for (let i = 0; i < segsPerSemi; i++) {
    const theta = (i / segsPerSemi) * Math.PI;
    pts.push({
      u: Math.cos(theta) * radius,
      v: -STRAIGHT_HALF - Math.sin(theta) * radius,
    });
  }
  // 3. West straightaway: v from -STRAIGHT_HALF -> +STRAIGHT_HALF
  for (let i = 0; i < straightSegs; i++) {
    const t = i / straightSegs;
    pts.push({ u: -radius, v: -STRAIGHT_HALF + STRAIGHT_LEN * t });
  }
  // 4. South semicircle: theta 0 -> PI
  for (let i = 0; i < segsPerSemi; i++) {
    const theta = (i / segsPerSemi) * Math.PI;
    pts.push({
      u: -Math.cos(theta) * radius,
      v: STRAIGHT_HALF + Math.sin(theta) * radius,
    });
  }
  return pts;
}

function stadiumPerimeter(radius: number): number {
  return 2 * STRAIGHT_LEN + 2 * Math.PI * radius;
}

/**
 * Samples position and CCW tangent heading on the McCarren Track oval.
 * Returns heading in radians such that local +Z points along travel direction: Math.atan2(tx, tz).
 */
function sampleTrackOval(
  originX: number,
  originZ: number,
  radius: number,
  dist: number,
  baseY: number,
  outPos: THREE.Vector3,
): number {
  const arcLen = Math.PI * radius;
  const total = 2 * STRAIGHT_LEN + 2 * arcLen;
  const d = ((dist % total) + total) % total;

  let u = 0;
  let v = 0;
  let tu = 0;
  let tv = 0;

  if (d < STRAIGHT_LEN) {
    // 1. East straightaway heading NNW (-v)
    u = radius;
    v = STRAIGHT_HALF - d;
    tu = 0;
    tv = -1;
  } else if (d < STRAIGHT_LEN + arcLen) {
    // 2. North semicircle CCW
    const theta = (d - STRAIGHT_LEN) / radius;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    u = radius * ct;
    v = -STRAIGHT_HALF - radius * st;
    tu = -st;
    tv = -ct;
  } else if (d < 2 * STRAIGHT_LEN + arcLen) {
    // 3. West straightaway heading SSE (+v)
    u = -radius;
    v = -STRAIGHT_HALF + (d - STRAIGHT_LEN - arcLen);
    tu = 0;
    tv = 1;
  } else {
    // 4. South semicircle CCW
    const theta = (d - 2 * STRAIGHT_LEN - arcLen) / radius;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    u = -radius * ct;
    v = STRAIGHT_HALF + radius * st;
    tu = st;
    tv = ct;
  }

  outPos.set(
    originX + PARK_UX * u + PARK_VX * v,
    baseY,
    originZ + PARK_UZ * u + PARK_VZ * v,
  );
  const tx = PARK_UX * tu + PARK_VX * tv;
  const tz = PARK_UZ * tu + PARK_VZ * tv;
  return Math.atan2(tx, tz);
}

function pushStadiumStrip(
  acc: GeomAccum,
  originX: number,
  originZ: number,
  rInner: number,
  rOuter: number,
  y: number,
  hex: string,
  segsPerSemi = SEGS_PER_SEMI,
): void {
  const inner = buildStadiumPoints(rInner, segsPerSemi);
  const outer = buildStadiumPoints(rOuter, segsPerSemi);
  const [r, g, b] = hexRgb(hex, 1.0);
  const n = inner.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const pi0 = uvToLocal(originX, originZ, inner[i].u, inner[i].v);
    const pi1 = uvToLocal(originX, originZ, inner[j].u, inner[j].v);
    const po1 = uvToLocal(originX, originZ, outer[j].u, outer[j].v);
    const po0 = uvToLocal(originX, originZ, outer[i].u, outer[i].v);
    pushQuad(
      acc,
      [pi0.x, y, pi0.z],
      [po0.x, y, po0.z],
      [po1.x, y, po1.z],
      [pi1.x, y, pi1.z],
      0, 1, 0,
      r, g, b,
    );
  }
}

function pushStadiumRingWall(
  acc: GeomAccum,
  originX: number,
  originZ: number,
  radius: number,
  yBot: number,
  yTop: number,
  hex: string,
  segsPerSemi = SEGS_PER_SEMI,
): void {
  const pts = buildStadiumPoints(radius, segsPerSemi);
  const [r, g, b] = hexRgb(hex, 0.90);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = uvToLocal(originX, originZ, pts[i].u, pts[i].v);
    const c = uvToLocal(originX, originZ, pts[j].u, pts[j].v);
    const dx = c.x - a.x;
    const dz = c.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    // Outward horizontal normal (pts wind CCW in (u, v) when seen from +Y with +v south)
    const nx = -dz / len;
    const nz = dx / len;
    pushQuad(
      acc,
      [a.x, yBot, a.z],
      [c.x, yBot, c.z],
      [c.x, yTop, c.z],
      [a.x, yTop, a.z],
      nx, 0, nz,
      r, g, b,
    );
  }
}

// ---------------------------------------------------------------------------
// 1. Running Track & Synthetic Turf Soccer Infield
// ---------------------------------------------------------------------------

function buildTrackAndInfield(
  matteAcc: GeomAccum,
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  originX: number,
  originZ: number,
  trackBaseY: number,
  trackSurfaceY: number,
): void {
  const uvBox = (
    acc: GeomAccum,
    u: number,
    y: number,
    v: number,
    hu: number,
    hy: number,
    hv: number,
    hex: string,
  ) => {
    const p = uvToLocal(originX, originZ, u, v);
    pushBox(acc, p.x, y, p.z, hu, hy, hv, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, hex);
  };

  // A. Concrete outer promenade apron ring + grounded foundation skirt down into DEM
  pushStadiumStrip(stoneAcc, originX, originZ, OUTER_R, APRON_R, trackSurfaceY - 0.02, '#c8c2b6');
  pushStadiumRingWall(stoneAcc, originX, originZ, APRON_R, trackBaseY - 1.25, trackSurfaceY - 0.02, '#9e978a');

  // B. 8 Terracotta-red synthetic rubber running track lanes (alternating subtle tones)
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    const r0 = INNER_R + lane * LANE_WIDTH;
    const r1 = r0 + LANE_WIDTH;
    const col = lane % 2 === 0 ? '#b84a39' : '#c25542';
    pushStadiumStrip(matteAcc, originX, originZ, r0, r1, trackSurfaceY, col);
  }

  // C. 9 Crisp white lane lines (0.09m wide) + inner aluminum track curb
  for (let i = 0; i <= LANE_COUNT; i++) {
    const rLine = INNER_R + i * LANE_WIDTH;
    pushStadiumStrip(
      stoneAcc,
      originX,
      originZ,
      rLine - 0.045,
      rLine + 0.045,
      trackSurfaceY + 0.022,
      '#f4f2ec',
    );
  }
  // Inner aluminum curb rail (raised 0.10m just inside lane 1)
  pushStadiumStrip(
    metalAcc,
    originX,
    originZ,
    INNER_R - 0.18,
    INNER_R - 0.02,
    trackSurfaceY + 0.08,
    '#d4d9de',
  );
  pushStadiumRingWall(metalAcc, originX, originZ, INNER_R - 0.02, trackSurfaceY - 0.01, trackSurfaceY + 0.08, '#bcc3c9');

  // Start / finish line across all 8 lanes on west & east straightaways + staggered tick marks
  uvBox(stoneAcc, -INNER_R - TRACK_WIDTH * 0.5, trackSurfaceY + 0.024, 0, TRACK_WIDTH * 0.5, 0.008, 0.14, '#f7f5f0');
  uvBox(stoneAcc, INNER_R + TRACK_WIDTH * 0.5, trackSurfaceY + 0.024, 0, TRACK_WIDTH * 0.5, 0.008, 0.14, '#f7f5f0');
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    const rMid = INNER_R + (lane + 0.5) * LANE_WIDTH;
    const stag = (lane * 7.6) % 36;
    uvBox(stoneAcc, -rMid, trackSurfaceY + 0.025, 18 - stag * 0.5, LANE_WIDTH * 0.42, 0.008, 0.09, '#f7f5f0');
    uvBox(stoneAcc, rMid, trackSurfaceY + 0.025, -18 + stag * 0.5, LANE_WIDTH * 0.42, 0.008, 0.09, '#f7f5f0');
  }

  // D. Synthetic turf infield (alternating mowed green bands clipped cleanly inside INNER_R)
  const stripeW = 5.4;
  const maxBand = Math.ceil((STRAIGHT_HALF + INNER_R) / stripeW);
  const turfY = trackSurfaceY - 0.008;
  for (let b = -maxBand; b <= maxBand; b++) {
    const v0 = Math.max(-(STRAIGHT_HALF + INNER_R), b * stripeW);
    const v1 = Math.min(STRAIGHT_HALF + INNER_R, (b + 1) * stripeW);
    if (v1 <= v0 + 0.05) continue;
    const col = Math.abs(b) % 2 === 0 ? '#3e8045' : '#478d4e';
    const [cr, cg, cb] = hexRgb(col, 1.0);
    // Compute exact chord half-width at both v0 and v1 so stripes stay strictly inside stadium oval
    const halfUAt = (v: number): number => {
      const av = Math.abs(v);
      if (av <= STRAIGHT_HALF) return INNER_R;
      const dv = av - STRAIGHT_HALF;
      if (dv >= INNER_R) return 0;
      return Math.sqrt(Math.max(0, INNER_R * INNER_R - dv * dv));
    };
    const subSteps = 3;
    for (let s = 0; s < subSteps; s++) {
      const sv0 = v0 + ((v1 - v0) * s) / subSteps;
      const sv1 = v0 + ((v1 - v0) * (s + 1)) / subSteps;
      const hu0 = halfUAt(sv0);
      const hu1 = halfUAt(sv1);
      if (hu0 < 0.05 && hu1 < 0.05) continue;
      const p00 = uvToLocal(originX, originZ, -hu0, sv0);
      const p10 = uvToLocal(originX, originZ, hu0, sv0);
      const p11 = uvToLocal(originX, originZ, hu1, sv1);
      const p01 = uvToLocal(originX, originZ, -hu1, sv1);
      pushQuad(
        matteAcc,
        [p00.x, turfY, p00.z],
        [p01.x, turfY, p01.z],
        [p11.x, turfY, p11.z],
        [p10.x, turfY, p10.z],
        0, 1, 0,
        cr, cg, cb,
      );
    }
  }

  // E. Crisp white soccer pitch markings (52m x 92m)
  const pitchHU = 26.0;
  const pitchHV = 46.0;
  const lineY = trackSurfaceY + 0.018;
  const lineW = 0.085;
  const addLine = (u: number, v: number, hu: number, hv: number) =>
    uvBox(stoneAcc, u, lineY, v, hu, 0.008, hv, '#f4f5f0');

  // Outer touchlines, goal lines & halfway line
  addLine(-pitchHU, 0, lineW, pitchHV);
  addLine(pitchHU, 0, lineW, pitchHV);
  addLine(0, -pitchHV, pitchHU, lineW);
  addLine(0, pitchHV, pitchHU, lineW);
  addLine(0, 0, pitchHU, lineW);

  // Center circle (r = 8.5m) & center spot
  const cSegs = 28;
  const cR = 8.5;
  const [wr, wg, wb] = hexRgb('#f4f5f0', 1.0);
  for (let i = 0; i < cSegs; i++) {
    const a0 = (i / cSegs) * Math.PI * 2;
    const a1 = ((i + 1) / cSegs) * Math.PI * 2;
    const pi0 = uvToLocal(originX, originZ, Math.cos(a0) * (cR - 0.1), Math.sin(a0) * (cR - 0.1));
    const po0 = uvToLocal(originX, originZ, Math.cos(a0) * (cR + 0.1), Math.sin(a0) * (cR + 0.1));
    const po1 = uvToLocal(originX, originZ, Math.cos(a1) * (cR + 0.1), Math.sin(a1) * (cR + 0.1));
    const pi1 = uvToLocal(originX, originZ, Math.cos(a1) * (cR - 0.1), Math.sin(a1) * (cR - 0.1));
    pushQuad(stoneAcc, [pi0.x, lineY + 0.004, pi0.z], [po0.x, lineY + 0.004, po0.z], [po1.x, lineY + 0.004, po1.z], [pi1.x, lineY + 0.004, pi1.z], 0, 1, 0, wr, wg, wb);
  }
  const cp = uvToLocal(originX, originZ, 0, 0);
  pushCylinder(stoneAcc, cp.x, lineY, cp.z, 0.28, 0.28, 0.02, 8, '#f4f5f0', true);

  // Penalty boxes (16.5m deep x 36m wide) & 6-yard boxes (5.5m deep x 18m wide)
  for (const s of [-1, 1] as const) {
    const gv = s * pitchHV;
    addLine(0, gv - s * 16.5, 18.0, lineW);
    addLine(-18.0, gv - s * 8.25, lineW, 8.25);
    addLine(18.0, gv - s * 8.25, lineW, 8.25);

    addLine(0, gv - s * 5.5, 9.0, lineW);
    addLine(-9.0, gv - s * 2.75, lineW, 2.75);
    addLine(9.0, gv - s * 2.75, lineW, 2.75);
  }

  // F. Two regulation white aluminum soccer goals (7.3m wide x 2.45m high)
  for (const s of [-1, 1] as const) {
    const gv = s * pitchHV;
    const goalHU = 3.65;
    const goalH = 2.45;
    const goalDepth = 1.9;
    // Left & right goalposts
    for (const side of [-1, 1] as const) {
      const gp = uvToLocal(originX, originZ, side * goalHU, gv);
      pushCylinder(metalAcc, gp.x, trackSurfaceY, gp.z, 0.075, 0.075, goalH, 8, '#f2f4f7', true);
      // Rear stanchion frame
      const rp = uvToLocal(originX, originZ, side * goalHU, gv + s * goalDepth);
      pushCylinder(metalAcc, rp.x, trackSurfaceY, rp.z, 0.05, 0.05, goalH * 0.9, 6, '#d6dde3', true);
      uvBox(metalAcc, side * goalHU, trackSurfaceY + 0.06, gv + s * goalDepth * 0.5, 0.05, 0.05, goalDepth * 0.5, '#d6dde3');
      uvBox(metalAcc, side * goalHU, trackSurfaceY + goalH - 0.12, gv + s * goalDepth * 0.5, 0.045, 0.045, goalDepth * 0.5, '#d6dde3');
    }
    // Crossbar & rear top bar
    uvBox(metalAcc, 0, trackSurfaceY + goalH, gv, goalHU + 0.06, 0.07, 0.07, '#f2f4f7');
    uvBox(metalAcc, 0, trackSurfaceY + goalH - 0.22, gv + s * goalDepth, goalHU, 0.04, 0.04, '#cbd3da');
    // Subtle vertical net cord bars across back face
    for (let ni = -3; ni <= 3; ni++) {
      uvBox(metalAcc, ni * 1.0, trackSurfaceY + goalH * 0.45, gv + s * goalDepth, 0.018, goalH * 0.45, 0.018, '#dce2e8');
    }
    // Horizontal net cords
    for (let ny = 1; ny <= 3; ny++) {
      uvBox(metalAcc, 0, trackSurfaceY + ny * 0.58, gv + s * goalDepth, goalHU, 0.016, 0.016, '#dce2e8');
    }
  }

  // G. 4 Stretching/yoga mats + gym duffel bags along the west/south turf apron
  for (const [mu, mv, matCol, bagCol] of YOGA_MAT_SPOTS) {
    uvBox(matteAcc, mu, trackSurfaceY + 0.02, mv, 0.92, 0.02, 0.34, matCol);
    uvBox(matteAcc, mu + 1.15, trackSurfaceY + 0.16, mv - 0.25, 0.26, 0.14, 0.16, bagCol);
  }
}

// ---------------------------------------------------------------------------
// 2. Trackside Architecture & Park Life (Fence, Bleachers, Bars, Benches, Market)
// ---------------------------------------------------------------------------

interface BleacherSeat {
  x: number;
  y: number;
  z: number;
  facingYaw: number;
  groupId: number;
  neighborYawOffset: number;
}

interface BenchSpot {
  x: number;
  y: number;
  z: number;
  facingYaw: number;
  sitters: number;
}

interface BlanketSpot {
  x: number;
  y: number;
  z: number;
  angle: number;
}

function buildTracksideAndParkLife(
  matteAcc: GeomAccum,
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glowAcc: GeomAccum,
  originX: number,
  originZ: number,
  trackBaseY: number,
  trackSurfaceY: number,
  getTerrainY: (lng: number, lat: number) => number,
): {
  bleacherSeats: BleacherSeat[];
  benches: BenchSpot[];
  blankets: BlanketSpot[];
  fenceSegments: Array<{ cx: number; cz: number; hu: number; hv: number; ux: number; uz: number; vx: number; vz: number }>;
  marketTables: Array<{ cx: number; cz: number }>;
  floodlights: Array<{ cx: number; cz: number }>;
  bleacherColliders: Array<{ cx: number; cz: number; hu: number; hv: number }>;
  calisthenicsCollider: { cx: number; cz: number; hu: number; hv: number };
} {
  const bleacherSeats: BleacherSeat[] = [];
  const benches: BenchSpot[] = [];
  const blankets: BlanketSpot[] = [];
  const fenceSegments: Array<{ cx: number; cz: number; hu: number; hv: number; ux: number; uz: number; vx: number; vz: number }> = [];
  const marketTables: Array<{ cx: number; cz: number }> = [];
  const floodlights: Array<{ cx: number; cz: number }> = [];
  const bleacherColliders: Array<{ cx: number; cz: number; hu: number; hv: number }> = [];

  const uvBox = (
    acc: GeomAccum,
    u: number,
    y: number,
    v: number,
    hu: number,
    hy: number,
    hv: number,
    hex: string,
  ) => {
    const p = uvToLocal(originX, originZ, u, v);
    pushBox(acc, p.x, y, p.z, hu, hy, hv, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, hex);
  };

  // Helper to build a single NYC Parks bench facing local +Z direction (dx, dz)
  const addParkBench = (
    u: number,
    v: number,
    onTrackApron: boolean,
    faceU: number,
    faceV: number,
    sitters: number,
  ) => {
    const p = uvToLocal(originX, originZ, u, v);
    const ll = localToLngLat(p.x, p.z);
    const baseY = onTrackApron ? trackSurfaceY : getTerrainY(ll.lng, ll.lat);
    const fx = PARK_UX * faceU + PARK_VX * faceV;
    const fz = PARK_UZ * faceU + PARK_VZ * faceV;
    const flen = Math.hypot(fx, fz) || 1;
    const nx = fx / flen; // bench forward
    const nz = fz / flen;
    const rx = -nz; // bench length axis
    const rz = nx;
    const facingYaw = Math.atan2(nx, nz);

    // Dark green cast-iron legs (exact seat top at baseY + 0.46)
    for (const side of [-0.72, 0.72]) {
      pushBox(metalAcc, p.x + rx * side, baseY + 0.22, p.z + rz * side, 0.06, 0.22, 0.25, rx, rz, nx, nz, '#26382e');
    }
    // Wooden seat slats (top at baseY + 0.46)
    pushBox(matteAcc, p.x, baseY + 0.43, p.z, 0.96, 0.032, 0.27, rx, rz, nx, nz, '#8b613c');
    // Wooden backrest behind seat
    pushBox(matteAcc, p.x - nx * 0.22, baseY + 0.74, p.z - nz * 0.22, 0.96, 0.16, 0.035, rx, rz, nx, nz, '#7a5434');
    benches.push({ x: p.x, y: baseY, z: p.z, facingYaw, sitters });
  };

  // A. Low black-steel perimeter fence around the promenade apron with 4 wide 6.0m open stroller gates
  //    Gate openings near NE, SE, SW, NW transitions where runners/strollers enter freely.
  const fencePts = buildStadiumPoints(FENCE_R, 28);
  const gateCenters: ReadonlyArray<{ u: number; v: number }> = [
    { u: 34.5, v: -76.5 }, // NE gate (Lorimer / Driggs)
    { u: 34.5, v: 76.5 },  // SE gate (Lorimer / Bayard)
    { u: -34.5, v: 76.5 }, // SW gate (Union / Bayard)
    { u: -34.5, v: -76.5 }, // NW gate (Union / Driggs)
  ];
  const isGateGap = (u: number, v: number): boolean => {
    for (let g = 0; g < gateCenters.length; g++) {
      if (Math.hypot(u - gateCenters[g].u, v - gateCenters[g].v) < 3.4) return true;
    }
    // Keep east straightaway bleacher fronts unobstructed!
    if (u > FENCE_R - 4 && Math.abs(v) > 10 && Math.abs(v) < 32) return true;
    return false;
  };

  for (let i = 0; i < fencePts.length; i++) {
    const a = fencePts[i];
    const b = fencePts[(i + 1) % fencePts.length];
    const mu = (a.u + b.u) * 0.5;
    const mv = (a.v + b.v) * 0.5;
    if (isGateGap(mu, mv)) continue;

    const pa = uvToLocal(originX, originZ, a.u, a.v);
    const pb = uvToLocal(originX, originZ, b.u, b.v);
    const dx = pb.x - pa.x;
    const dz = pb.z - pa.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const tx = dx / len;
    const tz = dz / len;
    const nx = -tz;
    const nz = tx;
    const cx = (pa.x + pb.x) * 0.5;
    const cz = (pa.z + pb.z) * 0.5;

    // Top rail, mid rail, and posts
    pushBox(metalAcc, cx, trackSurfaceY + 1.18, cz, len * 0.5, 0.04, 0.04, tx, tz, nx, nz, '#24292e');
    pushBox(metalAcc, cx, trackSurfaceY + 0.58, cz, len * 0.5, 0.03, 0.03, tx, tz, nx, nz, '#2a3036');
    pushBox(metalAcc, pa.x, trackSurfaceY + 0.62, pa.z, 0.05, 0.62, 0.05, tx, tz, nx, nz, '#1e2226');

    fenceSegments.push({ cx, cz, hu: len * 0.5, hv: 0.14, ux: tx, uz: tz, vx: nx, vz: nz });
  }

  // Low granite gate piers flanking the 4 open stroller gates
  for (const gc of gateCenters) {
    const p = uvToLocal(originX, originZ, gc.u, gc.v);
    // Approximate radial tangent for pier placement
    const du = gc.u;
    const dv = gc.v - Math.sign(gc.v) * STRAIGHT_HALF;
    const rl = Math.hypot(du, dv) || 1;
    const tu = -dv / rl;
    const tv = du / rl;
    for (const s of [-3.6, 3.6]) {
      const pier = uvToLocal(originX, originZ, gc.u + tu * s, gc.v + tv * s);
      pushBox(stoneAcc, pier.x, trackSurfaceY + 0.68, pier.z, 0.28, 0.68, 0.28, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, '#d5cec0');
    }
  }

  // B. Two 4-tier ADA aluminum bleachers along East (Lorimer St) straightaway facing west (-u)
  const bleacherCentersV = [-21.0, 21.0];
  const westFacingYaw = Math.atan2(-PARK_UX, -PARK_UZ);
  for (let bi = 0; bi < bleacherCentersV.length; bi++) {
    const bv = bleacherCentersV[bi];
    const bu = OUTER_R + 5.7; // front edge right at track promenade
    const halfLen = 9.0; // 18m long

    // Concrete mounting pad
    uvBox(stoneAcc, bu, trackSurfaceY - 0.18, bv, 2.3, 0.22, halfLen + 0.6, '#b8b2a6');
    const padP = uvToLocal(originX, originZ, bu, bv);
    pushBox(stoneAcc, padP.x, trackBaseY - 0.6, padP.z, 2.35, 0.65, halfLen + 0.65, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, '#9e978a');

    // Steel A-frame risers
    for (const sv of [-8.0, -4.0, 0, 4.0, 8.0]) {
      uvBox(metalAcc, bu + 0.2, trackSurfaceY + 0.65, bv + sv, 1.85, 0.65, 0.08, '#464d54');
    }
    // 4 rising silver-aluminum seat planks + footboards
    for (let row = 0; row < 4; row++) {
      const ru = bu - 1.2 + row * 0.85;
      const seatY = trackSurfaceY + 0.44 + row * 0.42;
      uvBox(metalAcc, ru, seatY - 0.04, bv, 0.22, 0.04, halfLen, '#c8cfd6');
      if (row > 0) {
        uvBox(metalAcc, ru - 0.42, seatY - 0.22, bv, 0.20, 0.025, halfLen, '#aeb6bd');
      }
      // Side guardrails
      for (const sEnd of [-1, 1] as const) {
        uvBox(metalAcc, ru, seatY + 0.42, bv + sEnd * (halfLen - 0.05), 0.35, 0.04, 0.04, '#363c42');
      }
    }
    // Rear safety handrail
    uvBox(metalAcc, bu + 1.65, trackSurfaceY + 2.35, bv, 0.04, 0.04, halfLen, '#363c42');
    for (const sv of [-9, -4.5, 0, 4.5, 9]) {
      uvBox(metalAcc, bu + 1.65, trackSurfaceY + 1.9, bv + sv, 0.045, 0.55, 0.045, '#363c42');
    }

    bleacherColliders.push({ cx: padP.x, cz: padP.z, hu: 2.3, hv: halfLen + 0.4 });

    // Place 9 spectators per bleacher (18 total) with natural mix of pairs & solo watchers
    const seatSlots: ReadonlyArray<readonly [number, number, number]> = [
      [0, -6.2, 0.25], [0, -5.0, -0.25],
      [0, 2.2, 0],
      [1, -2.5, 0.2], [1, -1.3, -0.2],
      [2, 4.5, 0.25], [2, 5.7, -0.25],
      [3, -4.0, 0], [3, 1.0, 0],
    ];
    for (let si = 0; si < seatSlots.length; si++) {
      const [row, dv, yawOff] = seatSlots[si];
      const ru = bu - 1.2 + row * 0.85;
      const seatY = trackSurfaceY + 0.44 + row * 0.42;
      const sp = uvToLocal(originX, originZ, ru, bv + dv);
      bleacherSeats.push({
        x: sp.x,
        y: seatY,
        z: sp.z,
        facingYaw: westFacingYaw + yawOff,
        groupId: bi * 10 + Math.floor(si / 2),
        neighborYawOffset: yawOff,
      });
    }
  }

  // C. 6 Tall stadium floodlight poles around perimeter
  const lightCoords: ReadonlyArray<readonly [number, number]> = [
    [OUTER_R + 4.8, -42],
    [OUTER_R + 4.8, 0],
    [OUTER_R + 4.8, 42],
    [-OUTER_R - 4.8, -42],
    [-OUTER_R - 4.8, 0],
    [-OUTER_R - 4.8, 42],
  ];
  for (const [lu, lv] of lightCoords) {
    const p = uvToLocal(originX, originZ, lu, lv);
    const inward = lu > 0 ? -1 : 1;
    // Concrete footing + 16m tapered galvanized steel mast
    pushCylinder(stoneAcc, p.x, trackSurfaceY - 0.1, p.z, 0.45, 0.42, 0.85, 8, '#b5afa2', true);
    pushCylinder(metalAcc, p.x, trackSurfaceY + 0.75, p.z, 0.24, 0.13, 15.2, 8, '#9aa3ab', true);
    // Angled floodlight crossarm & warm-white lamp heads facing inward
    uvBox(metalAcc, p.x === p.x ? lu + inward * 0.4 : 0, trackSurfaceY + 15.9, lv, 0.35, 0.45, 2.2, '#4a5259');
    uvBox(glowAcc, lu + inward * 0.78, trackSurfaceY + 15.9, lv, 0.08, 0.34, 1.95, '#fff3d4');
    floodlights.push({ cx: p.x, cz: p.z });
  }

  // D. McCarren Calisthenics / Pull-Up Bar Pad near NE apron
  const calU = OUTER_R + 9.2;
  const calV = -48.5;
  const calP = uvToLocal(originX, originZ, calU, calV);
  const calLL = localToLngLat(calP.x, calP.z);
  const calY = getTerrainY(calLL.lng, calLL.lat);
  const calBaseY = Math.max(calY, trackBaseY);
  // Dark charcoal safety rubber surfacing pad
  uvBox(matteAcc, calU, calBaseY - 0.25, calV, 5.2, 0.35, 6.4, '#3b3f44');
  // Tall & medium pull-up bar rack
  for (const pv of [-3.6, -1.6, 0.4, 2.4]) {
    uvBox(metalAcc, calU - 1.2, calBaseY + 1.25, calV + pv, 0.06, 1.25, 0.06, '#23282c');
  }
  uvBox(metalAcc, calU - 1.2, calBaseY + 2.38, calV - 2.6, 0.04, 0.04, 1.0, '#d95d39');
  uvBox(metalAcc, calU - 1.2, calBaseY + 2.15, calV - 0.6, 0.04, 0.04, 1.0, '#3a8cb0');
  uvBox(metalAcc, calU - 1.2, calBaseY + 1.92, calV + 1.4, 0.04, 0.04, 1.0, '#e5a93c');
  // Parallel dip bars
  for (const su of [1.2, 2.0]) {
    uvBox(metalAcc, calU + su, calBaseY + 0.65, calV - 1.8, 0.05, 0.65, 0.05, '#23282c');
    uvBox(metalAcc, calU + su, calBaseY + 0.65, calV + 0.6, 0.05, 0.65, 0.05, '#23282c');
    uvBox(metalAcc, calU + su, calBaseY + 1.25, calV - 0.6, 0.045, 0.045, 1.25, '#c2c9d0');
  }
  // Drinking fountain / bottle-fill station
  uvBox(metalAcc, calU + 3.2, calBaseY + 0.65, calV + 4.4, 0.22, 0.65, 0.22, '#2d5c43');
  uvBox(metalAcc, calU + 3.05, calBaseY + 1.0, calV + 4.4, 0.16, 0.08, 0.18, '#cfd6dc');

  // E. 8 Classic NYC Parks Wooden-Slat & Cast-Iron Benches + trash bins
  addParkBench(-OUTER_R - 2.4, -18, true, 1, 0, 2);
  addParkBench(-OUTER_R - 2.4, 0, true, 1, 0, 2);
  addParkBench(-OUTER_R - 2.4, 18, true, 1, 0, 1);
  addParkBench(-OUTER_R - 2.4, 34, true, 1, 0, 2);
  addParkBench(OUTER_R + 2.4, -6, true, -1, 0, 1);
  addParkBench(OUTER_R + 2.4, 6, true, -1, 0, 2);
  addParkBench(0, -OUTER_R - STRAIGHT_HALF - 2.3, true, 0, 1, 1);
  addParkBench(0, OUTER_R + STRAIGHT_HALF + 2.3, true, 0, -1, 1);

  for (const [bu, bv] of [[-OUTER_R - 2.2, -21], [-OUTER_R - 2.2, 21], [OUTER_R + 2.6, 0], [5, -OUTER_R - STRAIGHT_HALF - 2.1]] as const) {
    const bp = uvToLocal(originX, originZ, bu, bv);
    pushCylinder(metalAcc, bp.x, trackSurfaceY, bp.z, 0.28, 0.30, 0.85, 8, '#2b5239', true);
  }

  // F. 4 Sunny Lawn Picnic Blankets with coolers/baskets & parked strollers on NW/SW grass lawns
  const blanketDefs: ReadonlyArray<readonly [number, number, string, number]> = [
    [-58.0, -44.0, '#d96b52', 0.22],
    [-64.0, -32.0, '#e5b94c', -0.18],
    [-56.0, 56.0, '#5a8ab0', 0.35],
    [-49.0, 68.0, '#6ca368', -0.08],
  ];
  for (let i = 0; i < blanketDefs.length; i++) {
    const [bu, bv, col, ang] = blanketDefs[i];
    const bp = uvToLocal(originX, originZ, bu, bv);
    const bll = localToLngLat(bp.x, bp.z);
    const by = getTerrainY(bll.lng, bll.lat);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    pushBox(matteAcc, bp.x, by + 0.04, bp.z, 1.55, 0.04, 1.30, c, s, -s, c, col);
    pushBox(matteAcc, bp.x, by + 0.065, bp.z, 1.05, 0.025, 0.88, c, s, -s, c, '#f4efe4');
    // Picnic cooler / basket in middle
    pushBox(matteAcc, bp.x + c * 0.2, by + 0.22, bp.z + s * 0.2, 0.26, 0.16, 0.19, c, s, -s, c, i % 2 === 0 ? '#b8864b' : '#4a8ec2');
    // Parked stroller next to alternate blankets
    if (i % 2 === 0) {
      const spx = bp.x - c * 2.1;
      const spz = bp.z - s * 2.1;
      pushBox(metalAcc, spx, by + 0.38, spz, 0.28, 0.22, 0.42, c, s, -s, c, '#2d3338');
      pushBox(matteAcc, spx, by + 0.66, spz - s * 0.08, 0.30, 0.22, 0.30, c, s, -s, c, '#4f6d5c');
      pushBox(metalAcc, spx, by + 0.92, spz + s * 0.4, 0.26, 0.04, 0.04, c, s, -s, c, '#1d2024');
    }
    blankets.push({ x: bp.x, y: by + 0.07, z: bp.z, angle: ang });
  }

  // G. McCarren Farmers Market (6 white peaked pop-up canopies along Union Ave & Driggs Ave)
  const crateCols = ['#cf4a38', '#e5a93c', '#589448', '#d97834', '#f0c848', '#7d4d8f'];
  const marketU = -79.0;
  for (let i = 0; i < 6; i++) {
    const mv = -34.0 + i * 7.8;
    const mp = uvToLocal(originX, originZ, marketU, mv);
    const mll = localToLngLat(mp.x, mp.z);
    const my = getTerrainY(mll.lng, mll.lat);
    // 4 steel legs
    for (const su of [-1.45, 1.45]) {
      for (const sv of [-1.45, 1.45]) {
        const lp = uvToLocal(originX, originZ, marketU + su, mv + sv);
        pushBox(metalAcc, lp.x, my + 1.15, lp.z, 0.055, 1.25, 0.055, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, '#3f4548');
      }
    }
    // White peaked canopy tent
    pushPyramidRoof(stoneAcc, mp.x, my + 2.38, mp.z, 1.62, 1.62, 0.88, i % 2 === 0 ? '#f4f0e6' : '#ebe6da');
    // Timber vendor table + colorful produce crates
    const tp = uvToLocal(originX, originZ, marketU + 0.55, mv);
    pushBox(matteAcc, tp.x, my + 0.76, tp.z, 0.55, 0.38, 1.38, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, '#8b613d');
    for (let ci = 0; ci < 3; ci++) {
      const cp = uvToLocal(originX, originZ, marketU + 0.55, mv + (ci - 1) * 0.72);
      pushBox(matteAcc, cp.x, my + 1.24, cp.z, 0.36, 0.14, 0.28, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, crateCols[(i + ci) % crateCols.length]);
    }
    marketTables.push({ cx: tp.x, cz: tp.z });
  }

  return {
    bleacherSeats,
    benches,
    blankets,
    fenceSegments,
    marketTables,
    floodlights,
    bleacherColliders,
    calisthenicsCollider: { cx: calP.x, cz: calP.z, hu: 5.0, hv: 6.0 },
  };
}

// ---------------------------------------------------------------------------
// 3. Articulated Instanced Crowd Geometries
// ---------------------------------------------------------------------------
// Convention: local +Z is forward, +X is person's left, +Y is up.
// Negative X rotation on downward limb (-Y) swings forward (+Z).
// Positive X rotation on upward torso (+Y) leans forward (+Z).

function buildHipLegGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  // Shorts/leggings upper & lower leg (hip at y = 0, foot sole at y = -0.74)
  pushLocalBox(acc, 0, -0.34, 0, 0.068, 0.34, 0.075, '#2b3340');
  // Bright running sneaker protruding slightly forward (+Z)
  pushLocalBox(acc, 0, -0.695, 0.045, 0.072, 0.045, 0.125, '#f2f0ec');
  return accumToGeometry(acc);
}

function buildShoulderArmGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  // Upper arm descending slightly back-to-neutral, bent elbow + forearm reaching forward (+Z)
  pushLocalBox(acc, 0, -0.15, 0, 0.052, 0.15, 0.055, '#ffffff');
  pushLocalBox(acc, 0, -0.34, 0.09, 0.046, 0.12, 0.05, '#ffffff');
  // Small hand tip
  pushLocalBox(acc, 0, -0.44, 0.15, 0.042, 0.042, 0.045, '#e8e0d8');
  return accumToGeometry(acc);
}

function buildHairCapGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  pushLocalBox(acc, 0, 0.09, -0.01, 0.155, 0.075, 0.16, '#ffffff');
  // Subtle runner visor/cap brim facing +Z
  pushLocalBox(acc, 0, 0.045, 0.16, 0.125, 0.018, 0.07, '#ffffff');
  return accumToGeometry(acc);
}

function buildStrollerGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  // 3-wheel jogging stroller chassis facing +Z
  pushLocalBox(acc, 0, 0.14, 0.48, 0.05, 0.14, 0.14, '#1b1e22'); // front wheel
  pushLocalBox(acc, -0.25, 0.16, -0.12, 0.045, 0.16, 0.16, '#1b1e22'); // rear L
  pushLocalBox(acc, 0.25, 0.16, -0.12, 0.045, 0.16, 0.16, '#1b1e22'); // rear R
  // Bassinet/seat & curved canopy
  pushLocalBox(acc, 0, 0.44, 0.16, 0.23, 0.16, 0.34, '#3d4852');
  pushLocalBox(acc, 0, 0.68, 0.02, 0.24, 0.12, 0.20, '#5a7866');
  // Handlebar back toward parent (-Z)
  pushLocalBox(acc, -0.22, 0.68, -0.22, 0.025, 0.26, 0.025, '#25292e');
  pushLocalBox(acc, 0.22, 0.68, -0.22, 0.025, 0.26, 0.025, '#25292e');
  pushLocalBox(acc, 0, 0.90, -0.34, 0.25, 0.03, 0.03, '#202428');
  // Baby peeking out
  pushLocalBox(acc, 0, 0.66, 0.26, 0.075, 0.075, 0.075, '#e8c9ad');
  return accumToGeometry(acc);
}

function buildDogGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  pushLocalBox(acc, 0, 0.28, 0, 0.11, 0.11, 0.24, '#ffffff');
  pushLocalBox(acc, 0, 0.40, 0.24, 0.09, 0.09, 0.11, '#ffffff');
  pushLocalBox(acc, 0, 0.36, -0.26, 0.035, 0.11, 0.035, '#ffffff');
  for (const [lx, lz] of [[-0.07, -0.15], [0.07, -0.15], [-0.07, 0.15], [0.07, 0.15]] as const) {
    pushLocalBox(acc, lx, 0.10, lz, 0.035, 0.10, 0.035, '#ffffff');
  }
  return accumToGeometry(acc);
}

function buildSeatedLowerGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  // Pelvis + forward horizontal thighs (+Z) + vertical shins (-Y) + shoes
  pushLocalBox(acc, 0, 0.04, 0, 0.19, 0.08, 0.16, '#2f3947');
  pushLocalBox(acc, -0.10, 0.02, 0.22, 0.072, 0.072, 0.20, '#2f3947');
  pushLocalBox(acc, 0.10, 0.02, 0.22, 0.072, 0.072, 0.20, '#2f3947');
  pushLocalBox(acc, -0.10, -0.20, 0.38, 0.062, 0.20, 0.065, '#2b3340');
  pushLocalBox(acc, 0.10, -0.20, 0.38, 0.062, 0.20, 0.065, '#2b3340');
  pushLocalBox(acc, -0.10, -0.40, 0.43, 0.065, 0.04, 0.11, '#eceae4');
  pushLocalBox(acc, 0.10, -0.40, 0.43, 0.065, 0.04, 0.11, '#eceae4');
  return accumToGeometry(acc);
}

// ---------------------------------------------------------------------------
// 4. Crowd Actor Definitions
// ---------------------------------------------------------------------------

type PoolAActorKind =
  | 'sprinter'
  | 'pack_runner'
  | 'jogger'
  | 'jog_stroller'
  | 'track_walker'
  | 'promenade_walker'
  | 'stroller_walker'
  | 'dog_walker'
  | 'talker'
  | 'soccer';

interface PoolAActor {
  kind: PoolAActorKind;
  scale: number;
  phase: number;
  // Moving oval actors
  radius: number;
  dist: number;
  speed: number;
  dir: 1 | -1;
  freq: number;
  lean: number;
  legAmp: number;
  armAmp: number;
  armBias: number;
  bobAmp: number;
  // Static/social actors
  x: number;
  y: number;
  z: number;
  yaw: number;
  groupId: number;
  memberIdx: number;
  groupCenterX: number;
  groupCenterZ: number;
  // Paired props
  strollerSlot: number;
  dogSlot: number;
  // Optional chatting glance when walking in pairs
  chatSide: -1 | 0 | 1;
}

interface SocialGroupMeta {
  cx: number;
  cz: number;
  memberCount: number;
  seed: number;
  memberPos: Array<{ x: number; z: number }>;
}

interface SeatedActor {
  x: number;
  y: number;
  z: number;
  yaw: number;
  isBlanket: boolean;
  isBleacher: boolean;
  phase: number;
  groupId: number;
  chatSide: -1 | 0 | 1;
}

// ---------------------------------------------------------------------------
// MAIN FACTORY
// ---------------------------------------------------------------------------

export function createMcCarrenPark(
  getTerrainY: (lng: number, lat: number) => number,
): McCarrenParkHandle {
  const root = new THREE.Group();
  root.name = 'mccarren-park-bespoke';

  const disposables: Array<{ dispose: () => void }> = [];

  const trackGroup = new THREE.Group();
  trackGroup.name = 'mc-track-and-infield';
  const lawnGroup = new THREE.Group();
  lawnGroup.name = 'mc-bleachers-market-lawn';
  const crowdGroup = new THREE.Group();
  crowdGroup.name = 'mc-crowd';

  const matteMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const stoneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const metalMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.55,
  });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  disposables.push(matteMat, stoneMat, metalMat, glowMat);

  const centerLocal = lngLatToLocal(TRACK_CENTER[0], TRACK_CENTER[1]);
  const originX = centerLocal.x;
  const originZ = centerLocal.z;

  // Sample 5 points across the track to choose a clean level datum that never sinks or z-fights
  const elevSamples = [
    getTerrainY(TRACK_CENTER[0], TRACK_CENTER[1]),
    ...([
      [42, 0],
      [-42, 0],
      [0, 82],
      [0, -82],
    ] as const).map(([u, v]) => {
      const ll = uvToLngLat(originX, originZ, u, v);
      return getTerrainY(ll.lng, ll.lat);
    }),
  ];
  const trackBaseY = Math.max(...elevSamples);
  const trackSurfaceY = trackBaseY + 0.16;

  // --- SUB-ZONE 1: TRACK & INFIELD ---
  const trackMatte = makeAccum();
  const trackStone = makeAccum();
  const trackMetal = makeAccum();
  buildTrackAndInfield(trackMatte, trackStone, trackMetal, originX, originZ, trackBaseY, trackSurfaceY);

  const addMerged = (parent: THREE.Group, acc: GeomAccum, mat: THREE.Material, name: string) => {
    const m = accumToMesh(acc, mat, name);
    if (m) {
      parent.add(m);
      disposables.push(m.geometry);
    }
  };
  addMerged(trackGroup, trackMatte, matteMat, 'mc-track-matte');
  addMerged(trackGroup, trackStone, stoneMat, 'mc-track-stone');
  addMerged(trackGroup, trackMetal, metalMat, 'mc-track-metal');

  // --- SUB-ZONE 2: BLEACHERS, FENCE, FLOODLIGHTS, CALISTHENICS, BENCHES, BLANKETS, MARKET ---
  const lawnMatte = makeAccum();
  const lawnStone = makeAccum();
  const lawnMetal = makeAccum();
  const lawnGlow = makeAccum();
  const layout = buildTracksideAndParkLife(
    lawnMatte,
    lawnStone,
    lawnMetal,
    lawnGlow,
    originX,
    originZ,
    trackBaseY,
    trackSurfaceY,
    getTerrainY,
  );
  addMerged(lawnGroup, lawnMatte, matteMat, 'mc-lawn-matte');
  addMerged(lawnGroup, lawnStone, stoneMat, 'mc-lawn-stone');
  addMerged(lawnGroup, lawnMetal, metalMat, 'mc-lawn-metal');
  addMerged(lawnGroup, lawnGlow, glowMat, 'mc-lawn-glow');

  // --- REGISTER SOLID COLLIDERS ONCE (track lanes, turf, apron & 4 stroller gates stay wide open!) ---
  if (customColliders.beginSource('mccarren-park')) {
    for (const seg of layout.fenceSegments) {
      customColliders.addObb('mccarren-park', seg.cx, seg.cz, seg.hu, seg.hv, seg.ux, seg.uz, seg.vx, seg.vz, 'Track fence');
    }
    for (const bc of layout.bleacherColliders) {
      customColliders.addObb('mccarren-park', bc.cx, bc.cz, bc.hu, bc.hv, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, 'Track bleachers');
    }
    customColliders.addObb(
      'mccarren-park',
      layout.calisthenicsCollider.cx,
      layout.calisthenicsCollider.cz,
      1.6,
      3.3,
      PARK_UX,
      PARK_UZ,
      PARK_VX,
      PARK_VZ,
      'Pull-up bars',
    );
    for (const fl of layout.floodlights) {
      customColliders.addCircle('mccarren-park', fl.cx, fl.cz, 0.55, 'Floodlight pole');
    }
    for (const s of [-1, 1] as const) {
      for (const side of [-1, 1] as const) {
        const gp = uvToLocal(originX, originZ, side * 3.65, s * 46.0);
        customColliders.addCircle('mccarren-park', gp.x, gp.z, 0.35, 'Soccer goalpost');
      }
    }
    for (const b of layout.benches) {
      const rx = -Math.cos(b.facingYaw);
      const rz = Math.sin(b.facingYaw);
      const nx = Math.sin(b.facingYaw);
      const nz = Math.cos(b.facingYaw);
      customColliders.addObb('mccarren-park', b.x, b.z, 1.0, 0.35, rx, rz, nx, nz, 'Park bench');
    }
    for (const mt of layout.marketTables) {
      customColliders.addObb('mccarren-park', mt.cx, mt.cz, 0.65, 1.45, PARK_UX, PARK_UZ, PARK_VX, PARK_VZ, 'Greenmarket stand');
    }
  }

  // --- SUB-ZONE 3: ARTICULATED INSTANCED CROWD (~102 Pool A + ~42 Pool B = ~144 people!) ---
  const SHIRT_PALETTE = [
    '#e05344', '#2e7ac4', '#5c9164', '#e5b13b', '#c96f4a',
    '#3aa6a0', '#ece8df', '#36404d', '#8763a8', '#2a5a42',
    '#d96c8e', '#f0823a',
  ];
  const SKIN_TONES = ['#efd0b4', '#dcb38e', '#c28d66', '#946240', '#6b422a'];
  const HAIR_TONES = ['#1d1917', '#3c2a1e', '#6b4a2b', '#b8894c', '#2d4e7a', '#c94a38', '#e8e4dc'];
  const DOG_COATS = ['#c48a4f', '#4a3c30', '#e2d4be', '#8c5a38'];

  let rngSeed = 720124;
  const rand = () => {
    rngSeed = (Math.imul(rngSeed, 1664525) + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  };

  // Build Pool A actor roster (102 actors)
  const poolA: PoolAActor[] = [];
  const socialGroups: SocialGroupMeta[] = [];
  let strollerCount = 0;
  let dogCount = 0;

  // 1. 10 Fast Interval Sprinters (Lanes 1-2, CCW)
  for (let i = 0; i < 10; i++) {
    const lane = i % 2;
    const r = INNER_R + 0.61 + lane * LANE_WIDTH;
    poolA.push({
      kind: 'sprinter',
      scale: 1.18 + rand() * 0.08,
      phase: i * 1.37,
      radius: r,
      dist: (i / 10) * stadiumPerimeter(r) + rand() * 14,
      speed: 5.2 + (i % 5) * 0.30,
      dir: 1,
      freq: 12.2 + (i % 3) * 0.65,
      lean: 0.17,
      legAmp: 0.72,
      armAmp: 0.70,
      armBias: -0.55,
      bobAmp: 0.09,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: -1, dogSlot: -1, chatSide: 0,
    });
  }

  // 2. 8 Run-Club Pack Runners (2 tight staggered packs of 4 in Lanes 2-4)
  for (let pack = 0; pack < 2; pack++) {
    const baseDist = pack * 195 + 35;
    const baseSpeed = pack === 0 ? 4.15 : 3.6;
    for (let m = 0; m < 4; m++) {
      const r = INNER_R + 1.9 + (pack === 0 ? 0 : 1.1) + (m % 2) * 0.95;
      poolA.push({
        kind: 'pack_runner',
        scale: 1.16 + rand() * 0.09,
        phase: pack * 2.1 + m * 0.8,
        radius: r,
        dist: baseDist - Math.floor(m / 2) * 2.6,
        speed: baseSpeed,
        dir: 1,
        freq: pack === 0 ? 10.6 : 9.8,
        lean: 0.13,
        legAmp: 0.62,
        armAmp: 0.62,
        armBias: -0.45,
        bobAmp: 0.075,
        x: 0, y: trackSurfaceY, z: 0, yaw: 0,
        groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
        strollerSlot: -1, dogSlot: -1, chatSide: 0,
      });
    }
  }

  // 3. 16 Casual Solo & Paired Joggers (Lanes 3-5)
  for (let i = 0; i < 16; i++) {
    const isPairMember = i < 4;
    const pairId = Math.floor(i / 2);
    const pairSlot = i % 2;
    const r = isPairMember
      ? INNER_R + 4.0 + pairSlot * 0.95
      : INNER_R + 3.1 + (i % 3) * 1.15;
    poolA.push({
      kind: 'jogger',
      scale: 1.15 + rand() * 0.10,
      phase: i * 1.19,
      radius: r,
      dist: isPairMember
        ? pairId * 140 + 80
        : (i * 53.7) % stadiumPerimeter(r),
      speed: isPairMember ? 3.25 : 2.9 + (i % 4) * 0.24,
      dir: 1,
      freq: 9.0 + (i % 3) * 0.5,
      lean: 0.10,
      legAmp: 0.54,
      armAmp: 0.56,
      armBias: -0.40,
      bobAmp: 0.065,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: -1, dogSlot: -1,
      chatSide: isPairMember ? (pairSlot === 0 ? 1 : -1) : 0,
    });
  }

  // 4. 2 Jogging-Stroller Parents (Lanes 5-6)
  for (let i = 0; i < 2; i++) {
    const r = INNER_R + 6.3 + i * 0.65;
    poolA.push({
      kind: 'jog_stroller',
      scale: 1.19,
      phase: i * 2.4,
      radius: r,
      dist: i * 210 + 115,
      speed: 2.95,
      dir: 1,
      freq: 8.6,
      lean: 0.10,
      legAmp: 0.50,
      armAmp: 0.06,
      armBias: -0.72,
      bobAmp: 0.055,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: strollerCount++,
      dogSlot: -1,
      chatSide: 0,
    });
  }

  // 5. 14 Track Outer-Lane Walkers (Lanes 6-8, including 3 side-by-side chatting pairs)
  for (let i = 0; i < 14; i++) {
    const isPair = i < 6;
    const pairId = Math.floor(i / 2);
    const pairSlot = i % 2;
    const r = isPair
      ? INNER_R + 7.2 + pairSlot * 0.92
      : INNER_R + 6.9 + (i % 3) * 0.95;
    poolA.push({
      kind: 'track_walker',
      scale: 1.14 + rand() * 0.10,
      phase: i * 0.93,
      radius: r,
      dist: isPair ? pairId * 145 + 25 : (i * 61.3) % stadiumPerimeter(r),
      speed: isPair ? 1.38 : 1.25 + (i % 4) * 0.11,
      dir: 1,
      freq: 5.4,
      lean: 0.02,
      legAmp: 0.42,
      armAmp: 0.36,
      armBias: 0,
      bobAmp: 0.032,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: -1, dogSlot: -1,
      chatSide: isPair ? (pairSlot === 0 ? 1 : -1) : 0,
    });
  }

  // 6. 12 Promenade Walkers (outer concrete apron, CW & CCW, including 2 chatting pairs)
  for (let i = 0; i < 12; i++) {
    const isPair = i < 4;
    const pairId = Math.floor(i / 2);
    const pairSlot = i % 2;
    const dir: 1 | -1 = isPair ? (pairId % 2 === 0 ? 1 : -1) : (i % 2 === 0 ? 1 : -1);
    const r = isPair
      ? OUTER_R + 1.85 + pairSlot * 0.85
      : OUTER_R + 1.7 + (i % 2) * 1.05;
    poolA.push({
      kind: 'promenade_walker',
      scale: 1.14 + rand() * 0.10,
      phase: i * 1.55,
      radius: r,
      dist: isPair ? pairId * 210 + 40 : (i * 49.1) % stadiumPerimeter(r),
      speed: 1.22 + (i % 4) * 0.09,
      dir,
      freq: 5.2,
      lean: 0.02,
      legAmp: 0.40,
      armAmp: 0.34,
      armBias: 0,
      bobAmp: 0.03,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: -1, dogSlot: -1,
      chatSide: isPair ? (pairSlot === 0 ? 1 : -1) : 0,
    });
  }

  // 7. 6 Stroller-Pushing Parents on outer apron promenade
  for (let i = 0; i < 6; i++) {
    const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const r = OUTER_R + 2.25;
    poolA.push({
      kind: 'stroller_walker',
      scale: 1.18,
      phase: i * 1.72,
      radius: r,
      dist: (i / 6) * stadiumPerimeter(r) + 20,
      speed: 1.38 + (i % 3) * 0.08,
      dir,
      freq: 5.1,
      lean: 0.03,
      legAmp: 0.36,
      armAmp: 0.05,
      armBias: -0.72,
      bobAmp: 0.026,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: strollerCount++,
      dogSlot: -1,
      chatSide: 0,
    });
  }

  // 8. 4 Dog Walkers on outer apron
  for (let i = 0; i < 4; i++) {
    const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const r = OUTER_R + 2.75;
    poolA.push({
      kind: 'dog_walker',
      scale: 1.17,
      phase: i * 2.13,
      radius: r,
      dist: (i / 4) * stadiumPerimeter(r) + 55,
      speed: 1.30 + (i % 2) * 0.12,
      dir,
      freq: 5.2,
      lean: 0.02,
      legAmp: 0.38,
      armAmp: 0.30,
      armBias: 0,
      bobAmp: 0.028,
      x: 0, y: trackSurfaceY, z: 0, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: -1,
      dogSlot: dogCount++,
      chatSide: 0,
    });
  }

  // 9. 24 Standing Talking People in 8 Social Groups (2-4 per group)
  const socialDefs: ReadonlyArray<{ u: number; v: number; count: number; onTrack: boolean }> = [
    { u: 39.5, v: -75.0, count: 3, onTrack: true },   // NE gate runners chatting
    { u: 39.5, v: 75.0, count: 3, onTrack: true },    // SE gate friends
    { u: -39.5, v: 75.0, count: 3, onTrack: true },   // SW gate parents
    { u: -39.5, v: -75.0, count: 2, onTrack: true },  // NW gate joggers
    { u: OUTER_R + 9.2, v: -55.0, count: 3, onTrack: false }, // calisthenics group
    { u: OUTER_R + 8.8, v: -3.0, count: 3, onTrack: false },  // behind bleachers
    { u: -74.0, v: -24.0, count: 4, onTrack: false }, // Farmers Market north shoppers
    { u: -74.0, v: -8.0, count: 3, onTrack: false },  // Farmers Market south shoppers
  ];
  for (let gi = 0; gi < socialDefs.length; gi++) {
    const def = socialDefs[gi];
    const centerP = uvToLocal(originX, originZ, def.u, def.v);
    const cLL = localToLngLat(centerP.x, centerP.z);
    const gy = def.onTrack ? trackSurfaceY : getTerrainY(cLL.lng, cLL.lat);
    const circleR = def.count >= 4 ? 1.08 : def.count === 3 ? 0.92 : 0.72;
    const memberPos: Array<{ x: number; z: number }> = [];

    for (let mi = 0; mi < def.count; mi++) {
      const ang = (mi / def.count) * Math.PI * 2 + gi * 0.7;
      const mx = centerP.x + Math.cos(ang) * circleR;
      const mz = centerP.z + Math.sin(ang) * circleR;
      memberPos.push({ x: mx, z: mz });
      poolA.push({
        kind: 'talker',
        scale: 1.15 + rand() * 0.10,
        phase: gi * 1.9 + mi * 1.31,
        radius: 0, dist: 0, speed: 0, dir: 1,
        freq: 0, lean: 0, legAmp: 0, armAmp: 0, armBias: 0, bobAmp: 0,
        x: mx, y: gy, z: mz,
        yaw: Math.atan2(centerP.x - mx, centerP.z - mz),
        groupId: gi,
        memberIdx: mi,
        groupCenterX: centerP.x,
        groupCenterZ: centerP.z,
        strollerSlot: -1, dogSlot: -1, chatSide: 0,
      });
    }
    socialGroups.push({
      cx: centerP.x,
      cz: centerP.z,
      memberCount: def.count,
      seed: gi * 2.37,
      memberPos,
    });
  }

  // 10. 6 Infield Pickup Soccer Players (2 teams of 3) + 1 Animated Soccer Ball
  const soccerHomeUV: ReadonlyArray<readonly [number, number, number]> = [
    [-9.5, -18.0, 0], [8.5, -11.0, 0], [-1.0, -4.5, 0], // Team A (coral)
    [9.5, 16.0, 1], [-8.0, 11.0, 1], [1.5, 4.5, 1],     // Team B (cobalt)
  ];
  const soccerPlayers: Array<{ actorIdx: number; baseX: number; baseZ: number; team: number; phase: number }> = [];
  for (let i = 0; i < soccerHomeUV.length; i++) {
    const [su, sv, team] = soccerHomeUV[i];
    const sp = uvToLocal(originX, originZ, su, sv);
    const actorIdx = poolA.length;
    soccerPlayers.push({ actorIdx, baseX: sp.x, baseZ: sp.z, team, phase: i * 1.43 });
    poolA.push({
      kind: 'soccer',
      scale: 1.20,
      phase: i * 1.43,
      radius: 0, dist: 0, speed: 0, dir: 1,
      freq: 8.2, lean: 0.11, legAmp: 0.5, armAmp: 0.5, armBias: -0.35, bobAmp: 0.055,
      x: sp.x, y: trackSurfaceY, z: sp.z, yaw: 0,
      groupId: -1, memberIdx: 0, groupCenterX: 0, groupCenterZ: 0,
      strollerSlot: -1, dogSlot: -1, chatSide: 0,
    });
  }

  // Soccer ball mesh
  const ballGeo = new THREE.SphereGeometry(0.18, 10, 8);
  const ballMat = new THREE.MeshLambertMaterial({ color: '#f7f7f2' });
  const ballMesh = new THREE.Mesh(ballGeo, ballMat);
  ballMesh.frustumCulled = false;
  crowdGroup.add(ballMesh);
  disposables.push(ballGeo, ballMat);

  // Pool A InstancedMeshes (10 draw calls for ~102 articulated people + strollers + dogs + shadows!)
  const countA = poolA.length;
  const torsoGeo = new THREE.BoxGeometry(0.36, 0.54, 0.22);
  torsoGeo.translate(0, 0.27, 0);
  const headGeo = new THREE.SphereGeometry(0.145, 8, 7);
  const hairGeo = buildHairCapGeometry();
  const legGeo = buildHipLegGeometry();
  const armGeo = buildShoulderArmGeometry();
  const shadowGeo = new THREE.CircleGeometry(0.46, 10);
  shadowGeo.rotateX(-Math.PI / 2);
  const strollerGeo = buildStrollerGeometry();
  const dogGeo = buildDogGeometry();

  const whiteInstMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const legInstMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#0d1117',
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  const propMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const dogMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });

  const torsoInst = new THREE.InstancedMesh(torsoGeo, whiteInstMat, countA);
  const headInst = new THREE.InstancedMesh(headGeo, whiteInstMat, countA);
  const hairInst = new THREE.InstancedMesh(hairGeo, whiteInstMat, countA);
  const leftLegInst = new THREE.InstancedMesh(legGeo, legInstMat, countA);
  const rightLegInst = new THREE.InstancedMesh(legGeo, legInstMat, countA);
  const leftArmInst = new THREE.InstancedMesh(armGeo, whiteInstMat, countA);
  const rightArmInst = new THREE.InstancedMesh(armGeo, whiteInstMat, countA);
  const shadowInst = new THREE.InstancedMesh(shadowGeo, shadowMat, countA);
  const strollerInst = new THREE.InstancedMesh(strollerGeo, propMat, strollerCount);
  const dogInst = new THREE.InstancedMesh(dogGeo, dogMat, dogCount);

  for (const m of [
    torsoInst, headInst, hairInst, leftLegInst, rightLegInst,
    leftArmInst, rightArmInst, shadowInst, strollerInst, dogInst,
  ]) {
    m.frustumCulled = false;
    crowdGroup.add(m);
  }
  disposables.push(
    torsoGeo, headGeo, hairGeo, legGeo, armGeo, shadowGeo, strollerGeo, dogGeo,
    whiteInstMat, legInstMat, shadowMat, propMat, dogMat,
  );

  for (let i = 0; i < countA; i++) {
    const a = poolA[i];
    const shirtHex = a.kind === 'soccer'
      ? (soccerPlayers[i - (countA - soccerPlayers.length)]?.team === 0 ? '#e04a3d' : '#2e74cc')
      : SHIRT_PALETTE[i % SHIRT_PALETTE.length];
    _tmpColor.set(shirtHex);
    torsoInst.setColorAt(i, _tmpColor);
    leftArmInst.setColorAt(i, _tmpColor);
    rightArmInst.setColorAt(i, _tmpColor);

    _tmpColor.set(SKIN_TONES[(i * 3 + 1) % SKIN_TONES.length]);
    headInst.setColorAt(i, _tmpColor);

    _tmpColor.set(HAIR_TONES[(i * 5 + 2) % HAIR_TONES.length]);
    hairInst.setColorAt(i, _tmpColor);

    // Subtle neutral pant tint preserving bright white sneakers
    const shade = 0.86 + (i % 4) * 0.06;
    _tmpColor.setRGB(shade, shade, shade + 0.02);
    leftLegInst.setColorAt(i, _tmpColor);
    rightLegInst.setColorAt(i, _tmpColor);
  }
  for (let d = 0; d < dogCount; d++) {
    _tmpColor.set(DOG_COATS[d % DOG_COATS.length]);
    dogInst.setColorAt(d, _tmpColor);
  }
  for (const m of [torsoInst, headInst, hairInst, leftLegInst, rightLegInst, leftArmInst, rightArmInst, dogInst]) {
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  // Build Pool B Seated People roster (~42 people)
  const seatedActors: SeatedActor[] = [];
  // 18 Bleacher Spectators
  for (let i = 0; i < layout.bleacherSeats.length; i++) {
    const bs = layout.bleacherSeats[i];
    seatedActors.push({
      x: bs.x, y: bs.y + 0.05, z: bs.z,
      yaw: bs.facingYaw,
      isBlanket: false,
      isBleacher: true,
      phase: i * 1.17,
      groupId: bs.groupId,
      chatSide: bs.neighborYawOffset > 0 ? 1 : bs.neighborYawOffset < 0 ? -1 : 0,
    });
  }
  // 12 Park Bench Sitters
  for (let bi = 0; bi < layout.benches.length; bi++) {
    const b = layout.benches[bi];
    const rx = -Math.cos(b.facingYaw);
    const rz = Math.sin(b.facingYaw);
    for (let s = 0; s < b.sitters; s++) {
      const off = b.sitters === 2 ? (s === 0 ? -0.45 : 0.45) : 0;
      seatedActors.push({
        x: b.x + rx * off,
        y: b.y + 0.46 + 0.05, // hip resting directly on bench seat top
        z: b.z + rz * off,
        yaw: b.facingYaw,
        isBlanket: false,
        isBleacher: false,
        phase: bi * 2.1 + s * 1.5,
        groupId: 100 + bi,
        chatSide: b.sitters === 2 ? (s === 0 ? 1 : -1) : 0,
      });
    }
  }
  // 12 Sunny Lawn Blanket Sitters (3 per blanket)
  for (let i = 0; i < layout.blankets.length; i++) {
    const bl = layout.blankets[i];
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2 + bl.angle;
      const mx = bl.x + Math.cos(ang) * 0.85;
      const mz = bl.z + Math.sin(ang) * 0.85;
      seatedActors.push({
        x: mx,
        y: bl.y + 0.06,
        z: mz,
        yaw: Math.atan2(bl.x - mx, bl.z - mz),
        isBlanket: true,
        isBleacher: false,
        phase: i * 1.8 + k * 1.1,
        groupId: 200 + i,
        chatSide: k % 2 === 0 ? 1 : -1,
      });
    }
  }
  // 4 Turf-edge Yoga / Stretching Mat Sitters facing east toward soccer pitch
  const eastFacingYaw = Math.atan2(PARK_UX, PARK_UZ);
  for (let i = 0; i < YOGA_MAT_SPOTS.length; i++) {
    const [mu, mv] = YOGA_MAT_SPOTS[i];
    const mp = uvToLocal(originX, originZ, mu, mv);
    seatedActors.push({
      x: mp.x,
      y: trackSurfaceY + 0.08,
      z: mp.z,
      yaw: eastFacingYaw,
      isBlanket: true,
      isBleacher: false,
      phase: i * 1.63 + 0.4,
      groupId: 300 + Math.floor(i / 2),
      chatSide: i < 2 ? (i === 0 ? 1 : -1) : 0,
    });
  }

  // Pool B InstancedMeshes (6 draw calls for ~42 articulated seated people!)
  const countB = seatedActors.length;
  const seatedLowerGeo = buildSeatedLowerGeometry();
  const seatedLowerInst = new THREE.InstancedMesh(seatedLowerGeo, legInstMat, countB);
  const seatedTorsoInst = new THREE.InstancedMesh(torsoGeo, whiteInstMat, countB);
  const seatedHeadInst = new THREE.InstancedMesh(headGeo, whiteInstMat, countB);
  const seatedHairInst = new THREE.InstancedMesh(hairGeo, whiteInstMat, countB);
  const seatedLeftArmInst = new THREE.InstancedMesh(armGeo, whiteInstMat, countB);
  const seatedRightArmInst = new THREE.InstancedMesh(armGeo, whiteInstMat, countB);

  for (const m of [
    seatedLowerInst, seatedTorsoInst, seatedHeadInst,
    seatedHairInst, seatedLeftArmInst, seatedRightArmInst,
  ]) {
    m.frustumCulled = false;
    crowdGroup.add(m);
  }
  disposables.push(seatedLowerGeo);

  for (let i = 0; i < countB; i++) {
    _tmpColor.set(SHIRT_PALETTE[(i + 5) % SHIRT_PALETTE.length]);
    seatedTorsoInst.setColorAt(i, _tmpColor);
    seatedLeftArmInst.setColorAt(i, _tmpColor);
    seatedRightArmInst.setColorAt(i, _tmpColor);

    _tmpColor.set(SKIN_TONES[(i * 2 + 3) % SKIN_TONES.length]);
    seatedHeadInst.setColorAt(i, _tmpColor);

    _tmpColor.set(HAIR_TONES[(i * 4 + 1) % HAIR_TONES.length]);
    seatedHairInst.setColorAt(i, _tmpColor);

    const shade = 0.85 + (i % 4) * 0.06;
    _tmpColor.setRGB(shade, shade, shade + 0.02);
    seatedLowerInst.setColorAt(i, _tmpColor);
  }
  for (const m of [seatedLowerInst, seatedTorsoInst, seatedHeadInst, seatedHairInst, seatedLeftArmInst, seatedRightArmInst]) {
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  // Zero-alloc scratch objects for animate()
  const _pos = new THREE.Vector3();
  const _hipPos = new THREE.Vector3();
  const _localOff = new THREE.Vector3();
  const _partPos = new THREE.Vector3();
  const _baseQuat = new THREE.Quaternion();
  const _torsoQuat = new THREE.Quaternion();
  const _partQuat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scale = new THREE.Vector3();
  const _mat4 = new THREE.Matrix4();

  const composePart = (
    inst: THREE.InstancedMesh,
    index: number,
    baseX: number,
    baseY: number,
    baseZ: number,
    parentQuat: THREE.Quaternion,
    ox: number,
    oy: number,
    oz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
  ) => {
    _localOff.set(ox * sx, oy * sy, oz * sz).applyQuaternion(parentQuat);
    _partPos.set(baseX + _localOff.x, baseY + _localOff.y, baseZ + _localOff.z);
    _euler.set(rx, ry, rz, 'YXZ');
    _partQuat.setFromEuler(_euler);
    _partQuat.premultiply(parentQuat);
    _scale.set(sx, sy, sz);
    _mat4.compose(_partPos, _partQuat, _scale);
    inst.setMatrixAt(index, _mat4);
  };

  // Seed static Pool B lower bodies once
  for (let i = 0; i < countB; i++) {
    const s = seatedActors[i];
    const sc = 1.15;
    _euler.set(0, s.yaw, 0);
    _baseQuat.setFromEuler(_euler);
    _scale.set(sc, s.isBlanket ? sc * 0.42 : sc, s.isBlanket ? sc * 1.15 : sc);
    _partPos.set(s.x, s.isBlanket ? s.y - 0.05 : s.y, s.z);
    _mat4.compose(_partPos, _baseQuat, _scale);
    seatedLowerInst.setMatrixAt(i, _mat4);
  }
  seatedLowerInst.instanceMatrix.needsUpdate = true;

  const updateSeatedPool = (time: number) => {
    for (let i = 0; i < countB; i++) {
      const s = seatedActors[i];
      const sc = 1.15;
      const sway = Math.sin(time * 1.2 + s.phase) * 0.035;
      const lean = s.isBleacher ? 0.06 + Math.sin(time * 0.7 + s.phase) * 0.04 : 0.04 + sway;
      _euler.set(lean, s.yaw, sway * 0.5, 'YXZ');
      _torsoQuat.setFromEuler(_euler);
      _scale.set(sc, sc, sc);
      _partPos.set(s.x, s.y, s.z);
      _mat4.compose(_partPos, _torsoQuat, _scale);
      seatedTorsoInst.setMatrixAt(i, _mat4);

      // Head yaw: bleacher spectators scan the straightaway; chatting neighbors look toward each other!
      const isSpeaking = s.chatSide !== 0 && ((Math.floor(time * 0.45 + s.groupId) % 2) === (s.chatSide > 0 ? 0 : 1));
      const headYaw = s.isBleacher
        ? Math.sin(time * 0.55 + s.phase * 0.6) * 0.42 + s.chatSide * 0.25
        : s.chatSide * 0.36 + Math.sin(time * 0.9 + s.phase) * 0.14;
      const headPitch = isSpeaking
        ? Math.sin(time * 4.2 + s.phase) * 0.08
        : Math.max(0, Math.sin(time * 2.1 + s.phase)) * 0.11;

      composePart(seatedHeadInst, i, s.x, s.y, s.z, _torsoQuat, 0, 0.68, 0, headPitch, headYaw, 0, sc, sc, sc);
      composePart(seatedHairInst, i, s.x, s.y, s.z, _torsoQuat, 0, 0.68, 0, headPitch, headYaw, 0, sc, sc, sc);

      const leftArmRx = isSpeaking ? -0.68 + Math.sin(time * 4.8 + s.phase) * 0.28 : -0.42;
      const rightArmRx = isSpeaking ? -0.52 + Math.cos(time * 4.3 + s.phase) * 0.22 : -0.38;
      composePart(seatedLeftArmInst, i, s.x, s.y, s.z, _torsoQuat, 0.22, 0.47, 0.02, leftArmRx, 0, 0.08, sc, sc, sc);
      composePart(seatedRightArmInst, i, s.x, s.y, s.z, _torsoQuat, -0.22, 0.47, 0.02, rightArmRx, 0, -0.08, sc, sc, sc);
    }
    seatedTorsoInst.instanceMatrix.needsUpdate = true;
    seatedHeadInst.instanceMatrix.needsUpdate = true;
    seatedHairInst.instanceMatrix.needsUpdate = true;
    seatedLeftArmInst.instanceMatrix.needsUpdate = true;
    seatedRightArmInst.instanceMatrix.needsUpdate = true;
  };

  // Soccer ball passing state (smooth parabolic arcs between the 6 infield players)
  const passSequence = [0, 2, 1, 3, 5, 4];
  const PASS_DURATION = 1.65;

  const updatePoolA = (dt: number, time: number, stepOnly: boolean) => {
    // Update soccer ball position first so players can pivot toward it
    const passStep = time / PASS_DURATION;
    const passIdx = Math.floor(passStep) % passSequence.length;
    const passT = passStep - Math.floor(passStep);
    const fromP = soccerPlayers[passSequence[passIdx]];
    const toP = soccerPlayers[passSequence[(passIdx + 1) % passSequence.length]];
    const ballX = fromP.baseX + (toP.baseX - fromP.baseX) * passT;
    const ballZ = fromP.baseZ + (toP.baseZ - fromP.baseZ) * passT;
    const ballY = trackSurfaceY + 0.18 + Math.sin(passT * Math.PI) * 1.65;
    if (!stepOnly) {
      ballMesh.position.set(ballX, ballY, ballZ);
      ballMesh.rotation.x = time * 6;
      ballMesh.rotation.z = time * 4;
    }

    for (let i = 0; i < countA; i++) {
      const a = poolA[i];
      const sc = a.scale;

      if (a.speed > 0 && a.radius > 0) {
        a.dist += a.speed * a.dir * dt;
      }
      if (stepOnly) continue;

      let px = a.x;
      let py = a.y;
      let pz = a.z;
      let yaw = a.yaw;
      let bob = 0;
      let torsoLean = a.lean;
      let torsoRoll = 0;
      let legSwing = 0;
      let lArmRx = a.armBias;
      let rArmRx = a.armBias;
      let lArmRz = 0.06;
      let rArmRz = -0.06;
      let headYaw = 0;
      let headPitch = 0;

      if (a.kind === 'talker') {
        const g = socialGroups[a.groupId];
        const activeSpeaker = Math.floor(time * 0.42 + g.seed) % g.memberCount;
        const isSpeaking = a.memberIdx === activeSpeaker;
        if (isSpeaking) {
          lArmRx = -0.78 + Math.sin(time * 5.2 + a.phase) * 0.34;
          rArmRx = -0.66 + Math.cos(time * 4.7 + a.phase) * 0.32;
          lArmRz = 0.12 + Math.sin(time * 3.1 + a.phase) * 0.08;
          rArmRz = -0.12 - Math.cos(time * 3.1 + a.phase) * 0.08;
          torsoRoll = Math.sin(time * 2.2 + a.phase) * 0.04;
          torsoLean = 0.05;
          headPitch = Math.sin(time * 4.5 + a.phase) * 0.09;
        } else {
          lArmRx = -0.12;
          rArmRx = -0.08;
          const spPos = g.memberPos[activeSpeaker];
          const toSpeaker = Math.atan2(spPos.x - px, spPos.z - pz);
          let rel = toSpeaker - yaw;
          while (rel > Math.PI) rel -= Math.PI * 2;
          while (rel < -Math.PI) rel += Math.PI * 2;
          headYaw = Math.max(-0.55, Math.min(0.55, rel * 0.8));
          headPitch = Math.max(0, Math.sin(time * 2.4 + a.phase)) * 0.15;
          torsoRoll = Math.sin(time * 0.9 + a.phase) * 0.025;
        }
      } else if (a.kind === 'soccer') {
        const sp = soccerPlayers[i - (countA - soccerPlayers.length)];
        const ox = Math.cos(time * 0.9 + sp.phase) * 2.1;
        const oz = Math.sin(time * 1.1 + sp.phase) * 2.1;
        px = sp.baseX + ox;
        pz = sp.baseZ + oz;
        py = trackSurfaceY;
        yaw = Math.atan2(ballX - px, ballZ - pz);
        const cyc = time * a.freq + a.phase;
        bob = Math.abs(Math.sin(cyc)) * a.bobAmp;
        legSwing = Math.sin(cyc) * a.legAmp;
        lArmRx = legSwing * a.armAmp + a.armBias;
        rArmRx = -legSwing * a.armAmp + a.armBias;
      } else {
        const tangentYaw = sampleTrackOval(originX, originZ, a.radius, a.dist, trackSurfaceY, _pos);
        px = _pos.x;
        py = _pos.y;
        pz = _pos.z;
        yaw = a.dir > 0 ? tangentYaw : tangentYaw + Math.PI;
        const cyc = time * a.freq + a.phase;
        bob = Math.abs(Math.sin(cyc)) * a.bobAmp;
        legSwing = Math.sin(cyc) * a.legAmp;
        // Opposite phase arm swing! (Remember: negative rx swings forward +Z)
        lArmRx = legSwing * a.armAmp + a.armBias;
        rArmRx = -legSwing * a.armAmp + a.armBias;
        if (a.chatSide !== 0) {
          headYaw = a.chatSide * (0.28 + Math.sin(time * 0.9 + a.phase) * 0.14);
        }
        if (a.kind === 'sprinter' || a.kind === 'pack_runner') {
          torsoRoll = Math.sin(cyc) * 0.04;
        }
      }

      const hipY = py + 0.74 * sc + bob;
      _hipPos.set(px, hipY, pz);

      _euler.set(0, yaw, 0, 'YXZ');
      _baseQuat.setFromEuler(_euler);

      _euler.set(torsoLean, yaw, torsoRoll, 'YXZ');
      _torsoQuat.setFromEuler(_euler);

      // Torso pivoted at hip
      _scale.set(sc, sc, sc);
      _mat4.compose(_hipPos, _torsoQuat, _scale);
      torsoInst.setMatrixAt(i, _mat4);

      // Head & Hair/Cap attached to top of torso
      composePart(headInst, i, px, hipY, pz, _torsoQuat, 0, 0.68, 0, headPitch, headYaw, 0, sc, sc, sc);
      composePart(hairInst, i, px, hipY, pz, _torsoQuat, 0, 0.68, 0, headPitch, headYaw, 0, sc, sc, sc);

      // Legs pivoted at hip (negative rx swings forward +Z)
      composePart(leftLegInst, i, px, hipY, pz, _baseQuat, 0.10, 0, 0, -legSwing, 0, 0, sc, sc, sc);
      composePart(rightLegInst, i, px, hipY, pz, _baseQuat, -0.10, 0, 0, legSwing, 0, 0, sc, sc, sc);

      // Arms pivoted at shoulders
      composePart(leftArmInst, i, px, hipY, pz, _torsoQuat, 0.22, 0.47, 0, lArmRx, 0, lArmRz, sc, sc, sc);
      composePart(rightArmInst, i, px, hipY, pz, _torsoQuat, -0.22, 0.47, 0, rArmRx, 0, rArmRz, sc, sc, sc);

      // Soft ground shadow
      _euler.set(0, yaw, 0);
      _partQuat.setFromEuler(_euler);
      _partPos.set(px, py + 0.04, pz);
      _scale.set(1.0, 1.0, 1.0);
      _mat4.compose(_partPos, _partQuat, _scale);
      shadowInst.setMatrixAt(i, _mat4);

      // Paired stroller (0.78m ahead along +Z of parent)
      if (a.strollerSlot >= 0) {
        const fx = Math.sin(yaw);
        const fz = Math.cos(yaw);
        _partPos.set(px + fx * 0.78, py + bob * 0.25, pz + fz * 0.78);
        _scale.set(1.05, 1.05, 1.05);
        _mat4.compose(_partPos, _partQuat, _scale);
        strollerInst.setMatrixAt(a.strollerSlot, _mat4);
      }

      // Paired dog (trotting ahead-right)
      if (a.dogSlot >= 0) {
        const fx = Math.sin(yaw);
        const fz = Math.cos(yaw);
        const rx = -fz;
        const rz = fx;
        const dogBob = Math.abs(Math.sin(time * 9.0 + a.phase)) * 0.04;
        _partPos.set(px + fx * 0.85 - rx * 0.55, py + dogBob, pz + fz * 0.85 - rz * 0.55);
        _scale.set(1.05, 1.05, 1.05);
        _mat4.compose(_partPos, _partQuat, _scale);
        dogInst.setMatrixAt(a.dogSlot, _mat4);
      }
    }

    if (!stepOnly) {
      torsoInst.instanceMatrix.needsUpdate = true;
      headInst.instanceMatrix.needsUpdate = true;
      hairInst.instanceMatrix.needsUpdate = true;
      leftLegInst.instanceMatrix.needsUpdate = true;
      rightLegInst.instanceMatrix.needsUpdate = true;
      leftArmInst.instanceMatrix.needsUpdate = true;
      rightArmInst.instanceMatrix.needsUpdate = true;
      shadowInst.instanceMatrix.needsUpdate = true;
      strollerInst.instanceMatrix.needsUpdate = true;
      dogInst.instanceMatrix.needsUpdate = true;
    }
  };

  // Seed initial transforms so first visible frame has no zero-scale artifacts
  updatePoolA(0, 0, false);
  updateSeatedPool(0);

  // Tight bounding boxes for frustum & distance culling
  trackGroup.updateMatrixWorld(true);
  const trackBounds = new THREE.Box3().setFromObject(trackGroup);
  trackBounds.expandByScalar(10);

  lawnGroup.updateMatrixWorld(true);
  const lawnBounds = new THREE.Box3().setFromObject(lawnGroup);
  lawnBounds.expandByScalar(12);

  const crowdBounds = trackBounds.clone().union(lawnBounds);
  crowdBounds.expandByScalar(8);

  root.add(trackGroup, lawnGroup, crowdGroup);

  const subZones: McCarrenSubZone[] = [
    { object: trackGroup, bounds: trackBounds, kind: 'track' },
    { object: lawnGroup, bounds: lawnBounds, kind: 'lawn' },
    { object: crowdGroup, bounds: crowdBounds, kind: 'crowd' },
  ];

  const animate = (
    dt: number,
    time: number,
    _playerX: number,
    _playerZ: number,
    cameraMode: string,
  ): void => {
    const safeDt = Math.min(dt, 0.08);
    if (crowdGroup.visible && cameraMode !== 'overhead') {
      updatePoolA(safeDt, time, false);
      updateSeatedPool(time);
    } else {
      updatePoolA(safeDt, time, true);
    }
  };

  const dispose = (): void => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return { group: root, subZones, animate, dispose };
}
