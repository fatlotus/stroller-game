import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

/**
 * NYC DoITT BINs replaced by bespoke architectural models in Fort Greene Park:
 * - 3388341: Visitors Center at Fort Greene Park (1908, McKim, Mead & White style)
 * - 3427238: Visitors Center terrace annex
 */
export const FORT_GREENE_CUSTOM_BINS: ReadonlySet<string> = new Set([
  '3388341',
  '3427238',
]);

export interface FortGreeneSubZone {
  object: THREE.Object3D;
  bounds: THREE.Box3;
  kind: 'plaza' | 'lawn' | 'crowd';
}

export interface FortGreeneParkHandle {
  group: THREE.Group;
  subZones: FortGreeneSubZone[];
  animate: (dt: number, time: number, playerX: number, playerZ: number, cameraMode: string) => void;
  dispose: () => void;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
}

interface Pt3 {
  x: number;
  y: number;
  z: number;
}

// ---------------------------------------------------------------------------
// Surveyed Geographic Coordinates (NYC Parks B032 & DoITT)
// ---------------------------------------------------------------------------

// Prison Ship Martyrs' Monument (McKim, Mead & White, 1908)
const MONUMENT_CENTER: readonly [number, number] = [-73.975474, 40.691897];

// Park street grid alignment (exact surveyed DeKalb Ave / Fort Greene Park axis)
const PARK_UX = 0.9988;  // East-Northeast along DeKalb/Myrtle
const PARK_UZ = 0.0495;
const PARK_VX = -0.0495; // South-Southeast toward DeKalb
const PARK_VZ = 0.9988;

// Visitors Center (BIN 3388341)
const VISITORS_CENTER: readonly [number, number] = [-73.974732, 40.692255];

// Fort Playground (Myrtle Ave & St. Edwards St — NW corner)
const PLAYGROUND_CENTER: readonly [number, number] = [-73.97675, 40.69278];

// DeKalb & Washington Park Tot Lot (SE corner)
const TOTLOT_CENTER: readonly [number, number] = [-73.97395, 40.69018];

// Six Fort Greene Tennis Courts (Southern edge along DeKalb Ave)
const TENNIS_CENTER: readonly [number, number] = [-73.97565, 40.69014];

// Fort Greene Park outer perimeter polygon (simplified from NYC Parks enfh-gkve)
const FG_PARK_PERIMETER: ReadonlyArray<readonly [number, number]> = [
  [-73.973954, 40.693191],
  [-73.977689, 40.693334],
  [-73.977116, 40.689885],
  [-73.973268, 40.689740],
];

// Primary pedestrian loops for instanced park crowd & clear-zone protection
const FG_PERIMETER_LOOP: ReadonlyArray<readonly [number, number]> = [
  [-73.97705, 40.69245], // West side south of Playground
  [-73.97685, 40.69115], // West hill path
  [-73.97655, 40.69015], // SW corner by Tennis Courts
  [-73.97555, 40.68992], // South DeKalb edge
  [-73.97435, 40.68990], // SE approaching Tot Lot
  [-73.97355, 40.69035], // Washington Park Greenmarket south
  [-73.97355, 40.69145], // Washington Park Greenmarket north
  [-73.97378, 40.69255], // NE corner
  [-73.97465, 40.69302], // North Myrtle east
  [-73.97575, 40.69302], // Foot of Grand Staircase
  [-73.97655, 40.69312], // North of Fort Playground
];

const FG_SUMMIT_LOOP: ReadonlyArray<readonly [number, number]> = [
  [-73.97547, 40.69216], // Monument plaza north approach
  [-73.97515, 40.69205], // NE plaza walkway
  [-73.97498, 40.69180], // East terrace overlooking meadow
  [-73.97518, 40.69155], // SE curve
  [-73.97555, 40.69145], // South lawn crest
  [-73.97585, 40.69168], // SW skyline overlook
  [-73.97585, 40.69202], // NW plaza corner
];

function pointInLngLatPoly(
  lng: number,
  lat: number,
  poly: ReadonlyArray<readonly [number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function isNearPolyline(
  lng: number,
  lat: number,
  loop: ReadonlyArray<readonly [number, number]>,
  maxDeg: number,
): boolean {
  const cosLat = 0.7582; // cos(40.691 deg)
  const px = lng * cosLat;
  const py = lat;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const ax = a[0] * cosLat;
    const ay = a[1];
    const bx = b[0] * cosLat;
    const by = b[1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    if (Math.hypot(px - cx, py - cy) < maxDeg) return true;
  }
  return false;
}

/**
 * Returns true if (lng, lat) lies inside a Fort Greene Park clear zone
 * (Monument Plaza & Grand Staircase, Visitors Center, Fort Playground, DeKalb Tot Lot,
 * 6 Tennis Courts, Greenmarket strip, or main pedestrian paths) where random grove trees
 * should NOT spawn.
 */
export function isFortGreeneParkClearZone(lng: number, lat: number): boolean {
  if (lat < 40.6896 || lat > 40.6935 || lng < -73.9778 || lng > -73.9731) return false;

  // 1. Monument Plaza & ceremonial approach
  if (lat >= 40.69155 && lat <= 40.69225 && lng >= -73.97592 && lng <= -73.97502) return true;
  // 2. Grand 100-ft Staircase descending NNW from Monument Plaza toward Myrtle Ave
  if (lat >= 40.69210 && lat <= 40.69310 && lng >= -73.97595 && lng <= -73.97525) return true;
  // 3. Visitors Center & terrace forecourt
  if (lat >= 40.69205 && lat <= 40.69248 && lng >= -73.97502 && lng <= -73.97446) return true;
  // 4. Main Fort Playground (NW corner)
  if (lat >= 40.69242 && lat <= 40.69315 && lng >= -73.97728 && lng <= -73.97622) return true;
  // 5. DeKalb & Washington Park Tot Lot (SE corner)
  if (lat >= 40.68990 && lat <= 40.69046 && lng >= -73.97434 && lng <= -73.97358) return true;
  // 6. Six Tennis Courts rectangle (South edge)
  if (lat >= 40.68986 && lat <= 40.69060 && lng >= -73.97630 && lng <= -73.97480) return true;
  // 7. Washington Park Greenmarket strip (East edge)
  if (lat >= 40.69025 && lat <= 40.69205 && lng >= -73.97388 && lng <= -73.97324) return true;
  // 8. Clear grassy meadow vista just south-southwest of Monument toward DoBro skyline
  if (lat >= 40.69095 && lat <= 40.69162 && lng >= -73.97615 && lng <= -73.97515) return true;
  // 9. Pedestrian loops (~5.5m half-width clear corridors so trees closely frame paths)
  if (isNearPolyline(lng, lat, FG_PERIMETER_LOOP, 0.000052)) return true;
  if (isNearPolyline(lng, lat, FG_SUMMIT_LOOP, 0.000050)) return true;

  return false;
}

/**
 * Returns the active HUD sub-zone label when the player is inside Fort Greene Park.
 */
export function getFortGreeneSubZone(lng: number, lat: number): string | null {
  if (lat < 40.68965 || lat > 40.69340 || lng < -73.97775 || lng > -73.97320) return null;
  if (lat >= 40.69155 && lat <= 40.69225 && lng >= -73.97592 && lng <= -73.97502) {
    return 'Monument Hill';
  }
  if (lat >= 40.69242 && lat <= 40.69315 && lng >= -73.97728 && lng <= -73.97622) {
    return 'Fort Playground';
  }
  if (lat >= 40.68990 && lat <= 40.69046 && lng >= -73.97434 && lng <= -73.97358) {
    return 'DeKalb Tot Lot';
  }
  if (lat >= 40.68986 && lat <= 40.69060 && lng >= -73.97630 && lng <= -73.97480) {
    return 'Tennis Courts';
  }
  if (lat >= 40.69025 && lat <= 40.69205 && lng >= -73.97388 && lng <= -73.97324) {
    return 'Greenmarket';
  }
  if (pointInLngLatPoly(lng, lat, FG_PARK_PERIMETER)) {
    return 'Fort Greene Park';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Merged Geometry Accumulator Helpers
// ---------------------------------------------------------------------------

const _tmpColor = new THREE.Color();

function hexRgb(hex: string, shade = 1.0): [number, number, number] {
  _tmpColor.set(hex);
  return [_tmpColor.r * shade, _tmpColor.g * shade, _tmpColor.b * shade];
}

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], col: [] };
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

function pushBox(
  acc: GeomAccum,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
  ux: number, uz: number,
  vx: number, vz: number,
  hex: string,
  topShade = 1.07,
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
}

function pushCylinder(
  acc: GeomAccum,
  cx: number, y0: number, cz: number,
  rBot: number, rTop: number, height: number,
  segs: number,
  hex: string,
  capTop = true,
  fluteDepth = 0,
): void {
  const [rt, gt, bt] = hexRgb(hex, 1.08);
  const y1 = y0 + height;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const flute = fluteDepth > 0 && i % 2 === 0 ? 1 - fluteDepth : 1;
    const rb = rBot * flute;
    const rtR = rTop * flute;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const nz = Math.sin(am);
    const shade = fluteDepth > 0 ? (i % 2 === 0 ? 0.90 : 1.04) : 1.0;
    const [r, g, b] = hexRgb(hex, shade);
    const p00: [number, number, number] = [cx + c0 * rb, y0, cz + s0 * rb];
    const p10: [number, number, number] = [cx + c1 * rb, y0, cz + s1 * rb];
    const p11: [number, number, number] = [cx + c1 * rtR, y1, cz + s1 * rtR];
    const p01: [number, number, number] = [cx + c0 * rtR, y1, cz + s0 * rtR];
    pushQuad(acc, p00, p10, p11, p01, nx, 0.08, nz, r, g, b);
    if (capTop && rtR > 0.01) {
      pushTri(acc, cx, y1, cz, p01[0], p01[1], p01[2], p11[0], p11[1], p11[2], 0, 1, 0, rt, gt, bt);
    }
  }
}

function pushDisc(
  acc: GeomAccum,
  cx: number, y: number, cz: number,
  radius: number, segs: number,
  hex: string,
): void {
  const [r, g, b] = hexRgb(hex, 1.0);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    pushTri(
      acc,
      cx, y, cz,
      cx + Math.cos(a1) * radius, y, cz + Math.sin(a1) * radius,
      cx + Math.cos(a0) * radius, y, cz + Math.sin(a0) * radius,
      0, 1, 0,
      r, g, b,
    );
  }
}

