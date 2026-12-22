import * as THREE from 'three';
import { lngLatToLocal, localToLngLat } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

export interface BqePromenadeHandle {
  group: THREE.Group;
  animate: (dt: number, time: number) => void;
  corridorBounds?: Array<{ object: THREE.Object3D; bounds: THREE.Box3 }>;
}

export interface BqeCollisionResult {
  lng: number;
  lat: number;
  collided: boolean;
  normalX: number;
  normalZ: number;
  kind: 'none' | 'railing' | 'bqe-wall' | 'viaduct-pier' | 'stairs';
}

export interface PromenadeStairDef {
  name: string;
  sCenter: number;
  halfWidth: number;
}

export interface PromenadeProjection {
  s: number;
  /** Signed lateral offset in meters: positive = West (toward river/Manhattan), negative = East (toward Heights bluff) */
  u: number;
  dist: number;
  nx: number;
  nz: number;
  tx: number;
  tz: number;
  inSpan: boolean;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
  idx: number[];
}

interface Pt2 {
  x: number;
  z: number;
}

interface RibbonNode {
  x: number;
  z: number;
  /** Unit tangent along polyline (roughly increasing index) */
  tx: number;
  tz: number;
  /** Unit normal pointing left/west when heading north (tz, -tx) */
  nx: number;
  nz: number;
  /** Miter scale along (nx, nz) to keep ribbon width constant around bends */
  miter: number;
  /** Cumulative arc length in meters */
  s: number;
}

interface CorridorPath {
  nodes: RibbonNode[];
  totalLen: number;
  sample: (s: number, lateralOffset: number) => {
    x: number;
    z: number;
    tx: number;
    tz: number;
    nx: number;
    nz: number;
  };
}

export const PROMENADE_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-73.99945, 40.6914],
  [-73.99928, 40.6930],
  [-73.99898, 40.6943],
  [-73.99858, 40.6952],
  [-73.99808, 40.6960],
  [-73.99752, 40.6972],
  [-73.99702, 40.6984],
  [-73.99655, 40.6995],
  [-73.99588, 40.70005],
  [-73.99535, 40.7007],
];

const DUMBO_VIADUCT_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-73.99535, 40.7007],
  [-73.9918, 40.7016],
  [-73.9882, 40.7013],
  [-73.9840, 40.7002],
  [-73.9790, 40.6988],
];

const WILLIAMSBURG_VIADUCT_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-73.9588, 40.7068],
  [-73.9562, 40.7095],
  [-73.9535, 40.7124],
  [-73.9502, 40.7155],
  [-73.9465, 40.7186],
];

export const PROMENADE_DECK_Y = 21.0;
const TIER1_DECK_Y = 7.8;
const TIER2_DECK_Y = 14.2;

// Exact surveyed Brooklyn Heights street entrances along the Promenade (arc-length meters from south end)
const PROMENADE_ENTRANCES: ReadonlyArray<{ name: string; sMin: number; sMax: number }> = [
  { name: 'Remsen St', sMin: 354, sMax: 374 },
  { name: 'Montague St', sMin: 422, sMax: 454 }, // Main plaza: flagpole + coffee & croissant cart
  { name: 'Pierrepont Pl', sMin: 502, sMax: 531 },
  { name: 'Pierrepont St', sMin: 549, sMax: 603 }, // Straight west from Brooklyn Heights spawn
  { name: 'Clark St', sMin: 817, sMax: 847 },
  { name: 'Pineapple St', sMin: 894, sMax: 912 },
  { name: 'Orange St', sMin: 990, sMax: 1016 },
  { name: 'Cranberry St', sMin: 1064, sMax: 1084 },
];

// Harness-accessible Bluff Staircases linking Furman St / Brooklyn Bridge Park directly to the Promenade
export const PROMENADE_BLUFF_STAIRS: ReadonlyArray<PromenadeStairDef> = [
  { name: 'Montague Bluff Stairs', sCenter: 404, halfWidth: 2.6 },
  { name: 'Pierrepont Bluff Stairs', sCenter: 620, halfWidth: 2.6 },
  { name: 'Clark Bluff Stairs', sCenter: 860, halfWidth: 2.6 },
];

export const STAIR_TOP_U = 5.5;
export const STAIR_BOTTOM_U = 23.5;

const MONTAGUE_FLAGPOLE_S = 434;
const MONTAGUE_COFFEE_CART_S = 445;

const _tmpColor = new THREE.Color();

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], col: [], idx: [] };
}

function hexRgb(hex: string, shade = 1.0): [number, number, number] {
  _tmpColor.set(hex);
  return [_tmpColor.r * shade, _tmpColor.g * shade, _tmpColor.b * shade];
}

function accumToGeometry(acc: GeomAccum): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  const vertCount = acc.pos.length / 3;
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.setIndex(
    vertCount > 65535
      ? new THREE.Uint32BufferAttribute(acc.idx, 1)
      : new THREE.Uint16BufferAttribute(acc.idx, 1),
  );
  geo.computeBoundingSphere();
  return geo;
}

function makeMesh(acc: GeomAccum, mat: THREE.Material, name: string): THREE.Mesh | null {
  const geo = accumToGeometry(acc);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

function pushTri(
  acc: GeomAccum,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  r: number,
  g: number,
  b: number,
): void {
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b);
  acc.idx.push(base, base + 1, base + 2);
}

function pushQuad(
  acc: GeomAccum,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
  nx: number,
  ny: number,
  nz: number,
  r: number,
  g: number,
  b: number,
): void {
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b, r, g, b);
  acc.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function pushBox(
  acc: GeomAccum,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  rotY: number,
  hex: string,
  shadeTop = 1.06,
  shadeSide = 0.94,
  shadeBot = 0.72,
): void {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);

  const xf = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    cy + ly,
    cz - lx * sin + lz * cos,
  ];
  const nxf = (lx: number, ly: number, lz: number): [number, number, number] => [
    lx * cos + lz * sin,
    ly,
    -lx * sin + lz * cos,
  ];

  const [rt, gt, bt] = hexRgb(hex, shadeTop);
  const [rb, gb, bb] = hexRgb(hex, shadeBot);
  const [rs1, gs1, bs1] = hexRgb(hex, shadeSide * 1.03);
  const [rs2, gs2, bs2] = hexRgb(hex, shadeSide * 0.92);
  const [rs3, gs3, bs3] = hexRgb(hex, shadeSide * 0.98);
  const [rs4, gs4, bs4] = hexRgb(hex, shadeSide * 0.89);

  const p0 = xf(-hw, -hh, -hd);
  const p1 = xf(hw, -hh, -hd);
  const p2 = xf(hw, -hh, hd);
  const p3 = xf(-hw, -hh, hd);
  const p4 = xf(-hw, hh, -hd);
  const p5 = xf(hw, hh, -hd);
  const p6 = xf(hw, hh, hd);
  const p7 = xf(-hw, hh, hd);

  // Top (+y)
  pushQuad(acc, p4[0], p4[1], p4[2], p7[0], p7[1], p7[2], p6[0], p6[1], p6[2], p5[0], p5[1], p5[2], 0, 1, 0, rt, gt, bt);
  // Bottom (-y)
  pushQuad(acc, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], 0, -1, 0, rb, gb, bb);
  // +X
  const nPx = nxf(1, 0, 0);
  pushQuad(acc, p1[0], p1[1], p1[2], p5[0], p5[1], p5[2], p6[0], p6[1], p6[2], p2[0], p2[1], p2[2], nPx[0], nPx[1], nPx[2], rs1, gs1, bs1);
  // -X
  const nNx = nxf(-1, 0, 0);
  pushQuad(acc, p3[0], p3[1], p3[2], p7[0], p7[1], p7[2], p4[0], p4[1], p4[2], p0[0], p0[1], p0[2], nNx[0], nNx[1], nNx[2], rs2, gs2, bs2);
  // +Z
  const nPz = nxf(0, 0, 1);
  pushQuad(acc, p2[0], p2[1], p2[2], p6[0], p6[1], p6[2], p7[0], p7[1], p7[2], p3[0], p3[1], p3[2], nPz[0], nPz[1], nPz[2], rs3, gs3, bs3);
  // -Z
  const nNz = nxf(0, 0, -1);
  pushQuad(acc, p0[0], p0[1], p0[2], p4[0], p4[1], p4[2], p5[0], p5[1], p5[2], p1[0], p1[1], p1[2], nNz[0], nNz[1], nNz[2], rs4, gs4, bs4);
}

/**
 * Push a rectangular prism aligned to a local frame (origin = center of base, right=nx/nz, fwd=tx/tz).
 */
function pushAlignedBox(
  acc: GeomAccum,
  originX: number,
  originZ: number,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  yMin: number,
  yMax: number,
  hex: string,
  shadeTop = 1.06,
  shadeSide = 0.94,
  shadeBot = 0.72,
): void {
  const pt = (u: number, y: number, v: number): [number, number, number] => [
    originX + nx * u + tx * v,
    y,
    originZ + nz * u + tz * v,
  ];
  const p0 = pt(uMin, yMin, vMin);
  const p1 = pt(uMax, yMin, vMin);
  const p2 = pt(uMax, yMin, vMax);
  const p3 = pt(uMin, yMin, vMax);
  const p4 = pt(uMin, yMax, vMin);
  const p5 = pt(uMax, yMax, vMin);
  const p6 = pt(uMax, yMax, vMax);
  const p7 = pt(uMin, yMax, vMax);

  const [rt, gt, bt] = hexRgb(hex, shadeTop);
  const [rb, gb, bb] = hexRgb(hex, shadeBot);
  const [ru1, gu1, bu1] = hexRgb(hex, shadeSide * 1.02);
  const [ru2, gu2, bu2] = hexRgb(hex, shadeSide * 0.90);
  const [rv1, gv1, bv1] = hexRgb(hex, shadeSide * 0.97);
  const [rv2, gv2, bv2] = hexRgb(hex, shadeSide * 0.92);

  // Right-handed basis (n, y, t) since n x y = t:
  // Top (+y): (+t) x (+n) = +y
  pushQuad(acc, p4[0], p4[1], p4[2], p7[0], p7[1], p7[2], p6[0], p6[1], p6[2], p5[0], p5[1], p5[2], 0, 1, 0, rt, gt, bt);
  // Bottom (-y): (+n) x (+t) = -y
  pushQuad(acc, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], 0, -1, 0, rb, gb, bb);
  // +u (+n): (+y) x (+t) = +n
  pushQuad(acc, p1[0], p1[1], p1[2], p5[0], p5[1], p5[2], p6[0], p6[1], p6[2], p2[0], p2[1], p2[2], nx, 0, nz, ru1, gu1, bu1);
  // -u (-n): (-t) x (+y) = -n
  pushQuad(acc, p3[0], p3[1], p3[2], p7[0], p7[1], p7[2], p4[0], p4[1], p4[2], p0[0], p0[1], p0[2], -nx, 0, -nz, ru2, gu2, bu2);
  // +v (+t): (+y) x (-n) = +t
  pushQuad(acc, p2[0], p2[1], p2[2], p6[0], p6[1], p6[2], p7[0], p7[1], p7[2], p3[0], p3[1], p3[2], tx, 0, tz, rv1, gv1, bv1);
  // -v (-t): (+y) x (+n) = -t
  pushQuad(acc, p0[0], p0[1], p0[2], p4[0], p4[1], p4[2], p5[0], p5[1], p5[2], p1[0], p1[1], p1[2], -tx, 0, -tz, rv2, gv2, bv2);
}

/**
 * Push a sloped concrete brace / strut quad prism connecting (u0,y0) to (u1,y1) of thickness along v.
 */
