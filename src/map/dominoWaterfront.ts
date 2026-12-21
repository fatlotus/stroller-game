import * as THREE from 'three';
import { lngLatToLocal, localToLngLat } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';
import type { FacadeMaterialSet } from './facadeTextures';

export const DOMINO_CUSTOM_LANDMARK_BINS: ReadonlySet<string> = new Set([
  '3335796', // The Refinery at Domino (292/300 Kent Ave)
  '3424711', // 325 Kent Avenue (SHoP copper & zinc donut)
  '3425049', // One South First & Ten Grand (COOKFOX white precast)
  '3425050', // One Domino Square (Selldorf pearlescent twin towers)
  '3425051', // 280 Kent Avenue (REX twin glass towers)
  '3426634', // Tacocina / Pump House
  '3426897', // Domino Square (open plaza + SKATE ice rink)
]);

export interface DominoWaterfrontHandle {
  group: THREE.Group;
  bounds: THREE.Box3;
  animate: (dt: number, time: number) => void;
  dispose: () => void;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
}

interface UvGeomAccum {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
}

interface Pt2 {
  x: number;
  z: number;
}

interface SkaterActor {
  mesh: THREE.Group;
  rx: number;
  rz: number;
  phase: number;
  speed: number;
  dir: 1 | -1;
}

// Surveyed NYC bulkhead line from South 5th St -> Grand St
const BULKHEAD_S: readonly [number, number] = [-73.968849, 40.713213];
const BULKHEAD_N: readonly [number, number] = [-73.967364, 40.716484];

// Exact surveyed DoITT building polygons (outer rings, [lng, lat])
const FP_REFINERY: ReadonlyArray<readonly [number, number]> = [
  [-73.966936, 40.714697],
  [-73.967098, 40.71434],
  [-73.967231, 40.714049],
  [-73.967292, 40.714065],
  [-73.967691, 40.714171],
  [-73.967404, 40.714733],
  [-73.967435, 40.714743],
  [-73.967402, 40.714817],
];

const _tmpColor = new THREE.Color();

function hexRgb(hex: string, shade = 1.0): [number, number, number] {
  _tmpColor.set(hex);
  return [_tmpColor.r * shade, _tmpColor.g * shade, _tmpColor.b * shade];
}

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], col: [] };
}

function makeUvAccum(): UvGeomAccum {
  return { pos: [], norm: [], uv: [], col: [] };
}

function pushTri(
  acc: GeomAccum,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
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

function pushUvTri(
  acc: UvGeomAccum,
  ax: number, ay: number, az: number, au: number, av: number,
  bx: number, by: number, bz: number, bu: number, bv: number,
  cx: number, cy: number, cz: number, cu: number, cv: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.uv.push(au, av, bu, bv, cu, cv);
  acc.col.push(r, g, b, r, g, b, r, g, b);
}

function pushUvQuad(
  acc: UvGeomAccum,
  a: [number, number, number], u0: number, v0: number,
  b: [number, number, number], u1: number, v1: number,
  c: [number, number, number], u2: number, v2: number,
  d: [number, number, number], u3: number, v3: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, bl: number,
): void {
  pushUvTri(acc, a[0], a[1], a[2], u0, v0, b[0], b[1], b[2], u1, v1, c[0], c[1], c[2], u2, v2, nx, ny, nz, r, g, bl);
  pushUvTri(acc, a[0], a[1], a[2], u0, v0, c[0], c[1], c[2], u2, v2, d[0], d[1], d[2], u3, v3, nx, ny, nz, r, g, bl);
}

function accumToMesh(acc: GeomAccum, mat: THREE.Material, name: string): THREE.Mesh | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

function uvAccumToMesh(acc: UvGeomAccum, mat: THREE.Material, name: string): THREE.Mesh | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function pushHex(acc: GeomAccum, v: Vec3[], hex: string, shadeTop = 1.06, shadeSide = 0.94, shadeBot = 0.72): void {
  const cx = (v[0].x + v[1].x + v[2].x + v[3].x + v[4].x + v[5].x + v[6].x + v[7].x) / 8;
  const cy = (v[0].y + v[1].y + v[2].y + v[3].y + v[4].y + v[5].y + v[6].y + v[7].y) / 8;
  const cz = (v[0].z + v[1].z + v[2].z + v[3].z + v[4].z + v[5].z + v[6].z + v[7].z) / 8;

  const faces: Array<[number, number, number, number, number]> = [
    [4, 7, 6, 5, shadeTop],
    [0, 1, 2, 3, shadeBot],
    [0, 4, 5, 1, shadeSide * 0.96],
    [1, 5, 6, 2, shadeSide * 1.04],
    [2, 6, 7, 3, shadeSide * 0.98],
    [3, 7, 4, 0, shadeSide * 0.89],
  ];

  for (const [i0, i1, i2, i3, shade] of faces) {
    const a = v[i0];
    const b = v[i1];
    const c = v[i2];
    const d = v[i3];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) continue;
    nx /= len;
    ny /= len;
    nz /= len;
    const fcx = (a.x + b.x + c.x + d.x) * 0.25 - cx;
    const fcy = (a.y + b.y + c.y + d.y) * 0.25 - cy;
    const fcz = (a.z + b.z + c.z + d.z) * 0.25 - cz;
    const [r, g, bl] = hexRgb(hex, shade);
    const pa: [number, number, number] = [a.x, a.y, a.z];
    const pb: [number, number, number] = [b.x, b.y, b.z];
    const pc: [number, number, number] = [c.x, c.y, c.z];
    const pd: [number, number, number] = [d.x, d.y, d.z];
    if (nx * fcx + ny * fcy + nz * fcz < 0) {
      pushQuad(acc, pa, pd, pc, pb, -nx, -ny, -nz, r, g, bl);
    } else {
      pushQuad(acc, pa, pb, pc, pd, nx, ny, nz, r, g, bl);
    }
  }
}

function pushBeam(
  acc: GeomAccum,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  width: number,
  height: number,
  hex: string,
  shade = 1.0,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const fx = dx / len;
  const fy = dy / len;
  const fz = dz / len;

  let ux = 0;
  let uy = 1;
  let uz = 0;
  if (Math.abs(fy) > 0.94) {
    ux = 0;
    uy = 0;
    uz = 1;
  }

  let rx = fy * uz - fz * uy;
  let ry = fz * ux - fx * uz;
  let rz = fx * uy - fy * ux;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  const ox = ry * fz - rz * fy;
  const oy = rz * fx - rx * fz;
  const oz = rx * fy - ry * fx;

  const hw = width * 0.5;
  const hh = height * 0.5;

  const v: Vec3[] = [
    { x: x0 - rx * hw - ox * hh, y: y0 - ry * hw - oy * hh, z: z0 - rz * hw - oz * hh },
    { x: x0 + rx * hw - ox * hh, y: y0 + ry * hw - oy * hh, z: z0 + rz * hw - oz * hh },
    { x: x1 + rx * hw - ox * hh, y: y1 + ry * hw - oy * hh, z: z1 + rz * hw - oz * hh },
    { x: x1 - rx * hw - ox * hh, y: y1 - ry * hw - oy * hh, z: z1 - rz * hw - oz * hh },
    { x: x0 - rx * hw + ox * hh, y: y0 - ry * hw + oy * hh, z: z0 - rz * hw + oz * hh },
    { x: x0 + rx * hw + ox * hh, y: y0 + ry * hw + oy * hh, z: z0 + rz * hw + oz * hh },
    { x: x1 + rx * hw + ox * hh, y: y1 + ry * hw + oy * hh, z: z1 + rz * hw + oz * hh },
    { x: x1 - rx * hw + ox * hh, y: y1 - ry * hw + oy * hh, z: z1 - rz * hw + oz * hh },
  ];
  pushHex(acc, v, hex, shade * 1.05, shade * 0.94, shade * 0.78);
}

function pushCylinder(
  acc: GeomAccum,
  cx: number,
  yBot: number,
  cz: number,
  rBot: number,
  rTop: number,
  yTop: number,
  sides: number,
  hex: string,
  capTop = true,
): void {
  const [rs, gs, bs] = hexRgb(hex, 0.95);
  const [rt, gt, bt] = hexRgb(hex, 1.08);
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const mx = Math.cos((a0 + a1) * 0.5);
    const mz = Math.sin((a0 + a1) * 0.5);
    const shadeVar = 0.88 + 0.16 * (mx * -0.6 + mz * 0.5 + 0.5);
    pushQuad(
      acc,
      [cx + c1 * rBot, yBot, cz + s1 * rBot],
      [cx + c0 * rBot, yBot, cz + s0 * rBot],
      [cx + c0 * rTop, yTop, cz + s0 * rTop],
      [cx + c1 * rTop, yTop, cz + s1 * rTop],
      mx, 0, mz,
      rs * shadeVar, gs * shadeVar, bs * shadeVar,
    );
    if (capTop) {
      pushTri(
        acc,
        cx, yTop, cz,
        cx + c1 * rTop, yTop, cz + s1 * rTop,
        cx + c0 * rTop, yTop, cz + s0 * rTop,
        0, 1, 0,
        rt, gt, bt,
      );
    }
  }
}