function pushPyramidRoof(
  acc: GeomAccum,
  cx: number, y0: number, cz: number,
  hu: number, hv: number, height: number,
  ux: number, uz: number, vx: number, vz: number,
  hex: string,
): void {
  const pt = (su: number, sy: number, sv: number): [number, number, number] => [
    cx + ux * su + vx * sv,
    y0 + sy,
    cz + uz * su + vz * sv,
  ];
  const p0 = pt(-hu, 0, -hv);
  const p1 = pt(hu, 0, -hv);
  const p2 = pt(hu, 0, hv);
  const p3 = pt(-hu, 0, hv);
  const apex = pt(0, height, 0);
  const [r1, g1, b1] = hexRgb(hex, 1.05);
  const [r2, g2, b2] = hexRgb(hex, 0.90);
  const [r3, g3, b3] = hexRgb(hex, 0.98);
  const [r4, g4, b4] = hexRgb(hex, 0.85);
  pushTri(acc, p0[0], p0[1], p0[2], p3[0], p3[1], p3[2], apex[0], apex[1], apex[2], -ux, 0.6, -uz, r4, g4, b4);
  pushTri(acc, p3[0], p3[1], p3[2], p2[0], p2[1], p2[2], apex[0], apex[1], apex[2], vx, 0.6, vz, r1, g1, b1);
  pushTri(acc, p2[0], p2[1], p2[2], p1[0], p1[1], p1[2], apex[0], apex[1], apex[2], ux, 0.6, uz, r3, g3, b3);
  pushTri(acc, p1[0], p1[1], p1[2], p0[0], p0[1], p0[2], apex[0], apex[1], apex[2], -vx, 0.6, -vz, r2, g2, b2);
}

function accumToMesh(acc: GeomAccum, mat: THREE.Material, name: string): THREE.Mesh | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

// ---------------------------------------------------------------------------
// 1. PRISON SHIP MARTYRS' MONUMENT & GRAND 100-FOOT STAIRCASE
// ---------------------------------------------------------------------------