function pushBrace(
  acc: GeomAccum,
  originX: number,
  originZ: number,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  u0: number,
  y0: number,
  u1: number,
  y1: number,
  halfThickY: number,
  halfWidthV: number,
  hex: string,
): void {
  const pt = (u: number, y: number, v: number): [number, number, number] => [
    originX + nx * u + tx * v,
    y,
    originZ + nz * u + tz * v,
  ];
  const a0 = pt(u0, y0 - halfThickY, -halfWidthV);
  const a1 = pt(u1, y1 - halfThickY, -halfWidthV);
  const a2 = pt(u1, y1 + halfThickY, -halfWidthV);
  const a3 = pt(u0, y0 + halfThickY, -halfWidthV);
  const b0 = pt(u0, y0 - halfThickY, halfWidthV);
  const b1 = pt(u1, y1 - halfThickY, halfWidthV);
  const b2 = pt(u1, y1 + halfThickY, halfWidthV);
  const b3 = pt(u0, y0 + halfThickY, halfWidthV);

  const du = u1 - u0;
  const dy = y1 - y0;
  const dLen = Math.hypot(du, dy) || 1;
  const snx = (-dy / dLen) * nx;
  const sny = du / dLen;
  const snz = (-dy / dLen) * nz;

  const [rs, gs, bs] = hexRgb(hex, 0.92);
  const [rt, gt, bt] = hexRgb(hex, 1.02);
  const [rb, gb, bb] = hexRgb(hex, 0.72);

  pushQuad(acc, a0[0], a0[1], a0[2], a3[0], a3[1], a3[2], a2[0], a2[1], a2[2], a1[0], a1[1], a1[2], -tx, 0, -tz, rs, gs, bs);
  pushQuad(acc, b1[0], b1[1], b1[2], b2[0], b2[1], b2[2], b3[0], b3[1], b3[2], b0[0], b0[1], b0[2], tx, 0, tz, rs, gs, bs);
  pushQuad(acc, a3[0], a3[1], a3[2], b3[0], b3[1], b3[2], b2[0], b2[1], b2[2], a2[0], a2[1], a2[2], snx, sny, snz, rt, gt, bt);
  pushQuad(acc, b0[0], b0[1], b0[2], a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], -snx, -sny, -snz, rb, gb, bb);
}

function pushCylinderApprox(
  acc: GeomAccum,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  height: number,
  sides: number,
  hex: string,
): void {
  const hy = height * 0.5;
  const [rSide, gSide, bSide] = hexRgb(hex, 0.95);
  const [rTop, gTop, bTop] = hexRgb(hex, 1.08);

  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const mx = Math.cos((a0 + a1) * 0.5);
    const mz = Math.sin((a0 + a1) * 0.5);

    pushQuad(
      acc,
      cx + c0 * radius, cy - hy, cz + s0 * radius,
      cx + c0 * radius, cy + hy, cz + s0 * radius,
      cx + c1 * radius, cy + hy, cz + s1 * radius,
      cx + c1 * radius, cy - hy, cz + s1 * radius,
      mx, 0, mz,
      rSide, gSide, bSide,
    );
    pushTri(
      acc,
      cx, cy + hy, cz,
      cx + c1 * radius, cy + hy, cz + s1 * radius,
      cx + c0 * radius, cy + hy, cz + s0 * radius,
      0, 1, 0,
      rTop, gTop, bTop,
    );
  }
}

function pushOctaGlobe(
  acc: GeomAccum,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  hex: string,
): void {
  const [r, g, b] = hexRgb(hex, 1.0);
  const top: [number, number, number] = [cx, cy + radius, cz];
  const bot: [number, number, number] = [cx, cy - radius, cz];
  const ring: Array<[number, number, number]> = [
    [cx + radius, cy, cz],
    [cx, cy, cz + radius],
    [cx - radius, cy, cz],
    [cx, cy, cz - radius],
  ];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const d = ring[(i + 1) % 4];
    pushTri(acc, top[0], top[1], top[2], d[0], d[1], d[2], a[0], a[1], a[2], 0, 1, 0, r, g, b);
    pushTri(acc, bot[0], bot[1], bot[2], a[0], a[1], a[2], d[0], d[1], d[2], 0, -1, 0, r, g, b);
  }
}

function buildCorridorPath(coords: ReadonlyArray<readonly [number, number]>): CorridorPath {
  const pts: Pt2[] = coords.map(([lng, lat]) => lngLatToLocal(lng, lat));
  const segT: Array<{ tx: number; tz: number; nx: number; nz: number; len: number }> = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    const dz = pts[i + 1].z - pts[i].z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    // West / Left normal when facing North (tx=0, tz=-1 -> nx=-1, nz=0)
    const nx = tz;
    const nz = -tx;
    segT.push({ tx, tz, nx, nz, len });
  }

  const nodes: RibbonNode[] = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) s += segT[i - 1].len;
    let tx: number;
    let tz: number;
    let nx: number;
    let nz: number;
    let miter = 1;

    if (i === 0) {
      ({ tx, tz, nx, nz } = segT[0]);
    } else if (i === pts.length - 1) {
      ({ tx, tz, nx, nz } = segT[segT.length - 1]);
    } else {
      const a = segT[i - 1];
      const b = segT[i];
      const tLen = Math.hypot(a.tx + b.tx, a.tz + b.tz) || 1;
      tx = (a.tx + b.tx) / tLen;
      tz = (a.tz + b.tz) / tLen;
      nx = tz;
      nz = -tx;
      const dot = nx * b.nx + nz * b.nz;
      miter = Math.min(1.45, 1 / Math.max(0.55, dot));
    }

    nodes.push({ x: pts[i].x, z: pts[i].z, tx, tz, nx, nz, miter, s });
  }

  const totalLen = s;

  const sample = (targetS: number, lateralOffset: number) => {
    const clamped = Math.max(0, Math.min(totalLen, targetS));
    let idx = 0;
    while (idx < nodes.length - 2 && nodes[idx + 1].s < clamped) {
      idx++;
    }
    const a = nodes[idx];
    const b = nodes[idx + 1];
    const segLen = Math.max(1e-5, b.s - a.s);
    const f = (clamped - a.s) / segLen;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const nx = tz;
    const nz = -tx;
    return {
      x: a.x + dx * f + nx * lateralOffset,
      z: a.z + dz * f + nz * lateralOffset,
      tx,
      tz,
      nx,
      nz,
    };
  };

  return { nodes, totalLen, sample };
}

/**
 * Extrude a closed rectangular cross-section ribbon along a corridor path.
 * uMin/uMax are offsets along (nx, nz) where positive = West/left, negative = East/right.
 */
function pushRibbonBox(
  acc: GeomAccum,
  path: CorridorPath,
  uMin: number,
  uMax: number,
  yBot: number,
  yTop: number,
  hex: string,
  shadeTop = 1.04,
  shadeSide = 0.92,
  shadeBot = 0.70,
): void {
  const [rt, gt, bt] = hexRgb(hex, shadeTop);
  const [rb, gb, bb] = hexRgb(hex, shadeBot);
  const [rl, gl, bl] = hexRgb(hex, shadeSide * 1.02);
  const [rr, gr, br] = hexRgb(hex, shadeSide * 0.88);

  const nodes = path.nodes;
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const snx = tz;
    const snz = -tx;

    const aMin = uMin * a.miter;
    const aMax = uMax * a.miter;
    const bMin = uMin * b.miter;
    const bMax = uMax * b.miter;

    const ax0 = a.x + a.nx * aMin;
    const az0 = a.z + a.nz * aMin;
    const ax1 = a.x + a.nx * aMax;
    const az1 = a.z + a.nz * aMax;
    const bx0 = b.x + b.nx * bMin;
    const bz0 = b.z + b.nz * bMin;
    const bx1 = b.x + b.nx * bMax;
    const bz1 = b.z + b.nz * bMax;

    // Top (+y)
    pushQuad(acc, ax0, yTop, az0, bx0, yTop, bz0, bx1, yTop, bz1, ax1, yTop, az1, 0, 1, 0, rt, gt, bt);
    // Bottom (-y)
    pushQuad(acc, ax1, yBot, az1, bx1, yBot, bz1, bx0, yBot, bz0, ax0, yBot, az0, 0, -1, 0, rb, gb, bb);
    // uMax side (+n)
    pushQuad(acc, ax1, yBot, az1, ax1, yTop, az1, bx1, yTop, bz1, bx1, yBot, bz1, snx, 0, snz, rl, gl, bl);
    // uMin side (-n)
    pushQuad(acc, bx0, yBot, bz0, bx0, yTop, bz0, ax0, yTop, az0, ax0, yBot, az0, -snx, 0, -snz, rr, gr, br);

    if (i === 0) {
      pushQuad(acc, ax0, yBot, az0, ax0, yTop, az0, ax1, yTop, az1, ax1, yBot, az1, -tx, 0, -tz, rr, gr, br);
    }
    if (i === nodes.length - 2) {
      pushQuad(acc, bx1, yBot, bz1, bx1, yTop, bz1, bx0, yTop, bz0, bx0, yBot, bz0, tx, 0, tz, rl, gl, bl);
    }
  }
}

/**
 * Push a thin top-surface strip (e.g., asphalt, stone paving, lane marking) along a corridor path.
 */
function pushRibbonTopStrip(
  acc: GeomAccum,
  path: CorridorPath,
  uMin: number,
  uMax: number,
  y: number,
  hex: string,
  shade = 1.0,
): void {
  const [cr, cg, cb] = hexRgb(hex, shade);
  const nodes = path.nodes;
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const ax0 = a.x + a.nx * (uMin * a.miter);
    const az0 = a.z + a.nz * (uMin * a.miter);
    const ax1 = a.x + a.nx * (uMax * a.miter);
    const az1 = a.z + a.nz * (uMax * a.miter);
    const bx0 = b.x + b.nx * (uMin * b.miter);
    const bz0 = b.z + b.nz * (uMin * b.miter);
    const bx1 = b.x + b.nx * (uMax * b.miter);
    const bz1 = b.z + b.nz * (uMax * b.miter);
    pushQuad(acc, ax0, y, az0, bx0, y, bz0, bx1, y, bz1, ax1, y, az1, 0, 1, 0, cr, cg, cb);
  }
}

function pushDashedLine(
  acc: GeomAccum,
  path: CorridorPath,
  lateralOffset: number,
  width: number,
  y: number,
  dashLen: number,
  gapLen: number,
  hex: string,
): void {
  const step = dashLen + gapLen;
  for (let s = 4; s < path.totalLen - dashLen - 2; s += step) {
    const p = path.sample(s + dashLen * 0.5, lateralOffset);
    pushAlignedBox(
      acc,
      p.x,
      p.z,
      p.tx,
      p.tz,
      p.nx,
      p.nz,
      -width * 0.5,
      width * 0.5,
      -dashLen * 0.5,
      dashLen * 0.5,
      y,
      y + 0.05,
      hex,
      1.0,
      1.0,
      1.0,
    );
  }
}

function pushSignGantry(
  steelAcc: GeomAccum,
  path: CorridorPath,
  s: number,
  uMin: number,
  uMax: number,
  deckY: number,
  signWidth: number,
  signHeight: number,
): void {
  const p = path.sample(s, 0);
  const topY = deckY + 6.4;
  // Left & right steel gantry legs
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, uMin - 0.35, uMin + 0.15, -0.25, 0.25, deckY, topY, '#495854');
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, uMax - 0.15, uMax + 0.35, -0.25, 0.25, deckY, topY, '#495854');
  // Overhead steel truss beams
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, uMin - 0.2, uMax + 0.2, -0.22, 0.22, topY - 0.35, topY + 0.1, '#586762');
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, uMin - 0.2, uMax + 0.2, -0.22, 0.22, topY - 1.5, topY - 1.15, '#586762');
  // NYC DOT highway green sign panel (#1f6c47)
  const midU = (uMin + uMax) * 0.5;
  pushAlignedBox(
    steelAcc,
    p.x,
    p.z,
    p.tx,
    p.tz,
    p.nx,
    p.nz,
    midU - signWidth * 0.5,
    midU + signWidth * 0.5,
    -0.36,
    0.36,
    topY - 0.9 - signHeight * 0.5,
    topY - 0.9 + signHeight * 0.5,
    '#1f6c47',
    1.0,
    1.04,
    0.85,
  );
  // Thin silver border frame strip at top/bottom of sign panel
  pushAlignedBox(
    steelAcc,
    p.x,
    p.z,
    p.tx,
    p.tz,
    p.nx,
    p.nz,
    midU - signWidth * 0.5,
    midU + signWidth * 0.5,
    -0.4,
    0.4,
    topY - 0.9 + signHeight * 0.5 - 0.14,
    topY - 0.9 + signHeight * 0.5 + 0.04,
    '#cfd8d3',
    1.0,
    1.0,
    1.0,
  );
}

export function isInsidePromenadeEntrance(s: number, margin = 0): boolean {
  for (let i = 0; i < PROMENADE_ENTRANCES.length; i++) {
    const e = PROMENADE_ENTRANCES[i];
    if (s >= e.sMin - margin && s <= e.sMax + margin) return true;
  }
  return false;
}

/**
 * Classic 1939 NYC World's Fair park bench: curved weathered wood slats + black cast-iron
 * circular-loop armrests and curved legs. Faces West (+u, toward Manhattan skyline).
 */
