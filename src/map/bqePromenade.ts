import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';

export interface BqePromenadeHandle {
  group: THREE.Group;
  animate: (dt: number, time: number) => void;
  corridorBounds?: Array<{ object: THREE.Object3D; bounds: THREE.Box3 }>;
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

function buildTripleCantileverPromenade(
  matteAcc: GeomAccum,
  steelAcc: GeomAccum,
  lampAcc: GeomAccum,
  path: CorridorPath,
): void {
  // Convention for path (running South -> North):
  // +u (nx, nz) = West (toward Manhattan / East River / Furman St)
  // -u (-nx, -nz) = East (toward Brooklyn Heights bluff)

  // --- East Bluff Concrete Retaining Wall (y = 0..24.5m) ---
  pushRibbonBox(matteAcc, path, -8.8, -5.4, -2.0, 24.5, '#b8b0a1', 1.02, 0.90, 0.72);

  // Decorative recessed concrete buttress piers & arched wall ribs every 16m
  for (let s = 8; s < path.totalLen - 4; s += 16) {
    const p = path.sample(s, 0);
    // Buttress pier running full height along bluff wall edge
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -5.6, -4.4, -1.0, 1.0, -2.0, 23.4, '#c7bfb0');
    // Tier 1 cantilevered under-deck diagonal brace toward bluff wall
    pushBrace(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.8, 4.0, 6.2, 8.4, 0.55, 0.75, '#aca495');
    // Furman St support column under outer edge of Tier 1
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, 5.2, 6.6, -0.7, 0.7, -2.0, 8.5, '#b6ae9f');
    // Tier 2 support column rising from Tier 1 east edge
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.4, -3.1, -0.65, 0.65, 9.5, 15.8, '#bdb5a6');
    // Tier 2 diagonal cantilever brace
    pushBrace(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -3.8, 12.6, 4.2, 15.7, 0.45, 0.6, '#aba394');
    // Promenade overhang fascia bracket beneath Tier 3
    pushBrace(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -4.6, 20.6, 2.2, 23.4, 0.45, 0.6, '#b3aa9b');
    // Tier 3 east retaining wall column between Tier 2 and Promenade
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -5.8, -4.5, -0.75, 0.75, 16.8, 23.4, '#c2b9aa');
  }

  // --- Tier 1: Southbound BQE Highway Deck (y = 9.5m, width 11.5m, offset west) ---
  // Spans u = -3.25m to +8.25m (center = +2.5m West toward river)
  pushRibbonBox(matteAcc, path, -3.25, 8.25, 8.4, 9.5, '#b8b0a1', 1.0, 0.88, 0.66);
  pushRibbonTopStrip(matteAcc, path, -2.55, 7.55, 9.54, '#2d2c2b', 1.0);
  // White Jersey barriers on both edges
  pushRibbonBox(matteAcc, path, 7.45, 8.25, 9.5, 10.65, '#dcd7cd', 1.06, 0.94, 0.80);
  pushRibbonBox(matteAcc, path, -3.25, -2.45, 9.5, 10.65, '#d4cfc5', 1.02, 0.90, 0.78);
  // Lane markings (2 southbound lanes)
  pushDashedLine(matteAcc, path, 2.5, 0.22, 9.55, 3.6, 5.4, '#e6e1d4');
  pushRibbonTopStrip(matteAcc, path, 7.1, 7.3, 9.56, '#d9a438', 1.0);

  // --- Tier 2: Northbound BQE Highway Deck (y = 16.8m, width 11.5m, stacked above Tier 1) ---
  // Spans u = -5.25m to +6.25m (center = +0.5m West)
  pushRibbonBox(matteAcc, path, -5.25, 6.25, 15.7, 16.8, '#beb6a7', 1.0, 0.89, 0.67);
  pushRibbonTopStrip(matteAcc, path, -4.55, 5.55, 16.84, '#2f2e2d', 1.0);
  // Jersey barriers
  pushRibbonBox(matteAcc, path, 5.45, 6.25, 16.8, 17.95, '#e0dbd1', 1.06, 0.94, 0.80);
  pushRibbonBox(matteAcc, path, -5.25, -4.45, 16.8, 17.95, '#d4cfc5', 1.02, 0.90, 0.78);
  // Lane markings (2 northbound lanes)
  pushDashedLine(matteAcc, path, 0.5, 0.22, 16.85, 3.6, 5.4, '#e6e1d4');
  pushRibbonTopStrip(matteAcc, path, -4.2, -4.0, 16.86, '#d9a438', 1.0);

  // Overhead highway green sign gantries on Tier 2
  const gantryFractions = [0.22, 0.54, 0.84];
  for (const f of gantryFractions) {
    pushSignGantry(steelAcc, path, path.totalLen * f, -4.8, 5.8, 16.8, 6.4, 2.1);
  }

  // --- Tier 3: Brooklyn Heights Promenade Esplanade (y = 24.5m, width 11.0m) ---
  // Spans u = -7.3m to +3.7m (center = -1.8m East, resting over bluff wall & cantilevering over BQE)
  pushRibbonBox(matteAcc, path, -7.3, 3.7, 23.3, 24.5, '#c9c0b0', 1.04, 0.92, 0.70);
  // Decorative cornice lip along west edge
  pushRibbonBox(matteAcc, path, 3.55, 3.92, 23.85, 24.58, '#d9d1c2', 1.06, 0.94, 0.78);
  // Warm paved stone esplanade (#d8cfc0)
  pushRibbonTopStrip(matteAcc, path, -6.9, 3.55, 24.52, '#d8cfc0', 1.02);
  // Darker hex-paver accent border strip along the Manhattan-facing edge
  pushRibbonTopStrip(matteAcc, path, 2.65, 3.45, 24.53, '#bfb4a2', 1.0);
  // Low stone coping curb under the wrought-iron railing
  pushRibbonBox(matteAcc, path, 3.35, 3.78, 24.5, 24.85, '#cbc2b2', 1.05, 0.92, 0.75);

  // NYC dark-green wrought-iron Promenade railings (#27493a) along Manhattan-facing edge
  const railU = 3.58;
  pushRibbonBox(steelAcc, path, railU - 0.06, railU + 0.06, 25.82, 25.92, '#27493a', 1.08, 0.94, 0.78);
  pushRibbonBox(steelAcc, path, railU - 0.04, railU + 0.04, 25.56, 25.63, '#27493a', 1.04, 0.92, 0.78);
  pushRibbonBox(steelAcc, path, railU - 0.05, railU + 0.05, 24.85, 24.92, '#27493a', 1.02, 0.90, 0.76);

  // Vertical balusters and thicker newel posts along Promenade railing
  for (let s = 2; s < path.totalLen - 1; s += 2.6) {
    const p = path.sample(s, 0);
    const isNewel = Math.round(s / 2.6) % 4 === 0;
    const w = isNewel ? 0.14 : 0.055;
    pushAlignedBox(
      steelAcc,
      p.x,
      p.z,
      p.tx,
      p.tz,
      p.nx,
      p.nz,
      railU - w,
      railU + w,
      -w,
      w,
      24.84,
      isNewel ? 26.02 : 25.86,
      '#27493a',
    );
  }

  // East-side brick planter beds (#8e4a38) with lush greenery cushions, benches & vintage globe streetlamps
  for (let s = 12; s < path.totalLen - 10; s += 28) {
    const p = path.sample(s, 0);
    // Brick planter box along east bluff side (u = -6.7 to -4.3)
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.7, -4.3, -4.8, 4.8, 24.5, 25.15, '#8e4a38', 1.05, 0.92, 0.78);
    // Stone coping rim on planter
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.82, -4.18, -4.92, 4.92, 25.12, 25.24, '#cfc6b6');
    // Soil & foliage hedge inside planter
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.45, -4.55, -4.55, 4.55, 25.14, 25.22, '#4f4033');
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.35, -4.65, -4.2, -1.6, 25.22, 26.15, '#4c6e42', 1.10, 0.92, 0.70);
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.3, -4.7, -1.2, 1.4, 25.22, 26.35, '#587d4a', 1.12, 0.94, 0.70);
    pushAlignedBox(matteAcc, p.x, p.z, p.tx, p.tz, p.nx, p.nz, -6.35, -4.65, 1.8, 4.2, 25.22, 26.05, '#48683e', 1.08, 0.92, 0.70);

    // Ornamental dark-iron/wood bench between planters (facing Manhattan / West)
    const bp = path.sample(s + 14, 0);
    if (s + 14 < path.totalLen - 6) {
      // Bench wood seat slats & backrest
      pushAlignedBox(matteAcc, bp.x, bp.z, bp.tx, bp.tz, bp.nx, bp.nz, -3.55, -2.95, -1.35, 1.35, 24.92, 25.02, '#8b633f');
      pushAlignedBox(matteAcc, bp.x, bp.z, bp.tx, bp.tz, bp.nx, bp.nz, -3.72, -3.58, -1.35, 1.35, 25.02, 25.56, '#7d5838');
      // Bench cast-iron legs & armrests
      for (const lv of [-1.2, 0, 1.2]) {
        pushAlignedBox(steelAcc, bp.x, bp.z, bp.tx, bp.tz, bp.nx, bp.nz, -3.65, -2.95, lv - 0.06, lv + 0.06, 24.5, 24.94, '#243a30');
      }
      pushAlignedBox(steelAcc, bp.x, bp.z, bp.tx, bp.tz, bp.nx, bp.nz, -3.65, -2.95, -1.32, -1.24, 25.02, 25.24, '#243a30');
      pushAlignedBox(steelAcc, bp.x, bp.z, bp.tx, bp.tz, bp.nx, bp.nz, -3.65, -2.95, 1.24, 1.32, 25.02, 25.24, '#243a30');
    }
  }

  // Vintage globe streetlamps along Promenade edge
  for (let s = 10; s < path.totalLen - 6; s += 24) {
    const p = path.sample(s, 2.95);
    pushCylinderApprox(steelAcc, p.x, 24.5 + 0.35, p.z, 0.22, 0.7, 6, '#233b30');
    pushCylinderApprox(steelAcc, p.x, 24.5 + 2.3, p.z, 0.1, 3.6, 6, '#233b30');
    pushOctaGlobe(lampAcc, p.x, 24.5 + 4.35, p.z, 0.32, '#fff3cf');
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
  pushLane(promPath, 9.55, 4.5, -1, 4, 17.5, 0);
  pushLane(promPath, 9.55, 0.5, -1, 4, 21.0, 1);
  // Tier 2 Northbound BQE (8 vehicles)
  pushLane(promPath, 16.85, 2.5, 1, 4, 18.0, 2);
  pushLane(promPath, 16.85, -1.5, 1, 4, 22.0, 3);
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

  // Initialize starting transforms immediately so frame 0 looks populated.
  updateTraffic(0);

  return {
    group,
    corridorBounds,
    animate: (dt: number, _time: number) => {
      updateTraffic(dt);
    },
  };
}