function buildMartyrsMonument(
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glowAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const c = lngLatToLocal(MONUMENT_CENTER[0], MONUMENT_CENTER[1]);
  const baseY = getTerrainY(MONUMENT_CENTER[0], MONUMENT_CENTER[1]);
  const ux = PARK_UX;
  const uz = PARK_UZ;
  const vx = PARK_VX;
  const vz = PARK_VZ;

  const box = (
    acc: GeomAccum,
    u: number, y: number, v: number,
    hu: number, hy: number, hv: number,
    hex: string,
  ) =>
    pushBox(
      acc,
      c.x + ux * u + vx * v,
      baseY + y,
      c.z + uz * u + vz * v,
      hu, hy, hv,
      ux, uz, vx, vz,
      hex,
    );

  const GRANITE_WHITE = '#e8e2d7';
  const GRANITE_WARM = '#dad2c4';
  const GRANITE_DARK = '#c2b9aa';
  const GRANITE_TRIM = '#f0ebe1';
  const BRONZE_PATINA = '#4f7c6a';
  const BRONZE_DARK = '#3a594d';
  const BRONZE_GOLD = '#c49d4f';

  // A. Elevated Granite Crypt Terrace Plaza (26m × 26m, deep -4.5m hill foundation skirt)
  box(stoneAcc, 0, -2.0, 0, 14.2, 2.55, 14.2, GRANITE_DARK);
  box(stoneAcc, 0, 0.45, 0, 13.5, 0.25, 13.5, GRANITE_WARM);

  // Inner raised plaza paving inlay ring
  box(stoneAcc, 0, 0.62, 0, 9.6, 0.14, 9.6, GRANITE_WHITE);

  // Low granite parapet corner walls (leaving wide 9m open approaches on all 4 sides!)
  for (const su of [-1, 1] as const) {
    for (const sv of [-1, 1] as const) {
      box(stoneAcc, su * 10.6, 1.05, sv * 13.1, 2.5, 0.52, 0.42, GRANITE_WARM);
      box(stoneAcc, su * 13.1, 1.05, sv * 10.6, 0.42, 0.52, 2.5, GRANITE_WARM);

      // B. Four Corner Granite Pedestals + Sculpted Verdigris-Bronze American Eagles
      const eu = su * 12.2;
      const ev = sv * 12.2;
      box(stoneAcc, eu, 1.85, ev, 1.25, 1.25, 1.25, GRANITE_DARK);
      box(stoneAcc, eu, 3.22, ev, 1.4, 0.18, 1.4, GRANITE_TRIM);
      // Bronze eagle body, spread wings & crest
      box(metalAcc, eu, 4.15, ev, 0.48, 0.72, 0.42, BRONZE_PATINA);
      box(metalAcc, eu, 4.55, ev, 1.42, 0.28, 0.22, BRONZE_PATINA);
      box(metalAcc, eu - su * 0.25, 4.92, ev - sv * 0.25, 0.22, 0.24, 0.22, BRONZE_GOLD);
      box(metalAcc, eu, 3.72, ev, 0.34, 0.26, 0.52, BRONZE_DARK);
    }
  }

  // C. Stepped Crypt Base & Monumental Pedestal (y = 0.75..9.2m)
  box(stoneAcc, 0, 1.15, 0, 5.2, 0.45, 5.2, GRANITE_DARK);
  box(stoneAcc, 0, 1.95, 0, 4.4, 0.45, 4.4, GRANITE_WARM);
  box(stoneAcc, 0, 5.25, 0, 3.45, 2.85, 3.45, GRANITE_WHITE);
  // Pedestal cornice cap
  box(stoneAcc, 0, 8.35, 0, 3.9, 0.34, 3.9, GRANITE_TRIM);
  box(stoneAcc, 0, 8.95, 0, 3.2, 0.32, 3.2, GRANITE_WARM);

  // Bronze crypt doors & memorial plaques on pedestal sides
  box(metalAcc, 0, 3.65, -3.52, 1.15, 1.45, 0.14, BRONZE_DARK); // NNW crypt portal
  box(metalAcc, 0, 5.55, -3.52, 1.65, 0.72, 0.10, BRONZE_GOLD);
  box(metalAcc, 0, 5.05, 3.52, 1.95, 1.05, 0.10, BRONZE_GOLD);  // SSW plaque
  box(metalAcc, 3.52, 5.05, 0, 0.10, 1.05, 1.95, BRONZE_PATINA);
  box(metalAcc, -3.52, 5.05, 0, 0.10, 1.05, 1.95, BRONZE_PATINA);

  // Warm ceremonial uplights around base of column
  for (const [lu, lv] of [[0, 3.95], [0, -3.95], [3.95, 0], [-3.95, 0]] as const) {
    box(glowAcc, lu, 0.85, lv, 0.9, 0.12, 0.25, '#ffe0a6');
  }

  // D. Iconic 148.5-ft (45.3m) Tapered Fluted Doric Column (shaft y = 9.2..42.4m)
  pushCylinder(stoneAcc, c.x, baseY + 9.2, c.z, 2.68, 2.02, 33.2, 16, GRANITE_WHITE, true, 0.045);

  // Subtle horizontal masonry drum bands along shaft
  for (const bandY of [16, 23, 30, 37]) {
    const t = (bandY - 9.2) / 33.2;
    const rad = 2.68 + (2.02 - 2.68) * t + 0.05;
    pushCylinder(stoneAcc, c.x, baseY + bandY, c.z, rad, rad, 0.28, 16, GRANITE_DARK, false);
  }

  // Doric Echinus & Heavy Square Abacus Capital (y = 42.4..45.2m)
  pushCylinder(stoneAcc, c.x, baseY + 42.2, c.z, 2.05, 3.35, 1.85, 16, GRANITE_TRIM, true);
  box(stoneAcc, 0, 44.65, 0, 3.55, 0.65, 3.55, GRANITE_TRIM);
  // Decorative gilded frieze under abacus
  pushCylinder(metalAcc, c.x, baseY + 43.9, c.z, 3.0, 3.12, 0.28, 16, BRONZE_GOLD, false);

  // E. Iconic 22-ft (6.7m) Verdigris-Bronze Tripod Funeral Urn / Brazier (y = 45.3..52.0m)
  box(metalAcc, 0, 45.7, 0, 1.75, 0.45, 1.75, BRONZE_DARK);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.3;
    const lx = c.x + Math.cos(a) * 1.15;
    const lz = c.z + Math.sin(a) * 1.15;
    pushBox(metalAcc, lx, baseY + 47.4, lz, 0.24, 1.65, 0.24, Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), BRONZE_DARK);
  }
  pushCylinder(metalAcc, c.x, baseY + 47.4, c.z, 1.05, 1.85, 2.85, 12, BRONZE_PATINA, true);
  pushCylinder(metalAcc, c.x, baseY + 50.25, c.z, 1.92, 1.35, 0.95, 12, BRONZE_GOLD, true);
  // Warm ceremonial eternal flame beacon visible across Fort Greene & Downtown Brooklyn!
  pushCylinder(glowAcc, c.x, baseY + 51.1, c.z, 0.92, 0.16, 2.25, 8, '#ffe28f', true);

  // F. Grand 100-Foot-Wide Ceremonial Granite Staircase descending NNW (-v) toward Myrtle Ave
  const flights = 3;
  const flightLen = 19.5;
  const stairHalfW = 11.2;
  for (let fi = 0; fi < flights; fi++) {
    const vStart = -13.5 - fi * (flightLen + 5.2);
    const vEnd = vStart - flightLen;
    const steps = 10;
    const stepLen = flightLen / steps;

    // Sample start/end terrain heights for accurate hill slope hugging
    const startLL = [-73.975474 + (vx * vStart) / 84410, 40.691897 - (vz * vStart) / 111132] as const;
    const endLL = [-73.975474 + (vx * vEnd) / 84410, 40.691897 - (vz * vEnd) / 111132] as const;
    const yStart = Math.max(getTerrainY(startLL[0], startLL[1]), baseY - fi * 5.2);
    const yEnd = Math.max(getTerrainY(endLL[0], endLL[1]), baseY - (fi + 1) * 5.2);

    for (let si = 0; si < steps; si++) {
      const t = (si + 0.5) / steps;
      const vm = vStart - (si + 0.5) * stepLen;
      const syTop = yStart + (yEnd - yStart) * t;
      const sc = { x: c.x + vx * vm, z: c.z + vz * vm };
      // Deep skirt beneath every step so steep slopes never show gaps
      pushBox(stoneAcc, sc.x, syTop - 1.9, sc.z, stairHalfW, 2.0, stepLen * 0.54, ux, uz, vx, vz, si % 2 === 0 ? GRANITE_WHITE : GRANITE_WARM);
    }

    // Flanking granite cheek walls & classic bronze lamp globes
    const vmMid = (vStart + vEnd) * 0.5;
    const syMid = (yStart + yEnd) * 0.5;
    for (const side of [-1, 1] as const) {
      const wu = side * (stairHalfW + 0.85);
      pushBox(
        stoneAcc,
        c.x + ux * wu + vx * vmMid,
        syMid - 0.8,
        c.z + uz * wu + vz * vmMid,
        0.92,
        2.1,
        flightLen * 0.52,
        ux, uz, vx, vz,
        GRANITE_DARK,
      );
      // Intermediate landing lamp standards
      const lu = side * (stairHalfW + 0.9);
      const lv = vEnd - 2.6;
      const ly = yEnd;
      const lx = c.x + ux * lu + vx * lv;
      const lz = c.z + uz * lu + vz * lv;
      pushBox(stoneAcc, lx, ly - 0.5, lz, 1.1, 1.4, 1.1, ux, uz, vx, vz, GRANITE_TRIM);
      pushCylinder(metalAcc, lx, ly + 0.9, lz, 0.22, 0.14, 3.2, 8, '#2b3033', true);
      pushCylinder(glowAcc, lx, ly + 4.1, lz, 0.42, 0.35, 0.72, 8, '#ffe6ad', true);
    }
  }
}

// ---------------------------------------------------------------------------
// 2. VISITORS CENTER (BIN 3388341 — McKim, Mead & White Granite Pavilion)
// ---------------------------------------------------------------------------

function buildVisitorsCenter(
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glowAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const c = lngLatToLocal(VISITORS_CENTER[0], VISITORS_CENTER[1]);
  const baseY = getTerrainY(VISITORS_CENTER[0], VISITORS_CENTER[1]);
  const ux = PARK_UX;
  const uz = PARK_UZ;
  const vx = PARK_VX;
  const vz = PARK_VZ;

  const box = (acc: GeomAccum, u: number, y: number, v: number, hu: number, hy: number, hv: number, hex: string) =>
    pushBox(acc, c.x + ux * u + vx * v, baseY + y, c.z + uz * u + vz * v, hu, hy, hv, ux, uz, vx, vz, hex);

  // Foundation plinth with deep skirt (-3.2m)
  box(stoneAcc, 0, -1.2, 0, 9.2, 1.9, 7.2, '#bfb6a6');
  // Main dressed granite pavilion body
  box(stoneAcc, 0, 4.1, 0, 8.4, 3.5, 6.4, '#e2dbd0');
  // Overhanging Classical cornice & frieze
  box(stoneAcc, 0, 7.85, 0, 9.1, 0.42, 7.1, '#eee9df');
  // Hipped verdigris-copper roof!
  pushPyramidRoof(stoneAcc, c.x, baseY + 8.25, c.z, 8.95, 6.95, 2.75, ux, uz, vx, vz, '#558271');
  // Roof ridge bronze finial cresting
  box(metalAcc, 0, 10.7, 0, 1.4, 0.35, 0.35, '#466c5d');

  // Front Doric colonnade & warm arched windows facing the park
  for (const cu of [-6.0, -3.0, 0, 3.0, 6.0]) {
    const px = c.x + ux * cu + vx * -6.8;
    const pz = c.z + uz * cu + vz * -6.8;
    pushCylinder(stoneAcc, px, baseY + 0.7, pz, 0.36, 0.30, 6.8, 8, '#ebe5da', true);
    if (cu < 5.5) {
      box(glowAcc, cu + 1.5, 4.0, -6.48, 0.95, 1.75, 0.14, '#ffe1a8');
      box(glowAcc, cu + 1.5, 4.0, 6.48, 0.95, 1.75, 0.14, '#ffe1a8');
    }
  }
}

// ---------------------------------------------------------------------------
// 3. FORT PLAYGROUND (Wooden Climbing Castle, Swings, Splash Pad, Gates)
// ---------------------------------------------------------------------------