function pushWorldsFairBench(
  matteAcc: GeomAccum,
  steelAcc: GeomAccum,
  originX: number,
  originZ: number,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  uCenter: number,
  deckY: number,
  length = 2.45,
): void {
  const hl = length * 0.5;
  const ironHex = '#1e2226';
  const woodLight = '#8b7359';
  const woodMid = '#7a634b';
  const woodDark = '#6b5540';

  // 3 stepped seat wood slats (front to back, facing +u West)
  pushAlignedBox(matteAcc, originX, originZ, tx, tz, nx, nz, uCenter + 0.12, uCenter + 0.30, -hl, hl, deckY + 0.43, deckY + 0.48, woodLight);
  pushAlignedBox(matteAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.08, uCenter + 0.10, -hl, hl, deckY + 0.41, deckY + 0.46, woodMid);
  pushAlignedBox(matteAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.28, uCenter - 0.10, -hl, hl, deckY + 0.40, deckY + 0.45, woodDark);

  // 3 gently reclined backrest wood slats (on -u East side)
  pushAlignedBox(matteAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.35, uCenter - 0.27, -hl, hl, deckY + 0.54, deckY + 0.67, woodDark);
  pushAlignedBox(matteAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.41, uCenter - 0.33, -hl, hl, deckY + 0.70, deckY + 0.83, woodMid);
  pushAlignedBox(matteAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.47, uCenter - 0.39, -hl, hl, deckY + 0.86, deckY + 0.99, woodLight);

  // Cast-iron legs & iconic circular-loop armrests (left, center, right)
  const legOffsets = [-hl + 0.16, 0, hl - 0.16];
  for (let i = 0; i < legOffsets.length; i++) {
    const lv = legOffsets[i];
    // Front & rear legs + lower crossbar
    pushAlignedBox(steelAcc, originX, originZ, tx, tz, nx, nz, uCenter + 0.16, uCenter + 0.24, lv - 0.035, lv + 0.035, deckY, deckY + 0.44, ironHex);
    pushAlignedBox(steelAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.32, uCenter - 0.24, lv - 0.035, lv + 0.035, deckY, deckY + 0.44, ironHex);
    pushAlignedBox(steelAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.28, uCenter + 0.20, lv - 0.025, lv + 0.025, deckY + 0.22, deckY + 0.27, ironHex);
    // Curved backrest spine
    pushAlignedBox(steelAcc, originX, originZ, tx, tz, nx, nz, uCenter - 0.46, uCenter - 0.34, lv - 0.03, lv + 0.03, deckY + 0.44, deckY + 0.98, ironHex);

    // Signature World's Fair circular-loop cast-iron armrest (6-segment ring)
    const armU = uCenter - 0.05;
    const armY = deckY + 0.62;
    const armR = 0.21;
    const segs = 6;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2;
      const a1 = ((k + 1) / segs) * Math.PI * 2;
      const u0 = armU + Math.cos(a0) * armR;
      const y0 = armY + Math.sin(a0) * armR;
      const u1 = armU + Math.cos(a1) * armR;
      const y1 = armY + Math.sin(a1) * armR;
      pushAlignedBox(
        steelAcc,
        originX,
        originZ,
        tx,
        tz,
        nx,
        nz,
        Math.min(u0, u1) - 0.022,
        Math.max(u0, u1) + 0.022,
        lv - 0.028,
        lv + 0.028,
        Math.min(y0, y1) - 0.022,
        Math.max(y0, y1) + 0.022,
        ironHex,
      );
    }
  }
}

/**
 * Iconic NYC Parks cylindrical dark-green/black slatted litter basket.
 */
function pushTrashBasket(
  steelAcc: GeomAccum,
  x: number,
  deckY: number,
  z: number,
): void {
  pushCylinderApprox(steelAcc, x, deckY + 0.44, z, 0.27, 0.88, 8, '#1e2c24');
  // Top rim hoop & bottom base ring
  pushCylinderApprox(steelAcc, x, deckY + 0.88, z, 0.30, 0.06, 8, '#151f1a');
  pushCylinderApprox(steelAcc, x, deckY + 0.05, z, 0.29, 0.10, 8, '#151f1a');
}

/**
 * Classic NYC Parks fluted dark-iron lamppost with glowing acorn luminaire.
 */
function pushPromenadeLamppost(
  steelAcc: GeomAccum,
  lampAcc: GeomAccum,
  x: number,
  deckY: number,
  z: number,
): void {
  const ironHex = '#1d2422';
  // Stepped octagonal/fluted cast-iron base
  pushCylinderApprox(steelAcc, x, deckY + 0.14, z, 0.24, 0.28, 6, ironHex);
  pushCylinderApprox(steelAcc, x, deckY + 0.56, z, 0.16, 0.58, 6, ironHex);
  // Slender tapered column
  pushCylinderApprox(steelAcc, x, deckY + 2.35, z, 0.075, 3.05, 6, ironHex);
  // Decorative capital collar
  pushCylinderApprox(steelAcc, x, deckY + 3.92, z, 0.16, 0.14, 6, ironHex);
  // Warm glowing acorn lantern globe
  pushOctaGlobe(lampAcc, x, deckY + 4.22, z, 0.26, '#fff3cf');
  // Dark-iron finial cap above luminaire
  pushCylinderApprox(steelAcc, x, deckY + 4.52, z, 0.15, 0.09, 6, ironHex);
  pushCylinderApprox(steelAcc, x, deckY + 4.62, z, 0.05, 0.14, 5, ironHex);
}

/**
 * Mature overhanging London plane tree (or spring flowering tree) rooted in the east garden strip.
 */
function pushPromenadeTree(
  matteAcc: GeomAccum,
  originX: number,
  originZ: number,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  uBase: number,
  deckY: number,
  seed: number,
  flowering: boolean,
): void {
  const frac = (n: number) => {
    const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const scale = 0.88 + frac(1) * 0.34;
  const trunkH = 4.6 * scale;
  const bx = originX + nx * uBase;
  const bz = originZ + nz * uBase;

  // Mottled London plane bark trunk (warm olive-grey tan)
  pushCylinderApprox(matteAcc, bx, deckY + trunkH * 0.5, bz, 0.30 * scale, trunkH, 6, '#7a7364');
  // Root flare
  pushCylinderApprox(matteAcc, bx, deckY + 0.35, bz, 0.44 * scale, 0.7, 6, '#6b6457');

  // Angled main limb leaning gently west (+u) over the Promenade benches
  const limbEndX = bx + nx * (1.8 * scale) + tx * ((frac(2) - 0.5) * 1.4);
  const limbEndZ = bz + nz * (1.8 * scale) + tz * ((frac(2) - 0.5) * 1.4);
  pushBrace(
    matteAcc,
    originX,
    originZ,
    tx,
    tz,
    nx,
    nz,
    uBase,
    deckY + trunkH * 0.72,
    uBase + 2.1 * scale,
    deckY + trunkH + 1.5 * scale,
    0.16 * scale,
    0.16 * scale,
    '#6f685a',
  );

  // Multi-tiered lush foliage canopy (or soft spring pink/ivory blossoms)
  const greens = flowering
    ? ['#f0c6d1', '#e8afc0', '#f7dce3', '#5c8248']
    : ['#3c6234', '#49733d', '#578548', '#33552c'];

  const lobes: Array<[number, number, number, number, number]> = [
    // [duWest, dvAlong, dyAboveTrunk, radius, colorIdx]
    [0.4 * scale, 0.0, 1.8 * scale, 2.7 * scale, 0],
    [2.1 * scale, 0.9 * scale, 2.2 * scale, 2.4 * scale, 1],
    [1.8 * scale, -1.2 * scale, 1.9 * scale, 2.2 * scale, 2],
    [-0.9 * scale, 1.3 * scale, 2.4 * scale, 2.3 * scale, 1],
    [-0.7 * scale, -1.1 * scale, 2.8 * scale, 2.1 * scale, 3],
    [0.9 * scale, 0.1 * scale, 3.6 * scale, 2.1 * scale, 2],
  ];

  for (let i = 0; i < lobes.length; i++) {
    const [du, dv, dy, r, ci] = lobes[i];
    const cx = bx + nx * du + tx * dv;
    const cz = bz + nz * du + tz * dv;
    const cy = deckY + trunkH + dy;
    pushOctaGlobe(matteAcc, cx, cy, cz, r, greens[ci]);
  }
  // Subtle crown accent near overhanging branch tip
  pushOctaGlobe(matteAcc, limbEndX, deckY + trunkH + 2.1 * scale, limbEndZ, 1.85 * scale, greens[2]);
}

/**
 * Montague Street Flagpole Monument (Genevieve Beavers Earle tribute) + Four Chimneys marker.
 */
function pushMontagueFlagpoleAndPlaque(
  matteAcc: GeomAccum,
  steelAcc: GeomAccum,
  path: CorridorPath,
  deckY: number,
): void {
  const fp = path.sample(MONTAGUE_FLAGPOLE_S, -1.15);
  // Two-stepped octagonal granite pedestal
  pushCylinderApprox(matteAcc, fp.x, deckY + 0.16, fp.z, 1.15, 0.32, 8, '#c5beb2');
  pushCylinderApprox(matteAcc, fp.x, deckY + 0.56, fp.z, 0.72, 0.52, 8, '#b5aea2');
  // Bronze dedication collar
  pushCylinderApprox(steelAcc, fp.x, deckY + 0.88, fp.z, 0.34, 0.16, 8, '#7a633b');
  // Tall white/silver tapered flagpole rising 11m above deck
  pushCylinderApprox(steelAcc, fp.x, deckY + 6.35, fp.z, 0.085, 10.9, 6, '#e6e8ea');
  // Gold finial ball atop flagpole
  pushOctaGlobe(steelAcc, fp.x, deckY + 11.95, fp.z, 0.22, '#e2b548');

  // Four Chimneys House historic granite marker boulder just south-east of the flagpole
  const mp = path.sample(MONTAGUE_FLAGPOLE_S - 9, -4.1);
  pushAlignedBox(matteAcc, mp.x, mp.z, mp.tx, mp.tz, mp.nx, mp.nz, -0.55, 0.55, -0.75, 0.75, deckY, deckY + 0.22, '#bdb6aa');
  pushAlignedBox(matteAcc, mp.x, mp.z, mp.tx, mp.tz, mp.nx, mp.nz, -0.40, 0.40, -0.56, 0.56, deckY + 0.22, deckY + 0.96, '#8f8a82');
  pushAlignedBox(steelAcc, mp.x, mp.z, mp.tx, mp.tz, mp.nx, mp.nz, 0.38, 0.44, -0.38, 0.38, deckY + 0.42, deckY + 0.84, '#6e5834');
}

/**
 * Promenade Coffee & Croissant Cart + Parisian Skyline Bistro Seating Nook
 * positioned at the sunny Montague Street Overlook Plaza (s = MONTAGUE_COFFEE_CART_S).
 */
function pushPromenadeCoffeeCart(
  matteAcc: GeomAccum,
  steelAcc: GeomAccum,
  lampAcc: GeomAccum,
  path: CorridorPath,
  deckY: number,
): void {
  const p = path.sample(MONTAGUE_COFFEE_CART_S, 0);
  const cartU = -4.85; // Tucked neatly along the east plaza apron so strolling lane stays wide open

  // Warm stone café patio pad beneath the cart & bistro tables
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.4, -1.6, -5.2, 5.2, deckY + 0.01, deckY + 0.05, '#cfc6b6');

  // --- Artisan Walnut Espresso & Croissant Cart ---
  // Main walnut wooden cart body
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.65, cartU + 0.65, -1.45, 1.45, deckY + 0.28, deckY + 1.18, '#7b4f2e', 1.06, 0.94, 0.76);
  // Inset recessed front wood panel & brass trim strip
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU + 0.64, cartU + 0.69, -1.18, 1.18, deckY + 0.42, deckY + 1.02, '#643d22');
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.68, cartU + 0.72, -1.48, 1.48, deckY + 1.16, deckY + 1.22, '#cfa144');
  // White marble countertop
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.72, cartU + 0.78, -1.55, 1.55, deckY + 1.22, deckY + 1.30, '#f0ece4');

  // Spoked vintage wheels at cart ends
  for (const wv of [-1.2, 1.2]) {
    const wp = path.sample(MONTAGUE_COFFEE_CART_S + wv, cartU);
    pushCylinderApprox(steelAcc, wp.x, deckY + 0.36, wp.z, 0.36, 0.14, 8, '#23272a');
    pushCylinderApprox(steelAcc, wp.x, deckY + 0.36, wp.z, 0.12, 0.18, 6, '#cfa144');
  }

  // Four slender brass/iron canopy posts
  for (const pu of [cartU - 0.62, cartU + 0.64]) {
    for (const pv of [-1.42, 1.42]) {
      pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, pu - 0.035, pu + 0.035, pv - 0.035, pv + 0.035, deckY + 1.28, deckY + 2.75, '#b88e3d');
    }
  }

  // Forest-green & cream striped pitched canvas canopy awning
  const stripeCount = 9;
  const canopyLen = 3.5;
  const stripeLen = canopyLen / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const v0 = -canopyLen * 0.5 + i * stripeLen;
    const v1 = v0 + stripeLen;
    const stripeHex = i % 2 === 0 ? '#1f533c' : '#f3ece0';
    // Pitched awning roof + decorative scalloped valance
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.95, cartU + 1.05, v0, v1, deckY + 2.72, deckY + 3.04, stripeHex, 1.08, 0.95, 0.80);
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU + 0.98, cartU + 1.06, v0, v1, deckY + 2.52, deckY + 2.74, stripeHex, 1.0, 0.94, 0.80);
  }
  // Warm café lights tucked under the awning
  for (const lv of [-0.9, 0, 0.9]) {
    const lp = path.sample(MONTAGUE_COFFEE_CART_S + lv, cartU + 0.68);
    pushOctaGlobe(lampAcc, lp.x, deckY + 2.56, lp.z, 0.13, '#ffe9a8');
  }

  // Gleaming brass/chrome espresso machine on south half of counter
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.35, cartU + 0.25, -1.15, -0.35, deckY + 1.30, deckY + 1.82, '#d8b460');
  pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU + 0.25, cartU + 0.38, -1.05, -0.45, deckY + 1.46, deckY + 1.66, '#303438');
  // Porcelain cup stack atop machine
  const cupP = path.sample(MONTAGUE_COFFEE_CART_S - 0.75, cartU);
  pushCylinderApprox(matteAcc, cupP.x, deckY + 1.92, cupP.z, 0.08, 0.18, 6, '#f6f2ea');

  // Glass-framed pastry display case with golden-brown butter croissants on north half of counter
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.25, cartU + 0.45, 0.15, 1.15, deckY + 1.30, deckY + 1.36, '#643d22');
  // Wooden pastry case corner mullions
  for (const mu of [cartU - 0.24, cartU + 0.44]) {
    for (const mv of [0.16, 1.14]) {
      pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, mu - 0.025, mu + 0.025, mv - 0.025, mv + 0.025, deckY + 1.34, deckY + 1.86, '#7b4f2e');
    }
  }
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.25, cartU + 0.45, 0.15, 1.15, deckY + 1.82, deckY + 1.88, '#7b4f2e');
  // Golden flaky croissants inside display case!
  for (const cv of [0.35, 0.65, 0.95]) {
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.05, cartU + 0.26, cv - 0.10, cv + 0.10, deckY + 1.38, deckY + 1.52, '#d98c36', 1.12, 0.96, 0.80);
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU - 0.02, cartU + 0.22, cv - 0.08, cv + 0.08, deckY + 1.62, deckY + 1.74, '#e09a44', 1.12, 0.96, 0.80);
  }

  // Sidewalk A-frame chalkboard menu sign next to cart
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU + 0.72, cartU + 1.18, -2.55, -2.05, deckY, deckY + 0.96, '#5c3c24');
  pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, cartU + 0.78, cartU + 1.20, -2.48, -2.12, deckY + 0.18, deckY + 0.88, '#262b28');

  // --- Two Parisian Marble-Top Bistro Tables with Espresso Cups & Croissants ---
  for (const tv of [-3.3, 3.1]) {
    const tp = path.sample(MONTAGUE_COFFEE_CART_S + tv, -3.15);
    // Cast-iron pedestal base & stem
    pushCylinderApprox(steelAcc, tp.x, deckY + 0.04, tp.z, 0.28, 0.08, 6, '#1f2428');
    pushCylinderApprox(steelAcc, tp.x, deckY + 0.38, tp.z, 0.05, 0.68, 6, '#1f2428');
    // Round marble tabletop with brass rim
    pushCylinderApprox(steelAcc, tp.x, deckY + 0.74, tp.z, 0.44, 0.05, 10, '#cfa144');
    pushCylinderApprox(matteAcc, tp.x, deckY + 0.755, tp.z, 0.41, 0.04, 10, '#f4efe6');
    // Latte mug & golden croissant on the table!
    pushCylinderApprox(matteAcc, tp.x + p.nx * 0.14, deckY + 0.83, tp.z + p.nz * 0.14, 0.06, 0.12, 6, '#e8dfd2');
    pushAlignedBox(matteAcc, tp.x, tp.z, p.tx, p.tz, p.nx, p.nz, -0.18, -0.02, -0.12, 0.12, deckY + 0.78, deckY + 0.87, '#d98c36');

    // Paired Parisian bistro chairs flanking each table
    for (const cSide of [-0.72, 0.72]) {
      const cp = path.sample(MONTAGUE_COFFEE_CART_S + tv + cSide, -3.15);
      pushCylinderApprox(matteAcc, cp.x, deckY + 0.44, cp.z, 0.21, 0.05, 8, '#8d5b34');
      pushCylinderApprox(steelAcc, cp.x, deckY + 0.22, cp.z, 0.17, 0.42, 4, '#1f2428');
      pushAlignedBox(
        steelAcc,
        cp.x,
        cp.z,
        p.tx,
        p.tz,
        p.nx,
        p.nz,
        -0.16,
        0.16,
        cSide > 0 ? 0.14 : -0.20,
        cSide > 0 ? 0.20 : -0.14,
        deckY + 0.46,
        deckY + 0.88,
        '#1f2428',
      );
    }
  }
}