function pushOctaGlobe(acc: GeomAccum, cx: number, cy: number, cz: number, radius: number, hex: string): void {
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

function makeDominoSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  // Dark steel backing lattice subtly visible
  ctx.strokeStyle = 'rgba(28,28,32,0.75)';
  ctx.lineWidth = 4;
  for (let x = 24; x < 490; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 28);
    ctx.lineTo(x, 228);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(20, 62);
  ctx.lineTo(492, 62);
  ctx.moveTo(20, 148);
  ctx.lineTo(492, 148);
  ctx.moveTo(20, 218);
  ctx.lineTo(492, 218);
  ctx.stroke();

  // Warm golden-yellow LED halo glow
  ctx.shadowColor = '#ffd026';
  ctx.shadowBlur = 18;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#ffe140';
  ctx.strokeStyle = '#d48d00';
  ctx.lineWidth = 4;
  ctx.font = 'italic bold 118px Georgia, serif';
  ctx.strokeText('Domino', 256, 92);
  ctx.fillText('Domino', 256, 92);

  ctx.font = 'bold 82px "Arial Black", Arial, sans-serif';
  ctx.strokeText('SUGAR', 256, 188);
  ctx.fillText('SUGAR', 256, 188);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSkateBannerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#3da39c';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(0, 0, 512, 16);
  ctx.fillStyle = '#f6fbfb';
  ctx.font = 'bold 64px system-ui, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SKATE', 256, 54);
  ctx.fillStyle = '#d2f0ed';
  ctx.font = 'bold 22px system-ui, Arial, sans-serif';
  ctx.fillText('DOMINO SQUARE', 256, 100);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createDominoWaterfront(
  materials: FacadeMaterialSet,
  getGroundY: (lng: number, lat: number) => number,
): DominoWaterfrontHandle {
  const group = new THREE.Group();
  group.name = 'domino-waterfront-override';

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];

  // Build exact bulkhead coordinate frame in local Brooklyn meters (x=East, z=South)
  const sOrigin = lngLatToLocal(BULKHEAD_S[0], BULKHEAD_S[1]);
  const nOrigin = lngLatToLocal(BULKHEAD_N[0], BULKHEAD_N[1]);
  const bDx = nOrigin.x - sOrigin.x;
  const bDz = nOrigin.z - sOrigin.z;
  const bulkheadLen = Math.hypot(bDx, bDz) || 384.5;
  const tx = bDx / bulkheadLen; // roughly East-Northeast (+x, -z)
  const tz = bDz / bulkheadLen;
  const ix = -tz; // roughly East-Southeast (+x, +z) -> INLAND
  const iz = tx;

  const pt = (s: number, u: number): Pt2 => ({
    x: sOrigin.x + tx * s + ix * u,
    z: sOrigin.z + tz * s + iz * u,
  });

  const groundAtSU = (s: number, u: number): number => {
    const p = pt(s, u);
    const ll = localToLngLat(p.x, p.z);
    return getGroundY(ll.lng, ll.lat);
  };

  // Sample max park & square elevations so flat decks never dip beneath sloping DEM tiles
  const parkSamples = [
    groundAtSU(30, 16),
    groundAtSU(100, 16),
    groundAtSU(170, 16),
    groundAtSU(250, 16),
    groundAtSU(340, 16),
    groundAtSU(170, 30),
    groundAtSU(300, 30),
  ];
  const parkY = Math.max(0.25, Math.max(...parkSamples) + 0.18);
  const squareSamples = [
    groundAtSU(60, 50),
    groundAtSU(110, 50),
    groundAtSU(82, 70),
    groundAtSU(60, 95),
    groundAtSU(85, 95),
    groundAtSU(110, 95),
    groundAtSU(85, 102),
  ];
  const squareY = Math.max(parkY, Math.max(...squareSamples) + 0.25);

  // Helper: push axis-aligned box in (s, y, u) Domino bulkhead frame
  const pushBoxSU = (
    acc: GeomAccum,
    s0: number, s1: number,
    y0: number, y1: number,
    u0: number, u1: number,
    hex: string,
    shadeTop = 1.06,
    shadeSide = 0.94,
    shadeBot = 0.72,
  ): void => {
    const p = (s: number, y: number, u: number): Vec3 => {
      const w = pt(s, u);
      return { x: w.x, y, z: w.z };
    };
    pushHex(
      acc,
      [
        p(s0, y0, u0), p(s1, y0, u0), p(s1, y0, u1), p(s0, y0, u1),
        p(s0, y1, u0), p(s1, y1, u0), p(s1, y1, u1), p(s0, y1, u1),
      ],
      hex,
      shadeTop,
      shadeSide,
      shadeBot,
    );
  };

  // Helper: push UV-textured box walls + flat roof cap in (s, y, u) frame
  const pushTexturedBoxSU = (
    wallAcc: UvGeomAccum,
    roofAcc: GeomAccum,
    s0: number, s1: number,
    y0: number, y1: number,
    u0: number, u1: number,
    uScale: number,
    vFloors: number,
    tint: [number, number, number] = [1, 1, 1],
    roofHex = '#5b5e61',
    addRoof = true,
  ): void => {
    const p00 = pt(s0, u0);
    const p10 = pt(s1, u0);
    const p11 = pt(s1, u1);
    const p01 = pt(s0, u1);
    const lenS = Math.abs(s1 - s0) / uScale;
    const lenU = Math.abs(u1 - u0) / uScale;
    const [tr, tg, tb] = tint;

    // West (river-facing, normal = -inland)
    pushUvQuad(
      wallAcc,
      [p00.x, y0, p00.z], 0, 0,
      [p10.x, y0, p10.z], lenS, 0,
      [p10.x, y1, p10.z], lenS, vFloors,
      [p00.x, y1, p00.z], 0, vFloors,
      -ix, 0, -iz,
      tr, tg, tb,
    );
    // East (inland-facing, normal = +inland)
    pushUvQuad(
      wallAcc,
      [p11.x, y0, p11.z], 0, 0,
      [p01.x, y0, p01.z], lenS, 0,
      [p01.x, y1, p01.z], lenS, vFloors,
      [p11.x, y1, p11.z], 0, vFloors,
      ix, 0, iz,
      tr * 0.94, tg * 0.94, tb * 0.94,
    );
    // South (normal = -t)
    pushUvQuad(
      wallAcc,
      [p01.x, y0, p01.z], 0, 0,
      [p00.x, y0, p00.z], lenU, 0,
      [p00.x, y1, p00.z], lenU, vFloors,
      [p01.x, y1, p01.z], 0, vFloors,
      -tx, 0, -tz,
      tr * 0.96, tg * 0.96, tb * 0.96,
    );
    // North (normal = +t)
    pushUvQuad(
      wallAcc,
      [p10.x, y0, p10.z], 0, 0,
      [p11.x, y0, p11.z], lenU, 0,
      [p11.x, y1, p11.z], lenU, vFloors,
      [p10.x, y1, p10.z], 0, vFloors,
      tx, 0, tz,
      tr * 0.92, tg * 0.92, tb * 0.92,
    );
    if (addRoof) {
      pushBoxSU(roofAcc, s0, s1, y1 - 0.12, y1 + 0.08, u0, u1, roofHex, 1.04, 0.9, 0.72);
    }
  };

  // Shared accumulators
  const matteAcc = makeAccum();
  const metalAcc = makeAccum();
  const glowAcc = makeAccum();
  const foliageAcc = makeAccum();
  const trunkAcc = makeAccum();

  const refineryWallAcc = makeUvAccum();
  const copperWallAcc = makeUvAccum();
  const zincWallAcc = makeUvAccum();
  const whitePrecastAcc = makeUvAccum();
  const glassTowerAcc = makeUvAccum();
  const modernBaseAcc = makeUvAccum();

  const pushTreeSU = (s: number, u: number, baseY: number, scale: number, hex: string): void => {
    const p = pt(s, u);
    pushCylinder(trunkAcc, p.x, baseY - 0.35, p.z, 0.28 * scale, 0.16 * scale, baseY + 2.8 * scale, 6, '#564131');
    const c1 = pt(s, u);
    // Fuller rounded Brooklyn canopy (lower bulge + upper dome + 2 side puffs)
    pushCylinder(foliageAcc, c1.x, baseY + 2.3 * scale, c1.z, 1.35 * scale, 1.75 * scale, baseY + 3.4 * scale, 8, hex);
    pushCylinder(foliageAcc, c1.x, baseY + 3.4 * scale, c1.z, 1.75 * scale, 0.55 * scale, baseY + 4.9 * scale, 8, hex);
    const c2 = pt(s + 1.05 * scale, u + 0.65 * scale);
    pushCylinder(foliageAcc, c2.x, baseY + 2.2 * scale, c2.z, 0.95 * scale, 1.15 * scale, baseY + 3.2 * scale, 7, hex);
    pushCylinder(foliageAcc, c2.x, baseY + 3.2 * scale, c2.z, 1.15 * scale, 0.35 * scale, baseY + 4.1 * scale, 7, hex);
    const c3 = pt(s - 0.9 * scale, u - 0.5 * scale);
    pushCylinder(foliageAcc, c3.x, baseY + 2.5 * scale, c3.z, 0.85 * scale, 1.05 * scale, baseY + 3.35 * scale, 7, hex);
    pushCylinder(foliageAcc, c3.x, baseY + 3.35 * scale, c3.z, 1.05 * scale, 0.3 * scale, baseY + 4.15 * scale, 7, hex);
  };

  // =========================================================================
  // 1. WATERFRONT BULKHEAD, PILINGS, ESPLANADE & RAILINGS (s = 0..384m)
  // =========================================================================
  const espY = parkY + 0.28;
  // Dark seawall dropping into the East River + wide concrete cap to mask shoreline DEM cliff
  pushBoxSU(matteAcc, -4, bulkheadLen + 2, -4.0, espY, -1.2, 0.8, '#5a5855', 1.0, 0.85, 0.65);
  pushBoxSU(matteAcc, -4, bulkheadLen + 2, espY - 0.45, espY + 0.12, -1.2, 0.8, '#d4cec2', 1.06, 0.92, 0.72);
  // Esplanade deck
  pushBoxSU(matteAcc, -4, bulkheadLen + 2, parkY - 2.0, espY, 0.4, 6.8, '#dfd8cc', 1.03, 0.9, 0.72);
  // River-edge silver railing (continuous top/mid rails + posts)
  pushBoxSU(metalAcc, -4, bulkheadLen + 2, espY + 1.08, espY + 1.18, -0.05, 0.08, '#c8d0d6', 1.1, 0.95, 0.8);
  pushBoxSU(metalAcc, -4, bulkheadLen + 2, espY + 0.65, espY + 0.72, -0.02, 0.05, '#aeb8c0', 1.0, 0.9, 0.75);
  for (let s = 0; s <= bulkheadLen; s += 3.5) {
    pushBoxSU(metalAcc, s - 0.05, s + 0.05, espY, espY + 1.14, -0.05, 0.08, '#b4bec6');
  }
  // Timber/concrete pier pilings poking out along river edge
  for (let s = 4; s <= bulkheadLen - 4; s += 11) {
    const p = pt(s, -2.0);
    pushCylinder(matteAcc, p.x, -3.2, p.z, 0.34, 0.31, espY - 0.4, 6, '#5c4b3c');
  }
  // Remnant wooden sugar-unloading pier stub jutting into river near north lawn
  pushBoxSU(matteAcc, 275, 286, espY - 0.5, espY - 0.1, -24.0, -0.6, '#7a634f', 1.02, 0.88, 0.68);
  for (let u = -23; u <= -3; u += 5) {
    for (const sOff of [276, 285]) {
      const p = pt(sOff, u);
      pushCylinder(matteAcc, p.x, -3.2, p.z, 0.32, 0.28, espY - 0.15, 6, '#524032');
    }
  }
  // Benches & sleek cylindrical modern lamps along esplanade
  for (let s = 14; s <= bulkheadLen - 12; s += 24) {
    pushBoxSU(matteAcc, s - 2.0, s + 2.0, espY, espY + 0.42, 4.7, 5.4, '#8d623e');
    pushBoxSU(metalAcc, s - 1.9, s - 1.75, espY, espY + 0.4, 4.68, 5.42, '#2d3136');
    pushBoxSU(metalAcc, s + 1.75, s + 1.9, espY, espY + 0.4, 4.68, 5.42, '#2d3136');
    const lp = pt(s + 10, 1.3);
    pushCylinder(metalAcc, lp.x, espY, lp.z, 0.14, 0.10, espY + 4.4, 6, '#c7ced4');
    pushCylinder(glowAcc, lp.x, espY + 4.4, lp.z, 0.19, 0.19, espY + 4.82, 8, '#fff2c8');
  }

  // Park base deck across Domino Park to eliminate terrain z-fighting
  pushBoxSU(matteAcc, -2, bulkheadLen, parkY - 2.0, parkY + 0.20, 6.8, 32.0, '#d0c9bd', 1.01, 0.9, 0.72);

  // =========================================================================
  // 2. SOUTH ACTIVE ZONE: VOLLEYBALL, BOCCE, TURF FIELD, DOG RUN
  // =========================================================================
  // Sand Beach Volleyball Court (s = 18..42, u = 8.5..23.5)
  pushBoxSU(matteAcc, 17.5, 42.5, parkY + 0.16, parkY + 0.44, 8.0, 24.0, '#845e3c'); // wood curb
  pushBoxSU(matteAcc, 18.0, 42.0, parkY + 0.18, parkY + 0.36, 8.5, 23.5, '#e2c795'); // golden sand
  const vp1 = pt(30, 9.4);
  const vp2 = pt(30, 22.6);
  pushCylinder(metalAcc, vp1.x, parkY + 0.3, vp1.z, 0.12, 0.12, parkY + 2.75, 6, '#2e3338');
  pushCylinder(metalAcc, vp2.x, parkY + 0.3, vp2.z, 0.12, 0.12, parkY + 2.75, 6, '#2e3338');
  // Taut white volleyball net
  pushBoxSU(matteAcc, 29.93, 30.07, parkY + 1.65, parkY + 2.65, 9.5, 22.5, '#f2efe9', 1.0, 0.98, 0.9);
  pushBoxSU(matteAcc, 29.90, 30.10, parkY + 2.60, espY + 2.48, 9.4, 22.6, '#ffffff');

  // Two Bocce Courts (s = 46..68, u = 9..21)
  for (const [u0, u1] of [[9.2, 14.2], [15.4, 20.4]]) {
    pushBoxSU(matteAcc, 45.7, 68.3, parkY + 0.18, parkY + 0.46, u0 - 0.3, u1 + 0.3, '#6e4e32');
    pushBoxSU(matteAcc, 46.0, 68.0, parkY + 0.20, parkY + 0.35, u0, u1, '#cbbba0');
  }

  // Flexible Turf Playing Field (s = 72..105, u = 8..29)
  pushBoxSU(matteAcc, 71.7, 105.3, parkY + 0.18, parkY + 0.40, 7.7, 29.3, '#885139'); // Corten rim
  pushBoxSU(matteAcc, 72.0, 105.0, parkY + 0.20, parkY + 0.34, 8.0, 29.0, '#5a9641'); // lush turf
  // Crisp white sideline markings
  pushBoxSU(matteAcc, 73.2, 103.8, parkY + 0.34, parkY + 0.38, 9.2, 9.55, '#f4f6f2');
  pushBoxSU(matteAcc, 73.2, 103.8, parkY + 0.34, parkY + 0.38, 27.45, 27.8, '#f4f6f2');
  pushBoxSU(matteAcc, 73.2, 73.55, parkY + 0.34, parkY + 0.38, 9.2, 27.8, '#f4f6f2');
  pushBoxSU(matteAcc, 103.45, 103.8, parkY + 0.34, parkY + 0.38, 9.2, 27.8, '#f4f6f2');
  pushBoxSU(matteAcc, 88.35, 88.65, parkY + 0.34, parkY + 0.38, 9.2, 27.8, '#f4f6f2');

  // Linear Dog Run along River St edge (s = 18..64, u = 26.5..31.5)
  pushBoxSU(matteAcc, 18, 64, parkY + 0.18, parkY + 0.32, 26.5, 31.5, '#b6a892');
  for (let s = 18; s <= 64; s += 4.6) {
    pushBoxSU(metalAcc, s - 0.06, s + 0.06, parkY + 0.25, parkY + 1.45, 26.45, 26.58, '#26292e');
    pushBoxSU(metalAcc, s - 0.06, s + 0.06, parkY + 0.25, parkY + 1.45, 31.42, 31.55, '#26292e');
  }
  pushBoxSU(metalAcc, 18, 64, parkY + 1.38, parkY + 1.46, 26.45, 26.58, '#26292e');
  pushBoxSU(metalAcc, 18, 64, parkY + 1.38, parkY + 1.46, 31.42, 31.55, '#26292e');

  // =========================================================================
  // 3. FOUR ICONIC SALVAGED SYRUP TANKS (s = 112..133, u = 11..23)
  // =========================================================================
  // Corten-steel planter bed
  pushBoxSU(matteAcc, 110, 134, parkY + 0.18, parkY + 0.65, 8.5, 23.0, '#7c442c');
  pushBoxSU(matteAcc, 110.5, 133.5, parkY + 0.25, parkY + 0.56, 9.0, 22.5, '#4b5a36');
  const tankColors = ['#4d7f8a', '#8e5438', '#5b8e99', '#7d4930'];
  const tankPositions: Array<[number, number, number]> = [
    [114.5, 12.2, 11.4],
    [120.0, 12.2, 12.0],
    [125.5, 12.2, 11.6],
    [130.5, 12.2, 11.2],
  ];
  for (let i = 0; i < tankPositions.length; i++) {
    const [ts, tu, th] = tankPositions[i];
    const tp = pt(ts, tu);
    const col = tankColors[i];
    pushCylinder(metalAcc, tp.x, parkY + 0.4, tp.z, 1.72, 1.72, parkY + th, 14, col);
    // Horizontal riveted flange bands & top dome hatch
    for (const fy of [3.2, 6.2, 9.2, th - 0.15]) {
      pushCylinder(metalAcc, tp.x, parkY + fy, tp.z, 1.84, 1.84, parkY + fy + 0.22, 14, '#4e423a');
    }
    pushCylinder(metalAcc, tp.x, parkY + th, tp.z, 0.72, 0.65, parkY + th + 0.55, 8, '#3f3834');
  }
  // Overhead connecting catwalk pipe tying the 4 syrup tanks together
  pushBoxSU(metalAcc, 113.5, 131.5, parkY + 10.6, parkY + 11.0, 11.8, 12.6, '#433f3b');

  // =========================================================================
  // 4. WATER SQUARE, 4-TIERED WOOD STEPS & ANIMATED FOUNTAIN (s = 138..196)
  // =========================================================================
  pushBoxSU(matteAcc, 138, 196, parkY + 0.18, parkY + 0.34, 6.8, 32.0, '#ddd6c9'); // stone deck
  // 4-tiered warm cedar-wood seating steps on west (river) & east (Refinery) edges
  for (let step = 0; step < 4; step++) {
    const sy0 = parkY + 0.34 + step * 0.42;
    const sy1 = sy0 + 0.42;
    pushBoxSU(matteAcc, 144, 188, sy0, sy1, 7.2 + step * 0.65, 10.4, '#b58453', 1.08, 0.9, 0.75);
    pushBoxSU(matteAcc, 144, 188, sy0, sy1, 21.0, 24.4 - step * 0.65, '#b58453', 1.08, 0.9, 0.75);
  }
  // Corten planters framing north & south edges of Water Square
  for (const [s0, s1] of [[138, 143], [190, 195]]) {
    pushBoxSU(matteAcc, s0, s1, parkY + 0.25, parkY + 0.85, 8.2, 29.0, '#7c432b');
    pushBoxSU(matteAcc, s0 + 0.4, s1 - 0.4, parkY + 0.4, parkY + 0.78, 8.6, 28.6, '#4d6f3d');
  }
  // Dark slate rectangular fountain basin (s = 154..178, u = 12..19)
  pushBoxSU(matteAcc, 154, 178, parkY + 0.28, parkY + 0.42, 12.0, 19.0, '#32424d');
  pushBoxSU(matteAcc, 154.5, 177.5, parkY + 0.35, parkY + 0.44, 12.5, 18.5, '#466a80'); // water shimmer surface

  // 16 animated shimmering vertical water jets
  const fountainJetGeo = new THREE.CylinderGeometry(0.11, 0.19, 1.0, 6);
  ownedGeos.push(fountainJetGeo);
  const fountainJetMat = new THREE.MeshBasicMaterial({
    color: '#d8f1ff',
    transparent: true,
    opacity: 0.72,
  });
  ownedMats.push(fountainJetMat);
  const fountainJets: Array<{ mesh: THREE.Mesh; phase: number; baseY: number }> = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 8; col++) {
      const js = 156.2 + col * 2.8;
      const ju = 14.1 + row * 2.8;
      const jp = pt(js, ju);
      const jet = new THREE.Mesh(fountainJetGeo, fountainJetMat);
      jet.position.set(jp.x, parkY + 1.1, jp.z);
      jet.frustumCulled = false;
      group.add(jet);
      fountainJets.push({ mesh: jet, phase: col * 0.65 + row * 1.4, baseY: parkY + 0.42 });
    }
  }

  // Lawn between Water Square & Playground
  pushBoxSU(matteAcc, 196, 224, parkY + 0.20, parkY + 0.36, 8.0, 29.0, '#628d48');

  // =========================================================================
  // 5. TACOCINA PAVILION (3426634 exact location: s = 238..251, u = 18.5..28.5)
  // =========================================================================
  pushBoxSU(matteAcc, 237, 252, parkY + 0.20, parkY + 0.38, 17.5, 29.5, '#c7bfb1'); // patio
  pushBoxSU(matteAcc, 238.5, 249.5, parkY + 0.36, parkY + 4.1, 20.5, 27.5, '#b64a35', 1.04, 0.94, 0.74); // terracotta kiosk
  // Cantilevered dark-steel shade canopy + warm glowing order window
  pushBoxSU(metalAcc, 236.5, 251.5, parkY + 3.9, parkY + 4.35, 17.8, 28.2, '#2d3135');
  pushBoxSU(glowAcc, 239.2, 248.8, parkY + 1.3, parkY + 3.0, 20.2, 20.6, '#ffdf9e');
  // Patio picnic tables & terracotta umbrellas
  for (const ts of [239.5, 244.0, 248.5]) {
    pushBoxSU(matteAcc, ts - 1.0, ts + 1.0, parkY + 0.72, parkY + 0.85, 15.2, 16.8, '#9e6c42');
    const up = pt(ts, 16.0);
    pushCylinder(metalAcc, up.x, parkY + 0.36, up.z, 0.06, 0.06, parkY + 2.65, 5, '#3b3e42');
    pushCylinder(matteAcc, up.x, parkY + 2.55, up.z, 1.45, 0.12, parkY + 3.1, 7, '#d26242');
  }

  // =========================================================================
  // 6. SWEETWATER SUGAR-REFINERY PLAYGROUND (s = 225..262, u = 9..20)
  // =========================================================================
  pushBoxSU(matteAcc, 225, 263, parkY + 0.18, parkY + 0.35, 8.8, 19.6, '#c89b72'); // rubberized pad
  // Sugar Cane Cabin (red)
  pushBoxSU(matteAcc, 229, 236, parkY + 0.35, parkY + 4.8, 10.5, 16.2, '#c84232');
  pushBoxSU(matteAcc, 228.5, 236.5, parkY + 4.7, parkY + 5.6, 10.2, 16.5, '#a83224');
  // Yellow catwalk bridge linking cabin to silo
  pushBoxSU(metalAcc, 236, 243, parkY + 3.2, parkY + 4.2, 12.2, 14.5, '#e2a829');
  // Sweetwater Silo (turquoise + mustard crown)
  const siloPt = pt(246.5, 13.4);
  pushCylinder(metalAcc, siloPt.x, parkY + 0.35, siloPt.z, 2.5, 2.5, parkY + 7.2, 10, '#4db0aa');
  pushCylinder(metalAcc, siloPt.x, parkY + 7.2, siloPt.z, 2.8, 0.4, parkY + 8.6, 10, '#e2a829');
  // Curved silver steel slide
  const slideStart = pt(249, 13.2);
  const slideEnd = pt(255, 11.4);
  pushBeam(metalAcc, slideStart.x, parkY + 4.2, slideStart.z, slideEnd.x, parkY + 0.6, slideEnd.z, 1.1, 0.3, '#ccd3d9');
  // Red climbing frame
  pushBoxSU(metalAcc, 256, 261, parkY + 0.35, parkY + 0.55, 11.0, 17.0, '#3a3d42');
  for (const cs of [256.2, 258.5, 260.8]) {
    pushBoxSU(metalAcc, cs - 0.12, cs + 0.12, parkY + 0.35, parkY + 3.6, 11.2, 11.45, '#c84232');
    pushBoxSU(metalAcc, cs - 0.12, cs + 0.12, parkY + 0.35, parkY + 3.6, 16.55, 16.8, '#c84232');
  }
  pushBoxSU(metalAcc, 256.2, 260.8, parkY + 3.45, parkY + 3.7, 11.2, 16.8, '#e2a829');

  // North passive lawn / urban beach (s = 268..315, u = 7.5..25.5)
  pushBoxSU(matteAcc, 268, 315, parkY + 0.20, parkY + 0.36, 7.5, 25.5, '#64914a');

  // =========================================================================
  // 7. ELEVATED "ARTIFACT WALK" CATWALK & 21 PRESERVED COLUMNS (s = 225..365)
  // =========================================================================
  const walkY = parkY + 5.2;
  const walkU0 = 26.8;
  const walkU1 = 30.2;
  const cortenCol = '#6a3d2a';
  const cortenLight = '#874f37';

  // Concrete elevated catwalk deck
  pushBoxSU(matteAcc, 226, 362, walkY - 0.28, walkY + 0.12, walkU0, walkU1, '#d2cbc0');
  // Rust-brown open X-truss girders along both sides of catwalk
  for (const sideU of [walkU0 + 0.08, walkU1 - 0.08]) {
    pushBoxSU(metalAcc, 226, 362, walkY + 1.08, walkY + 1.24, sideU - 0.08, sideU + 0.08, cortenCol);
    pushBoxSU(metalAcc, 226, 362, walkY - 0.22, walkY - 0.04, sideU - 0.08, sideU + 0.08, cortenCol);
    for (let s = 226; s < 362; s += 4.5) {
      const s1 = Math.min(362, s + 4.5);
      const p0 = pt(s, sideU);
      const p1 = pt(s1, sideU);
      pushBeam(metalAcc, p0.x, walkY, p0.z, p0.x, walkY + 1.15, p0.z, 0.12, 0.12, cortenCol);
      pushBeam(metalAcc, p0.x, walkY, p0.z, p1.x, walkY + 1.15, p1.z, 0.09, 0.09, cortenLight);
      pushBeam(metalAcc, p0.x, walkY + 1.15, p0.z, p1.x, walkY, p1.z, 0.09, 0.09, cortenLight);
    }
  }
  // 21 preserved steel columns from the old raw sugar warehouse
  for (let i = 0; i < 21; i++) {
    const cs = 226 + (i / 20) * (362 - 226);
    pushBoxSU(metalAcc, cs - 0.24, cs + 0.24, parkY - 0.5, walkY + 1.35, walkU0 - 0.15, walkU0 + 0.30, cortenCol);
    pushBoxSU(metalAcc, cs - 0.24, cs + 0.24, parkY - 0.5, walkY + 1.35, walkU1 - 0.30, walkU1 + 0.15, cortenCol);
  }
  // Sloped south & north entry ramps down to park level
  const sr0 = pt(212, (walkU0 + walkU1) * 0.5);
  const sr1 = pt(226, (walkU0 + walkU1) * 0.5);
  pushBeam(matteAcc, sr0.x, parkY + 0.3, sr0.z, sr1.x, walkY, sr1.z, 3.0, 0.35, '#cdc6bb');
  const nr0 = pt(362, (walkU0 + walkU1) * 0.5);
  const nr1 = pt(376, (walkU0 + walkU1) * 0.5);
  pushBeam(matteAcc, nr0.x, walkY, nr0.z, nr1.x, parkY + 0.3, nr1.z, 3.0, 0.35, '#cdc6bb');

  // Salvaged industrial screw conveyors & mooring bollards along Artifact Walk garden
  for (let s = 266; s <= 310; s += 14) {
    const bp = pt(s, 23.8);
    pushCylinder(metalAcc, bp.x, parkY + 0.25, bp.z, 0.42, 0.32, parkY + 1.5, 8, '#4e5c5f');
    pushBoxSU(metalAcc, s + 3.0, s + 9.5, parkY + 0.3, parkY + 1.15, 22.8, 24.4, '#5a6a6c');
  }

  // =========================================================================
  // 8. TWO ICONIC TURQUOISE GANTRY CRANES (s = 322m and s = 348m, ~25m tall!)
  // =========================================================================
  const buildGantryCrane = (cs: number, cu: number): void => {
    const CRANE_TEAL = '#76c8c0';
    const CRANE_LIGHT = '#93dbd4';
    const CRANE_DARK = '#4d9b93';

    // Concrete crane rail plinths
    pushBoxSU(matteAcc, cs - 5.2, cs + 5.2, parkY - 0.5, parkY + 0.55, cu - 4.4, cu + 4.4, '#b8b2a7');

    // 4 heavy portal gantry legs (straddling park path) with diagonal cross-bracing
    const legTopY = parkY + 7.2;
    const legs: Array<[number, number]> = [
      [cs - 3.6, cu - 3.2],
      [cs + 3.6, cu - 3.2],
      [cs - 3.6, cu + 3.2],
      [cs + 3.6, cu + 3.2],
    ];
    for (const [ls, lu] of legs) {
      const b = pt(ls, lu);
      const t = pt(cs + (ls - cs) * 0.72, cu + (lu - cu) * 0.72);
      pushBeam(metalAcc, b.x, parkY + 0.5, b.z, t.x, legTopY, t.z, 0.65, 0.65, CRANE_DARK);
    }
    // Portal cross beams & X-bracing
    const legTop = (idx: number) => {
      const [ls, lu] = legs[idx];
      return pt(cs + (ls - cs) * 0.72, cu + (lu - cu) * 0.72);
    };
    const legBot = (idx: number) => pt(legs[idx][0], legs[idx][1]);
    for (const [a, b] of [[0, 1], [2, 3], [0, 2], [1, 3]]) {
      const ba = legBot(a);
      const bb = legBot(b);
      const ta = legTop(a);
      const tb = legTop(b);
      pushBeam(metalAcc, ta.x, legTopY - 0.3, ta.z, tb.x, legTopY - 0.3, tb.z, 0.55, 0.65, CRANE_TEAL);
      pushBeam(metalAcc, ba.x, parkY + 3.8, ba.z, tb.x, legTopY - 0.4, tb.z, 0.25, 0.25, CRANE_LIGHT);
      pushBeam(metalAcc, bb.x, parkY + 3.8, bb.z, ta.x, legTopY - 0.4, ta.z, 0.25, 0.25, CRANE_LIGHT);
    }

    // Corrugated seafoam-turquoise machinery house (5.6m x 4.6m x 6.4m)
    const houseY0 = legTopY;
    const houseY1 = legTopY + 4.4;
    pushBoxSU(metalAcc, cs - 2.9, cs + 2.9, houseY0, houseY1, cu - 3.0, cu + 3.2, CRANE_TEAL, 1.06, 0.96, 0.78);
    // Recessed dark factory windows on sides of machinery house
    pushBoxSU(matteAcc, cs - 1.2, cs + 1.2, houseY0 + 1.6, houseY0 + 3.2, cu - 3.06, cu + 3.26, '#26373b');
    // Exterior catwalk deck & railing around machinery house
    pushBoxSU(metalAcc, cs - 3.6, cs + 3.6, houseY0 - 0.12, houseY0 + 0.08, cu - 3.7, cu + 3.9, CRANE_DARK);
    // Diagonal steel stair up to machinery house
    const stB = pt(cs - 4.4, cu + 3.6);
    const stT = pt(cs - 2.2, cu + 3.6);
    pushBeam(metalAcc, stB.x, parkY + 0.5, stB.z, stT.x, houseY0, stT.z, 0.75, 0.16, CRANE_DARK);

    // Cantilevered operator control cab jutting riverward
    pushBoxSU(metalAcc, cs - 1.3, cs + 1.3, houseY1 + 0.3, houseY1 + 3.2, cu - 3.6, cu - 1.0, CRANE_LIGHT);
    pushBoxSU(matteAcc, cs - 1.0, cs + 1.0, houseY1 + 1.1, houseY1 + 2.7, cu - 3.68, cu - 2.8, '#233338');

    // Towering open-lattice truss boom rising steeply to ~26m toward the East River!
    const boomBaseY = houseY1 + 0.1;
    const boomTopY = parkY + 26.2;
    const boomSteps = 7;
    const cornerAt = (t: number, ds: number, du: number): Vec3 => {
      const centerU = cu + 0.8 - t * 8.6; // leans dramatically riverward (-u)!
      const halfS = 2.0 * (1 - t) + 1.15 * t;
      const halfU = 1.6 * (1 - t) + 0.9 * t;
      const y = boomBaseY + (boomTopY - boomBaseY) * t;
      const p = pt(cs + ds * halfS, centerU + du * halfU);
      return { x: p.x, y, z: p.z };
    };

    for (let i = 0; i < boomSteps; i++) {
      const t0 = i / boomSteps;
      const t1 = (i + 1) / boomSteps;
      const c000 = cornerAt(t0, -1, -1);
      const c100 = cornerAt(t0, 1, -1);
      const c101 = cornerAt(t0, 1, 1);
      const c001 = cornerAt(t0, -1, 1);
      const c010 = cornerAt(t1, -1, -1);
      const c110 = cornerAt(t1, 1, -1);
      const c111 = cornerAt(t1, 1, 1);
      const c011 = cornerAt(t1, -1, 1);

      // 4 main truss chords
      pushBeam(metalAcc, c000.x, c000.y, c000.z, c010.x, c010.y, c010.z, 0.32, 0.32, CRANE_TEAL);
      pushBeam(metalAcc, c100.x, c100.y, c100.z, c110.x, c110.y, c110.z, 0.32, 0.32, CRANE_TEAL);
      pushBeam(metalAcc, c101.x, c101.y, c101.z, c111.x, c111.y, c111.z, 0.32, 0.32, CRANE_TEAL);
      pushBeam(metalAcc, c001.x, c001.y, c001.z, c011.x, c011.y, c011.z, 0.32, 0.32, CRANE_TEAL);

      // Horizontal rings + crisp X-bracing on all 4 truss faces
      const faces: Array<[Vec3, Vec3, Vec3, Vec3]> = [
        [c000, c100, c010, c110],
        [c001, c101, c011, c111],
        [c000, c001, c010, c011],
        [c100, c101, c110, c111],
      ];
      for (const [b0, b1, tp0, tp1] of faces) {
        pushBeam(metalAcc, tp0.x, tp0.y, tp0.z, tp1.x, tp1.y, tp1.z, 0.18, 0.18, CRANE_DARK);
        pushBeam(metalAcc, b0.x, b0.y, b0.z, tp1.x, tp1.y, tp1.z, 0.14, 0.14, CRANE_LIGHT);
        pushBeam(metalAcc, b1.x, b1.y, b1.z, tp0.x, tp0.y, tp0.z, 0.14, 0.14, CRANE_LIGHT);
      }
    }
    // Top pulley sheave head
    const head = cornerAt(1.0, 0, 0);
    pushBoxSU(metalAcc, cs - 1.5, cs + 1.5, boomTopY - 0.5, boomTopY + 0.9, cu - 9.0, cu - 6.8, CRANE_DARK);
    pushCylinder(metalAcc, head.x, boomTopY + 0.6, head.z, 0.72, 0.72, boomTopY + 1.25, 8, CRANE_LIGHT);
  };

  buildGantryCrane(322, 18.0);
  buildGantryCrane(348, 18.0);

  if (customColliders.beginSource('domino-waterfront')) {
    const addBoxSU = (s0: number, s1: number, u0: number, u1: number, label: string) => {
      const c = pt((s0 + s1) * 0.5, (u0 + u1) * 0.5);
      customColliders.addObb(
        'domino-waterfront',
        c.x,
        c.z,
        Math.abs(u1 - u0) * 0.5,
        Math.abs(s1 - s0) * 0.5,
        ix,
        iz,
        tx,
        tz,
        label,
      );
    };
    // Salvaged Syrup Tanks & Corten planter bed
    addBoxSU(110, 134, 8.5, 23.0, 'Domino syrup tanks');
    // Water Square north & south Corten planters + fountain basin
    addBoxSU(138, 143, 8.2, 29.0, 'Domino Park planter');
    addBoxSU(190, 195, 8.2, 29.0, 'Domino Park planter');
    addBoxSU(154, 178, 12.0, 19.0, 'Domino Water Square fountain');
    // Sweetwater Sugar-Refinery Playground structure
    addBoxSU(226, 260, 10.0, 19.5, 'Domino Playground');
    // Turquoise Gantry Crane rail plinths (leaving the central riverfront esplanade clear!)
    for (const cs of [322, 348]) {
      addBoxSU(cs - 3.2, cs + 3.2, 13.8, 15.2, 'Domino gantry crane');
      addBoxSU(cs - 3.2, cs + 3.2, 20.8, 22.2, 'Domino gantry crane');
    }
  }

  // North Japanese Pine garden lawn
  pushBoxSU(matteAcc, 356, 382, parkY + 0.20, parkY + 0.36, 8.0, 29.0, '#5e8747');

  // Intentional well-spaced Domino Park trees (never blocking cranes, rink, courts, or esplanade!)
  const parkTrees: Array<[number, number, number, string]> = [
    [10, 14, 0.95, '#527841'],
    [12, 22, 0.85, '#648b48'],
    [108, 18, 0.90, '#4f7342'],
    [136, 20, 0.95, '#64854a'],
    [198, 14, 1.05, '#5d854a'],
    [206, 21, 0.90, '#4c703f'],
    [216, 12, 0.95, '#738f4e'],
    [274, 22, 0.88, '#557b42'],
    [288, 22, 0.92, '#688c4b'],
    [304, 22, 0.86, '#4f7342'],
    [362, 14, 1.05, '#426b3d'],
    [370, 21, 1.15, '#4c7843'],
    [376, 12, 0.92, '#5a8249'],
  ];
  for (const [ts, tu, sc, col] of parkTrees) {
    pushTreeSU(ts, tu, parkY + 0.22, sc, col);
  }

  // =========================================================================
  // 9. DOMINO SQUARE & SKATE WATERFRONT ICE SKATING RINK (3426897 block)
  // =========================================================================
  // Dark stone/asphalt square plaza deck (deep skirt so terrace stays grounded along sloping streets)
  pushBoxSU(matteAcc, 57, 113, squareY - 6.0, squareY + 0.24, 44.5, 103.5, '#484542', 1.03, 0.9, 0.72);

  // Curved warm cedar-wood & Corten-steel 6-tier amphitheater seating sweeping east side
  for (let tier = 0; tier < 6; tier++) {
    const ty0 = squareY + 0.24 + tier * 0.45;
    const ty1 = ty0 + 0.45;
    const uStart = 84.5 + tier * 1.45;
    const sPad = tier * 1.2;
    pushBoxSU(matteAcc, 61 + sPad, 109 - sPad, ty0, ty1, uStart, 98.5, '#a87b4d', 1.08, 0.92, 0.76);
    pushBoxSU(matteAcc, 61 + sPad, 109 - sPad, ty0, ty1 + 0.04, uStart - 0.14, uStart, '#7a422b');
  }

  // Studio Cadena Domino Square concrete retail pavilion along Kent Ave east edge
  pushBoxSU(matteAcc, 60, 110, squareY + 0.24, squareY + 5.8, 97.5, 103.8, '#d4cec4', 1.04, 0.94, 0.74);
  // Signature triangular folded concrete roof accents along arcade
  for (let s = 63; s <= 102; s += 13) {
    const pA = pt(s, 97.5);
    const pB = pt(s + 13, 97.5);
    const pPeak = pt(s + 6.5, 103.6);
    const yBase = squareY + 5.8;
    const yPeak = squareY + 8.4;
    const [rr, rg, rb] = hexRgb('#dfd9cf', 1.06);
    pushTri(matteAcc, pA.x, yBase, pA.z, pB.x, yBase, pB.z, pPeak.x, yPeak, pPeak.z, 0, 0.85, 0.5, rr, rg, rb);
  }
  pushBoxSU(glowAcc, 63, 107, squareY + 0.9, squareY + 3.8, 97.35, 97.55, '#ffe0a3');

  // Oval SKATE Ice Skating Rink (centered at s = 82, u = 70; rx = 14.2m, ru = 11.6m)
  const rinkS = 82;
  const rinkU = 70;
  const rinkRS = 14.2;
  const rinkRU = 11.6;
  const rinkY = squareY + 0.34;
  const rinkSegs = 32;
  const rinkCenter = pt(rinkS, rinkU);

  // Glossy pale ice-blue/white ice sheet
  const iceShape = new THREE.Shape();
  for (let i = 0; i <= rinkSegs; i++) {
    const a = (i / rinkSegs) * Math.PI * 2;
    const rp = pt(rinkS + Math.cos(a) * rinkRS, rinkU + Math.sin(a) * rinkRU);
    const lx = rp.x - rinkCenter.x;
    const lz = rp.z - rinkCenter.z;
    if (i === 0) iceShape.moveTo(lx, -lz);
    else iceShape.lineTo(lx, -lz);
  }
  const iceGeo = new THREE.ShapeGeometry(iceShape);
  iceGeo.rotateX(-Math.PI / 2);
  ownedGeos.push(iceGeo);
  const iceMat = new THREE.MeshPhongMaterial({
    color: '#dceef8',
    specular: '#ffffff',
    shininess: 85,
  });
  ownedMats.push(iceMat);
  const iceMesh = new THREE.Mesh(iceGeo, iceMat);
  iceMesh.position.set(rinkCenter.x, rinkY, rinkCenter.z);
  iceMesh.name = 'domino-skate-ice';
  iceMesh.frustumCulled = false;
  group.add(iceMesh);

  // Translucent plexiglass upper dasher shield material
  const glassAcc = makeAccum();

  // Perimeter dasher boards (alternating turquoise & crisp white) + translucent glass shield
  for (let i = 0; i < rinkSegs; i++) {
    const a0 = (i / rinkSegs) * Math.PI * 2;
    const a1 = ((i + 1) / rinkSegs) * Math.PI * 2;
    const p0 = pt(rinkS + Math.cos(a0) * (rinkRS + 0.15), rinkU + Math.sin(a0) * (rinkRU + 0.15));
    const p1 = pt(rinkS + Math.cos(a1) * (rinkRS + 0.15), rinkU + Math.sin(a1) * (rinkRU + 0.15));
    const panelColor = i % 2 === 0 ? '#3ca59e' : '#f4f7f8';
    pushBeam(matteAcc, p0.x, rinkY + 0.48, p0.z, p1.x, rinkY + 0.48, p1.z, 0.28, 0.96, panelColor);
    // Silver cap rail
    pushBeam(metalAcc, p0.x, rinkY + 1.0, p0.z, p1.x, rinkY + 1.0, p1.z, 0.34, 0.08, '#cfd6db');
    // Upper glass shield segment
    pushBeam(glassAcc, p0.x, rinkY + 1.46, p0.z, p1.x, rinkY + 1.46, p1.z, 0.07, 0.85, '#d2eaf6');
    // Vertical glass stanchion post
    pushBeam(metalAcc, p0.x, rinkY + 1.0, p0.z, p0.x, rinkY + 1.92, p0.z, 0.08, 0.08, '#95a3ad');
  }

  // 6 tilted turquoise steel light masts + overhead catenary festoon lights crisscrossing the ice
  const mastTips: Vec3[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    const bPt = pt(rinkS + Math.cos(a) * (rinkRS + 2.4), rinkU + Math.sin(a) * (rinkRU + 2.4));
    const tPt = pt(rinkS + Math.cos(a) * (rinkRS + 0.3), rinkU + Math.sin(a) * (rinkRU + 0.3));
    const tipY = rinkY + 9.4;
    pushBeam(metalAcc, bPt.x, squareY + 0.2, bPt.z, tPt.x, tipY, tPt.z, 0.28, 0.28, '#55b7b0');
    mastTips.push({ x: tPt.x, y: tipY, z: tPt.z });
  }
  const festoonPairs: Array<[number, number]> = [[0, 3], [1, 4], [2, 5], [0, 2], [2, 4], [4, 0], [1, 3], [3, 5], [5, 1]];
  for (const [ia, ib] of festoonPairs) {
    const a = mastTips[ia];
    const b = mastTips[ib];
    const segs = 6;
    for (let s = 0; s < segs; s++) {
      const f0 = s / segs;
      const f1 = (s + 1) / segs;
      const sag0 = -1.1 * Math.sin(f0 * Math.PI);
      const sag1 = -1.1 * Math.sin(f1 * Math.PI);
      const x0 = a.x + (b.x - a.x) * f0;
      const y0 = a.y + (b.y - a.y) * f0 + sag0;
      const z0 = a.z + (b.z - a.z) * f0;
      const x1 = a.x + (b.x - a.x) * f1;
      const y1 = a.y + (b.y - a.y) * f1 + sag1;
      const z1 = a.z + (b.z - a.z) * f1;
      pushBeam(metalAcc, x0, y0, z0, x1, y1, z1, 0.04, 0.04, '#2d3338');
      if (s > 0 && s < segs) {
        pushOctaGlobe(glowAcc, x0, y0 - 0.14, z0, 0.18, '#ffefb8');
      }
    }
  }

  // SKATE Rental & Ticket Tent Pavilion (north corner near River St & South 3rd, s = 99..112, u = 49..63)
  pushBoxSU(metalAcc, 99.5, 111.5, squareY + 0.24, squareY + 3.4, 49.0, 56.2, '#3da39c');
  pushBoxSU(glowAcc, 100.5, 110.5, squareY + 0.8, squareY + 2.8, 48.9, 56.3, '#ffecb3');
  // Gabled translucent white tent roof
  const tS0 = 99.2;
  const tS1 = 111.8;
  const tU0 = 48.8;
  const tU1 = 56.4;
  const tMidU = (tU0 + tU1) * 0.5;
  const r00 = pt(tS0, tU0);
  const r10 = pt(tS1, tU0);
  const r01 = pt(tS0, tU1);
  const r11 = pt(tS1, tU1);
  const rm0 = pt(tS0, tMidU);
  const rm1 = pt(tS1, tMidU);
  const ryBase = squareY + 3.4;
  const ryPeak = squareY + 4.95;
  const [wr, wg, wb] = hexRgb('#f7fafc', 1.0);
  pushQuad(glassAcc, [r00.x, ryBase, r00.z], [r10.x, ryBase, r10.z], [rm1.x, ryPeak, rm1.z], [rm0.x, ryPeak, rm0.z], -ix * 0.4, 0.9, -iz * 0.4, wr, wg, wb);
  pushQuad(glassAcc, [rm0.x, ryPeak, rm0.z], [rm1.x, ryPeak, rm1.z], [r11.x, ryBase, r11.z], [r01.x, ryBase, r01.z], ix * 0.4, 0.9, iz * 0.4, wr, wg, wb);
  // Crisp white ridge & corner rafters
  pushBeam(metalAcc, rm0.x, ryPeak, rm0.z, rm1.x, ryPeak, rm1.z, 0.14, 0.14, '#e6eef2');
  for (const rs of [tS0, (tS0 + tS1) * 0.5, tS1]) {
    const a = pt(rs, tU0);
    const b = pt(rs, tMidU);
    const c = pt(rs, tU1);
    pushBeam(metalAcc, a.x, ryBase, a.z, b.x, ryPeak, b.z, 0.12, 0.12, '#e6eef2');
    pushBeam(metalAcc, c.x, ryBase, c.z, b.x, ryPeak, b.z, 0.12, 0.12, '#e6eef2');
  }

  // "SKATE" banner sign on the pavilion facing the rink & river
  const skateTex = makeSkateBannerTexture();
  ownedTexs.push(skateTex);
  const skateMat = new THREE.MeshBasicMaterial({ map: skateTex, side: THREE.DoubleSide });
  ownedMats.push(skateMat);
  const skateGeo = new THREE.PlaneGeometry(7.2, 1.8);
  ownedGeos.push(skateGeo);
  const skateSign = new THREE.Mesh(skateGeo, skateMat);
  const ssPos = pt(99.0, 52.6);
  skateSign.position.set(ssPos.x, squareY + 2.85, ssPos.z);
  skateSign.rotation.y = Math.atan2(tx, tz) - Math.PI / 2;
  skateSign.frustumCulled = false;
  group.add(skateSign);

  // Domino Square perimeter trees inside Corten planters
  for (const [ts, tu, sc] of [[63, 52, 0.85], [64, 92, 0.95], [107, 92, 0.95], [76, 98, 0.9], [95, 98, 0.92]]) {
    pushTreeSU(ts, tu, squareY + 0.35, sc, '#4b6e3f');
  }

  // 14 Animated 3D Ice Skaters gliding around concentric oval tracks
  const skaters: SkaterActor[] = [];
  const skaterLegGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.72, 6);
  const skaterTorsoGeo = new THREE.CylinderGeometry(0.18, 0.15, 0.62, 6);
  const skaterHeadGeo = new THREE.SphereGeometry(0.14, 7, 7);
  const pantsMat = new THREE.MeshLambertMaterial({ color: '#242930' });
  const skinMat = new THREE.MeshLambertMaterial({ color: '#f0cdb2' });
  const jacketColors = ['#c84232', '#3da39c', '#e6a82e', '#325a8c', '#8a4c7a', '#4f7a44', '#d46b48', '#2f3842'];
  const jacketMats = jacketColors.map((c) => new THREE.MeshLambertMaterial({ color: c }));
  ownedGeos.push(skaterLegGeo, skaterTorsoGeo, skaterHeadGeo);
  ownedMats.push(pantsMat, skinMat, ...jacketMats);

  for (let i = 0; i < 14; i++) {
    const sg = new THREE.Group();
    const legs = new THREE.Mesh(skaterLegGeo, pantsMat);
    legs.position.y = 0.36;
    const torso = new THREE.Mesh(skaterTorsoGeo, jacketMats[i % jacketMats.length]);
    torso.position.y = 1.02;
    const head = new THREE.Mesh(skaterHeadGeo, skinMat);
    head.position.y = 1.48;
    const beanie = new THREE.Mesh(skaterHeadGeo, jacketMats[(i + 3) % jacketMats.length]);
    beanie.scale.set(1.06, 0.75, 1.06);
    beanie.position.y = 1.54;
    sg.add(legs, torso, head, beanie);
    sg.frustumCulled = false;
    group.add(sg);

    const lane = 0.38 + (i % 4) * 0.155;
    skaters.push({
      mesh: sg,
      rx: rinkRS * lane,
      rz: rinkRU * lane,
      phase: (i / 14) * Math.PI * 2 + (i % 3) * 0.3,
      speed: 0.22 + (i % 5) * 0.045,
      dir: i % 5 === 0 ? -1 : 1,
    });
  }

  // =========================================================================
  // 10. FIVE BESPOKE 3D HERO DOMINO BUILDINGS
  // =========================================================================

  // --- 10a. THE REFINERY AT DOMINO (3335796, 292/300 Kent Ave) ---
  const refBaseY = Math.max(0, groundAtSU(170, 78));
  const refSkirtY = refBaseY - 6.0;
  const refTopY = refBaseY + 45.5;
  const refPoly = FP_REFINERY.map(([lng, lat]) => lngLatToLocal(lng, lat));
  // Extrude exact Romanesque terracotta brick shell
  let refCumU = 0;
  for (let i = 0; i < refPoly.length; i++) {
    const a = refPoly[i];
    const c = refPoly[(i + 1) % refPoly.length];
    const dx = c.x - a.x;
    const dz = c.z - a.z;
    const edgeLen = Math.hypot(dx, dz);
    if (edgeLen < 0.2) continue;
    const nx = dz / edgeLen;
    const nz = -dx / edgeLen;
    const u0 = refCumU / 11.5;
    const u1 = (refCumU + edgeLen) / 11.5;
    pushUvQuad(
      refineryWallAcc,
      [a.x, refSkirtY, a.z], u0, 0,
      [c.x, refSkirtY, c.z], u1, 0,
      [c.x, refTopY, c.z], u1, 5.2,
      [a.x, refTopY, a.z], u0, 5.2,
      nx, 0, nz,
      1.0, 0.96, 0.92,
    );
    refCumU += edgeLen;
  }
  // Brick parapet lip & flat dark roof deck inside shell
  pushBoxSU(matteAcc, 132.5, 208.5, refTopY - 0.3, refTopY + 1.1, 57.5, 99.0, '#7c3c29');

  // Monumental Brick Smokestack on NW corner (s = 197, u = 62, rising to +69m!)
  const chimP = pt(197.5, 61.5);
  pushBoxSU(matteAcc, 194, 201, refSkirtY, refBaseY + 46.5, 58.2, 65.0, '#8c442f');
  pushCylinder(matteAcc, chimP.x, refBaseY + 46.0, chimP.z, 3.25, 2.35, refBaseY + 69.0, 12, '#9a4d35');
  pushCylinder(matteAcc, chimP.x, refBaseY + 68.4, chimP.z, 2.65, 2.85, refBaseY + 69.8, 12, '#733523');

  // Luminous Curved Glass Barrel-Vault Roof Dome (refBaseY + 45..70m)
  const vaultAcc = makeAccum();
  const vSegs = 12;
  const vS0 = 136;
  const vS1 = 203;
  const vUMid = 78.5;
  const vHalfU = 17.5;
  const vRise = 23.5;
  for (let i = 0; i < vSegs; i++) {
    const a0 = Math.PI * (i / vSegs);
    const a1 = Math.PI * ((i + 1) / vSegs);
    const u0 = vUMid - Math.cos(a0) * vHalfU;
    const u1 = vUMid - Math.cos(a1) * vHalfU;
    const y0 = refTopY + 0.5 + Math.sin(a0) * vRise;
    const y1 = refTopY + 0.5 + Math.sin(a1) * vRise;
    const p00 = pt(vS0, u0);
    const p10 = pt(vS1, u0);
    const p11 = pt(vS1, u1);
    const p01 = pt(vS0, u1);
    const [gr, gg, gb] = hexRgb('#a8c9de', 1.0);
    pushQuad(vaultAcc, [p00.x, y0, p00.z], [p10.x, y0, p10.z], [p11.x, y1, p11.z], [p01.x, y1, p01.z], 0, 1, 0, gr, gg, gb);
    // Steel arched ribs every ~11m
    for (let rs = vS0; rs <= vS1; rs += 11.15) {
      const rp0 = pt(rs, u0);
      const rp1 = pt(rs, u1);
      pushBeam(metalAcc, rp0.x, y0, rp0.z, rp1.x, y1, rp1.z, 0.42, 0.48, '#384652');
    }
  }
  // Glowing glass gable end walls of barrel vault
  for (const es of [vS0, vS1]) {
    const pMid = pt(es, vUMid);
    for (let i = 0; i < vSegs; i++) {
      const a0 = Math.PI * (i / vSegs);
      const a1 = Math.PI * ((i + 1) / vSegs);
      const pa = pt(es, vUMid - Math.cos(a0) * vHalfU);
      const pb = pt(es, vUMid - Math.cos(a1) * vHalfU);
      const [gr, gg, gb] = hexRgb('#9ec1d8', 0.96);
      pushTri(
        vaultAcc,
        pMid.x, refTopY + 0.5, pMid.z,
        pa.x, refTopY + 0.5 + Math.sin(a0) * vRise, pa.z,
        pb.x, refTopY + 0.5 + Math.sin(a1) * vRise, pb.z,
        es === vS0 ? -tx : tx, 0, es === vS0 ? -tz : tz,
        gr, gg, gb,
      );
    }
  }

  // Iconic glowing golden-yellow "Domino SUGAR" sign mounted on river-facing parapet truss
  const signTex = makeDominoSignTexture();
  ownedTexs.push(signTex);
  const signMat = new THREE.MeshBasicMaterial({
    map: signTex,
    transparent: true,
    side: THREE.DoubleSide,
  });
  ownedMats.push(signMat);
  const signGeo = new THREE.PlaneGeometry(34, 17);
  ownedGeos.push(signGeo);
  const dominoSign = new THREE.Mesh(signGeo, signMat);
  const signPos = pt(169, 57.0);
  dominoSign.position.set(signPos.x, refTopY + 9.2, signPos.z);
  // Orient outward toward the East River (-inland)
  dominoSign.rotation.y = Math.atan2(-ix, -iz);
  dominoSign.frustumCulled = false;
  group.add(dominoSign);
  // Open steel support frame behind sign
  for (const ss of [154, 169, 184]) {
    pushBoxSU(metalAcc, ss - 0.3, ss + 0.3, refTopY, refTopY + 17.0, 57.4, 58.2, '#2d3136');
  }

  // --- 10b. 325 KENT AVENUE (3424711, SHoP copper & zinc "donut" arch) ---
  const k325BaseY = Math.max(0, groundAtSU(84, 145));
  const k325SkirtY = k325BaseY - 6.0;
  // Exact 325 Kent block in (s, u): centered around s=85, u=145 (approx 82m x 52m)
  const k325P0 = lngLatToLocal(-73.967056, 40.713813);
  const k325P1 = lngLatToLocal(-73.965985, 40.713529);
  const k325P2 = lngLatToLocal(-73.966193, 40.713066);
  const k325P3 = lngLatToLocal(-73.967263, 40.713355);
  const k325Group = new THREE.Group();
  const k325CenterX = (k325P0.x + k325P1.x + k325P2.x + k325P3.x) * 0.25;
  const k325CenterZ = (k325P0.z + k325P1.z + k325P2.z + k325P3.z) * 0.25;
  const k325Yaw = Math.atan2(k325P1.x - k325P0.x, k325P1.z - k325P0.z);
  const k325W = Math.hypot(k325P1.x - k325P0.x, k325P1.z - k325P0.z); // ~94m E-W
  const k325D = Math.hypot(k325P3.x - k325P0.x, k325P3.z - k325P0.z); // ~53m N-S
  const k325Cos = Math.cos(k325Yaw);
  const k325Sin = Math.sin(k325Yaw);
  const pushBoxLocal = (
    wAcc: UvGeomAccum,
    lx0: number, lx1: number,
    y0: number, y1: number,
    lz0: number, lz1: number,
    uScale: number,
    vFloors: number,
    roofHex = '#626568',
  ): void => {
    const xf = (lx: number, y: number, lz: number): [number, number, number] => [
      k325CenterX + lx * k325Sin + lz * k325Cos,
      y,
      k325CenterZ + lx * k325Cos - lz * k325Sin,
    ];
    const lenX = Math.abs(lx1 - lx0) / uScale;
    const lenZ = Math.abs(lz1 - lz0) / uScale;
    pushUvQuad(wAcc, xf(lx0, y0, lz0), 0, 0, xf(lx1, y0, lz0), lenX, 0, xf(lx1, y1, lz0), lenX, vFloors, xf(lx0, y1, lz0), 0, vFloors, -k325Cos, 0, k325Sin, 1, 1, 1);
    pushUvQuad(wAcc, xf(lx1, y0, lz1), 0, 0, xf(lx0, y0, lz1), lenX, 0, xf(lx0, y1, lz1), lenX, vFloors, xf(lx1, y1, lz1), 0, vFloors, k325Cos, 0, -k325Sin, 0.94, 0.94, 0.94);
    pushUvQuad(wAcc, xf(lx0, y0, lz1), 0, 0, xf(lx0, y0, lz0), lenZ, 0, xf(lx0, y1, lz0), lenZ, vFloors, xf(lx0, y1, lz1), 0, vFloors, -k325Sin, 0, -k325Cos, 0.96, 0.96, 0.96);
    pushUvQuad(wAcc, xf(lx1, y0, lz0), 0, 0, xf(lx1, y0, lz1), lenZ, 0, xf(lx1, y1, lz1), lenZ, vFloors, xf(lx1, y1, lz0), 0, vFloors, k325Sin, 0, k325Cos, 0.92, 0.92, 0.92);
    const vHex: Vec3[] = [
      { x: xf(lx0, y1 - 0.1, lz0)[0], y: y1 - 0.1, z: xf(lx0, y1 - 0.1, lz0)[2] },
      { x: xf(lx1, y1 - 0.1, lz0)[0], y: y1 - 0.1, z: xf(lx1, y1 - 0.1, lz0)[2] },
      { x: xf(lx1, y1 - 0.1, lz1)[0], y: y1 - 0.1, z: xf(lx1, y1 - 0.1, lz1)[2] },
      { x: xf(lx0, y1 - 0.1, lz1)[0], y: y1 - 0.1, z: xf(lx0, y1 - 0.1, lz1)[2] },
      { x: xf(lx0, y1 + 0.08, lz0)[0], y: y1 + 0.08, z: xf(lx0, y1 + 0.08, lz0)[2] },
      { x: xf(lx1, y1 + 0.08, lz0)[0], y: y1 + 0.08, z: xf(lx1, y1 + 0.08, lz0)[2] },
      { x: xf(lx1, y1 + 0.08, lz1)[0], y: y1 + 0.08, z: xf(lx1, y1 + 0.08, lz1)[2] },
      { x: xf(lx0, y1 + 0.08, lz1)[0], y: y1 + 0.08, z: xf(lx0, y1 + 0.08, lz1)[2] },
    ];
    pushHex(matteAcc, vHex, roofHex, 1.04, 0.9, 0.72);
  };
  void k325Group;
  const hw = k325W * 0.5;
  const hd = k325D * 0.5;
  // 4-story burnished copper podium (0..15m)
  pushBoxLocal(copperWallAcc, -hw, hw, k325SkirtY, k325BaseY + 15.0, -hd, hd, 11.0, 2.2, '#7d442e');
  // Two flanking perforated zinc towers (15..52m) leaving TRUE open central courtyard hole (~26m wide!)
  pushBoxLocal(zincWallAcc, -hw + 1, -13.0, k325BaseY + 15.0, k325BaseY + 52.0, -hd + 1.5, hd - 1.5, 11.5, 5.2, '#62676b');
  pushBoxLocal(zincWallAcc, 13.0, hw - 1, k325BaseY + 15.0, k325BaseY + 52.0, -hd + 1.5, hd - 1.5, 11.5, 5.2, '#62676b');
  // 4-story connecting sky-bridge spanning over the central hole (39..52m)
  pushBoxLocal(zincWallAcc, -13.2, 13.2, k325BaseY + 39.0, k325BaseY + 52.0, -hd + 1.5, hd - 1.5, 11.5, 2.0, '#62676b');
  // Recessed penthouse mechanical crown
  pushBoxLocal(zincWallAcc, -18.0, 18.0, k325BaseY + 52.0, k325BaseY + 56.5, -hd * 0.55, hd * 0.55, 10.0, 0.8, '#555a5e');

  // --- 10c. ONE SOUTH FIRST & TEN GRAND (3425049, COOKFOX white crystalline precast) ---
  const osfBaseY = Math.max(0, groundAtSU(350, 72));
  const osfSkirtY = osfBaseY - 6.0;
  // 3-story shared alabaster podium (0..12m)
  pushTexturedBoxSU(modernBaseAcc, matteAcc, 323, 378, osfSkirtY, osfBaseY + 12.0, 50.0, 96.0, 10.0, 1.0, [1, 1, 1], '#d2cfc7');
  // 42-story One South First residential tower (133m, west/north)
  pushTexturedBoxSU(whitePrecastAcc, matteAcc, 341, 375, osfBaseY + 12.0, osfBaseY + 133.0, 52.0, 82.0, 11.0, 18.0, [1.0, 1.0, 0.99], '#dcd9d2');
  // 24-story Ten Grand office tower (84m, east/south) separated by crisp vertical light-slot gap
  pushTexturedBoxSU(whitePrecastAcc, matteAcc, 326, 355, osfBaseY + 12.0, osfBaseY + 84.0, 66.0, 93.0, 11.0, 11.0, [0.97, 0.98, 0.99], '#d6d4cf');
  // Iconic horizontal blue-glass sky-bridge amenity band (~84..94m)
  pushTexturedBoxSU(glassTowerAcc, matteAcc, 336, 368, osfBaseY + 84.0, osfBaseY + 94.0, 54.0, 81.0, 10.0, 1.5, [0.92, 0.96, 1.0], '#9eaab5');
  // Flat mechanical crown + small rooftop pool deck trim
  pushBoxSU(matteAcc, 347, 369, osfBaseY + 133.0, osfBaseY + 139.5, 58.0, 76.0, '#c8c5be');

  // --- 10d. ONE DOMINO SQUARE (3425050, Selldorf pearlescent porcelain twin towers) ---
  const odsBaseY = Math.max(0, groundAtSU(14, 72));
  const odsSkirtY = odsBaseY - 6.0;
  // 7-story pale cool-gray stone gridded podium (0..24m)
  pushTexturedBoxSU(whitePrecastAcc, matteAcc, -22, 39, odsSkirtY, odsBaseY + 24.0, 44.5, 101.0, 10.5, 3.5, [0.92, 0.93, 0.95], '#b5b8ba');
  // Podium green roof terrace + turquoise outdoor swimming pool overlooking Williamsburg Bridge
  pushBoxSU(matteAcc, -16, 33, odsBaseY + 24.0, odsBaseY + 24.35, 48.0, 96.0, '#5a8347');
  pushBoxSU(matteAcc, 10, 26, odsBaseY + 24.15, odsBaseY + 24.48, 52.0, 62.0, '#44b4c4');
  // Twin slender prismatic pearlescent-white porcelain towers (144m condo & 175m rental!)
  pushTexturedBoxSU(whitePrecastAcc, matteAcc, 6, 36, odsBaseY + 24.0, odsBaseY + 144.0, 47.0, 72.0, 10.0, 18.0, [1.0, 1.0, 1.02], '#dfe3e6');
  pushTexturedBoxSU(whitePrecastAcc, matteAcc, -19, 10, odsBaseY + 24.0, odsBaseY + 175.0, 70.0, 97.0, 10.0, 23.0, [0.98, 0.99, 1.02], '#dfe3e6');
  // Clean flat mechanical crowns
  pushBoxSU(matteAcc, 13, 29, odsBaseY + 144.0, odsBaseY + 150.0, 53.0, 66.0, '#d0d4d8');
  pushBoxSU(matteAcc, -12, 3, odsBaseY + 175.0, odsBaseY + 183.0, 76.0, 91.0, '#d0d4d8');

  // --- 10e. 280 KENT AVENUE (3425051, REX twin sleek glass curtain-wall towers) ---
  const k280BaseY = Math.max(0, groundAtSU(266, 70));
  const k280SkirtY = k280BaseY - 6.0;
  // 4-story sleek glass podium (0..15m)
  pushTexturedBoxSU(modernBaseAcc, matteAcc, 233, 299, k280SkirtY, k280BaseY + 15.0, 43.0, 98.0, 10.5, 1.5, [0.95, 0.97, 1.0], '#9ca7b2');
  // Twin glass curtain-wall towers (120m south & 150m north)
  pushTexturedBoxSU(glassTowerAcc, matteAcc, 237, 263, k280BaseY + 15.0, k280BaseY + 120.0, 47.0, 74.0, 10.0, 16.0, [0.96, 0.99, 1.02], '#899aa8');
  pushTexturedBoxSU(glassTowerAcc, matteAcc, 269, 295, k280BaseY + 15.0, k280BaseY + 150.0, 64.0, 92.0, 10.0, 20.0, [0.96, 0.99, 1.02], '#899aa8');
  // Signature crisp white-trimmed wraparound balcony slab bands every ~16m
  for (let h = 30; h <= 116; h += 16) {
    pushBoxSU(matteAcc, 236.4, 263.6, k280BaseY + h, k280BaseY + h + 0.7, 46.4, 74.6, '#e6eaee');
  }
  for (let h = 30; h <= 146; h += 16) {
    pushBoxSU(matteAcc, 268.4, 295.6, k280BaseY + h, k280BaseY + h + 0.7, 63.4, 92.6, '#e6eaee');
  }

  // =========================================================================
  // FINALIZE MERGED MESHES (LOW DRAW CALLS!)
  // =========================================================================
  const matteMat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  const metalMat = new THREE.MeshPhongMaterial({
    color: '#ffffff',
    vertexColors: true,
    specular: '#7a8a94',
    shininess: 36,
  });
  const glowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', vertexColors: true });
  const glassMat = new THREE.MeshLambertMaterial({
    color: '#ffffff',
    vertexColors: true,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
  });
  const vaultMat = new THREE.MeshPhongMaterial({
    color: '#ffffff',
    vertexColors: true,
    specular: '#e6f5ff',
    shininess: 68,
    transparent: true,
    opacity: 0.74,
    side: THREE.DoubleSide,
  });
  const foliageMat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  const trunkMat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  ownedMats.push(matteMat, metalMat, glowMat, glassMat, vaultMat, foliageMat, trunkMat);

  const pushIf = (m: THREE.Mesh | null) => {
    if (m) {
      ownedGeos.push(m.geometry);
      group.add(m);
    }
  };

  pushIf(accumToMesh(matteAcc, matteMat, 'domino-matte'));
  pushIf(accumToMesh(metalAcc, metalMat, 'domino-metal'));
  pushIf(accumToMesh(glowAcc, glowMat, 'domino-glow'));
  pushIf(accumToMesh(glassAcc, glassMat, 'domino-glass'));
  pushIf(accumToMesh(vaultAcc, vaultMat, 'domino-refinery-vault'));
  pushIf(accumToMesh(foliageAcc, foliageMat, 'domino-foliage'));
  pushIf(accumToMesh(trunkAcc, trunkMat, 'domino-trunks'));

  pushIf(uvAccumToMesh(refineryWallAcc, materials.solidRefineryBrick, 'domino-refinery-brick'));
  pushIf(uvAccumToMesh(copperWallAcc, materials.solidCopperPanel, 'domino-325kent-copper'));
  pushIf(uvAccumToMesh(zincWallAcc, materials.solidZincPanel, 'domino-325kent-zinc'));
  pushIf(uvAccumToMesh(whitePrecastAcc, materials.solidWalls.white_precast, 'domino-white-precast'));
  pushIf(uvAccumToMesh(glassTowerAcc, materials.solidWalls.glass_tower, 'domino-glass-tower'));
  pushIf(uvAccumToMesh(modernBaseAcc, materials.solidModernBase, 'domino-modern-base'));

  const animate = (_dt: number, time: number): void => {
    // 1. Animate 16 shimmering vertical water jets in Water Square fountain
    for (let i = 0; i < fountainJets.length; i++) {
      const j = fountainJets[i];
      const wave = 0.5 + 0.5 * Math.sin(time * 3.1 + j.phase);
      const h = 0.65 + wave * 1.95;
      j.mesh.scale.set(1, h, 1);
      j.mesh.position.y = j.baseY + h * 0.5;
    }

    // 2. Animate 14 stylized winter skaters gliding smoothly around the oval ice rink
    for (let i = 0; i < skaters.length; i++) {
      const sk = skaters[i];
      const a = sk.phase + time * sk.speed * sk.dir;
      const ds = Math.cos(a) * sk.rx;
      const du = Math.sin(a) * sk.rz;
      const p = pt(rinkS + ds, rinkU + du);
      sk.mesh.position.set(p.x, rinkY + 0.02, p.z);
      // Tangent heading along oval
      const vs = -Math.sin(a) * sk.rx * sk.dir;
      const vu = Math.cos(a) * sk.rz * sk.dir;
      const vx = tx * vs + ix * vu;
      const vz = tz * vs + iz * vu;
      sk.mesh.rotation.y = Math.atan2(vx, vz);
      // Gentle skating sway
      sk.mesh.rotation.z = Math.sin(time * 5.2 + sk.phase) * 0.08 * sk.dir;
    }
  };

  // Run one tick so jets & skaters are positioned immediately before computing bounds
  animate(0, 0);

  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);

  const dispose = (): void => {
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
    for (const t of ownedTexs) t.dispose();
  };

  return { group, bounds, animate, dispose };
}