function buildFortPlayground(
  playAcc: GeomAccum,
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  waterAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): { splashCenter: THREE.Vector3 } {
  const c = lngLatToLocal(PLAYGROUND_CENTER[0], PLAYGROUND_CENTER[1]);
  const baseY = getTerrainY(PLAYGROUND_CENTER[0], PLAYGROUND_CENTER[1]);
  const ux = PARK_UX;
  const uz = PARK_UZ;
  const vx = PARK_VX;
  const vz = PARK_VZ;

  const box = (acc: GeomAccum, u: number, y: number, v: number, hu: number, hy: number, hv: number, hex: string) =>
    pushBox(acc, c.x + ux * u + vx * v, baseY + y, c.z + uz * u + vz * v, hu, hy, hv, ux, uz, vx, vz, hex);

  // Poured-rubber multi-tone safety surfacing pad (40m × 30m) with deep hillside skirt
  box(stoneAcc, 0, -1.65, 0, 20.5, 1.9, 15.5, '#a89f90');
  box(playAcc, 0, 0.32, 0, 19.8, 0.12, 14.8, '#c89b72'); // warm terracotta rubber base
  box(playAcc, -5.5, 0.38, -2.5, 11.2, 0.08, 8.2, '#5c8498'); // slate-blue fort zone
  box(playAcc, 9.5, 0.39, 4.2, 6.2, 0.08, 5.4, '#d9c39b'); // tan toddler sandbox zone
  // Blue-stone circular Splash Pad spray ring
  const spX = c.x + ux * 10.2 + vx * -5.2;
  const spZ = c.z + uz * 10.2 + vz * -5.2;
  pushDisc(waterAcc, spX, baseY + 0.46, spZ, 4.8, 20, '#4fa8c2');
  pushCylinder(stoneAcc, spX, baseY + 0.42, spZ, 5.2, 5.1, 0.14, 20, '#d6d1c6', false);
  // Central chrome spray tower
  pushCylinder(metalAcc, spX, baseY + 0.45, spZ, 0.24, 0.18, 2.35, 10, '#cfd8de', true);
  pushCylinder(metalAcc, spX, baseY + 2.7, spZ, 0.42, 0.32, 0.22, 10, '#3a8cb0', true);

  // A. Multi-Level Cedar Wooden Fort Climbing Castle (3 connected towers!)
  const CEDAR = '#9e6b3f';
  const CEDAR_DARK = '#7c522e';
  const ROOF_GREEN = '#3f6b50';
  const SLIDE_YELLOW = '#ebbf38';
  const SLIDE_RED = '#cf4838';

  const buildTower = (u: number, v: number, hw: number, hDeck: number, roofH: number, roofHex: string) => {
    box(playAcc, u, 0.45 + hDeck * 0.5, v, hw, hDeck * 0.5, hw, CEDAR);
    // Corner timber posts & palisade railings
    for (const su of [-1, 1] as const) {
      for (const sv of [-1, 1] as const) {
        box(playAcc, u + su * (hw + 0.1), 0.45 + (hDeck + 2.6) * 0.5, v + sv * (hw + 0.1), 0.22, (hDeck + 2.6) * 0.5, 0.22, CEDAR_DARK);
      }
    }
    box(playAcc, u, 0.45 + hDeck + 0.55, v + hw, hw, 0.45, 0.14, CEDAR_DARK);
    box(playAcc, u, 0.45 + hDeck + 0.55, v - hw, hw, 0.45, 0.14, CEDAR_DARK);
    // Pitched shingle fort roof
    pushPyramidRoof(
      playAcc,
      c.x + ux * u + vx * v,
      baseY + 0.45 + hDeck + 2.6,
      c.z + uz * u + vz * v,
      hw + 0.55, hw + 0.55, roofH,
      ux, uz, vx, vz,
      roofHex,
    );
  };

  buildTower(-8.2, -3.2, 2.3, 2.8, 2.1, ROOF_GREEN);  // Tall Lookout Keep
  buildTower(-2.4, -3.2, 1.9, 2.1, 1.6, '#4b7a5e');   // East Fort Tower
  buildTower(-8.2, 2.4, 1.85, 1.9, 1.5, '#b5493a');   // Red Turret

  // Elevated suspension bridges connecting the towers
  box(playAcc, -5.3, 2.65, -3.2, 1.5, 0.18, 1.05, CEDAR_DARK);
  box(playAcc, -5.3, 3.25, -4.15, 1.5, 0.45, 0.08, CEDAR);
  box(playAcc, -5.3, 3.25, -2.25, 1.5, 0.45, 0.08, CEDAR);
  box(playAcc, -8.2, 2.45, -0.4, 1.05, 0.18, 1.4, CEDAR_DARK);

  // Bright yellow chute slide off East Fort Tower
  pushBox(
    playAcc,
    c.x + ux * 1.4 + vx * -3.2,
    baseY + 1.55,
    c.z + uz * 1.4 + vz * -3.2,
    2.4, 0.25, 0.85,
    ux * 0.88, uz * 0.88, vx, vz,
    SLIDE_YELLOW,
  );
  // Twin crimson slide off South Red Turret
  pushBox(
    playAcc,
    c.x + ux * -8.2 + vx * 5.6,
    baseY + 1.38,
    c.z + uz * -8.2 + vz * 5.6,
    1.1, 0.24, 2.2,
    ux, uz, vx * 0.88, vz * 0.88,
    SLIDE_RED,
  );
  // Climbing ramp on West side
  box(playAcc, -11.6, 1.35, -3.2, 1.3, 0.22, 1.0, '#6a8e58');

  // B. Forest-Green Steel A-Frame Swing Set (2 belt swings + 2 yellow toddler bucket swings)
  const swU = 1.5;
  const swV = 7.4;
  box(metalAcc, swU, 3.55, swV, 5.2, 0.14, 0.14, '#2d5c43'); // top crossbar
  for (const side of [-1, 1] as const) {
    box(metalAcc, swU + side * 5.0, 2.0, swV - 0.85, 0.13, 1.8, 0.13, '#2d5c43');
    box(metalAcc, swU + side * 5.0, 2.0, swV + 0.85, 0.13, 1.8, 0.13, '#2d5c43');
  }
  for (let si = 0; si < 4; si++) {
    const suOff = swU - 3.3 + si * 2.2;
    const isBucket = si >= 2;
    box(metalAcc, suOff - 0.26, 2.2, swV, 0.03, 1.3, 0.03, '#7b8287');
    box(metalAcc, suOff + 0.26, 2.2, swV, 0.03, 1.3, 0.03, '#7b8287');
    box(playAcc, suOff, isBucket ? 1.05 : 0.92, swV, 0.34, isBucket ? 0.24 : 0.08, 0.28, isBucket ? SLIDE_YELLOW : '#222629');
  }

  // C. Toddler Seesaw, Spring Riders & Parent Benches
  box(playAcc, 9.2, 0.92, 4.4, 2.1, 0.12, 0.24, SLIDE_RED);
  box(metalAcc, 9.2, 0.65, 4.4, 0.22, 0.32, 0.22, '#2d5c43');
  box(playAcc, 11.4, 0.82, 2.6, 0.42, 0.36, 0.72, SLIDE_YELLOW);
  box(playAcc, 7.2, 0.82, 2.6, 0.42, 0.36, 0.72, '#3d7bb3');

  for (const bu of [-13.5, -4.5, 4.5, 13.5]) {
    box(playAcc, bu, 0.78, 12.2, 1.4, 0.12, 0.42, '#6b4d35');
    box(playAcc, bu, 1.18, 12.55, 1.4, 0.32, 0.1, '#5c412c');
  }

  // D. Wrought-Iron Perimeter Fence with TWO wide (6m) open stroller gates:
  //    North Gate: u in [-3, +3] at v = -14.8 (facing Myrtle Ave)
  //    East Gate:  v in [-3, +3] at u = +19.8 (facing Monument Hill / park path)
  const FENCE_DARK = '#252a2e';
  // North fence segments (around gate [-3, +3])
  box(metalAcc, -11.4, 1.1, -14.8, 8.4, 0.75, 0.12, FENCE_DARK);
  box(metalAcc, 11.4, 1.1, -14.8, 8.4, 0.75, 0.12, FENCE_DARK);
  // South fence (continuous)
  box(metalAcc, 0, 1.1, 14.8, 19.8, 0.75, 0.12, FENCE_DARK);
  // West fence (continuous)
  box(metalAcc, -19.8, 1.1, 0, 0.12, 0.75, 14.8, FENCE_DARK);
  // East fence segments (around gate [-3, +3])
  box(metalAcc, 19.8, 1.1, -8.9, 0.12, 0.75, 5.9, FENCE_DARK);
  box(metalAcc, 19.8, 1.1, 8.9, 0.12, 0.75, 5.9, FENCE_DARK);

  // Fence gate pillars flanking the wide stroller openings
  for (const [gu, gv] of [[-3.1, -14.8], [3.1, -14.8], [19.8, -3.1], [19.8, 3.1]] as const) {
    box(stoneAcc, gu, 1.25, gv, 0.34, 0.98, 0.34, '#d9d2c4');
  }

  return { splashCenter: new THREE.Vector3(spX, baseY + 0.55, spZ) };
}