function buildTripleCantileverPromenade(
  matteAcc: GeomAccum,
  steelAcc: GeomAccum,
  lampAcc: GeomAccum,
  path: CorridorPath,
): void {
  // Convention for path (running South -> North):
  // +u (nx, nz) = West (toward Manhattan / East River / Furman St)
  // -u (-nx, -nz) = East (toward Brooklyn Heights bluff)

  const t1Y = TIER1_DECK_Y;
  const t2Y = TIER2_DECK_Y;
  const deckY = PROMENADE_DECK_Y;

  // --- East Bluff Concrete Retaining Wall (y = -2..deckY) ---
  pushRibbonBox(matteAcc, path, -9.2, -5.4, -2.0, deckY, '#aba395', 1.02, 0.90, 0.72);
  // East landscaped terrace skirt extending back into the bluff so the coarse DEM never shows a gap
  pushRibbonBox(matteAcc, path, -16.5, -7.6, 12.0, deckY - 0.04, '#5a7846', 1.02, 0.88, 0.72);

  // --- Lower Furman St Solid Embankment & Architectural Retaining Wall under Tier 1 ---
  // Matches real BQE triple cantilever photos: continuous weathered concrete base wall along Furman St
  pushRibbonBox(matteAcc, path, -5.4, 7.1, -2.0, t1Y - 1.0, '#9d968a', 0.98, 0.88, 0.70);
  // Granite base plinth along Furman St curb
  pushRibbonBox(matteAcc, path, 6.85, 7.55, -2.0, 1.8, '#878177', 1.02, 0.90, 0.75);

  // Decorative concrete buttress pilasters, cantilevered under-deck brackets & architectural ribs every 14m
  for (let s = 8; s < path.totalLen - 4; s += 14) {
    const p = path.sample(s, 0);
    // Furman St retaining wall pilaster rib
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, 6.8, 7.65, -0.85, 0.85, -2.0, t1Y - 0.95, '#aba396');
    // Buttress pier running full height along bluff wall edge
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -5.6, -4.4, -1.0, 1.0, t1Y - 1.0, deckY - 1.1, '#b8b0a2');
    // Tier 2 support column rising from Tier 1 east edge
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.4, -3.1, -0.65, 0.65, t1Y, t2Y - 1.0, '#b2aaa0');
    // Tier 2 diagonal cantilever bracket
    pushBrace(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -3.8, t1Y + 2.8, 4.4, t2Y - 1.1, 0.42, 0.60, '#9c9589');
    // Tier 3 Promenade overhang cantilever bracket
    pushBrace(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.6, t2Y + 3.2, 2.6, deckY - 1.2, 0.44, 0.60, '#a69f92');
    // Tier 3 east retaining wall column between Tier 2 and Promenade
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -5.8, -4.5, -0.75, 0.75, t2Y, deckY - 1.1, '#b5ada0');
  }

  // --- Tier 1: Southbound BQE Highway Deck (y = 7.8m, width 11.5m, offset west) ---
  pushRibbonBox(matteAcc, path, -3.25, 8.25, t1Y - 1.1, t1Y, '#9d9689', 1.0, 0.88, 0.66);
  pushRibbonTopStrip(matteAcc, path, -2.55, 7.55, t1Y + 0.04, '#2d2c2b', 1.0);
  // Concrete outer curb + authentic dark steel two-bar highway guardrail (matching real BQE photos)
  pushRibbonBox(matteAcc, path, 7.55, 8.25, t1Y, t1Y + 0.55, '#b8b1a5', 1.04, 0.92, 0.78);
  pushRibbonBox(steelAcc, path, 7.82, 8.12, t1Y + 0.78, t1Y + 0.92, '#2d3236', 1.05, 0.92, 0.76);
  pushRibbonBox(steelAcc, path, 7.82, 8.12, t1Y + 1.12, t1Y + 1.26, '#2d3236', 1.05, 0.92, 0.76);
  pushRibbonBox(matteAcc, path, -3.25, -2.45, t1Y, t1Y + 1.1, '#c4bdb1', 1.02, 0.90, 0.78);
  pushDashedLine(matteAcc, path, 2.5, 0.22, t1Y + 0.05, 3.6, 5.4, '#e6e1d4');
  pushRibbonTopStrip(matteAcc, path, 7.1, 7.3, t1Y + 0.06, '#d9a438', 1.0);

  // --- Tier 2: Northbound BQE Highway Deck (y = 14.2m, width 11.5m, stacked above Tier 1) ---
  pushRibbonBox(matteAcc, path, -5.25, 6.25, t2Y - 1.1, t2Y, '#a49d90', 1.0, 0.89, 0.67);
  pushRibbonTopStrip(matteAcc, path, -4.55, 5.55, t2Y + 0.04, '#2f2e2d', 1.0);
  // Concrete curb + dark steel two-bar highway guardrail
  pushRibbonBox(matteAcc, path, 5.55, 6.25, t2Y, t2Y + 0.55, '#beb7ab', 1.04, 0.92, 0.78);
  pushRibbonBox(steelAcc, path, 5.82, 6.12, t2Y + 0.78, t2Y + 0.92, '#2d3236', 1.05, 0.92, 0.76);
  pushRibbonBox(steelAcc, path, 5.82, 6.12, t2Y + 1.12, t2Y + 1.26, '#2d3236', 1.05, 0.92, 0.76);
  pushRibbonBox(matteAcc, path, -5.25, -4.45, t2Y, t2Y + 1.1, '#c4bdb1', 1.02, 0.90, 0.78);
  pushDashedLine(matteAcc, path, 0.5, 0.22, t2Y + 0.05, 3.6, 5.4, '#e6e1d4');
  pushRibbonTopStrip(matteAcc, path, -4.2, -4.0, t2Y + 0.06, '#d9a438', 1.0);

  // Vertical steel guardrail posts on Tier 1 & Tier 2
  for (let s = 4; s < path.totalLen - 2; s += 4.5) {
    const p = path.sample(s, 0);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, 7.86, 8.08, -0.07, 0.07, t1Y + 0.5, t1Y + 1.3, '#2d3236');
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, 5.86, 6.08, -0.07, 0.07, t2Y + 0.5, t2Y + 1.3, '#2d3236');
  }

  // Overhead highway green sign gantries on Tier 2
  const gantryFractions = [0.22, 0.54, 0.84];
  for (const f of gantryFractions) {
    pushSignGantry(steelAcc, path, path.totalLen * f, -4.8, 5.8, t2Y, 6.4, 2.1);
  }

  // --- Tier 3: Photo-Accurate Brooklyn Heights Promenade Esplanade (y = 21.0m) ---
  // Main cantilevered concrete deck slab (u = -7.8 to +3.8m)
  pushRibbonBox(matteAcc, path, -7.8, 3.8, deckY - 1.2, deckY, '#b5ada0', 1.04, 0.92, 0.70);
  // Weathered cantilevered cornice lip & fascia band along west edge
  pushRibbonBox(matteAcc, path, 3.55, 3.98, deckY - 0.68, deckY + 0.08, '#c8c0b2', 1.06, 0.94, 0.78);
  pushRibbonBox(matteAcc, path, 3.68, 3.94, deckY - 1.08, deckY - 0.68, '#9e978b', 1.0, 0.88, 0.72);

  // Authentic multi-zone Promenade paving (matching Wikimedia Commons photos):
  // 1) West granite/bluestone flagstone viewing apron (u = +1.35 to +3.45m)
  pushRibbonTopStrip(matteAcc, path, 1.35, 3.45, deckY + 0.02, '#bab6ae', 1.02);
  // 2) Crisp light granite divider strip separating viewing apron from hex walkway
  pushRibbonTopStrip(matteAcc, path, 1.15, 1.35, deckY + 0.03, '#d4d0c7', 1.02);
  // 3) Main NYC Parks cool-grey hexagonal asphalt paver esplanade (u = -4.35 to +1.15m)
  pushRibbonTopStrip(matteAcc, path, -4.35, 1.15, deckY + 0.02, '#787b80', 1.0);
  // Subtle inner edge granite border along east garden curb
  pushRibbonTopStrip(matteAcc, path, -4.35, -4.15, deckY + 0.03, '#c8c4bc', 1.0);
  // Low beveled granite coping curb beneath the west wrought-iron railing
  pushRibbonBox(matteAcc, path, 3.35, 3.82, deckY, deckY + 0.28, '#c4beb3', 1.05, 0.92, 0.75);

  // Transverse bluestone flagstone joint lines on the west apron & subtle hex-paver course bands
  for (let s = 3; s < path.totalLen - 2; s += 3.0) {
    const p = path.sample(s, 0);
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, 1.36, 3.36, -0.04, 0.04, deckY + 0.02, deckY + 0.035, '#959188');
  }

  // --- Iconic Black Wrought-Iron West Railing (with rounded-cap newels, spear finials & stair openings) ---
  const railU = 3.58;
  const railHex = '#1d2125';
  const isInStairOpening = (s: number, pad = 0): boolean => {
    for (let i = 0; i < PROMENADE_BLUFF_STAIRS.length; i++) {
      const st = PROMENADE_BLUFF_STAIRS[i];
      if (Math.abs(s - st.sCenter) <= st.halfWidth + pad) return true;
    }
    return false;
  };

  // Top bar, upper accent rail, and bottom rail (broken cleanly across bluff stair openings)
  const railSegStep = 2.0;
  for (let s = 0; s < path.totalLen - 0.5; s += railSegStep) {
    const sNext = Math.min(path.totalLen, s + railSegStep);
    const sMid = (s + sNext) * 0.5;
    if (isInStairOpening(sMid, -0.15)) continue;
    const halfSeg = (sNext - s) * 0.5 + 0.04;
    const p = path.sample(sMid, 0);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.055, railU + 0.055, -halfSeg, halfSeg, deckY + 1.24, deckY + 1.32, railHex);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.035, railU + 0.035, -halfSeg, halfSeg, deckY + 1.05, deckY + 1.10, railHex);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.045, railU + 0.045, -halfSeg, halfSeg, deckY + 0.34, deckY + 0.40, railHex);
  }

  // Heavy square newel posts with rounded arched caps every 3.2m
  for (let s = 1.6; s < path.totalLen - 1.0; s += 3.2) {
    if (isInStairOpening(s, 0.05)) continue;
    const p = path.sample(s, 0);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.11, railU + 0.11, -0.11, 0.11, deckY + 0.26, deckY + 1.44, railHex);
    // Rounded arched newel cap
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.09, railU + 0.09, -0.09, 0.09, deckY + 1.44, deckY + 1.52, '#272c32');
  }

  // Dense vertical iron pickets with pointed spear finials protruding above top rail
  for (let s = 0.6; s < path.totalLen - 0.5; s += 0.55) {
    if (isInStairOpening(s, 0.05)) continue;
    const p = path.sample(s, 0);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.024, railU + 0.024, -0.024, 0.024, deckY + 0.34, deckY + 1.38, railHex);
    // Pointed spear finial tip above top rail
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, railU - 0.015, railU + 0.015, -0.015, 0.015, deckY + 1.38, deckY + 1.47, '#2a3036');
  }

  // --- Harness-Accessible Bluff Staircases (Furman St <-> Promenade Deck) ---
  for (const st of PROMENADE_BLUFF_STAIRS) {
    const sp = path.sample(st.sCenter, 0);
    const hw = st.halfWidth;
    const baseStairY = 1.6;
    const stepsCount = 26;
    const runLen = STAIR_BOTTOM_U - STAIR_TOP_U;

    // Top landing deck flush with Promenade esplanade (u = 3.2 .. STAIR_TOP_U)
    pushAlignedBox(
      matteAcc,
      sp.x,
      sp.z,
      sp.tx,
      sp.tz,
      sp.nx,
      sp.nz,
      3.2,
      STAIR_TOP_U + 0.15,
      -hw,
      hw,
      deckY - 0.55,
      deckY + 0.02,
      '#c6bfb2',
    );

    // Individual granite-capped concrete treads descending from STAIR_TOP_U to STAIR_BOTTOM_U
    for (let i = 0; i < stepsCount; i++) {
      const t0 = i / stepsCount;
      const t1 = (i + 1) / stepsCount;
      const u0 = STAIR_TOP_U + t0 * runLen;
      const u1 = STAIR_TOP_U + t1 * runLen + 0.08;
      const stepTopY = deckY - t1 * (deckY - baseStairY);
      const stepBotY = stepTopY - 0.95;
      pushAlignedBox(
        matteAcc,
        sp.x,
        sp.z,
        sp.tx,
        sp.tz,
        sp.nx,
        sp.nz,
        u0,
        u1,
        -(hw - 0.12),
        hw - 0.12,
        stepBotY,
        stepTopY,
        i % 2 === 0 ? '#bdb6a9' : '#b2aba0',
      );
      // Warm amber stair nosing strip on every 4th step for high visibility
      if (i % 4 === 0) {
        pushAlignedBox(
          matteAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          u1 - 0.16,
          u1 + 0.02,
          -(hw - 0.25),
          hw - 0.25,
          stepTopY - 0.02,
          stepTopY + 0.04,
          '#d8a54a',
        );
      }
    }

    // Bottom Furman St landing pad
    pushAlignedBox(
      matteAcc,
      sp.x,
      sp.z,
      sp.tx,
      sp.tz,
      sp.nx,
      sp.nz,
      STAIR_BOTTOM_U - 0.2,
      STAIR_BOTTOM_U + 1.8,
      -hw,
      hw,
      -0.5,
      baseStairY + 0.02,
      '#c4beb3',
    );

    // Twin inclined steel side stringers, handrails & balusters along both flanks
    for (const side of [-1, 1]) {
      const vRail = side * (hw - 0.08);
      const vInner = vRail - 0.1;
      const vOuter = vRail + 0.1;
      // Top landing guardrail
      pushAlignedBox(
        steelAcc,
        sp.x,
        sp.z,
        sp.tx,
        sp.tz,
        sp.nx,
        sp.nz,
        3.55,
        STAIR_TOP_U,
        vInner,
        vOuter,
        deckY + 0.95,
        deckY + 1.12,
        railHex,
      );
      // Diagonal structural stringer beam & top handrail
      const segs = 10;
      for (let k = 0; k < segs; k++) {
        const f0 = k / segs;
        const f1 = (k + 1) / segs;
        const uA = STAIR_TOP_U + f0 * runLen;
        const uB = STAIR_TOP_U + f1 * runLen + 0.15;
        const yMid = deckY - ((f0 + f1) * 0.5) * (deckY - baseStairY);
        // Side stringer
        pushAlignedBox(
          steelAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          uA,
          uB,
          vRail - 0.12,
          vRail + 0.12,
          yMid - 0.72,
          yMid + 0.18,
          '#272c32',
        );
        // Handrail bar
        pushAlignedBox(
          steelAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          uA,
          uB,
          vRail - 0.06,
          vRail + 0.06,
          yMid + 1.0,
          yMid + 1.12,
          '#d8a54a',
        );
        // Vertical handrail post
        pushAlignedBox(
          steelAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          uA - 0.06,
          uA + 0.06,
          vRail - 0.06,
          vRail + 0.06,
          yMid - 0.1,
          yMid + 1.05,
          railHex,
        );
      }
      // Steel support columns down to Furman St grade
      for (const colU of [11.5, 17.5]) {
        const frac = (colU - STAIR_TOP_U) / runLen;
        const colTopY = deckY - frac * (deckY - baseStairY) - 0.4;
        pushAlignedBox(
          steelAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          colU - 0.24,
          colU + 0.24,
          vRail - 0.24,
          vRail + 0.24,
          -1.0,
          colTopY,
          '#2d333a',
        );
      }
    }

    // Gold-capped portal gateway posts at top (Promenade) and bottom (Furman St)
    for (const portal of [
      { u: 3.6, y: deckY },
      { u: STAIR_BOTTOM_U + 0.8, y: baseStairY },
    ]) {
      for (const side of [-1, 1]) {
        const vPost = side * (hw - 0.08);
        pushAlignedBox(
          steelAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          portal.u - 0.16,
          portal.u + 0.16,
          vPost - 0.16,
          vPost + 0.16,
          portal.y,
          portal.y + 2.85,
          railHex,
        );
        pushAlignedBox(
          matteAcc,
          sp.x,
          sp.z,
          sp.tx,
          sp.tz,
          sp.nx,
          sp.nz,
          portal.u - 0.18,
          portal.u + 0.18,
          vPost - 0.18,
          vPost + 0.18,
          portal.y + 2.55,
          portal.y + 2.95,
          '#e5a93c',
        );
      }
      // Overhead header crossbar
      pushAlignedBox(
        steelAcc,
        sp.x,
        sp.z,
        sp.tx,
        sp.tz,
        sp.nx,
        sp.nz,
        portal.u - 0.12,
        portal.u + 0.12,
        -hw,
        hw,
        portal.y + 2.75,
        portal.y + 3.05,
        '#e5a93c',
      );
    }
  }

  // --- Street Entrance Plazas (Remsen, Montague, Pierrepont Pl, Pierrepont St, Clark, Pineapple, Orange, Cranberry) ---
  const regColliders = customColliders.beginSource('bqe-promenade');
  const promMinY = deckY - 1.5;
  const promMaxY = deckY + 4.5;

  for (const ent of PROMENADE_ENTRANCES) {
    const midS = (ent.sMin + ent.sMax) * 0.5;
    const halfLen = (ent.sMax - ent.sMin) * 0.5;
    const ep = path.sample(midS, 0);
    // Solid paved entrance bridge apron spanning east across the bluff slope (u = -34m .. -4.2m)
    // with a deep skirt down to y = 8m so players never see or clip into the coarse DEM sag
    pushAlignedBox(matteAcc, ep.x, ep.z, ep.tx, ep.tz, ep.nx, ep.nz, -32.0, -4.2, -halfLen, halfLen, 8.0, deckY + 0.02, '#8c8e91', 1.02, 0.88, 0.72);
    // Subtle lighter sidewalk curbs flanking the entrance approach
    pushAlignedBox(matteAcc, ep.x, ep.z, ep.tx, ep.tz, ep.nx, ep.nz, -32.0, -4.2, -halfLen - 0.6, -halfLen + 0.4, deckY - 0.05, deckY + 0.14, '#c4beb3');
    pushAlignedBox(matteAcc, ep.x, ep.z, ep.tx, ep.tz, ep.nx, ep.nz, -32.0, -4.2, halfLen - 0.4, halfLen + 0.6, deckY - 0.05, deckY + 0.14, '#c4beb3');
    // Twin granite entrance piers & cast-iron bollards flanking each street opening
    for (const sideS of [ent.sMin, ent.sMax]) {
      const sp = path.sample(sideS, 0);
      pushAlignedBox(matteAcc, sp.x, sp.z, sp.tx, sp.tz, sp.nx, sp.nz, -5.0, -4.3, -0.42, 0.42, deckY, deckY + 1.25, '#bdb6aa');
      pushAlignedBox(matteAcc, sp.x, sp.z, sp.tx, sp.tz, sp.nx, sp.nz, -5.08, -4.22, -0.48, 0.48, deckY + 1.25, deckY + 1.38, '#cfc8bc');
      if (regColliders) {
        customColliders.addAlignedBox('bqe-promenade', sp.x, sp.z, sp.tx, sp.tz, sp.nx, sp.nz, -5.08, -4.22, -0.48, 0.48, 'Promenade entrance pier', promMinY, promMaxY);
      }
    }
    for (const bv of [-2.4, 2.4]) {
      const bp = path.sample(midS + bv, -4.55);
      pushCylinderApprox(steelAcc, bp.x, deckY + 0.45, bp.z, 0.11, 0.90, 6, '#1f2428');
    }
  }

  // --- Continuous East-Side Landscaped Garden Strip & Low Black Iron Picket Fence ---
  const flowerColors = ['#d97b93', '#e8c84a', '#a894d4', '#f2e8d8', '#d46b7e'];
  for (let s = 4; s < path.totalLen - 4; s += 6) {
    if (isInsidePromenadeEntrance(s, 1.5)) continue;
    const p = path.sample(s, 0);
    // Raised granite garden curb
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.58, -4.35, -3.05, 3.05, deckY, deckY + 0.24, '#c2bbb0');
    // Rich dark soil bed & lush perennial groundcover
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -7.75, -4.56, -3.05, 3.05, deckY + 0.04, deckY + 0.22, '#4a3d30');
    // Low black wrought-iron garden fence along the garden curb (matching photos!)
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.52, -4.44, -3.05, 3.05, deckY + 0.94, deckY + 1.00, railHex);
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.52, -4.44, -3.05, 3.05, deckY + 0.32, deckY + 0.37, railHex);
    // Fence posts & vertical pickets
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.54, -4.42, -0.06, 0.06, deckY + 0.22, deckY + 1.08, railHex);
    for (let pv = -2.4; pv <= 2.4; pv += 0.8) {
      pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.50, -4.46, pv - 0.02, pv + 0.02, deckY + 0.26, deckY + 1.02, railHex);
    }

    if (regColliders) {
      // Solid hit test for the east-side Promenade garden beds, planters & iron fence
      customColliders.addAlignedBox('bqe-promenade', p.x, p.z, p.tx, p.tz, p.nx, p.nz, -7.8, -4.35, -3.05, 3.05, 'Promenade garden bed', promMinY, promMaxY);
    }

    // Layered lush shrubs & seasonal flower beds inside the garden strip
    const idx = Math.floor(s / 6);
    const h1 = 0.72 + ((idx * 37) % 10) * 0.05;
    const h2 = 0.95 + ((idx * 53) % 10) * 0.06;
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -7.2, -5.0, -2.6, 0.1, deckY + 0.20, deckY + h1, '#3f6436', 1.10, 0.92, 0.72);
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -7.4, -4.9, 0.3, 2.7, deckY + 0.20, deckY + h2, '#4d7640', 1.12, 0.94, 0.72);
    // Seasonal floral accents (Promenade Gardens Conservancy tulips, daffodils & hydrangeas)
    if (idx % 2 === 0) {
      const fCol = flowerColors[idx % flowerColors.length];
      pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -5.45, -4.75, -1.6, -0.5, deckY + 0.22, deckY + 0.62, fCol, 1.08, 0.96, 0.80);
      pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -5.55, -4.80, 1.0, 2.1, deckY + 0.22, deckY + 0.58, flowerColors[(idx + 2) % flowerColors.length], 1.08, 0.96, 0.80);
    }
  }

  // --- Garden 5 Thunderbird Granite Mosaic (just north of Pierrepont St) ---
  const tbP = path.sample(650, -5.85);
  pushAlignedBox(matteAcc, tbP.x, tbP.z, tbP.tx, tbP.tz, tbP.nx, tbP.nz, -0.8, 0.8, -0.5, 0.5, deckY + 0.22, deckY + 0.38, '#9d978c');
  pushAlignedBox(matteAcc, tbP.x, tbP.z, tbP.tx, tbP.tz, tbP.nx, tbP.nz, -0.35, 0.35, -2.2, 2.2, deckY + 0.22, deckY + 0.36, '#b3aca0');

  // --- Mature Overhanging Canopy Trees (London Plane Trees + Spring Blossoms) ---
  let treeIdx = 0;
  for (let s = 18; s < path.totalLen - 14; s += 24) {
    if (isInsidePromenadeEntrance(s, 5.0)) continue;
    const p = path.sample(s, 0);
    const flowering = treeIdx % 7 === 2;
    pushPromenadeTree(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.15, deckY, 100 + treeIdx * 17, flowering);
    treeIdx++;
  }

  // --- Iconic 1939 NYC World's Fair Benches & Slatted Trash Baskets ---
  // Placed in authentic continuous bays along the east garden edge AND scenic west viewing bays,
  // preserving a generous ~4.5m open strolling lane in the center for strollers!
  for (let s = 14; s < path.totalLen - 12; s += 16) {
    if (isInsidePromenadeEntrance(s, 3.0)) continue;
    // Paired World's Fair benches backed against the east garden fence, facing Manhattan (+u West)
    const p1 = path.sample(s - 1.5, 0);
    const p2 = path.sample(s + 1.5, 0);
    pushWorldsFairBench(matteAcc, steelAcc, p1.x, p1.z, p1.tx, p1.tz, p1.nx, p1.nz, -3.72, deckY, 2.45);
    pushWorldsFairBench(matteAcc, steelAcc, p2.x, p2.z, p2.tx, p2.tz, p2.nx, p2.nz, -3.72, deckY, 2.45);
    if (regColliders) {
      const pm = path.sample(s, 0);
      customColliders.addAlignedBox('bqe-promenade', pm.x, pm.z, pm.tx, pm.tz, pm.nx, pm.nz, -4.2, -3.4, -2.75, 2.75, 'Promenade bench', promMinY, promMaxY);
    }

    // Classic viewing-side bench bay every other block (just like promenade_1.jpg!), facing West
    if (Math.round(s / 16) % 2 === 0 && !isInsidePromenadeEntrance(s + 8, 4.0)) {
      const wp1 = path.sample(s + 6.2, 0);
      const wp2 = path.sample(s + 9.2, 0);
      pushWorldsFairBench(matteAcc, steelAcc, wp1.x, wp1.z, wp1.tx, wp1.tz, wp1.nx, wp1.nz, 1.58, deckY, 2.45);
      pushWorldsFairBench(matteAcc, steelAcc, wp2.x, wp2.z, wp2.tx, wp2.tz, wp2.nx, wp2.nz, 1.58, deckY, 2.45);
      if (regColliders) {
        const wpm = path.sample(s + 7.7, 0);
        customColliders.addAlignedBox('bqe-promenade', wpm.x, wpm.z, wpm.tx, wpm.tz, wpm.nx, wpm.nz, 1.12, 1.90, -2.75, 2.75, 'Promenade bench', promMinY, promMaxY);
      }
    }

    // Slatted NYC Parks trash basket beside every second bench bay
    if (Math.round(s / 16) % 2 === 1) {
      const tp = path.sample(s + 3.4, -3.65);
      pushTrashBasket(steelAcc, tp.x, deckY, tp.z);
    }
  }

  // --- Classic NYC Parks Fluted Dark-Iron Lampposts along East Garden Fence ---
  for (let s = 12; s < path.totalLen - 8; s += 26) {
    if (isInsidePromenadeEntrance(s, 2.0)) continue;
    const p = path.sample(s, -4.18);
    pushPromenadeLamppost(steelAcc, lampAcc, p.x, deckY, p.z);
  }

  // --- Montague Street Landmark Plaza: Flagpole, Four Chimneys Marker & Coffee/Croissant Cart ---
  pushMontagueFlagpoleAndPlaque(matteAcc, steelAcc, path, deckY);
  pushPromenadeCoffeeCart(matteAcc, steelAcc, lampAcc, path, deckY);
  if (regColliders) {
    const fp = path.sample(MONTAGUE_FLAGPOLE_S, -1.15);
    customColliders.addCircle('bqe-promenade', fp.x, fp.z, 1.15, 'Montague St Flagpole', promMinY, promMaxY);
    const mp = path.sample(MONTAGUE_FLAGPOLE_S - 9, -4.1);
    customColliders.addAlignedBox('bqe-promenade', mp.x, mp.z, mp.tx, mp.tz, mp.nx, mp.nz, -0.55, 0.55, -0.75, 0.75, 'Four Chimneys marker', promMinY, promMaxY);
    const cp = path.sample(MONTAGUE_COFFEE_CART_S, 0);
    customColliders.addAlignedBox('bqe-promenade', cp.x, cp.z, cp.tx, cp.tz, cp.nx, cp.nz, -5.58, -4.08, -1.55, 1.55, 'Promenade Coffee Cart', promMinY, promMaxY);
    for (const tv of [-3.3, 3.1]) {
      const tp = path.sample(MONTAGUE_COFFEE_CART_S + tv, -3.15);
      customColliders.addCircle('bqe-promenade', tp.x, tp.z, 0.55, 'Promenade bistro table', promMinY, promMaxY);
    }
  }
}