// ---------------------------------------------------------------------------
// 4. DEKALB TOT LOT & SIX TENNIS COURTS
// ---------------------------------------------------------------------------

function buildTotLotAndTennis(
  playAcc: GeomAccum,
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const ux = PARK_UX;
  const uz = PARK_UZ;
  const vx = PARK_VX;
  const vz = PARK_VZ;

  // --- A. DeKalb & Washington Park Tot Lot ---
  const tc = lngLatToLocal(TOTLOT_CENTER[0], TOTLOT_CENTER[1]);
  const ty = getTerrainY(TOTLOT_CENTER[0], TOTLOT_CENTER[1]);
  const tBox = (acc: GeomAccum, u: number, y: number, v: number, hu: number, hy: number, hv: number, hex: string) =>
    pushBox(acc, tc.x + ux * u + vx * v, ty + y, tc.z + uz * u + vz * v, hu, hy, hv, ux, uz, vx, vz, hex);

  tBox(stoneAcc, 0, -1.3, 0, 12.6, 1.55, 10.6, '#b4ab9c');
  tBox(playAcc, 0, 0.28, 0, 12.0, 0.12, 10.0, '#789e78');
  tBox(playAcc, -2.5, 0.34, -1.5, 5.2, 0.08, 4.4, '#d4a679');
  // Mini toddler play tower + slide
  tBox(playAcc, -3.0, 1.55, -1.5, 1.7, 1.25, 1.7, '#9e6b3f');
  pushPyramidRoof(playAcc, tc.x + ux * -3.0 + vx * -1.5, ty + 2.8, tc.z + uz * -3.0 + vz * -1.5, 2.0, 2.0, 1.4, ux, uz, vx, vz, '#3f6b50');
  tBox(playAcc, -0.4, 1.05, -1.5, 1.4, 0.18, 0.65, '#ebbf38');
  // Colorful stepping pods
  tBox(playAcc, 4.5, 0.58, 2.4, 0.55, 0.32, 0.55, '#cf4838');
  tBox(playAcc, 6.2, 0.68, 1.4, 0.55, 0.42, 0.55, '#3d7bb3');
  tBox(playAcc, 7.6, 0.56, 3.0, 0.55, 0.30, 0.55, '#ebbf38');

  // --- B. Six Tennis Courts along DeKalb Ave ---
  const cc = lngLatToLocal(TENNIS_CENTER[0], TENNIS_CENTER[1]);
  const cy = getTerrainY(TENNIS_CENTER[0], TENNIS_CENTER[1]);
  const cBox = (acc: GeomAccum, u: number, y: number, v: number, hu: number, hy: number, hv: number, hex: string) =>
    pushBox(acc, cc.x + ux * u + vx * v, cy + y, cc.z + uz * u + vz * v, hu, hy, hv, ux, uz, vx, vz, hex);

  const apronHU = 37.5;
  const apronHV = 17.8;
  // Deep hillside foundation + terracotta outer apron
  cBox(stoneAcc, 0, -1.65, 0, apronHU + 0.5, 1.9, apronHV + 0.5, '#a89f90');
  cBox(playAcc, 0, 0.25, 0, apronHU, 0.12, apronHV, '#965e4d'); // brick-red surround

  // Six US-Open green courts side-by-side along DeKalb Ave
  const courtW = 10.97;
  const courtD = 23.77;
  const pitchU = 12.2;
  for (let i = 0; i < 6; i++) {
    const cu = (i - 2.5) * pitchU;
    cBox(playAcc, cu, 0.32, 0, courtW * 0.5, 0.08, courtD * 0.5, '#2f6f51');
    // Crisp white outer boundary lines & center service lines
    cBox(stoneAcc, cu, 0.39, -courtD * 0.5, courtW * 0.5, 0.02, 0.1, '#f4f2ec');
    cBox(stoneAcc, cu, 0.39, courtD * 0.5, courtW * 0.5, 0.02, 0.1, '#f4f2ec');
    cBox(stoneAcc, cu - courtW * 0.5, 0.39, 0, 0.1, 0.02, courtD * 0.5, '#f4f2ec');
    cBox(stoneAcc, cu + courtW * 0.5, 0.39, 0, 0.1, 0.02, courtD * 0.5, '#f4f2ec');
    cBox(stoneAcc, cu, 0.39, -6.4, 4.12, 0.02, 0.08, '#f4f2ec');
    cBox(stoneAcc, cu, 0.39, 6.4, 4.12, 0.02, 0.08, '#f4f2ec');
    cBox(stoneAcc, cu, 0.39, 0, 0.08, 0.02, 6.4, '#f4f2ec');
    // Tennis net & white top tape
    cBox(metalAcc, cu, 0.85, 0, courtW * 0.52, 0.48, 0.06, '#262b2c');
    cBox(stoneAcc, cu, 1.32, 0, courtW * 0.52, 0.05, 0.08, '#f5f5f5');
    cBox(metalAcc, cu - courtW * 0.53, 0.9, 0, 0.08, 0.58, 0.08, '#1f4534');
    cBox(metalAcc, cu + courtW * 0.53, 0.9, 0, 0.08, 0.58, 0.08, '#1f4534');
  }

  // Green chain-link fence rails around tennis courts (leaving 4.8m wide gate on East end!)
  const FENCE_GREEN = '#2b5940';
  cBox(metalAcc, 0, 1.75, -apronHV, apronHU, 1.45, 0.1, FENCE_GREEN);
  cBox(metalAcc, 0, 1.75, apronHV, apronHU, 1.45, 0.1, FENCE_GREEN);
  cBox(metalAcc, -apronHU, 1.75, 0, 0.1, 1.45, apronHV, FENCE_GREEN);
  // East fence split around open gate v in [-2.4, +2.4]
  cBox(metalAcc, apronHU, 1.75, -10.1, 0.1, 1.45, 7.7, FENCE_GREEN);
  cBox(metalAcc, apronHU, 1.75, 10.1, 0.1, 1.45, 7.7, FENCE_GREEN);
}

// ---------------------------------------------------------------------------
// 5. SATURDAY GREENMARKET (Washington Park Strip) & PARK LIFE
// ---------------------------------------------------------------------------