function buildElevatedViaduct(
  matteAcc: GeomAccum,
  steelAcc: GeomAccum,
  lampAcc: GeomAccum,
  path: CorridorPath,
  deckY: number,
  width: number,
  pierSpacing: number,
  girderHex: string,
  gantryFrac: number,
): void {
  const hw = width * 0.5;
  const slabBot = deckY - 1.35;

  // Concrete elevated deck slab
  pushRibbonBox(matteAcc, path, -hw, hw, slabBot, deckY, '#b3aca0', 1.0, 0.88, 0.65);
  // Dark asphalt road surface
  pushRibbonTopStrip(matteAcc, path, -(hw - 0.9), hw - 0.9, deckY + 0.04, '#2c2b2a', 1.0);
  // Side steel girders flanking viaduct deck
  pushRibbonBox(steelAcc, path, hw - 0.1, hw + 0.48, slabBot - 0.45, deckY + 0.25, girderHex, 1.04, 0.92, 0.72);
  pushRibbonBox(steelAcc, path, -(hw + 0.48), -(hw - 0.1), slabBot - 0.45, deckY + 0.25, girderHex, 1.04, 0.92, 0.72);
  // White Jersey barriers on outer edges + center median divider
  pushRibbonBox(matteAcc, path, hw - 0.85, hw - 0.05, deckY, deckY + 1.15, '#dcd7cd', 1.05, 0.92, 0.78);
  pushRibbonBox(matteAcc, path, -(hw - 0.05), -(hw - 0.85), deckY, deckY + 1.15, '#d5d0c6', 1.03, 0.90, 0.78);
  pushRibbonBox(matteAcc, path, -0.42, 0.42, deckY, deckY + 1.05, '#cfc9be', 1.04, 0.92, 0.78);
  // Double yellow median edge lines & white lane dashes
  pushRibbonTopStrip(matteAcc, path, 0.55, 0.75, deckY + 0.06, '#d9a438', 1.0);
  pushRibbonTopStrip(matteAcc, path, -0.75, -0.55, deckY + 0.06, '#d9a438', 1.0);
  pushDashedLine(matteAcc, path, hw * 0.46, 0.22, deckY + 0.05, 3.8, 5.2, '#e6e1d4');
  pushDashedLine(matteAcc, path, -hw * 0.46, 0.22, deckY + 0.05, 3.8, 5.2, '#e6e1d4');

  // Twin concrete T-piers & crosshead bent beams down to y = -2m
  for (let s = 14; s < path.totalLen - 10; s += pierSpacing) {
    const p = path.sample(s, 0);
    // Crosshead bent cap beneath girders
    pushAlignedBox(
      matteAcc,
      p.x,
      p.z,
      p.tx,
      p.tz,
      p.nx,
      p.nz,
      -(hw - 0.6),
      hw - 0.6,
      -0.95,
      0.95,
      slabBot - 1.75,
      slabBot - 0.05,
      '#aba498',
    );
    // Twin heavy concrete columns down to y = -2m
    const colOffset = hw * 0.52;
    pushAlignedBox(
      matteAcc,
      p.x,
      p.z,
      p.tx,
      p.tz,
      p.nx,
      p.nz,
      colOffset - 1.1,
      colOffset + 1.1,
      -0.95,
      0.95,
      -2.0,
      slabBot - 1.7,
      '#b5aea2',
    );
    pushAlignedBox(
      matteAcc,
      p.x,
      p.z,
      p.tx,
      p.tz,
      p.nx,
      p.nz,
      -colOffset - 1.1,
      -colOffset + 1.1,
      -0.95,
      0.95,
      -2.0,
      slabBot - 1.7,
      '#b5aea2',
    );
    // Girder stiffener brackets outside the viaduct
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, hw + 0.35, hw + 0.68, -0.35, 0.35, slabBot - 0.4, deckY + 0.25, '#3b4a45');
    pushAlignedBox(steelAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -(hw + 0.68), -(hw + 0.35), -0.35, 0.35, slabBot - 0.4, deckY + 0.25, '#3b4a45');
  }

  // Overhead highway cobra-head lights along both edges
  for (let s = 20; s < path.totalLen - 12; s += 38) {
    const p = path.sample(s, 0);
    for (const side of [-1, 1]) {
      const poleU = side * (hw - 0.35);
      const armU = side * (hw - 2.3);
      const lp = path.sample(s, poleU);
      const la = path.sample(s, armU);
      pushCylinderApprox(steelAcc, lp.x, deckY + 3.6, lp.z, 0.12, 7.2, 5, '#596360');
      pushAlignedBox(
        steelAcc,
        p.x,
        p.z,
        p.tx,
        p.tz,
        p.nx,
        p.nz,
        Math.min(poleU, armU),
        Math.max(poleU, armU),
        -0.08,
        0.08,
        deckY + 7.05,
        deckY + 7.22,
        '#596360',
      );
      pushBox(lampAcc, la.x, deckY + 6.95, la.z, 0.52, 0.18, 0.28, 0, '#fff3cf', 1, 1, 1);
    }
  }

  // Highway overhead green sign gantry
  pushSignGantry(steelAcc, path, path.totalLen * gantryFrac, -(hw - 0.2), hw - 0.2, deckY, 7.6, 2.2);
}

interface TrafficVehicle {
  path: CorridorPath;
  deckY: number;
  laneOffset: number;
  direction: 1 | -1;
  u: number;
  speed: number;
  length: number;
  width: number;
  bodyH: number;
  topH: number;
  topLen: number;
  topOffsetZ: number;
  bodyColor: string;
  topColor: string;
}

const VEHICLE_PRESETS = [
  // NYC Yellow Cab
  { length: 4.5, width: 1.85, bodyH: 0.72, topH: 0.62, topLen: 2.35, topOffsetZ: -0.15, bodyColor: '#e8b828', topColor: '#d9aa20' },
  // White Box Truck
  { length: 6.4, width: 2.25, bodyH: 1.15, topH: 1.95, topLen: 4.6, topOffsetZ: -0.65, bodyColor: '#edece6', topColor: '#f4f2ec' },
  // Dark Navy Sedan
  { length: 4.4, width: 1.82, bodyH: 0.68, topH: 0.58, topLen: 2.2, topOffsetZ: -0.18, bodyColor: '#2c3d52', topColor: '#222d3a' },
  // Silver SUV
  { length: 4.7, width: 1.96, bodyH: 0.82, topH: 0.76, topLen: 3.1, topOffsetZ: -0.22, bodyColor: '#b7bcc2', topColor: '#989fa8' },
  // Burgundy Sedan
  { length: 4.4, width: 1.8, bodyH: 0.68, topH: 0.58, topLen: 2.15, topOffsetZ: -0.15, bodyColor: '#7a2f32', topColor: '#5c2326' },
  // Slate SUV
  { length: 4.75, width: 1.98, bodyH: 0.84, topH: 0.76, topLen: 3.05, topOffsetZ: -0.2, bodyColor: '#3f4b52', topColor: '#30393e' },
] as const;