function buildGreenmarketAndParkLife(
  playAcc: GeomAccum,
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glowAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const ux = PARK_UX;
  const uz = PARK_UZ;
  const vx = PARK_VX;
  const vz = PARK_VZ;

  // 7 iconic white pop-up farmer market tents lining Washington Park
  const crateColors = ['#cf4a38', '#e5a93c', '#589448', '#d97834', '#f0c848', '#7d4d8f'];
  for (let i = 0; i < 7; i++) {
    const lat = 40.69052 + i * 0.00021;
    const lng = -73.97352;
    const p = lngLatToLocal(lng, lat);
    const y = getTerrainY(lng, lat);
    // 4 steel legs
    for (const su of [-1.4, 1.4] as const) {
      for (const sv of [-1.4, 1.4] as const) {
        pushBox(metalAcc, p.x + ux * su + vx * sv, y + 1.15, p.z + uz * su + vz * sv, 0.06, 1.25, 0.06, ux, uz, vx, vz, '#3f4548');
      }
    }
    // White peaked canopy tent
    pushPyramidRoof(stoneAcc, p.x, y + 2.4, p.z, 1.58, 1.58, 0.85, ux, uz, vx, vz, i % 3 === 0 ? '#f0ece1' : '#f7f4ec');
    // Timber vendor table + colorful produce crates
    pushBox(playAcc, p.x + ux * 0.45, y + 0.78, p.z + uz * 0.45, 0.6, 0.42, 1.35, ux, uz, vx, vz, '#8b613d');
    for (let ci = 0; ci < 3; ci++) {
      const cv = (ci - 1) * 0.72;
      pushBox(
        playAcc,
        p.x + ux * 0.45 + vx * cv,
        y + 1.28,
        p.z + uz * 0.45 + vz * cv,
        0.38,
        0.16,
        0.28,
        ux, uz, vx, vz,
        crateColors[(i + ci) % crateColors.length],
      );
    }
  }

  // Helper: articulated seated parkgoer (legs, torso, head — no floating boxes!)
  const SKIN_TONES = ['#e8be9c', '#c9936e', '#8d5b3c', '#f0cfb2'];
  const SHIRT_TONES = ['#3f5a75', '#b85c48', '#d99b38', '#528060', '#7c5d87', '#cf6e58'];
  const pushSeatedPerson = (
    x: number,
    y: number,
    z: number,
    angle: number,
    shirtHex: string,
    skinHex: string,
  ) => {
    const pUx = Math.cos(angle);
    const pUz = Math.sin(angle);
    const pVx = -pUz;
    const pVz = pUx;
    // Seated legs extended forward (+v)
    pushBox(playAcc, x + pVx * 0.16, y + 0.12, z + pVz * 0.16, 0.22, 0.11, 0.28, pUx, pUz, pVx, pVz, '#2c3a47');
    // Torso
    pushBox(playAcc, x, y + 0.44, z, 0.20, 0.26, 0.14, pUx, pUz, pVx, pVz, shirtHex);
    // Head
    pushBox(playAcc, x, y + 0.84, z, 0.14, 0.15, 0.14, pUx, pUz, pVx, pVz, skinHex);
  };

  // Helper: parked stroller beside a picnic blanket
  const pushParkedStroller = (x: number, y: number, z: number, angle: number) => {
    const sUx = Math.cos(angle);
    const sUz = Math.sin(angle);
    const sVx = -sUz;
    const sVz = sUx;
    pushBox(metalAcc, x, y + 0.36, z, 0.28, 0.20, 0.42, sUx, sUz, sVx, sVz, '#2f353b');
    pushBox(playAcc, x - sVx * 0.08, y + 0.64, z - sVz * 0.08, 0.30, 0.22, 0.30, sUx, sUz, sVx, sVz, '#557363');
    pushBox(metalAcc, x + sVx * 0.42, y + 0.90, z + sVz * 0.42, 0.26, 0.04, 0.05, sUx, sUz, sVx, sVz, '#1f2326');
  };

  // Sunlit picnic blankets with seated figures, baskets & parked strollers on the slopes
  const blankets: ReadonlyArray<readonly [number, number, string]> = [
    [-73.97565, 40.69125, '#d96b52'],
    [-73.97530, 40.69112, '#e5b94c'],
    [-73.97595, 40.69140, '#5a8ab0'],
    [-73.97465, 40.69148, '#6ca368'],
    [-73.97455, 40.69105, '#c9788b'],
    [-73.97625, 40.69168, '#ebe0c8'],
  ];
  for (let i = 0; i < blankets.length; i++) {
    const [blng, blat, hex] = blankets[i];
    const p = lngLatToLocal(blng, blat);
    const centerY = getTerrainY(blng, blat);
    const dLng = 1.6 / 84410;
    const dLat = 1.3 / 111132;
    const minCornerY = Math.min(
      centerY,
      getTerrainY(blng - dLng, blat - dLat),
      getTerrainY(blng + dLng, blat - dLat),
      getTerrainY(blng + dLng, blat + dLat),
      getTerrainY(blng - dLng, blat + dLat),
    );
    // Subtle turf-colored cushion plinth anchored below lowest corner so slopes never leave floating edges
    const plinthBot = minCornerY - 0.3;
    const plinthTop = centerY + 0.03;
    const plinthMid = (plinthBot + plinthTop) * 0.5;
    const plinthHalfH = Math.max(0.08, (plinthTop - plinthBot) * 0.5);
    pushBox(playAcc, p.x, plinthMid, p.z, 1.56, plinthHalfH, 1.26, ux, uz, vx, vz, '#4f7546');
    // Two-layer striped picnic blanket
    pushBox(playAcc, p.x, centerY + 0.05, p.z, 1.48, 0.03, 1.18, ux, uz, vx, vz, hex);
    pushBox(playAcc, p.x, centerY + 0.07, p.z, 1.05, 0.025, 0.84, ux, uz, vx, vz, '#f7f3eb');
    // Wicker picnic basket in the center
    pushBox(playAcc, p.x, centerY + 0.22, p.z, 0.26, 0.14, 0.19, ux, uz, vx, vz, i % 2 === 0 ? '#b8864b' : '#4a8ec2');
    // 2 to 3 proper seated figures (with legs, torso, and head) around the blanket
    const peopleCount = i % 2 === 0 ? 3 : 2;
    for (let k = 0; k < peopleCount; k++) {
      const a = (k / peopleCount) * Math.PI * 2 + i * 0.55;
      pushSeatedPerson(
        p.x + Math.cos(a) * 0.72,
        centerY + 0.07,
        p.z + Math.sin(a) * 0.62,
        a + Math.PI,
        SHIRT_TONES[(i * 2 + k) % SHIRT_TONES.length],
        SKIN_TONES[(i + k) % SKIN_TONES.length],
      );
    }
    // Occasional parked stroller beside the picnic blanket
    if (i % 2 === 0) {
      pushParkedStroller(p.x + ux * 2.15, centerY, p.z + uz * 2.15, i * 0.7 + 0.4);
    }
  }

  // Classic Victorian black-iron lamp posts along Monument Plaza & summit paths
  const lamps: ReadonlyArray<readonly [number, number]> = [
    [-73.97585, 40.69195],
    [-73.97510, 40.69195],
    [-73.97585, 40.69160],
    [-73.97510, 40.69160],
    [-73.97490, 40.69205],
    [-73.97615, 40.69245],
    [-73.97375, 40.69115],
    [-73.97485, 40.69045],
  ];
  for (const [llng, llat] of lamps) {
    const p = lngLatToLocal(llng, llat);
    const y = getTerrainY(llng, llat);
    pushCylinder(metalAcc, p.x, y - 0.4, p.z, 0.14, 0.09, 3.6, 6, '#23282b', true);
    pushCylinder(glowAcc, p.x, y + 3.2, p.z, 0.28, 0.22, 0.52, 6, '#ffe8b0', true);
  }
}

// ---------------------------------------------------------------------------
// Instanced Crowd Path Spline Helper
// ---------------------------------------------------------------------------

interface PathSpline {
  pts: Pt3[];
  cumLen: number[];
  totalLen: number;
}

function buildPathSpline(
  coords: ReadonlyArray<readonly [number, number]>,
  getTerrainY: (lng: number, lat: number) => number,
): PathSpline {
  // Subdivide every edge to <= 10m segments and re-sample DEM height at every vertex
  // so walkers and strollers hug Fort Greene Park's steep hillside with zero floating.
  const pts: Pt3[] = [];
  for (let i = 0; i < coords.length; i++) {
    const [aLng, aLat] = coords[i];
    const [bLng, bLat] = coords[(i + 1) % coords.length];
    const aLocal = lngLatToLocal(aLng, aLat);
    const bLocal = lngLatToLocal(bLng, bLat);
    const segDistM = Math.hypot(bLocal.x - aLocal.x, bLocal.z - aLocal.z);
    const subSteps = Math.max(1, Math.ceil(segDistM / 10));
    for (let s = 0; s < subSteps; s++) {
      const t = s / subSteps;
      const lng = aLng + (bLng - aLng) * t;
      const lat = aLat + (bLat - aLat) * t;
      const p = lngLatToLocal(lng, lat);
      pts.push({ x: p.x, y: getTerrainY(lng, lat), z: p.z });
    }
  }
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    total += Math.hypot(b.x - a.x, b.z - a.z);
    cumLen.push(total);
  }
  return { pts, cumLen, totalLen: total };
}