export function createBqePromenade(): BqePromenadeHandle {
  const group = new THREE.Group();
  group.name = 'bqe-promenade-system';

  const promPath = buildCorridorPath(PROMENADE_COORDS);
  const dumboPath = buildCorridorPath(DUMBO_VIADUCT_COORDS);
  const williamsburgPath = buildCorridorPath(WILLIAMSBURG_VIADUCT_COORDS);

  const matteMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });
  const steelMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#6d7782',
    shininess: 32,
  });
  const lampMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
  });

  const buildCorridorGroup = (
    name: string,
    buildFn: (matteAcc: GeomAccum, steelAcc: GeomAccum, lampAcc: GeomAccum) => void,
  ): { object: THREE.Group; bounds: THREE.Box3 } => {
    const mAcc = makeAccum();
    const sAcc = makeAccum();
    const lAcc = makeAccum();
    buildFn(mAcc, sAcc, lAcc);

    const corridorGroup = new THREE.Group();
    corridorGroup.name = name;
    const matteMesh = makeMesh(mAcc, matteMat, `${name}-matte`);
    const steelMesh = makeMesh(sAcc, steelMat, `${name}-steel`);
    const lampMesh = makeMesh(lAcc, lampMat, `${name}-lamps`);
    if (matteMesh) corridorGroup.add(matteMesh);
    if (steelMesh) corridorGroup.add(steelMesh);
    if (lampMesh) corridorGroup.add(lampMesh);
    corridorGroup.updateMatrixWorld(true);
    corridorGroup.matrixAutoUpdate = false;
    group.add(corridorGroup);

    const bounds = new THREE.Box3().setFromObject(corridorGroup);
    return { object: corridorGroup, bounds };
  };

  const corridorBounds: Array<{ object: THREE.Object3D; bounds: THREE.Box3 }> = [
    buildCorridorGroup('bqe-corridor-promenade', (m, s, l) => {
      buildTripleCantileverPromenade(m, s, l, promPath);
    }),
    buildCorridorGroup('bqe-corridor-dumbo', (m, s, l) => {
      buildElevatedViaduct(m, s, l, dumboPath, 13.5, 20.0, 32, '#4c5b55', 0.48);
    }),
    buildCorridorGroup('bqe-corridor-williamsburg', (m, s, l) => {
      buildElevatedViaduct(m, s, l, williamsburgPath, 12.5, 21.0, 30, '#44534c', 0.52);
    }),
  ];

  // --- Animated BQE Traffic (32 vehicles across all 4 decks) ---
  const vehicles: TrafficVehicle[] = [];
  const pushLane = (
    path: CorridorPath,
    deckY: number,
    laneOffset: number,
    direction: 1 | -1,
    count: number,
    baseSpeed: number,
    seedOffset: number,
  ) => {
    for (let i = 0; i < count; i++) {
      const presetIdx = (i * 3 + seedOffset) % VEHICLE_PRESETS.length;
      const preset = VEHICLE_PRESETS[presetIdx];
      // Guarantee plenty of NYC yellow cabs on the BQE
      const p =
        i % 3 === 0 && seedOffset % 2 === 0
          ? VEHICLE_PRESETS[0]
          : preset;
      vehicles.push({
        path,
        deckY,
        laneOffset,
        direction,
        u: (i / count + (seedOffset * 0.13) % 0.25) % 1,
        speed: baseSpeed + (i % 3) * 1.4,
        ...p,
      });
    }
  };

  // Tier 1 Southbound BQE (8 vehicles)
  pushLane(promPath, TIER1_DECK_Y + 0.05, 4.5, -1, 4, 17.5, 0);
  pushLane(promPath, TIER1_DECK_Y + 0.05, 0.5, -1, 4, 21.0, 1);
  // Tier 2 Northbound BQE (8 vehicles)
  pushLane(promPath, TIER2_DECK_Y + 0.05, 2.5, 1, 4, 18.0, 2);
  pushLane(promPath, TIER2_DECK_Y + 0.05, -1.5, 1, 4, 22.0, 3);
  // DUMBO / Vinegar Hill / Navy Yard Viaduct (8 vehicles, 2 directions)
  pushLane(dumboPath, 13.55, 6.2, 1, 2, 19.0, 4);
  pushLane(dumboPath, 13.55, 2.8, 1, 2, 23.0, 5);
  pushLane(dumboPath, 13.55, -2.8, -1, 2, 20.5, 6);
  pushLane(dumboPath, 13.55, -6.2, -1, 2, 17.0, 7);
  // Williamsburg Viaduct (8 vehicles, 2 directions)
  pushLane(williamsburgPath, 12.55, 6.6, 1, 2, 19.5, 8);
  pushLane(williamsburgPath, 12.55, 3.0, 1, 2, 23.5, 9);
  pushLane(williamsburgPath, 12.55, -3.0, -1, 2, 21.5, 10);
  pushLane(williamsburgPath, 12.55, -6.6, -1, 2, 18.0, 11);

  const count = vehicles.length;
  const chassisGeo = new THREE.BoxGeometry(1, 1, 1);
  const chassisMat = new THREE.MeshPhongMaterial({ specular: '#555555', shininess: 28 });
  const topGeo = new THREE.BoxGeometry(1, 1, 1);
  const topMat = new THREE.MeshPhongMaterial({ specular: '#666666', shininess: 34 });
  const headGeo = new THREE.BoxGeometry(0.32, 0.16, 0.12);
  const headMat = new THREE.MeshBasicMaterial({ color: '#fff6d6' });
  const tailGeo = new THREE.BoxGeometry(0.34, 0.16, 0.12);
  const tailMat = new THREE.MeshBasicMaterial({ color: '#ff3030' });

  const chassisMesh = new THREE.InstancedMesh(chassisGeo, chassisMat, count);
  const topMesh = new THREE.InstancedMesh(topGeo, topMat, count);
  const headMesh = new THREE.InstancedMesh(headGeo, headMat, count * 2);
  const tailMesh = new THREE.InstancedMesh(tailGeo, tailMat, count * 2);

  chassisMesh.name = 'bqe-vehicle-chassis';
  topMesh.name = 'bqe-vehicle-top';
  headMesh.name = 'bqe-vehicle-headlights';
  tailMesh.name = 'bqe-vehicle-taillights';

  chassisMesh.frustumCulled = false;
  topMesh.frustumCulled = false;
  headMesh.frustumCulled = false;
  tailMesh.frustumCulled = false;

  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    chassisMesh.setColorAt(i, col.set(vehicles[i].bodyColor));
    topMesh.setColorAt(i, col.set(vehicles[i].topColor));
  }
  if (chassisMesh.instanceColor) chassisMesh.instanceColor.needsUpdate = true;
  if (topMesh.instanceColor) topMesh.instanceColor.needsUpdate = true;

  group.add(chassisMesh, topMesh, headMesh, tailMesh);

  const dummy = new THREE.Object3D();

  const updateTraffic = (dt: number) => {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    for (let i = 0; i < count; i++) {
      const v = vehicles[i];
      v.u += (v.speed * safeDt * v.direction) / v.path.totalLen;
      if (v.u >= 1) v.u -= 1;
      if (v.u < 0) v.u += 1;

      const s = v.u * v.path.totalLen;
      const sample = v.path.sample(s, v.laneOffset);
      const fx = sample.tx * v.direction;
      const fz = sample.tz * v.direction;
      const rx = -fz;
      const rz = fx;
      const yaw = Math.atan2(fx, fz);

      // Chassis
      dummy.position.set(sample.x, v.deckY + 0.25 + v.bodyH * 0.5, sample.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(v.width, v.bodyH, v.length);
      dummy.updateMatrix();
      chassisMesh.setMatrixAt(i, dummy.matrix);

      // Cabin / Cargo top
      dummy.position.set(
        sample.x + fx * v.topOffsetZ,
        v.deckY + 0.25 + v.bodyH + v.topH * 0.5 - 0.04,
        sample.z + fz * v.topOffsetZ,
      );
      dummy.scale.set(v.width * 0.92, v.topH, v.topLen);
      dummy.updateMatrix();
      topMesh.setMatrixAt(i, dummy.matrix);

      // Twin headlights (front) & twin taillights (rear)
      const frontDist = v.length * 0.5 + 0.02;
      const rearDist = -v.length * 0.5 - 0.02;
      const lightY = v.deckY + 0.25 + v.bodyH * 0.52;
      const lightHalfX = v.width * 0.34;
      dummy.scale.set(1, 1, 1);

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const sgn = sideIdx === 0 ? -1 : 1;
        dummy.position.set(
          sample.x + fx * frontDist + rx * lightHalfX * sgn,
          lightY,
          sample.z + fz * frontDist + rz * lightHalfX * sgn,
        );
        dummy.updateMatrix();
        headMesh.setMatrixAt(i * 2 + sideIdx, dummy.matrix);

        dummy.position.set(
          sample.x + fx * rearDist + rx * lightHalfX * sgn,
          lightY,
          sample.z + fz * rearDist + rz * lightHalfX * sgn,
        );
        dummy.updateMatrix();
        tailMesh.setMatrixAt(i * 2 + sideIdx, dummy.matrix);
      }
    }

    chassisMesh.instanceMatrix.needsUpdate = true;
    topMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    tailMesh.instanceMatrix.needsUpdate = true;
  };

  // --- Gently Waving Flag on the Montague St Genevieve Beavers Earle Flagpole ---
  const flagAnchor = promPath.sample(MONTAGUE_FLAGPOLE_S, -1.15);
  const flagGroup = new THREE.Group();
  flagGroup.name = 'promenade-montague-flag';
  flagGroup.position.set(flagAnchor.x, PROMENADE_DECK_Y + 11.15, flagAnchor.z);
  const flagYaw = Math.atan2(flagAnchor.nx, flagAnchor.nz);
  flagGroup.rotation.y = flagYaw;
  // Stripes + blue canton built as a simple 2-panel fluttering banner
  const flagGeo = new THREE.PlaneGeometry(2.1, 1.2, 6, 1);
  flagGeo.translate(1.05, 0, 0);
  const flagPosAttr = flagGeo.getAttribute('position') as THREE.BufferAttribute;
  const flagCols: number[] = [];
  for (let i = 0; i < flagPosAttr.count; i++) {
    const lx = flagPosAttr.getX(i);
    const ly = flagPosAttr.getY(i);
    if (lx < 0.85 && ly > 0.0) {
      flagCols.push(0.14, 0.24, 0.48); // Navy canton
    } else {
      flagCols.push(0.76, 0.20, 0.22); // Crimson stripe tone
    }
  }
  flagGeo.setAttribute('color', new THREE.Float32BufferAttribute(flagCols, 3));
  const flagMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.frustumCulled = false;
  flagGroup.add(flagMesh);
  group.add(flagGroup);

  const updateFlag = (time: number) => {
    const pos = flagGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const frac = Math.max(0, lx / 2.1);
      const wave = Math.sin(time * 3.4 - lx * 3.2) * 0.16 * frac;
      pos.setZ(i, wave);
    }
    pos.needsUpdate = true;
  };

  // Initialize starting transforms immediately so frame 0 looks populated.
  updateTraffic(0);
  updateFlag(0);

  return {
    group,
    corridorBounds,
    animate: (dt: number, time: number) => {
      updateTraffic(dt);
      updateFlag(time);
    },
  };
}

// ============================================================================
// BQE & Brooklyn Heights Promenade Collision / Projection Helpers
// ============================================================================

interface ViaductPierObb {
  cx: number;
  cz: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  halfU: number;
  halfV: number;
}

interface BqeCollisionCache {
  promPath: CorridorPath;
  viaductPiers: ViaductPierObb[];
}

let _collisionCache: BqeCollisionCache | null = null;

function getBqeCollisionCache(): BqeCollisionCache {
  if (_collisionCache) return _collisionCache;

  const promPath = buildCorridorPath(PROMENADE_COORDS);
  const dumboPath = buildCorridorPath(DUMBO_VIADUCT_COORDS);
  const williamsburgPath = buildCorridorPath(WILLIAMSBURG_VIADUCT_COORDS);
  const viaductPiers: ViaductPierObb[] = [];

  const collectPiers = (path: CorridorPath, width: number, pierSpacing: number) => {
    const colOffset = width * 0.5 * 0.52;
    for (let s = 14; s < path.totalLen - 10; s += pierSpacing) {
      for (const side of [-1, 1]) {
        const p = path.sample(s, side * colOffset);
        viaductPiers.push({
          cx: p.x,
          cz: p.z,
          tx: p.tx,
          tz: p.tz,
          nx: p.nx,
          nz: p.nz,
          halfU: 1.15,
          halfV: 1.0,
        });
      }
    }
  };

  collectPiers(dumboPath, 20.0, 32);
  collectPiers(williamsburgPath, 21.0, 30);

  _collisionCache = { promPath, viaductPiers };
  return _collisionCache;
}

function projectOntoCorridor(path: CorridorPath, px: number, pz: number): PromenadeProjection {
  const nodes = path.nodes;
  let bestDistSq = Infinity;
  let bestS = 0;
  let bestU = 0;
  let bestNx = -1;
  let bestNz = 0;
  let bestTx = 0;
  let bestTz = -1;

  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const len = Math.sqrt(lenSq) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const nx = tz;
    const nz = -tx;
    let t = ((px - a.x) * dx + (pz - a.z) * dz) / (lenSq || 1);
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = a.x + dx * t;
    const cz = a.z + dz * t;
    const ex = px - cx;
    const ez = pz - cz;
    const distSq = ex * ex + ez * ez;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestS = a.s + t * len;
      bestU = ex * nx + ez * nz;
      bestNx = nx;
      bestNz = nz;
      bestTx = tx;
      bestTz = tz;
    }
  }

  // Also check true unclamped end projection to determine if point is within longitudinal span
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const startDot = (px - first.x) * first.tx + (pz - first.z) * first.tz;
  const endDot = (px - last.x) * last.tx + (pz - last.z) * last.tz;
  const inSpan = startDot >= -1.0 && endDot <= 1.0;

  return {
    s: bestS,
    u: bestU,
    dist: Math.sqrt(bestDistSq),
    nx: bestNx,
    nz: bestNz,
    tx: bestTx,
    tz: bestTz,
    inSpan,
  };
}

export function findPromenadeStair(s: number, margin = 0): PromenadeStairDef | null {
  for (let i = 0; i < PROMENADE_BLUFF_STAIRS.length; i++) {
    const st = PROMENADE_BLUFF_STAIRS[i];
    if (Math.abs(s - st.sCenter) <= st.halfWidth + margin) {
      return st;
    }
  }
  return null;
}

export interface PromenadeStairMarker {
  name: string;
  topLng: number;
  topLat: number;
  bottomLng: number;
  bottomLat: number;
}

let _stairMarkerCache: PromenadeStairMarker[] | null = null;

export function getPromenadeStairLocations(): ReadonlyArray<PromenadeStairMarker> {
  if (_stairMarkerCache) return _stairMarkerCache;
  const { promPath } = getBqeCollisionCache();
  _stairMarkerCache = PROMENADE_BLUFF_STAIRS.map((st) => {
    const topPt = promPath.sample(st.sCenter, 3.6);
    const botPt = promPath.sample(st.sCenter, STAIR_BOTTOM_U + 0.8);
    const top = localToLngLat(topPt.x, topPt.z);
    const bot = localToLngLat(botPt.x, botPt.z);
    return {
      name: st.name,
      topLng: top.lng,
      topLat: top.lat,
      bottomLng: bot.lng,
      bottomLat: bot.lat,
    };
  });
  return _stairMarkerCache;
}

export function getPromenadeLateralOffset(lng: number, lat: number): PromenadeProjection {
  const { promPath } = getBqeCollisionCache();
  const pt = lngLatToLocal(lng, lat);
  return projectOntoCorridor(promPath, pt.x, pt.z);
}

/**
 * Prevents strollers and NPCs from clipping through:
 * 1) The Brooklyn Heights Promenade west wrought-iron railing (when on the high Promenade deck),
 * 2) The BQE Triple Cantilever lower retaining wall & highway decks (when on Furman St / low ground),
 * 3) The concrete T-pier columns supporting the DUMBO & Williamsburg elevated BQE viaducts.
 * When `canClimbStairs` is true (Baby Harness), players can walk through the Bluff Staircase openings
 * directly between Furman St / Brooklyn Bridge Park and the Promenade deck.
 */
export function resolveBqeCollision(
  lng: number,
  lat: number,
  radius: number,
  currentGroundY: number,
  prevLng?: number,
  prevLat?: number,
  canClimbStairs = false,
): BqeCollisionResult {
  const { promPath, viaductPiers } = getBqeCollisionCache();
  const pt = lngLatToLocal(lng, lat);
  let px = pt.x;
  let pz = pt.z;
  let collided = false;
  let normalX = 0;
  let normalZ = 0;
  let kind: BqeCollisionResult['kind'] = 'none';

  // --- 1. Triple Cantilever BQE & Brooklyn Heights Promenade ---
  const proj = projectOntoCorridor(promPath, px, pz);
  if (proj.dist < 28.0) {
    let prevU = proj.u;
    let prevS = proj.s;
    if (prevLng !== undefined && prevLat !== undefined) {
      const prevPt = lngLatToLocal(prevLng, prevLat);
      const prevProj = projectOntoCorridor(promPath, prevPt.x, prevPt.z);
      prevU = prevProj.u;
      prevS = prevProj.s;
    }

    const stairHere = proj.inSpan ? findPromenadeStair(proj.s, 0.35) : null;
    const prevStair = proj.inSpan ? findPromenadeStair(prevS, 0.35) : null;

    if (canClimbStairs && (stairHere || (prevStair && prevU > 3.4 && prevU < STAIR_BOTTOM_U + 0.5))) {
      // Baby Harness on a Bluff Staircase: allow seamless vertical traversal & guard side handrails
      const activeStair = stairHere ?? prevStair!;
      if (proj.u > 3.6 && proj.u < STAIR_BOTTOM_U - 0.2) {
        const maxSide = activeStair.halfWidth - Math.min(0.65, radius * 0.55);
        const ds = proj.s - activeStair.sCenter;
        if (Math.abs(ds) > maxSide) {
          const excess = Math.abs(ds) - maxSide;
          const sign = ds >= 0 ? -1 : 1;
          px += proj.tx * sign * excess;
          pz += proj.tz * sign * excess;
          collided = true;
          normalX = proj.tx * sign;
          normalZ = proj.tz * sign;
          kind = 'railing';
        }
      }
    } else {
      // Only treat the entity as being on the low Furman St side if they were already
      // west of the Promenade railing (prevU > 4.5m) AND below Promenade deck height.
      // Anyone approaching from Brooklyn Heights (east, prevU <= 4.5m) walks freely onto
      // the Promenade deck and is protected by the west wrought-iron railing.
      const onFurmanLowSide = prevU > 4.5 && currentGroundY < 12.0;

      if (!onFurmanLowSide) {
        // High level (Brooklyn Heights bluff / Promenade deck):
        // Solid west wrought-iron railing guardrail at u = +3.58m
        const maxU = 3.22 - radius;
        if (proj.inSpan && proj.u > maxU && proj.u < 14.0) {
          const push = proj.u - maxU;
          // Push East (-nx, -nz) back onto the Promenade esplanade
          px -= proj.nx * push;
          pz -= proj.nz * push;
          collided = true;
          normalX = -proj.nx;
          normalZ = -proj.nz;
          kind = stairHere ? 'stairs' : 'railing';
        }
      } else {
        // Low level (Furman St / Brooklyn Bridge Park):
        // Block wheeled rides at the foot of the Bluff Staircase with helpful 'stairs' feedback
        const stairFootU = STAIR_BOTTOM_U + radius;
        if (stairHere && proj.u < stairFootU && proj.u > 18.0 && prevU >= STAIR_BOTTOM_U - 0.8) {
          const push = stairFootU - proj.u;
          px += proj.nx * push;
          pz += proj.nz * push;
          collided = true;
          normalX = proj.nx;
          normalZ = proj.nz;
          kind = 'stairs';
        } else {
          // Solid BQE Triple Cantilever lower retaining wall & embankment (u <= +8.45m)
          const wallWestU = 8.45 + radius;
          if (proj.inSpan && proj.u < wallWestU) {
            // Push West (+nx, +nz) back onto Furman St sidewalk
            const push = wallWestU - proj.u;
            px += proj.nx * push;
            pz += proj.nz * push;
            collided = true;
            normalX = proj.nx;
            normalZ = proj.nz;
            kind = 'bqe-wall';
          }
        }
      }
    }
  }

  // --- 2. Elevated BQE Viaduct Concrete T-Pier Columns (DUMBO & Williamsburg) ---
  for (let i = 0; i < viaductPiers.length; i++) {
    const pier = viaductPiers[i];
    const dx = px - pier.cx;
    const dz = pz - pier.cz;
    if (dx * dx + dz * dz > 16.0) continue; // fast bounding circle reject

    const localU = dx * pier.nx + dz * pier.nz;
    const localV = dx * pier.tx + dz * pier.tz;
    const clampedU = Math.max(-pier.halfU, Math.min(pier.halfU, localU));
    const clampedV = Math.max(-pier.halfV, Math.min(pier.halfV, localV));
    const diffU = localU - clampedU;
    const diffV = localV - clampedV;
    const dSq = diffU * diffU + diffV * diffV;

    if (dSq < radius * radius) {
      let pushU = 0;
      let pushV = 0;
      if (dSq > 1e-8) {
        const d = Math.sqrt(dSq);
        const pen = radius - d;
        pushU = (diffU / d) * pen;
        pushV = (diffV / d) * pen;
      } else {
        // Center is inside pier box: push out along nearest face
        const penU = pier.halfU + radius - Math.abs(localU);
        const penV = pier.halfV + radius - Math.abs(localV);
        if (penU < penV) {
          pushU = (localU >= 0 ? 1 : -1) * penU;
        } else {
          pushV = (localV >= 0 ? 1 : -1) * penV;
        }
      }

      const wx = pier.nx * pushU + pier.tx * pushV;
      const wz = pier.nz * pushU + pier.tz * pushV;
      const wLen = Math.hypot(wx, wz) || 1;
      px += wx;
      pz += wz;
      collided = true;
      normalX = wx / wLen;
      normalZ = wz / wLen;
      kind = 'viaduct-pier';
    }
  }

  if (!collided) {
    return { lng, lat, collided: false, normalX: 0, normalZ: 0, kind: 'none' };
  }

  const out = localToLngLat(px, pz);
  return {
    lng: out.lng,
    lat: out.lat,
    collided: true,
    normalX,
    normalZ,
    kind,
  };
}