function samplePathSpline(sp: PathSpline, dist: number, lateral: number, out: THREE.Vector3): number {
  const len = sp.totalLen;
  const d = ((dist % len) + len) % len;
  let lo = 0;
  let hi = sp.pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sp.cumLen[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  const a = sp.pts[lo];
  const b = sp.pts[(lo + 1) % sp.pts.length];
  const segLen = Math.max(1e-4, sp.cumLen[lo + 1] - sp.cumLen[lo]);
  const t = (d - sp.cumLen[lo]) / segLen;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const nx = -dz / segLen;
  const nz = dx / segLen;
  out.set(a.x + dx * t + nx * lateral, a.y + (b.y - a.y) * t, a.z + dz * t + nz * lateral);
  return Math.atan2(dx, dz);
}

// ---------------------------------------------------------------------------
// Main Factory
// ---------------------------------------------------------------------------

export function createFortGreenePark(
  getTerrainY: (lng: number, lat: number) => number,
): FortGreeneParkHandle {
  const root = new THREE.Group();
  root.name = 'fort-greene-park-bespoke';

  const disposables: Array<{ dispose: () => void }> = [];

  const plazaGroup = new THREE.Group();
  plazaGroup.name = 'fg-monument-and-visitors';
  const lawnGroup = new THREE.Group();
  lawnGroup.name = 'fg-playgrounds-tennis-market';
  const crowdGroup = new THREE.Group();
  crowdGroup.name = 'fg-crowd';

  const stoneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const metalMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#a9c0b2',
    shininess: 36,
  });
  const playMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const waterMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#d8f4ff',
    shininess: 68,
  });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  disposables.push(stoneMat, metalMat, playMat, waterMat, glowMat);

  const plazaStone = makeAccum();
  const plazaMetal = makeAccum();
  const plazaGlow = makeAccum();

  const lawnStone = makeAccum();
  const lawnMetal = makeAccum();
  const lawnPlay = makeAccum();
  const lawnWater = makeAccum();
  const lawnGlow = makeAccum();

  buildMartyrsMonument(plazaStone, plazaMetal, plazaGlow, getTerrainY);
  buildVisitorsCenter(plazaStone, plazaMetal, plazaGlow, getTerrainY);

  const { splashCenter } = buildFortPlayground(lawnPlay, lawnStone, lawnMetal, lawnWater, getTerrainY);
  buildTotLotAndTennis(lawnPlay, lawnStone, lawnMetal, getTerrainY);
  buildGreenmarketAndParkLife(lawnPlay, lawnStone, lawnMetal, lawnGlow, getTerrainY);

  const addMerged = (parent: THREE.Group, acc: GeomAccum, mat: THREE.Material, name: string) => {
    const m = accumToMesh(acc, mat, name);
    if (m) {
      parent.add(m);
      disposables.push(m.geometry);
    }
  };

  addMerged(plazaGroup, plazaStone, stoneMat, 'fg-plaza-stone');
  addMerged(plazaGroup, plazaMetal, metalMat, 'fg-plaza-metal');
  addMerged(plazaGroup, plazaGlow, glowMat, 'fg-plaza-glow');

  addMerged(lawnGroup, lawnStone, stoneMat, 'fg-lawn-stone');
  addMerged(lawnGroup, lawnMetal, metalMat, 'fg-lawn-metal');
  addMerged(lawnGroup, lawnPlay, playMat, 'fg-lawn-play');
  addMerged(lawnGroup, lawnWater, waterMat, 'fg-lawn-water');
  addMerged(lawnGroup, lawnGlow, glowMat, 'fg-lawn-glow');

  // Animated splash pad water jets (16 instanced shimmering arcs)
  const SPLASH_DROPS = 16;
  const dropGeo = new THREE.BoxGeometry(0.16, 0.22, 0.16);
  const dropMat = new THREE.MeshBasicMaterial({ color: '#d8f4ff', transparent: true, opacity: 0.85 });
  const splashInst = new THREE.InstancedMesh(dropGeo, dropMat, SPLASH_DROPS);
  splashInst.frustumCulled = false;
  lawnGroup.add(splashInst);
  disposables.push(dropGeo, dropMat, splashInst);

  // Instanced Park Crowd (18 articulated walkers/joggers + 12 stroller parents + ground shadows)
  const buildWalkerGeometry = (withStroller: boolean): THREE.BufferGeometry => {
    const acc = makeAccum();
    // Legs
    pushBox(acc, -0.11, 0.38, 0.04, 0.085, 0.38, 0.10, 1, 0, 0, 1, '#313d4d');
    pushBox(acc, 0.11, 0.38, -0.04, 0.085, 0.38, 0.10, 1, 0, 0, 1, '#313d4d');
    // Torso (white base tinted by instanceColor)
    pushBox(acc, 0, 1.06, 0, 0.22, 0.34, 0.15, 1, 0, 0, 1, '#ffffff');
    // Head
    pushBox(acc, 0, 1.56, 0, 0.15, 0.16, 0.15, 1, 0, 0, 1, '#e8be9c');
    if (withStroller) {
      // Stroller pushed in front (+Z)
      pushBox(acc, 0, 0.42, 0.82, 0.28, 0.22, 0.42, 1, 0, 0, 1, '#2d333b');
      pushBox(acc, 0, 0.72, 0.88, 0.30, 0.22, 0.30, 1, 0, 0, 1, '#587867');
      pushBox(acc, 0, 0.94, 0.44, 0.26, 0.04, 0.05, 1, 0, 0, 1, '#1e2226');
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
    return geo;
  };

  const WALKER_COUNT = 18;
  const STROLLER_COUNT = 12;
  const TOTAL_SHADOWS = WALKER_COUNT + STROLLER_COUNT;
  const crowdMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const walkerGeo = buildWalkerGeometry(false);
  const walkerInst = new THREE.InstancedMesh(walkerGeo, crowdMat, WALKER_COUNT);
  walkerInst.frustumCulled = false;

  const strollerGeo = buildWalkerGeometry(true);
  const strollerInst = new THREE.InstancedMesh(strollerGeo, crowdMat, STROLLER_COUNT);
  strollerInst.frustumCulled = false;

  const shadowGeo = new THREE.CircleGeometry(0.52, 8);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#0d1117',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const shadowInst = new THREE.InstancedMesh(shadowGeo, shadowMat, TOTAL_SHADOWS);
  shadowInst.frustumCulled = false;

  crowdGroup.add(walkerInst, strollerInst, shadowInst);
  disposables.push(crowdMat, walkerGeo, walkerInst, strollerGeo, strollerInst, shadowGeo, shadowMat, shadowInst);

  const splines = [
    buildPathSpline(FG_PERIMETER_LOOP, getTerrainY),
    buildPathSpline(FG_SUMMIT_LOOP, getTerrainY),
  ];

  const palette = ['#c95742', '#3d708f', '#e5a93c', '#588a5d', '#8c5c8f', '#d97a40', '#384654'];
  const walkers: Array<{ splineIdx: number; dist: number; speed: number; dir: 1 | -1; lateral: number; phase: number }> = [];
  for (let i = 0; i < WALKER_COUNT; i++) {
    const sp = i < 12 ? 0 : 1;
    walkers.push({
      splineIdx: sp,
      dist: (i * 53.7) % splines[sp].totalLen,
      speed: i % 3 === 0 ? 3.1 : 1.55,
      dir: i % 2 === 0 ? 1 : -1,
      lateral: (i % 2 === 0 ? 1.1 : -1.1),
      phase: i * 1.13,
    });
    _tmpColor.set(palette[i % palette.length]);
    walkerInst.setColorAt(i, _tmpColor);
  }
  if (walkerInst.instanceColor) walkerInst.instanceColor.needsUpdate = true;

  const strollers: Array<{ splineIdx: number; dist: number; speed: number; dir: 1 | -1; lateral: number; phase: number }> = [];
  for (let i = 0; i < STROLLER_COUNT; i++) {
    const sp = i < 8 ? 0 : 1;
    strollers.push({
      splineIdx: sp,
      dist: (i * 71.2) % splines[sp].totalLen,
      speed: 1.45 + (i % 3) * 0.14,
      dir: i % 2 === 0 ? 1 : -1,
      lateral: i % 2 === 0 ? 0.65 : -0.65,
      phase: i * 1.47,
    });
    _tmpColor.set(palette[(i + 3) % palette.length]);
    strollerInst.setColorAt(i, _tmpColor);
  }
  if (strollerInst.instanceColor) strollerInst.instanceColor.needsUpdate = true;

  // Register solid hitboxes once (with wide open stroller gates into Playground & Tennis Courts!)
  if (customColliders.beginSource('fort-greene-park')) {
    const ux = PARK_UX;
    const uz = PARK_UZ;
    const vx = PARK_VX;
    const vz = PARK_VZ;

    // 1. Prison Ship Martyrs' Monument central pedestal & column (plaza remains fully walkable!)
    const mc = lngLatToLocal(MONUMENT_CENTER[0], MONUMENT_CENTER[1]);
    customColliders.addObb('fort-greene-park', mc.x, mc.z, 3.6, 3.6, ux, uz, vx, vz, "Martyrs' Monument");
    // Four corner bronze eagle pedestals
    for (const su of [-1, 1] as const) {
      for (const sv of [-1, 1] as const) {
        const eu = su * 12.2;
        const ev = sv * 12.2;
        customColliders.addCircle(
          'fort-greene-park',
          mc.x + ux * eu + vx * ev,
          mc.z + uz * eu + vz * ev,
          1.35,
          'Bronze Eagle pedestal',
        );
      }
    }

    // 2. Visitors Center pavilion
    const vc = lngLatToLocal(VISITORS_CENTER[0], VISITORS_CENTER[1]);
    customColliders.addObb('fort-greene-park', vc.x, vc.z, 8.8, 6.8, ux, uz, vx, vz, 'Fort Greene Visitors Center');

    // 3. Fort Playground towers, swings, & perimeter fences (with wide 6m stroller gates open!)
    const pc = lngLatToLocal(PLAYGROUND_CENTER[0], PLAYGROUND_CENTER[1]);
    const pObb = (u: number, v: number, hu: number, hv: number, label: string) =>
      customColliders.addObb('fort-greene-park', pc.x + ux * u + vx * v, pc.z + uz * u + vz * v, hu, hv, ux, uz, vx, vz, label);

    pObb(-8.2, -3.2, 2.5, 2.5, 'Playground Fort Keep');
    pObb(-2.4, -3.2, 2.1, 2.1, 'Playground Fort Tower');
    pObb(-8.2, 2.4, 2.0, 2.0, 'Playground Red Turret');
    // Swing set end A-frame posts
    customColliders.addCircle('fort-greene-park', pc.x + ux * -3.5 + vx * 7.4, pc.z + uz * -3.5 + vz * 7.4, 0.85, 'Swing set');
    customColliders.addCircle('fort-greene-park', pc.x + ux * 6.5 + vx * 7.4, pc.z + uz * 6.5 + vz * 7.4, 0.85, 'Swing set');
    // Playground perimeter fence segments (North gate u in [-3,3], East gate v in [-3,3] remain OPEN!)
    pObb(-11.4, -14.8, 8.4, 0.25, 'Playground fence');
    pObb(11.4, -14.8, 8.4, 0.25, 'Playground fence');
    pObb(0, 14.8, 19.8, 0.25, 'Playground fence');
    pObb(-19.8, 0, 0.25, 14.8, 'Playground fence');
    pObb(19.8, -8.9, 0.25, 5.9, 'Playground fence');
    pObb(19.8, 8.9, 0.25, 5.9, 'Playground fence');

    // 4. DeKalb Tot Lot mini tower
    const tc = lngLatToLocal(TOTLOT_CENTER[0], TOTLOT_CENTER[1]);
    customColliders.addObb('fort-greene-park', tc.x + ux * -3.0 + vx * -1.5, tc.z + uz * -3.0 + vz * -1.5, 1.9, 1.9, ux, uz, vx, vz, 'Tot Lot play tower');

    // 5. Tennis Courts outer chain-link fence (with wide 4.8m East gate open!)
    const cc = lngLatToLocal(TENNIS_CENTER[0], TENNIS_CENTER[1]);
    const tObb = (u: number, v: number, hu: number, hv: number, label: string) =>
      customColliders.addObb('fort-greene-park', cc.x + ux * u + vx * v, cc.z + uz * u + vz * v, hu, hv, ux, uz, vx, vz, label);
    tObb(0, -17.8, 37.5, 0.25, 'Tennis court fence');
    tObb(0, 17.8, 37.5, 0.25, 'Tennis court fence');
    tObb(-37.5, 0, 0.25, 17.8, 'Tennis court fence');
    tObb(37.5, -10.1, 0.25, 7.7, 'Tennis court fence');
    tObb(37.5, 10.1, 0.25, 7.7, 'Tennis court fence');

    // 6. Greenmarket vendor tables (Washington Park sidewalk remains wide open!)
    for (let i = 0; i < 7; i++) {
      const lat = 40.69052 + i * 0.00021;
      const lng = -73.97352;
      const gp = lngLatToLocal(lng, lat);
      customColliders.addObb('fort-greene-park', gp.x + ux * 0.45, gp.z + uz * 0.45, 0.72, 1.45, ux, uz, vx, vz, 'Greenmarket stand');
    }
  }

  // Compute tight bounding boxes for fine-grained frustum & distance culling
  const plazaBounds = new THREE.Box3().setFromObject(plazaGroup);
  plazaBounds.expandByScalar(10);
  const lawnBounds = new THREE.Box3().setFromObject(lawnGroup);
  lawnBounds.expandByScalar(10);
  const crowdBounds = new THREE.Box3();
  for (const sp of splines) {
    for (const pt of sp.pts) {
      crowdBounds.expandByPoint(new THREE.Vector3(pt.x, pt.y, pt.z));
    }
  }
  crowdBounds.expandByScalar(10);

  root.add(plazaGroup, lawnGroup, crowdGroup);

  const subZones: FortGreeneSubZone[] = [
    { object: plazaGroup, bounds: plazaBounds, kind: 'plaza' },
    { object: lawnGroup, bounds: lawnBounds, kind: 'lawn' },
    { object: crowdGroup, bounds: crowdBounds, kind: 'crowd' },
  ];

  const _dummy = new THREE.Object3D();
  const _pos = new THREE.Vector3();

  const updateCrowd = (dt: number, time: number, stepOnly: boolean) => {
    let shadowIdx = 0;
    for (let i = 0; i < walkers.length; i++) {
      const w = walkers[i];
      w.dist += w.speed * w.dir * dt;
      if (stepOnly) continue;
      const h = samplePathSpline(splines[w.splineIdx], w.dist, w.lateral, _pos);
      const isJogger = w.speed > 2.5;
      const freq = isJogger ? 10.5 : 5.8;
      const bob = Math.abs(Math.sin(time * freq + w.phase)) * (isJogger ? 0.08 : 0.05);
      _dummy.position.set(_pos.x, _pos.y + bob, _pos.z);
      _dummy.rotation.set(0, w.dir > 0 ? h : h + Math.PI, Math.sin(time * freq + w.phase) * 0.04);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      walkerInst.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(_pos.x, _pos.y + 0.06, _pos.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(0.85, 1, 0.85);
      _dummy.updateMatrix();
      shadowInst.setMatrixAt(shadowIdx++, _dummy.matrix);
    }
    for (let i = 0; i < strollers.length; i++) {
      const s = strollers[i];
      s.dist += s.speed * s.dir * dt;
      if (stepOnly) continue;
      const h = samplePathSpline(splines[s.splineIdx], s.dist, s.lateral, _pos);
      const bob = Math.abs(Math.sin(time * 5.2 + s.phase)) * 0.035;
      _dummy.position.set(_pos.x, _pos.y + bob, _pos.z);
      _dummy.rotation.set(0, s.dir > 0 ? h : h + Math.PI, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      strollerInst.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(_pos.x, _pos.y + 0.06, _pos.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1.05, 1, 1.45);
      _dummy.updateMatrix();
      shadowInst.setMatrixAt(shadowIdx++, _dummy.matrix);
    }
    if (!stepOnly) {
      walkerInst.instanceMatrix.needsUpdate = true;
      strollerInst.instanceMatrix.needsUpdate = true;
      shadowInst.instanceMatrix.needsUpdate = true;
    }
  };

  // Seed initial matrices
  updateCrowd(0, 0, false);

  const animate = (
    dt: number,
    time: number,
    playerX: number,
    playerZ: number,
    cameraMode: string,
  ): void => {
    const safeDt = Math.min(dt, 0.08);

    // 1. Splash pad animated spray arcs (only when lawn visible & within 320m)
    if (lawnGroup.visible && cameraMode !== 'overhead') {
      const sdx = splashCenter.x - playerX;
      const sdz = splashCenter.z - playerZ;
      if (sdx * sdx + sdz * sdz < 320 * 320) {
        for (let i = 0; i < SPLASH_DROPS; i++) {
          const angle = (i / SPLASH_DROPS) * Math.PI * 2;
          const cycle = (time * 1.15 + i * 0.31) % 1.0;
          const rad = 0.25 + cycle * 4.2;
          const arcY = 2.85 * 4 * cycle * (1 - cycle);
          const sc = 0.6 + Math.sin(cycle * Math.PI) * 0.7;
          _dummy.position.set(
            splashCenter.x + Math.cos(angle) * rad,
            splashCenter.y + 1.85 + arcY,
            splashCenter.z + Math.sin(angle) * rad,
          );
          _dummy.rotation.set(time * 2 + i, angle, 0);
          _dummy.scale.set(sc, sc * 1.25, sc);
          _dummy.updateMatrix();
          splashInst.setMatrixAt(i, _dummy.matrix);
        }
        splashInst.instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Instanced park crowd
    if (crowdGroup.visible && cameraMode !== 'overhead') {
      updateCrowd(safeDt, time, false);
    } else {
      updateCrowd(safeDt, time, true);
    }
  };

  const dispose = (): void => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return { group: root, subZones, animate, dispose };
}
