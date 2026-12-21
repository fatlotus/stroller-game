import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

/**
 * NYC DoITT BINs replaced by bespoke architectural models in Grand Army Plaza:
 * - 3347227: Soldiers' and Sailors' Memorial Arch
 * - 3029665: Brooklyn Public Library — Central Library (10 Grand Army Plaza)
 */
export const GRAND_ARMY_CUSTOM_BINS: ReadonlySet<string> = new Set([
  '3347227', // Soldiers' and Sailors' Arch
  '3029665', // Brooklyn Public Library (Central Library)
]);

export interface GrandArmySubZone {
  object: THREE.Object3D;
  bounds: THREE.Box3;
  kind: 'plaza' | 'lawn' | 'crowd';
}

export interface GrandArmyProspectHandle {
  group: THREE.Group;
  subZones: GrandArmySubZone[];
  animate: (dt: number, time: number, playerX: number, playerZ: number, cameraMode: string) => void;
  dispose: () => void;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
}

interface Pt2 {
  x: number;
  z: number;
}

// ---------------------------------------------------------------------------
// Surveyed Geographic Coordinates
// ---------------------------------------------------------------------------

// Soldiers' and Sailors' Arch (BIN 3347227) exact surveyed centroid & orientation
const ARCH_CENTER: readonly [number, number] = [-73.969905, 40.672996];
// Long axis runs roughly WNW->ESE (u: East-Northeast along arch face, v: South-Southeast into park)
const ARCH_UX = 0.9869;
const ARCH_UZ = -0.1615;
const ARCH_VX = 0.1615;
const ARCH_VZ = 0.9869;

// Bailey Fountain inside Grand Army Plaza oval (just north of the Arch)
const BAILEY_FOUNTAIN_CENTER: readonly [number, number] = [-73.97006, 40.67367];

// Central Library (BIN 3029665) exact surveyed simplified outer ring ([lng, lat])
// Indices 43..53 form the iconic concave Art Deco gilded-bronze entrance facade facing Grand Army Plaza
const FP_CENTRAL_LIBRARY: ReadonlyArray<readonly [number, number]> = [
  [-73.967521, 40.672635],
  [-73.967534, 40.672518],
  [-73.96765, 40.672526],
  [-73.96765, 40.67253],
  [-73.967846, 40.672542],
  [-73.967853, 40.672478],
  [-73.967856, 40.672451],
  [-73.967806, 40.672447],
  [-73.96783, 40.672368],
  [-73.967734, 40.672343],
  [-73.967759, 40.672291],
  [-73.96779, 40.672242],
  [-73.967828, 40.672194],
  [-73.967871, 40.67215],
  [-73.96792, 40.672109],
  [-73.967973, 40.672072],
  [-73.968036, 40.672129],
  [-73.968106, 40.672091],
  [-73.968132, 40.672126],
  [-73.968241, 40.67208],
  [-73.968154, 40.671961],
  [-73.96811, 40.671901],
  [-73.968072, 40.671917],
  [-73.968056, 40.671963],
  [-73.96789, 40.671929],
  [-73.967784, 40.671907],
  [-73.96781, 40.671825],
  [-73.967833, 40.671753],
  [-73.967867, 40.67165],
  [-73.967875, 40.671649],
  [-73.967884, 40.671622],
  [-73.96792, 40.671586],
  [-73.967962, 40.671568],
  [-73.967963, 40.671568],
  [-73.968019, 40.671565],
  [-73.968074, 40.671581],
  [-73.968111, 40.671614],
  [-73.968119, 40.671628],
  [-73.968125, 40.671625],
  [-73.968182, 40.671704],
  [-73.968348, 40.671932],
  [-73.968512, 40.672159],
  [-73.968628, 40.672319],
  [-73.968662, 40.672366], // 43: concave gilded entrance start (Flatbush corner)
  [-73.968611, 40.672383],
  [-73.968563, 40.672404],
  [-73.968519, 40.672429],
  [-73.968479, 40.672459],
  [-73.968445, 40.672492], // 48: entrance center
  [-73.968416, 40.672528],
  [-73.968393, 40.672566],
  [-73.968377, 40.672607],
  [-73.968367, 40.672648],
  [-73.968364, 40.67269],  // 53: concave gilded entrance end (Eastern Pkwy corner)
  [-73.968365, 40.672718],
  [-73.968255, 40.672711],
  [-73.967934, 40.672691],
  [-73.967581, 40.672669],
  [-73.967518, 40.672665],
];

// Prospect Park Drive Loop (counter-clockwise: GAP -> West Drive -> Center/South -> East Drive -> GAP)
const PARK_DRIVE_LOOP: ReadonlyArray<readonly [number, number]> = [
  [-73.96985, 40.67165], // South of GAP entrance
  [-73.97115, 40.67130], // North curve above Endale Arch
  [-73.97245, 40.67045], // West Drive upper
  [-73.97365, 40.66915], // West Drive past 3rd St
  [-73.97495, 40.66775], // West Drive past Long Meadow North
  [-73.97625, 40.66630], // West Drive near Picnic House / 7th St
  [-73.97735, 40.66485], // West Drive near Bandshell / 9th St
  [-73.97845, 40.66325], // West Drive near 11th St
  [-73.97905, 40.66155], // West Drive approaching Bartel-Pritchard
  [-73.97785, 40.66025], // South Meadow curve
  [-73.97565, 40.66045], // Center Drive west
  [-73.97305, 40.66125], // Center Drive mid
  [-73.97025, 40.66215], // Center Drive near Nethermead
  [-73.96765, 40.66315], // East Drive lower curve
  [-73.96585, 40.66475], // East Drive near Carousel/Zoo
  [-73.96555, 40.66685], // East Drive past Zoo
  [-73.96635, 40.66885], // East Drive ascending toward GAP
  [-73.96775, 40.67035], // East Drive upper curve
  [-73.96905, 40.67135], // Returning to GAP entrance
];

// Long Meadow & Grand Army Plaza scenic pedestrian loop
const MEADOW_WALK_LOOP: ReadonlyArray<readonly [number, number]> = [
  [-73.97082, 40.67042], // Endale Arch north portal
  [-73.97165, 40.66955], // Upper Long Meadow west path
  [-73.97285, 40.66825], // Long Meadow mid-west path
  [-73.97410, 40.66685], // Long Meadow near 5th St
  [-73.97515, 40.66545], // Long Meadow near 7th St
  [-73.97585, 40.66395], // Lower Long Meadow west
  [-73.97465, 40.66265], // Lower Meadow turn
  [-73.97305, 40.66335], // Lower Meadow east path
  [-73.97195, 40.66485], // Past Picnic House east lawn
  [-73.97105, 40.66645], // Mid-east Long Meadow path
  [-73.97045, 40.66805], // Upper-east Long Meadow path
  [-73.97025, 40.66945], // Approaching Endale Arch
];

// Grand Army Plaza oval promenade loop (for walkers circling Arch, Fountain, and Library steps)
const GAP_PROMENADE_LOOP: ReadonlyArray<readonly [number, number]> = [
  [-73.96955, 40.67255],
  [-73.96925, 40.67315],
  [-73.96945, 40.67390],
  [-73.97005, 40.67425],
  [-73.97065, 40.67395],
  [-73.97075, 40.67315],
  [-73.97045, 40.67255],
];

// Long Meadow open grass polygon (kept clear of random park trees so picnickers & sunbathers shine!)
const LONG_MEADOW_CLEAR_POLY: ReadonlyArray<readonly [number, number]> = [
  [-73.97105, 40.67025],
  [-73.97235, 40.66935],
  [-73.97385, 40.66785],
  [-73.97535, 40.66605],
  [-73.97655, 40.66425],
  [-73.97585, 40.66245],
  [-73.97395, 40.66215],
  [-73.97235, 40.66345],
  [-73.97115, 40.66515],
  [-73.97035, 40.66715],
  [-73.97005, 40.66895],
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

/**
 * Returns true if (lng, lat) lies inside a Prospect Park / Grand Army Plaza clear zone
 * (Long Meadow open lawn, Grand Army Plaza oval/plaza, Bandshell lawn, or Park Drive roadway)
 * where random woodland trees should not spawn.
 */
export function isProspectParkClearZone(lng: number, lat: number): boolean {
  // Quick bounding box rejection
  if (lat < 40.659 || lat > 40.6752 || lng < -73.981 || lng > -73.9635) return false;

  // 1. Grand Army Plaza oval, Arch, Bailey Fountain & Central Library forecourt
  if (lat >= 40.6714 && lat <= 40.6747 && lng >= -73.9716 && lng <= -73.9674) {
    return true;
  }

  // 2. Long Meadow sweeping open lawn
  if (pointInLngLatPoly(lng, lat, LONG_MEADOW_CLEAR_POLY)) {
    return true;
  }

  // 3. Prospect Park Bandshell open amphitheater lawn
  if (lat >= 40.6648 && lat <= 40.6665 && lng >= -73.9788 && lng <= -73.9765) {
    return true;
  }

  // 4. Keep a ~11m clear corridor along Prospect Park Drive loop so cyclists/walkers ride cleanly
  const cosLat = 0.7585; // cos(40.667 deg)
  for (let i = 0; i < PARK_DRIVE_LOOP.length; i++) {
    const a = PARK_DRIVE_LOOP[i];
    const b = PARK_DRIVE_LOOP[(i + 1) % PARK_DRIVE_LOOP.length];
    const ax = a[0] * cosLat;
    const ay = a[1];
    const bx = b[0] * cosLat;
    const by = b[1];
    const px = lng * cosLat;
    const py = lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const dDeg = Math.hypot(px - cx, py - cy);
    if (dDeg < 0.00011) return true; // ~12m half-width clear road corridor
  }

  return false;
}

// ---------------------------------------------------------------------------
// Geometry Accumulation Helpers (merged low-draw-call buffers)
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
  topShade = 1.06,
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

  // Top (+Y)
  pushQuad(acc, p010, p011, p111, p110, 0, 1, 0, rt, gt, bt);
  // +V face
  pushQuad(acc, p001, p101, p111, p011, vx, 0, vz, r, g, b);
  // -V face
  pushQuad(acc, p100, p000, p010, p110, -vx, 0, -vz, r, g, b);
  // +U face
  pushQuad(acc, p101, p100, p110, p111, ux, 0, uz, rs, gs, bs);
  // -U face
  pushQuad(acc, p000, p001, p011, p010, -ux, 0, -uz, rs, gs, bs);
}

function pushCylinder(
  acc: GeomAccum,
  cx: number, y0: number, cz: number,
  rBot: number, rTop: number, height: number,
  segs: number,
  hex: string,
  capTop = true,
): void {
  const [r, g, b] = hexRgb(hex, 1.0);
  const [rt, gt, bt] = hexRgb(hex, 1.08);
  const y1 = y0 + height;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const nz = Math.sin(am);
    const p00: [number, number, number] = [cx + c0 * rBot, y0, cz + s0 * rBot];
    const p10: [number, number, number] = [cx + c1 * rBot, y0, cz + s1 * rBot];
    const p11: [number, number, number] = [cx + c1 * rTop, y1, cz + s1 * rTop];
    const p01: [number, number, number] = [cx + c0 * rTop, y1, cz + s0 * rTop];
    pushQuad(acc, p00, p10, p11, p01, nx, 0.15, nz, r, g, b);
    if (capTop && rTop > 0.01) {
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

function pushExtrudedPolygon(
  acc: GeomAccum,
  poly: Pt2[],
  y0: number,
  y1: number,
  wallHex: string,
  roofHex: string,
): void {
  if (poly.length < 3) return;
  const [wr, wg, wb] = hexRgb(wallHex, 1.0);
  const [rr, rg, rb] = hexRgb(roofHex, 1.0);

  // Side walls
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    // Outward normal (for CCW/CW we compute sign via polygon area)
    const nx = dz / len;
    const nz = -dx / len;
    const shade = 0.90 + 0.10 * Math.abs(nx * 0.6 + nz * 0.8);
    pushQuad(
      acc,
      [a.x, y0, a.z],
      [b.x, y0, b.z],
      [b.x, y1, b.z],
      [a.x, y1, a.z],
      nx, 0, nz,
      wr * shade, wg * shade, wb * shade,
    );
  }

  // Roof cap using THREE.ShapeUtils.triangulateShape
  const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (let i = 0; i < tris.length; i++) {
    const [i0, i1, i2] = tris[i];
    const p0 = poly[i0];
    const p1 = poly[i1];
    const p2 = poly[i2];
    pushTri(
      acc,
      p0.x, y1, p0.z,
      p2.x, y1, p2.z,
      p1.x, y1, p1.z,
      0, 1, 0,
      rr, rg, rb,
    );
  }
}

function accumToMesh(
  acc: GeomAccum,
  mat: THREE.Material,
  name: string,
): THREE.Mesh | null {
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
// 1. SOLDIERS' AND SAILORS' MEMORIAL ARCH (BIN 3347227)
// ---------------------------------------------------------------------------

function buildSoldiersAndSailorsArch(
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glowAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const c = lngLatToLocal(ARCH_CENTER[0], ARCH_CENTER[1]);
  const baseY = getTerrainY(ARCH_CENTER[0], ARCH_CENTER[1]);
  const ux = ARCH_UX;
  const uz = ARCH_UZ;
  const vx = ARCH_VX;
  const vz = ARCH_VZ;

  // Helper to place box in Arch local frame (u along 24m width, y up from baseY, v along 7.8m depth)
  const archBox = (
    acc: GeomAccum,
    u: number, y: number, v: number,
    hu: number, hy: number, hv: number,
    hex: string,
    topShade = 1.06,
  ) => {
    pushBox(
      acc,
      c.x + ux * u + vx * v,
      baseY + y,
      c.z + uz * u + vz * v,
      hu, hy, hv,
      ux, uz, vx, vz,
      hex,
      topShade,
    );
  };

  const GRANITE_MAIN = '#dcd4c6';
  const GRANITE_LIGHT = '#e8e1d5';
  const GRANITE_RUSTIC = '#c6bdb0';
  const GRANITE_TRIM = '#efe9de';
  const BRONZE_PATINA = '#4f7a68'; // Iconic oxidized verdigris bronze of the Quadriga & reliefs
  const BRONZE_DARK = '#3c5b4f';
  const BRONZE_GOLD = '#b8944a';

  // Arch dimensions:
  // Total width ~23.6m (u from -11.8 to +11.8)
  // Central open triumphal passage: u from -5.1 to +5.1 (10.2m wide!), arch spring at y=8.5m, crown at y=13.6m
  // Flanking massive granite piers: u in [-11.6, -5.1] and [+5.1, +11.6] (6.5m wide each, 7.6m deep)

  // A. Stepped granite sidewalk plinths beneath each pier (leaving the central roadway/passage completely open!)
  for (const side of [-1, 1] as const) {
    const pu = side * 8.35;
    // Deep foundation skirt (-1.2m) so hills never expose floating edges
    archBox(stoneAcc, pu, 0.1, 0, 3.65, 1.3, 4.15, GRANITE_RUSTIC);
    // Rusticated lower pedestal (y = 1.4 .. 4.2)
    archBox(stoneAcc, pu, 2.8, 0, 3.45, 1.4, 3.95, GRANITE_RUSTIC);
    // Molded pedestal cap band
    archBox(stoneAcc, pu, 4.35, 0, 3.62, 0.25, 4.12, GRANITE_TRIM);
    // Main pier shaft (y = 4.6 .. 16.0)
    archBox(stoneAcc, pu, 10.3, 0, 3.25, 5.7, 3.75, GRANITE_MAIN);

    // Engaged fluted granite pilasters on North (-v) and South (+v) pier faces
    for (const face of [-1, 1] as const) {
      for (const pOff of [-2.45, 2.45]) {
        archBox(stoneAcc, pu + pOff, 10.3, face * 3.85, 0.42, 5.5, 0.28, GRANITE_LIGHT);
        // Pilaster capital
        archBox(stoneAcc, pu + pOff, 15.85, face * 3.92, 0.56, 0.35, 0.38, GRANITE_TRIM);
        // Pilaster base
        archBox(stoneAcc, pu + pOff, 4.75, face * 3.92, 0.52, 0.32, 0.35, GRANITE_TRIM);
      }

      // Iconic Army (west) & Navy (east) sculpted bronze allegorical relief groups on pier pedestals!
      const reliefY = 7.4;
      // Stone pedestal shelf projecting from pier
      archBox(stoneAcc, pu, 4.6, face * 4.35, 1.85, 0.85, 0.72, GRANITE_RUSTIC);
      // Bronze sculptural relief massing (central figure + flanking soldiers/sailors + raised banner)
      archBox(metalAcc, pu, reliefY, face * 4.25, 1.35, 1.85, 0.42, BRONZE_PATINA);
      archBox(metalAcc, pu - 0.55, reliefY + 0.35, face * 4.38, 0.38, 1.15, 0.32, BRONZE_DARK);
      archBox(metalAcc, pu + 0.55, reliefY + 0.25, face * 4.38, 0.38, 1.05, 0.32, BRONZE_DARK);
      archBox(metalAcc, pu, reliefY + 1.55, face * 4.35, 0.24, 0.85, 0.24, BRONZE_PATINA);
    }

    // Inner archway pier reliefs (Lincoln & Grant equestrian bronze medallions facing the passage)
    const innerU = side * 5.05;
    archBox(metalAcc, innerU, 5.2, 0, 0.14, 1.35, 1.85, BRONZE_DARK);
    archBox(metalAcc, innerU, 5.2, 0, 0.18, 1.05, 1.45, BRONZE_PATINA);

    // Impost molding where the barrel vault springs (y = 8.4m)
    archBox(stoneAcc, pu, 8.5, 0, 3.48, 0.28, 3.96, GRANITE_TRIM);

    // Warm architectural uplight glow strip at base of piers
    archBox(glowAcc, pu, 1.45, 3.98, 2.2, 0.14, 0.12, '#ffe0a8');
    archBox(glowAcc, pu, 1.45, -3.98, 2.2, 0.14, 0.12, '#ffe0a8');
  }

  // B. True Open Semicircular Coffered Barrel Vault + Spandrels (u in [-5.1, +5.1], spring y = 8.5, R = 5.1)
  const vaultSegs = 14;
  const R = 5.1;
  const springY = 8.5;
  const spandrelTopY = 16.0;
  const vaultHalfDepth = 3.25; // slightly recessed from the 3.75m outer piers

  const [sr, sg, sb] = hexRgb(GRANITE_MAIN, 0.96);
  const [vr, vg, vb] = hexRgb(GRANITE_RUSTIC, 0.86);
  const [kr, kg, kb] = hexRgb(GRANITE_TRIM, 1.04);

  const toWorld = (u: number, y: number, v: number): [number, number, number] => [
    c.x + ux * u + vx * v,
    baseY + y,
    c.z + uz * u + vz * v,
  ];

  for (let i = 0; i < vaultSegs; i++) {
    const a0 = (i / vaultSegs) * Math.PI;
    const a1 = ((i + 1) / vaultSegs) * Math.PI;
    const u0 = Math.cos(a0) * R;
    const y0 = springY + Math.sin(a0) * R;
    const u1 = Math.cos(a1) * R;
    const y1 = springY + Math.sin(a1) * R;
    const am = (a0 + a1) * 0.5;

    // 1. Barrel vault underside soffit (visible when rolling through the arch!)
    const inNx = -Math.cos(am) * ux;
    const inNy = -Math.sin(am);
    const inNz = -Math.cos(am) * uz;
    pushQuad(
      stoneAcc,
      toWorld(u0, y0, -vaultHalfDepth),
      toWorld(u1, y1, -vaultHalfDepth),
      toWorld(u1, y1, vaultHalfDepth),
      toWorld(u0, y0, vaultHalfDepth),
      inNx, inNy, inNz,
      vr, vg, vb,
    );

    // 2. North (-v) and South (+v) spandrel walls filling from arch curve up to y = spandrelTopY
    pushQuad(
      stoneAcc,
      toWorld(u1, y1, vaultHalfDepth),
      toWorld(u0, y0, vaultHalfDepth),
      toWorld(u0, spandrelTopY, vaultHalfDepth),
      toWorld(u1, spandrelTopY, vaultHalfDepth),
      vx, 0, vz,
      sr, sg, sb,
    );
    pushQuad(
      stoneAcc,
      toWorld(u0, y0, -vaultHalfDepth),
      toWorld(u1, y1, -vaultHalfDepth),
      toWorld(u1, spandrelTopY, -vaultHalfDepth),
      toWorld(u0, spandrelTopY, -vaultHalfDepth),
      -vx, 0, -vz,
      sr, sg, sb,
    );

    // 3. Carved stone archivolts (projecting ring molding around the semicircular opening)
    const R2 = R + 0.52;
    const u0o = Math.cos(a0) * R2;
    const y0o = springY + Math.sin(a0) * R2;
    const u1o = Math.cos(a1) * R2;
    const y1o = springY + Math.sin(a1) * R2;
    for (const face of [-1, 1] as const) {
      const vf = face * (vaultHalfDepth + 0.22);
      if (face > 0) {
        pushQuad(
          stoneAcc,
          toWorld(u1, y1, vf),
          toWorld(u0, y0, vf),
          toWorld(u0o, y0o, vf),
          toWorld(u1o, y1o, vf),
          vx, 0, vz,
          kr, kg, kb,
        );
      } else {
        pushQuad(
          stoneAcc,
          toWorld(u0, y0, vf),
          toWorld(u1, y1, vf),
          toWorld(u1o, y1o, vf),
          toWorld(u0o, y0o, vf),
          -vx, 0, -vz,
          kr, kg, kb,
        );
      }
    }
  }

  // Prominent carved Keystone at crown of the arch on both faces
  for (const face of [-1, 1] as const) {
    archBox(stoneAcc, 0, springY + R + 0.35, face * (vaultHalfDepth + 0.35), 0.62, 0.95, 0.36, GRANITE_TRIM);
  }

  // C. Grand Entablature, Dentil Cornice & Attic Story (y = 16.0 .. 22.8m)
  // Architrave & Frieze
  archBox(stoneAcc, 0, 16.75, 0, 11.85, 0.78, 4.05, GRANITE_MAIN);
  // Projecting Cornice with bold overhang
  archBox(stoneAcc, 0, 17.85, 0, 12.35, 0.42, 4.45, GRANITE_TRIM);
  // Dentil blocks beneath cornice along North and South faces
  for (let u = -11.4; u <= 11.4; u += 1.2) {
    archBox(stoneAcc, u, 17.32, 4.18, 0.28, 0.22, 0.22, GRANITE_LIGHT);
    archBox(stoneAcc, u, 17.32, -4.18, 0.28, 0.22, 0.22, GRANITE_LIGHT);
  }

  // Stepped Attic Story (y = 18.25 .. 22.5)
  archBox(stoneAcc, 0, 20.35, 0, 11.35, 2.1, 3.65, GRANITE_MAIN);
  // Attic top cornice cap
  archBox(stoneAcc, 0, 22.65, 0, 11.75, 0.32, 3.95, GRANITE_TRIM);

  // Inscribed Bronze Frieze Tablet ("TO THE DEFENDERS OF THE UNION 1861-1865")
  for (const face of [-1, 1] as const) {
    archBox(stoneAcc, 0, 20.35, face * 3.72, 6.4, 1.35, 0.16, GRANITE_LIGHT);
    archBox(metalAcc, 0, 20.35, face * 3.84, 5.8, 0.92, 0.08, BRONZE_GOLD);
  }

  // Central Quadriga Pedestal & Flanking Victory Pedestals atop the Attic (y = 22.95 .. 24.4)
  archBox(stoneAcc, 0, 23.65, 0, 4.4, 0.75, 2.75, GRANITE_LIGHT);
  archBox(stoneAcc, -8.8, 23.45, 0, 1.65, 0.55, 1.85, GRANITE_LIGHT);
  archBox(stoneAcc, 8.8, 23.45, 0, 1.65, 0.55, 1.85, GRANITE_LIGHT);

  // D. ICONIC PATINATED BRONZE QUADRIGA (Frederick MacMonnies, 1898) facing South into Prospect Park (+v)
  const qY = 24.4;
  // Sculpted Chariot body & wheels
  archBox(metalAcc, 0, qY + 0.95, -0.85, 1.25, 0.95, 1.05, BRONZE_PATINA);
  archBox(metalAcc, -1.35, qY + 0.72, -0.95, 0.14, 0.72, 0.72, BRONZE_DARK);
  archBox(metalAcc, 1.35, qY + 0.72, -0.95, 0.14, 0.72, 0.72, BRONZE_DARK);

  // Lady Columbia / Victory standing tall in the chariot holding raised standard & sword
  archBox(metalAcc, 0, qY + 2.65, -0.95, 0.42, 1.35, 0.38, BRONZE_PATINA);
  // Head & crown
  archBox(metalAcc, 0, qY + 4.15, -0.95, 0.22, 0.28, 0.22, BRONZE_PATINA);
  // Raised standard banner pole
  archBox(metalAcc, 0.48, qY + 4.45, -0.85, 0.06, 1.85, 0.06, BRONZE_GOLD);
  archBox(metalAcc, 0.62, qY + 5.75, -0.75, 0.48, 0.45, 0.08, BRONZE_PATINA);
  // Sweeping bronze wings behind Columbia
  archBox(metalAcc, -0.95, qY + 3.45, -1.35, 0.75, 1.25, 0.18, BRONZE_PATINA);
  archBox(metalAcc, 0.95, qY + 3.45, -1.35, 0.75, 1.25, 0.18, BRONZE_PATINA);

  // Four rearing bronze horses pulling the chariot forward (+v)
  const horseOffsets = [-2.55, -0.92, 0.92, 2.55];
  for (let hi = 0; hi < horseOffsets.length; hi++) {
    const hu = horseOffsets[hi];
    const outer = Math.abs(hu) > 1.5;
    const hyLift = outer ? 0.35 : 0.15;
    // Barrel torso
    archBox(metalAcc, hu, qY + 1.45 + hyLift, 0.85, 0.34, 0.52, 0.95, BRONZE_PATINA);
    // Rearing chest & neck
    archBox(metalAcc, hu, qY + 2.25 + hyLift, 1.62, 0.26, 0.65, 0.34, BRONZE_PATINA);
    // Horse head
    archBox(metalAcc, hu, qY + 2.82 + hyLift, 1.98, 0.18, 0.24, 0.42, BRONZE_DARK);
    // Hind legs grounded on pedestal
    archBox(metalAcc, hu - 0.15, qY + 0.65, 0.25, 0.1, 0.65, 0.12, BRONZE_DARK);
    archBox(metalAcc, hu + 0.15, qY + 0.65, 0.25, 0.1, 0.65, 0.12, BRONZE_DARK);
    // Front legs rearing upward
    archBox(metalAcc, hu - 0.14, qY + 1.25 + hyLift, 1.75, 0.09, 0.55, 0.14, BRONZE_DARK);
    archBox(metalAcc, hu + 0.14, qY + 1.45 + hyLift, 1.88, 0.09, 0.52, 0.14, BRONZE_DARK);
  }

  // Two flanking Winged Victory figures on outer attic pedestals
  for (const side of [-1, 1] as const) {
    const vu = side * 8.8;
    const vy = 24.0;
    archBox(metalAcc, vu, vy + 1.25, 0, 0.36, 1.25, 0.34, BRONZE_PATINA);
    archBox(metalAcc, vu, vy + 2.68, 0, 0.20, 0.24, 0.20, BRONZE_PATINA);
    // Swept wings
    archBox(metalAcc, vu - side * 0.45, vy + 1.95, -0.35, 0.52, 0.95, 0.16, BRONZE_PATINA);
    archBox(metalAcc, vu + side * 0.45, vy + 1.95, -0.35, 0.52, 0.95, 0.16, BRONZE_PATINA);
    // Raised trumpet
    archBox(metalAcc, vu, vy + 2.85, 0.55, 0.08, 0.12, 0.65, BRONZE_GOLD);
  }
}

// ---------------------------------------------------------------------------
// 2. BAILEY FOUNTAIN & SOUTHERN EAGLE COLONNADE
// ---------------------------------------------------------------------------

function buildBaileyFountainAndColonnade(
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  waterAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): { fountainCenter: THREE.Vector3 } {
  const fc = lngLatToLocal(BAILEY_FOUNTAIN_CENTER[0], BAILEY_FOUNTAIN_CENTER[1]);
  const fy = getTerrainY(BAILEY_FOUNTAIN_CENTER[0], BAILEY_FOUNTAIN_CENTER[1]);

  // Outer stepped circular granite curb (R = 11.8m)
  pushCylinder(stoneAcc, fc.x, fy - 0.8, fc.z, 12.6, 12.4, 1.25, 24, '#cfc7b8', true);
  // Inner rim wall
  pushCylinder(stoneAcc, fc.x, fy + 0.45, fc.z, 11.4, 11.2, 0.65, 24, '#e3dccf', true);
  // Shimmering turquoise fountain water basin
  pushDisc(waterAcc, fc.x, fy + 0.96, fc.z, 10.6, 24, '#4cb8c4');

  // Central stepped granite & bronze sculptural centerpiece (Wisdom & Felicity on a ship prow)
  pushCylinder(stoneAcc, fc.x, fy + 0.8, fc.z, 3.8, 3.2, 1.1, 16, '#d9d1c2', true);
  pushCylinder(stoneAcc, fc.x, fy + 1.9, fc.z, 2.5, 1.9, 1.0, 12, '#bfb6a6', true);
  // Bronze ship prow & figures
  pushBox(metalAcc, fc.x, fy + 3.4, fc.z, 1.1, 0.65, 2.2, 1, 0, 0, 1, '#4c7563');
  pushBox(metalAcc, fc.x - 0.45, fy + 4.8, fc.z, 0.34, 1.1, 0.34, 1, 0, 0, 1, '#588572');
  pushBox(metalAcc, fc.x + 0.45, fy + 5.05, fc.z, 0.34, 1.25, 0.34, 1, 0, 0, 1, '#588572');
  pushCylinder(metalAcc, fc.x, fy + 2.9, fc.z + 2.4, 0.45, 0.35, 1.35, 8, '#3f6354', true);
  pushCylinder(metalAcc, fc.x, fy + 2.9, fc.z - 2.4, 0.45, 0.35, 1.35, 8, '#3f6354', true);

  // Pair of monumental white granite Doric columns with bronze eagles flanking Prospect Park entrance
  const colPositions: ReadonlyArray<readonly [number, number]> = [
    [-73.97015, 40.67252],
    [-73.96935, 40.67242],
  ];
  for (const [clng, clat] of colPositions) {
    const p = lngLatToLocal(clng, clat);
    const cy = getTerrainY(clng, clat);
    // Square granite plinth
    pushBox(stoneAcc, p.x, cy + 0.6, p.z, 1.85, 1.4, 1.85, ARCH_UX, ARCH_UZ, ARCH_VX, ARCH_VZ, '#d5cdc0');
    // Tall fluted Doric shaft (10.5m)
    pushCylinder(stoneAcc, p.x, cy + 2.0, p.z, 0.85, 0.74, 10.2, 12, '#e8e2d6', true);
    // Capital & abacus
    pushBox(stoneAcc, p.x, cy + 12.45, p.z, 1.25, 0.42, 1.25, ARCH_UX, ARCH_UZ, ARCH_VX, ARCH_VZ, '#efe9de');
    // Golden-bronze eagle atop each column!
    pushBox(metalAcc, p.x, cy + 13.35, p.z, 0.55, 0.65, 0.45, ARCH_UX, ARCH_UZ, ARCH_VX, ARCH_VZ, '#b59347');
    pushBox(metalAcc, p.x, cy + 13.65, p.z, 1.35, 0.32, 0.25, ARCH_UX, ARCH_UZ, ARCH_VX, ARCH_VZ, '#c9a653');
  }

  // Curved granite balustrade pavilions flanking the southern park entrance
  const pavPositions: ReadonlyArray<readonly [number, number]> = [
    [-73.97055, 40.67238],
    [-73.96898, 40.67222],
  ];
  for (const [plng, plat] of pavPositions) {
    const p = lngLatToLocal(plng, plat);
    const py = getTerrainY(plng, plat);
    pushBox(stoneAcc, p.x, py + 0.9, p.z, 4.2, 1.1, 1.4, ARCH_UX, ARCH_UZ, ARCH_VX, ARCH_VZ, '#dad2c4');
    pushCylinder(stoneAcc, p.x, py + 2.0, p.z, 0.65, 0.52, 1.6, 10, '#4f7a68', true);
  }

  return { fountainCenter: new THREE.Vector3(fc.x, fy + 1.0, fc.z) };
}

// ---------------------------------------------------------------------------
// 3. BROOKLYN PUBLIC LIBRARY — CENTRAL LIBRARY (BIN 3029665)
// ---------------------------------------------------------------------------

function buildCentralLibrary(
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glassAcc: GeomAccum,
  glowAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const poly: Pt2[] = FP_CENTRAL_LIBRARY.map(([lng, lat]) => lngLatToLocal(lng, lat));

  // Sample ground elevation across the footprint so the library sits solidly on the slope
  let minGroundY = Infinity;
  let maxGroundY = -Infinity;
  for (let i = 0; i < FP_CENTRAL_LIBRARY.length; i += 6) {
    const [lng, lat] = FP_CENTRAL_LIBRARY[i];
    const gy = getTerrainY(lng, lat);
    if (gy < minGroundY) minGroundY = gy;
    if (gy > maxGroundY) maxGroundY = gy;
  }
  const baseY = Number.isFinite(minGroundY) ? minGroundY - 0.6 : 0;
  const deckY = Number.isFinite(maxGroundY) ? maxGroundY : baseY + 0.6;

  const LIMESTONE_MAIN = '#e5ded1';
  const LIMESTONE_LIGHT = '#f0eae0';
  const LIMESTONE_BAND = '#d4cbb9';
  const ROOF_SLATE = '#8d887e';
  const BRONZE_GOLD = '#c9a14a';
  const BRONZE_BRIGHT = '#e0ba60';
  const BRONZE_DARK = '#4d4132';
  const GLASS_DARK = '#253342';

  // A. Main Indiana Limestone Art Deco volume (exact surveyed "open book" footprint)
  const mainH = 16.8;
  pushExtrudedPolygon(stoneAcc, poly, baseY, deckY + mainH, LIMESTONE_MAIN, ROOF_SLATE);

  // Granite plinth base band & upper Art Deco cornice band along the full perimeter
  pushExtrudedPolygon(stoneAcc, poly, baseY, deckY + 2.1, LIMESTONE_BAND, LIMESTONE_BAND);

  // B. Vertical Art Deco Limestone Pilasters + Tall Recessed Window Bays along Eastern Pkwy & Flatbush wings
  const addWindowColonade = (startIdx: number, endIdx: number, baySpacing: number) => {
    for (let i = startIdx; i < endIdx; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 2.2) continue;
      const ux = dx / len;
      const uz = dz / len;
      const nx = dz / len;
      const nz = -dx / len;
      const bays = Math.max(1, Math.floor(len / baySpacing));
      for (let k = 0; k < bays; k++) {
        const t = (k + 0.5) / bays;
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        // Tall vertical bronze-framed window bay
        pushBox(
          glassAcc,
          px + nx * 0.14,
          deckY + 9.2,
          pz + nz * 0.14,
          (len / bays) * 0.32,
          5.6,
          0.16,
          ux, uz, nx, nz,
          GLASS_DARK,
        );
        // Subtle warm interior reading-room glow strip inside upper window
        pushBox(
          glowAcc,
          px + nx * 0.18,
          deckY + 7.4,
          pz + nz * 0.18,
          (len / bays) * 0.22,
          1.4,
          0.08,
          ux, uz, nx, nz,
          '#ffe4b2',
        );
        // Flanking limestone fluted pier
        const tp = k / bays;
        const piX = a.x + dx * tp;
        const piZ = a.z + dz * tp;
        pushBox(
          stoneAcc,
          piX + nx * 0.38,
          deckY + mainH * 0.52,
          piZ + nz * 0.38,
          0.45,
          mainH * 0.48,
          0.42,
          ux, uz, nx, nz,
          LIMESTONE_LIGHT,
        );
      }
      // Horizontal cornice ledge along top of wing
      pushBox(
        stoneAcc,
        (a.x + b.x) * 0.5 + nx * 0.42,
        deckY + mainH + 0.35,
        (a.z + b.z) * 0.5 + nz * 0.42,
        len * 0.5 + 0.2,
        0.48,
        0.52,
        ux, uz, nx, nz,
        LIMESTONE_LIGHT,
      );
    }
  };

  // Flatbush Ave wing (indices 39..43) & Eastern Pkwy wing (indices 54..58)
  addWindowColonade(39, 43, 4.6);
  addWindowColonade(54, 58, 4.6);
  // Southern rotunda & rear wings
  addWindowColonade(0, 6, 5.2);
  addWindowColonade(29, 38, 4.8);

  // C. ICONIC CONCAVE GILDED-BRONZE ENTRANCE FACADE (indices 43..53, facing Grand Army Plaza!)
  const entranceStart = 43;
  const entranceEnd = 53;
  const portalH = 22.8; // Soaring 50-foot+ Art Deco gilded portal rises above the wings!

  // Curved limestone entrance pavilion backing + monumental gilded screen
  for (let i = entranceStart; i < entranceEnd; i++) {
    const a = poly[i];
    const b = poly[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const ux = dx / len;
    const uz = dz / len;
    const nx = dz / len;
    const nz = -dx / len;
    const mx = (a.x + b.x) * 0.5;
    const mz = (a.z + b.z) * 0.5;

    // Upper limestone crown rising above the curved entrance
    pushBox(
      stoneAcc,
      mx - nx * 1.4,
      deckY + 19.6,
      mz - nz * 1.4,
      len * 0.55,
      3.4,
      1.8,
      ux, uz, nx, nz,
      LIMESTONE_LIGHT,
    );

    // Tall recessed dark bronze-glass lobby screen
    pushBox(
      glassAcc,
      mx + nx * 0.25,
      deckY + 11.0,
      mz + nz * 0.25,
      len * 0.48,
      9.4,
      0.22,
      ux, uz, nx, nz,
      GLASS_DARK,
    );

    // Warm golden glow emanating from the soaring Central Library lobby
    pushBox(
      glowAcc,
      mx + nx * 0.32,
      deckY + 5.6,
      mz + nz * 0.32,
      len * 0.38,
      3.8,
      0.12,
      ux, uz, nx, nz,
      '#ffd98c',
    );

    // Iconic Vertical Gilded Bronze Art Deco Mullions & Filigree Grille
    for (const frac of [0.18, 0.5, 0.82]) {
      const fx = a.x + dx * frac;
      const fz = a.z + dz * frac;
      pushBox(
        metalAcc,
        fx + nx * 0.52,
        deckY + 11.2,
        fz + nz * 0.52,
        0.16,
        9.6,
        0.24,
        ux, uz, nx, nz,
        BRONZE_GOLD,
      );
    }

    // Horizontal gilded Art Deco bas-relief spandrel bands (literary icons frieze!)
    for (const bandY of [4.2, 10.6, 16.4, 20.4]) {
      pushBox(
        metalAcc,
        mx + nx * 0.58,
        deckY + bandY,
        mz + nz * 0.58,
        len * 0.52,
        0.48,
        0.28,
        ux, uz, nx, nz,
        bandY === 20.4 ? BRONZE_BRIGHT : BRONZE_GOLD,
      );
    }

    // Sweeping stepped granite entrance stairs & plaza terrace in front of the concave portal
    for (let step = 0; step < 4; step++) {
      const distOut = 1.6 + step * 1.45;
      const stepH = (4 - step) * 0.34;
      pushBox(
        stoneAcc,
        mx + nx * distOut,
        deckY - 0.15 + stepH * 0.5,
        mz + nz * distOut,
        len * 0.56,
        stepH * 0.5 + 0.35,
        0.82,
        ux, uz, nx, nz,
        step % 2 === 0 ? LIMESTONE_LIGHT : LIMESTONE_BAND,
      );
    }
  }

  // Flanking Monumental Limestone Entrance Pylons (at corners 43 & 53) with gilded literary reliefs
  for (const idx of [entranceStart, entranceEnd]) {
    const pt = poly[idx];
    pushBox(
      stoneAcc,
      pt.x,
      deckY + portalH * 0.52,
      pt.z,
      2.8,
      portalH * 0.52,
      2.8,
      0.707, 0.707, -0.707, 0.707,
      LIMESTONE_LIGHT,
    );
    // Gold vertical relief accent on each pylon
    pushBox(
      metalAcc,
      pt.x - 1.9,
      deckY + 12.0,
      pt.z - 1.9,
      0.75,
      7.2,
      0.35,
      0.707, -0.707, 0.707, 0.707,
      BRONZE_GOLD,
    );
    // Dark bronze Art Deco torchere lantern on pylon base
    pushCylinder(metalAcc, pt.x - 2.6, deckY + 1.2, pt.z - 2.6, 0.32, 0.22, 3.2, 8, BRONZE_DARK, true);
    pushCylinder(glowAcc, pt.x - 2.6, deckY + 4.4, pt.z - 2.6, 0.35, 0.35, 0.65, 8, '#ffe6a3', true);
  }

  // D. Stepped Art Deco Central Book-Spine Penthouse & Clerestory Skylight
  const libCenter = lngLatToLocal(-73.96812, 40.67225);
  pushBox(
    stoneAcc,
    libCenter.x,
    deckY + mainH + 3.2,
    libCenter.z,
    14.5,
    3.4,
    18.0,
    0.76, -0.65, 0.65, 0.76,
    LIMESTONE_LIGHT,
  );
  pushBox(
    glassAcc,
    libCenter.x,
    deckY + mainH + 7.2,
    libCenter.z,
    10.5,
    1.2,
    13.5,
    0.76, -0.65, 0.65, 0.76,
    '#344b61',
  );
  pushBox(
    metalAcc,
    libCenter.x,
    deckY + mainH + 8.5,
    libCenter.z,
    10.8,
    0.25,
    13.8,
    0.76, -0.65, 0.65, 0.76,
    BRONZE_GOLD,
  );
}

// ---------------------------------------------------------------------------
// 4. GRAND ARMY PLAZA GREENMARKET (Saturday Pop-up Tents & Produce Crates)
// ---------------------------------------------------------------------------

function buildGreenmarket(
  matteAcc: GeomAccum,
  metalAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  const tents: ReadonlyArray<{ lng: number; lat: number; angle: number; canopy: string; produce: string }> = [
    { lng: -73.97082, lat: 40.67212, angle: 0.35, canopy: '#f7f4ec', produce: '#d9483b' }, // heirloom apples
    { lng: -73.97065, lat: 40.67188, angle: 0.38, canopy: '#eef2eb', produce: '#e8a838' }, // cider donuts & squash
    { lng: -73.97048, lat: 40.67164, angle: 0.42, canopy: '#faf6ed', produce: '#5a9447' }, // leafy greens
    { lng: -73.97092, lat: 40.67142, angle: 0.45, canopy: '#f2ece1', produce: '#e6679c' }, // cut peonies & flowers
    { lng: -73.97074, lat: 40.67118, angle: 0.48, canopy: '#f7f4ec', produce: '#d97a32' }, // bakery loaves
    { lng: -73.97056, lat: 40.67096, angle: 0.50, canopy: '#edf0f5', produce: '#7d5ba6' }, // berries & jam
  ];

  for (const t of tents) {
    const p = lngLatToLocal(t.lng, t.lat);
    const y = getTerrainY(t.lng, t.lat);
    const ux = Math.cos(t.angle);
    const uz = Math.sin(t.angle);
    const vx = -uz;
    const vz = ux;

    // 4 slender metal tent poles
    for (const su of [-1.45, 1.45]) {
      for (const sv of [-1.45, 1.45]) {
        pushCylinder(
          metalAcc,
          p.x + ux * su + vx * sv,
          y,
          p.z + uz * su + vz * sv,
          0.04, 0.04, 2.35, 5, '#666c73', false,
        );
      }
    }
    // Peaked canvas canopy
    pushBox(matteAcc, p.x, y + 2.48, p.z, 1.65, 0.22, 1.65, ux, uz, vx, vz, t.canopy, 1.05);
    pushBox(matteAcc, p.x, y + 2.78, p.z, 0.95, 0.16, 0.95, ux, uz, vx, vz, t.canopy, 1.08);
    // Wooden market table & colorful produce crates
    pushBox(matteAcc, p.x + vx * 0.55, y + 0.45, p.z + vz * 0.55, 1.35, 0.42, 0.42, ux, uz, vx, vz, '#a87d4f');
    pushBox(matteAcc, p.x + vx * 0.55 - ux * 0.55, y + 0.98, p.z + vz * 0.55 - uz * 0.55, 0.42, 0.16, 0.34, ux, uz, vx, vz, t.produce);
    pushBox(matteAcc, p.x + vx * 0.55 + ux * 0.55, y + 0.98, p.z + vz * 0.55 + uz * 0.55, 0.42, 0.16, 0.34, ux, uz, vx, vz, '#e3be54');
  }
}

// ---------------------------------------------------------------------------
// 5. ENDALE ARCH & PROSPECT PARK PICNIC HOUSE
// ---------------------------------------------------------------------------

function buildParkStructures(
  stoneAcc: GeomAccum,
  metalAcc: GeomAccum,
  glassAcc: GeomAccum,
  getTerrainY: (lng: number, lat: number) => number,
): void {
  // A. Endale Arch (historic Berea sandstone & brick arch at north entrance to Long Meadow)
  const ea = lngLatToLocal(-73.97082, 40.67038);
  const eay = getTerrainY(-73.97082, 40.67038);
  const eux = 0.82;
  const euz = 0.57;
  const evx = -0.57;
  const evz = 0.82;

  // Flanking sandstone abutments & wooded embankment walls
  for (const side of [-1, 1] as const) {
    pushBox(
      stoneAcc,
      ea.x + eux * (side * 4.4),
      eay + 2.4,
      ea.z + euz * (side * 4.4),
      1.9, 2.7, 3.2,
      eux, euz, evx, evz,
      '#c9b89c',
    );
  }
  // Arched sandstone bridge deck spanning over the footpath (open 5.0m wide passage underneath!)
  pushBox(stoneAcc, ea.x, eay + 5.15, ea.z, 6.4, 0.95, 3.3, eux, euz, evx, evz, '#d6c7ae');
  // Alternating Berea sandstone & dark brick parapet railing
  pushBox(stoneAcc, ea.x + evx * 3.1, eay + 6.45, ea.z + evz * 3.1, 6.5, 0.48, 0.32, eux, euz, evx, evz, '#b89f7d');
  pushBox(stoneAcc, ea.x - evx * 3.1, eay + 6.45, ea.z - evz * 3.1, 6.5, 0.48, 0.32, eux, euz, evx, evz, '#b89f7d');

  // B. Prospect Park Picnic House (red brick & limestone pavilion overlooking Long Meadow)
  const ph = lngLatToLocal(-73.97125, 40.66565);
  const phy = getTerrainY(-73.97125, 40.66565);
  const pux = 0.72;
  const puz = -0.69;
  const pvx = 0.69;
  const pvz = 0.72;

  // Stone veranda terrace
  pushBox(stoneAcc, ph.x, phy + 0.3, ph.z, 10.5, 0.6, 6.5, pux, puz, pvx, pvz, '#cfc5b4');
  // Warm red-brick main hall
  pushBox(stoneAcc, ph.x, phy + 3.2, ph.z, 8.8, 2.6, 4.8, pux, puz, pvx, pvz, '#9e4c3b');
  // Tall arched French doors facing Long Meadow
  for (let i = -3; i <= 3; i++) {
    pushBox(
      glassAcc,
      ph.x + pux * (i * 2.15) - pvx * 4.85,
      phy + 2.8,
      ph.z + puz * (i * 2.15) - pvz * 4.85,
      0.62, 1.75, 0.14,
      pux, puz, pvx, pvz,
      '#2c3f52',
    );
  }
  // Pitched slate roof (stepped hip)
  pushBox(stoneAcc, ph.x, phy + 6.1, ph.z, 9.6, 0.45, 5.6, pux, puz, pvx, pvz, '#4d545e');
  pushBox(stoneAcc, ph.x, phy + 6.9, ph.z, 7.2, 0.55, 3.8, pux, puz, pvx, pvz, '#444b54');
  pushBox(stoneAcc, ph.x, phy + 7.6, ph.z, 4.6, 0.45, 2.0, pux, puz, pvx, pvz, '#3c424a');
  // White porch columns
  for (let i = -4; i <= 4; i++) {
    pushCylinder(
      metalAcc,
      ph.x + pux * (i * 2.2) - pvx * 5.9,
      phy + 0.9,
      ph.z + puz * (i * 2.2) - pvz * 5.9,
      0.14, 0.14, 4.6, 6, '#ece7dc', false,
    );
  }
}

// ---------------------------------------------------------------------------
// 6. PROSPECT PARK LAWN LIFE (Picnickers, Blankets, Frisbee, Yoga, Dogs, BBQ)
// ---------------------------------------------------------------------------

interface AnimatedFrisbee {
  mesh: THREE.Mesh;
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  speed: number;
  phase: number;
}

interface BbqSmokePuff {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
}

function buildProspectParkLawnLife(
  matteAcc: GeomAccum,
  metalAcc: GeomAccum,
  lawnGroup: THREE.Group,
  getTerrainY: (lng: number, lat: number) => number,
): { frisbees: AnimatedFrisbee[]; smokePuffs: BbqSmokePuff[] } {
  // Deterministic PRNG so lawn vignettes are consistent and natural
  let seed = 420671;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const BLANKET_COLORS = ['#d9534f', '#4a90c2', '#e8b948', '#6ba368', '#c774a8', '#e07b4f', '#5ca8a0', '#8c72b8'];
  const SHIRT_COLORS = ['#e05246', '#3d7ec2', '#f0c24b', '#4d9c66', '#d46a92', '#f28c4b', '#eae6dc', '#384554', '#7a5ea8'];
  const SKIN_TONES = ['#f0c6a4', '#d9a47c', '#a8744f', '#734a30', '#e8be9c'];
  const UMBRELLA_COLORS = ['#e65c4f', '#3d8cc4', '#f0b840', '#54a36e', '#e87fa0'];

  // Helper: add a stylized seated or lounging person on a blanket
  const pushSeatedPerson = (
    x: number, y: number, z: number,
    angle: number,
    lounging: boolean,
  ) => {
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const vx = -uz;
    const vz = ux;
    const shirt = SHIRT_COLORS[Math.floor(rand() * SHIRT_COLORS.length)];
    const skin = SKIN_TONES[Math.floor(rand() * SKIN_TONES.length)];
    const pants = rand() > 0.5 ? '#35495e' : '#594e43';

    if (lounging) {
      // Sunbather lying/propped on blanket
      pushBox(matteAcc, x, y + 0.16, z, 0.22, 0.12, 0.42, ux, uz, vx, vz, shirt);
      pushBox(matteAcc, x + vx * 0.55, y + 0.12, z + vz * 0.55, 0.18, 0.10, 0.36, ux, uz, vx, vz, pants);
      pushBox(matteAcc, x - vx * 0.42, y + 0.24, z - vz * 0.42, 0.15, 0.15, 0.15, ux, uz, vx, vz, skin);
    } else {
      // Seated cross-legged picnicker
      pushBox(matteAcc, x, y + 0.14, z, 0.28, 0.12, 0.28, ux, uz, vx, vz, pants);
      pushBox(matteAcc, x, y + 0.48, z, 0.20, 0.28, 0.16, ux, uz, vx, vz, shirt);
      pushBox(matteAcc, x, y + 0.88, z, 0.14, 0.15, 0.14, ux, uz, vx, vz, skin);
    }
  };

  // Helper: add a standing person (frisbee player, dog owner, BBQ griller)
  const pushStandingPerson = (x: number, y: number, z: number, angle: number, shirtHex?: string) => {
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const vx = -uz;
    const vz = ux;
    const shirt = shirtHex ?? SHIRT_COLORS[Math.floor(rand() * SHIRT_COLORS.length)];
    const skin = SKIN_TONES[Math.floor(rand() * SKIN_TONES.length)];
    pushBox(matteAcc, x - ux * 0.11, y + 0.38, z - uz * 0.11, 0.09, 0.38, 0.10, ux, uz, vx, vz, '#344252');
    pushBox(matteAcc, x + ux * 0.11, y + 0.38, z + uz * 0.11, 0.09, 0.38, 0.10, ux, uz, vx, vz, '#344252');
    pushBox(matteAcc, x, y + 1.05, z, 0.21, 0.34, 0.15, ux, uz, vx, vz, shirt);
    pushBox(matteAcc, x, y + 1.54, z, 0.15, 0.16, 0.15, ux, uz, vx, vz, skin);
  };

  // Helper: parked stroller beside a picnic blanket
  const pushParkedStroller = (x: number, y: number, z: number, angle: number) => {
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const vx = -uz;
    const vz = ux;
    pushBox(metalAcc, x, y + 0.38, z, 0.30, 0.22, 0.44, ux, uz, vx, vz, '#2f353b');
    pushBox(matteAcc, x, y + 0.65, z - vz * 0.1, 0.32, 0.24, 0.32, ux, uz, vx, vz, '#557363');
    pushBox(metalAcc, x, y + 0.92, z + vz * 0.45, 0.28, 0.05, 0.05, ux, uz, vx, vz, '#1f2326');
  };

  // Helper: playful dog on the meadow
  const pushDog = (x: number, y: number, z: number, angle: number, coatHex: string) => {
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const vx = -uz;
    const vz = ux;
    pushBox(matteAcc, x, y + 0.32, z, 0.14, 0.14, 0.32, ux, uz, vx, vz, coatHex);
    pushBox(matteAcc, x + vx * 0.28, y + 0.46, z + vz * 0.28, 0.11, 0.12, 0.14, ux, uz, vx, vz, coatHex);
    pushBox(matteAcc, x - vx * 0.22, y + 0.14, z - vz * 0.22, 0.12, 0.14, 0.06, ux, uz, vx, vz, coatHex);
    pushBox(matteAcc, x + vx * 0.20, y + 0.14, z + vz * 0.20, 0.12, 0.14, 0.06, ux, uz, vx, vz, coatHex);
  };

  // A. 24 Picnic Blankets with Picnickers, Baskets, Umbrellas & Parked Strollers across Long Meadow
  const picnicSpots: ReadonlyArray<readonly [number, number]> = [
    [-73.9712, 40.6693], [-73.9718, 40.6689], [-73.9708, 40.6686], [-73.9722, 40.6683],
    [-73.9714, 40.6680], [-73.9726, 40.6677], [-73.9710, 40.6674], [-73.9731, 40.6672],
    [-73.9719, 40.6669], [-73.9736, 40.6666], [-73.9724, 40.6662], [-73.9742, 40.6659],
    [-73.9718, 40.6656], [-73.9732, 40.6653], [-73.9746, 40.6650], [-73.9726, 40.6646],
    [-73.9739, 40.6643], [-73.9752, 40.6641], [-73.9733, 40.6637], [-73.9745, 40.6633],
    [-73.9754, 40.6631], [-73.9738, 40.6628], [-73.9772, 40.6654], [-73.9779, 40.6657], // Bandshell lawn too!
  ];

  for (let i = 0; i < picnicSpots.length; i++) {
    const [lng, lat] = picnicSpots[i];
    const p = lngLatToLocal(lng, lat);
    const y = getTerrainY(lng, lat);
    const angle = rand() * Math.PI;
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const vx = -uz;
    const vz = ux;
    const bw = 1.45 + rand() * 0.75;
    const bd = 1.25 + rand() * 0.65;
    const col = BLANKET_COLORS[i % BLANKET_COLORS.length];

    // Picnic blanket + inner trim stripe
    pushBox(matteAcc, p.x, y + 0.05, p.z, bw, 0.04, bd, ux, uz, vx, vz, col);
    pushBox(matteAcc, p.x, y + 0.07, p.z, bw * 0.72, 0.03, bd * 0.72, ux, uz, vx, vz, '#f7f3eb');
    pushBox(matteAcc, p.x, y + 0.08, p.z, bw * 0.42, 0.025, bd * 0.42, ux, uz, vx, vz, col);

    // 2 to 4 picnickers around each blanket
    const peopleCount = 2 + (i % 3);
    for (let k = 0; k < peopleCount; k++) {
      const a = (k / peopleCount) * Math.PI * 2 + rand() * 0.6;
      const dist = 0.55 + rand() * 0.45;
      pushSeatedPerson(
        p.x + Math.cos(a) * dist,
        y + 0.07,
        p.z + Math.sin(a) * dist,
        a + Math.PI,
        k === peopleCount - 1 && i % 2 === 0,
      );
    }

    // Wicker picnic basket or cooler in center
    pushBox(matteAcc, p.x, y + 0.24, p.z, 0.28, 0.16, 0.20, ux, uz, vx, vz, i % 2 === 0 ? '#b8864b' : '#4a8ec2');

    // Sun umbrella on ~40% of blankets
    if (i % 5 === 0 || i % 5 === 2) {
      const umbX = p.x + ux * (bw * 0.55);
      const umbZ = p.z + uz * (bw * 0.55);
      pushCylinder(metalAcc, umbX, y, umbZ, 0.04, 0.04, 2.2, 5, '#c4c8cc', false);
      pushCylinder(
        matteAcc,
        umbX, y + 2.05, umbZ,
        1.45, 0.12, 0.48, 8,
        UMBRELLA_COLORS[i % UMBRELLA_COLORS.length],
        true,
      );
    }

    // Parked stroller beside ~half the blankets (very Brooklyn!)
    if (i % 2 === 0) {
      pushParkedStroller(p.x - ux * (bw + 0.6), y, p.z - uz * (bw + 0.6), angle + 0.7);
    }
  }

  // B. 3 Frisbee Pairs with Animated Arcing Frisbees
  const frisbeePairs: ReadonlyArray<{ a: readonly [number, number]; b: readonly [number, number]; col: string }> = [
    { a: [-73.9724, 40.6687], b: [-73.9715, 40.6682], col: '#ff5233' },
    { a: [-73.9735, 40.6660], b: [-73.9726, 40.6655], col: '#33d6ff' },
    { a: [-73.9748, 40.6638], b: [-73.9737, 40.6635], col: '#ffe033' },
  ];
  const frisbees: AnimatedFrisbee[] = [];
  const frisbeeGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.05, 10);

  for (let i = 0; i < frisbeePairs.length; i++) {
    const pair = frisbeePairs[i];
    const pa = lngLatToLocal(pair.a[0], pair.a[1]);
    const pb = lngLatToLocal(pair.b[0], pair.b[1]);
    const ya = getTerrainY(pair.a[0], pair.a[1]);
    const yb = getTerrainY(pair.b[0], pair.b[1]);
    const angAB = Math.atan2(pb.z - pa.z, pb.x - pa.x);
    pushStandingPerson(pa.x, ya, pa.z, angAB, '#e05844');
    pushStandingPerson(pb.x, yb, pb.z, angAB + Math.PI, '#3b82c4');

    const mat = new THREE.MeshLambertMaterial({ color: pair.col });
    const fMesh = new THREE.Mesh(frisbeeGeo, mat);
    fMesh.frustumCulled = false;
    lawnGroup.add(fMesh);
    frisbees.push({
      mesh: fMesh,
      ax: pa.x, ay: ya + 1.35, az: pa.z,
      bx: pb.x, by: yb + 1.35, bz: pb.z,
      speed: 0.42 + i * 0.07,
      phase: i * 2.1,
    });
  }

  // C. Lawn Yoga / Stretching Mats
  const yogaClusters: ReadonlyArray<readonly [number, number]> = [
    [-73.9713, 40.6671],
    [-73.9732, 40.6648],
  ];
  for (const [ylng, ylat] of yogaClusters) {
    const base = lngLatToLocal(ylng, ylat);
    const y = getTerrainY(ylng, ylat);
    for (let k = 0; k < 4; k++) {
      const mx = base.x + (k - 1.5) * 1.55;
      const mz = base.z + (k % 2) * 0.6;
      pushBox(matteAcc, mx, y + 0.04, mz, 0.38, 0.03, 0.92, 1, 0, 0, 1, k % 2 === 0 ? '#7c62b5' : '#4fa69d');
      pushSeatedPerson(mx, y + 0.06, mz, 0, false);
    }
  }

  // D. Dog-Play & Fetch Groups on the Meadow
  const dogSpots: ReadonlyArray<readonly [number, number]> = [
    [-73.9717, 40.6696],
    [-73.9729, 40.6670],
    [-73.9742, 40.6646],
    [-73.9751, 40.6628],
  ];
  const dogCoats = ['#c98f4b', '#4d3b2d', '#e6d8c3', '#8c5a36'];
  for (let i = 0; i < dogSpots.length; i++) {
    const [dlng, dlat] = dogSpots[i];
    const p = lngLatToLocal(dlng, dlat);
    const y = getTerrainY(dlng, dlat);
    pushStandingPerson(p.x, y, p.z, i * 1.3);
    pushDog(p.x + 2.2, y, p.z + 1.1, i * 1.3 + 2.4, dogCoats[i % dogCoats.length]);
    pushDog(p.x + 3.4, y, p.z - 0.8, i * 1.3 + 0.8, dogCoats[(i + 1) % dogCoats.length]);
  }

  // E. BBQ Grills & Picnic Tables near Picnic House / Meadow Edge with gentle rising smoke
  const bbqSpots: ReadonlyArray<readonly [number, number]> = [
    [-73.9715, 40.6660],
    [-73.9722, 40.6649],
    [-73.9748, 40.6656],
  ];
  const smokePuffs: BbqSmokePuff[] = [];
  const smokeGeo = new THREE.IcosahedronGeometry(0.42, 0);
  const smokeMat = new THREE.MeshLambertMaterial({
    color: '#e8eaed',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });

  for (let i = 0; i < bbqSpots.length; i++) {
    const [blng, blat] = bbqSpots[i];
    const p = lngLatToLocal(blng, blat);
    const y = getTerrainY(blng, blat);
    // Wooden picnic table + benches
    pushBox(matteAcc, p.x, y + 0.78, p.z, 1.25, 0.08, 0.55, 1, 0, 0, 1, '#9c6f44');
    pushBox(matteAcc, p.x, y + 0.44, p.z + 0.82, 1.25, 0.06, 0.22, 1, 0, 0, 1, '#8c6138');
    pushBox(matteAcc, p.x, y + 0.44, p.z - 0.82, 1.25, 0.06, 0.22, 1, 0, 0, 1, '#8c6138');
    // Charcoal pedestal grill
    pushCylinder(metalAcc, p.x + 2.2, y, p.z, 0.08, 0.08, 0.95, 6, '#363a40', false);
    pushBox(metalAcc, p.x + 2.2, y + 1.08, p.z, 0.42, 0.18, 0.34, 1, 0, 0, 1, '#26292e');
    pushStandingPerson(p.x + 3.0, y, p.z + 0.3, Math.PI, '#eae5db');

    for (let s = 0; s < 2; s++) {
      const puff = new THREE.Mesh(smokeGeo, smokeMat);
      puff.frustumCulled = false;
      lawnGroup.add(puff);
      smokePuffs.push({
        mesh: puff,
        baseX: p.x + 2.2,
        baseY: y + 1.35,
        baseZ: p.z,
        phase: i * 1.7 + s * 3.14,
      });
    }
  }

  // F. Classic Brooklyn Park Benches along the Long Meadow footpath
  for (let i = 0; i < MEADOW_WALK_LOOP.length; i++) {
    const a = MEADOW_WALK_LOOP[i];
    const b = MEADOW_WALK_LOOP[(i + 1) % MEADOW_WALK_LOOP.length];
    const mlng = (a[0] + b[0]) * 0.5;
    const mlat = (a[1] + b[1]) * 0.5;
    const pa = lngLatToLocal(a[0], a[1]);
    const pb = lngLatToLocal(b[0], b[1]);
    const pm = lngLatToLocal(mlng, mlat);
    const y = getTerrainY(mlng, mlat);
    const dx = pb.x - pa.x;
    const dz = pb.z - pa.z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const vx = -uz;
    const vz = ux;
    // Offset 2.6m off path edge
    const bx = pm.x + vx * 2.6;
    const bz = pm.z + vz * 2.6;
    pushBox(matteAcc, bx, y + 0.45, bz, 0.95, 0.07, 0.28, ux, uz, vx, vz, '#7a5738');
    pushBox(matteAcc, bx + vx * 0.22, y + 0.78, bz + vz * 0.22, 0.95, 0.26, 0.06, ux, uz, vx, vz, '#7a5738');
    pushBox(metalAcc, bx - ux * 0.72, y + 0.32, bz - uz * 0.72, 0.08, 0.32, 0.26, ux, uz, vx, vz, '#2b3a30');
    pushBox(metalAcc, bx + ux * 0.72, y + 0.32, bz + uz * 0.72, 0.08, 0.32, 0.26, ux, uz, vx, vz, '#2b3a30');
  }

  return { frisbees, smokePuffs };
}

// ---------------------------------------------------------------------------
// 7. INSTANCED PARK CROWD: 44 CYCLISTS + 68 WALKERS / JOGGERS / STROLLERS
//    (112 lively animated people in ONLY 4 DRAW CALLS!)
// ---------------------------------------------------------------------------

interface PathSpline {
  pts: Array<{ x: number; y: number; z: number }>;
  segLens: number[];
  cumLens: number[];
  totalLen: number;
}

function buildPathSpline(
  coords: ReadonlyArray<readonly [number, number]>,
  getTerrainY: (lng: number, lat: number) => number,
): PathSpline {
  const pts = coords.map(([lng, lat]) => {
    const p = lngLatToLocal(lng, lat);
    const y = getTerrainY(lng, lat);
    return { x: p.x, y, z: p.z };
  });
  const segLens: number[] = [];
  const cumLens: number[] = [0];
  let totalLen = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    segLens.push(d);
    totalLen += d;
    cumLens.push(totalLen);
  }
  return { pts, segLens, cumLens, totalLen };
}

function samplePathSpline(
  spline: PathSpline,
  dist: number,
  lateralOffset: number,
  outPos: THREE.Vector3,
): number {
  const d = ((dist % spline.totalLen) + spline.totalLen) % spline.totalLen;
  const { pts, segLens, cumLens } = spline;
  let idx = 0;
  // Binary search segment
  let lo = 0;
  let hi = pts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cumLens[mid] <= d) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const a = pts[idx];
  const b = pts[(idx + 1) % pts.length];
  const segL = segLens[idx] || 1;
  const t = (d - cumLens[idx]) / segL;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const invL = 1 / segL;
  // Right-hand perpendicular normal
  const rx = -dz * invL;
  const rz = dx * invL;
  outPos.set(
    a.x + dx * t + rx * lateralOffset,
    a.y + (b.y - a.y) * t,
    a.z + dz * t + rz * lateralOffset,
  );
  return Math.atan2(dx, dz); // heading so +Z faces forward
}

function buildCyclistGeometry(): THREE.BufferGeometry {
  const acc = makeAccum();
  // Bike wheels (front +Z, rear -Z)
  pushBox(acc, 0, 0.34, 0.62, 0.05, 0.34, 0.34, 1, 0, 0, 1, '#26292e');
  pushBox(acc, 0, 0.34, -0.62, 0.05, 0.34, 0.34, 1, 0, 0, 1, '#26292e');
  // Bike frame & handlebars
  pushBox(acc, 0, 0.62, 0.0, 0.06, 0.08, 0.68, 1, 0, 0, 1, '#d8dde3');
  pushBox(acc, 0, 0.94, 0.46, 0.32, 0.05, 0.06, 1, 0, 0, 1, '#2d3238');
  // Rider legs
  pushBox(acc, -0.14, 0.62, -0.08, 0.08, 0.32, 0.12, 1, 0, 0, 1, '#242a33');
  pushBox(acc, 0.14, 0.72, -0.02, 0.08, 0.32, 0.12, 1, 0, 0, 1, '#242a33');
  // Rider jersey torso (white base so instanceColor tints vibrantly!)
  pushBox(acc, 0, 1.24, 0.04, 0.22, 0.32, 0.22, 1, 0, 0, 1, '#ffffff');
  // Helmeted head
  pushBox(acc, 0, 1.66, 0.18, 0.15, 0.15, 0.18, 1, 0, 0, 1, '#f0f2f5');
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  return geo;
}

function buildWalkerGeometry(withStroller: boolean): THREE.BufferGeometry {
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
}

interface CrowdActor {
  splineIdx: number; // 0 = Park Drive, 1 = Meadow Walk, 2 = GAP Promenade
  dist: number;
  speed: number;
  dir: 1 | -1;
  lateral: number;
  phase: number;
}

// ---------------------------------------------------------------------------
// PUBLIC FACTORY
// ---------------------------------------------------------------------------

export function createGrandArmyProspect(
  getTerrainY: (lng: number, lat: number) => number,
): GrandArmyProspectHandle {
  const root = new THREE.Group();
  root.name = 'grand-army-prospect';

  // Shared materials (flat-shaded / vertex-colored Lambert for fast GPU throughput)
  const stoneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const metalMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.65,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.35,
  });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const waterMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.14,
    metalness: 0.22,
  });
  const crowdMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#0d1117',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

  const disposables: Array<{ dispose: () => void }> = [
    stoneMat, metalMat, glassMat, glowMat, waterMat, crowdMat, shadowMat,
  ];

  // --- SUB-ZONE 1: GRAND ARMY PLAZA (Arch, Bailey Fountain, Central Library, Greenmarket) ---
  const plazaGroup = new THREE.Group();
  plazaGroup.name = 'grand-army-plaza';
  const plazaStone = makeAccum();
  const plazaMetal = makeAccum();
  const plazaGlass = makeAccum();
  const plazaGlow = makeAccum();
  const plazaWater = makeAccum();

  buildSoldiersAndSailorsArch(plazaStone, plazaMetal, plazaGlow, getTerrainY);
  const { fountainCenter } = buildBaileyFountainAndColonnade(plazaStone, plazaMetal, plazaWater, getTerrainY);
  buildCentralLibrary(plazaStone, plazaMetal, plazaGlass, plazaGlow, getTerrainY);
  buildGreenmarket(plazaStone, plazaMetal, getTerrainY);

  if (customColliders.beginSource('grand-army-prospect')) {
    // 1. Soldiers' & Sailors' Arch flanking granite piers (central 10.2m vault remains open!)
    const ac = lngLatToLocal(ARCH_CENTER[0], ARCH_CENTER[1]);
    for (const side of [-1, 1] as const) {
      const pu = side * 8.35;
      customColliders.addObb(
        'grand-army-prospect',
        ac.x + ARCH_UX * pu,
        ac.z + ARCH_UZ * pu,
        3.65,
        4.15,
        ARCH_UX,
        ARCH_UZ,
        ARCH_VX,
        ARCH_VZ,
        "Soldiers' & Sailors' Arch pier",
      );
    }
    // 2. Bailey Fountain circular granite basin, Doric eagle columns & entrance pavilions
    const fc = lngLatToLocal(BAILEY_FOUNTAIN_CENTER[0], BAILEY_FOUNTAIN_CENTER[1]);
    customColliders.addCircle('grand-army-prospect', fc.x, fc.z, 12.6, 'Bailey Fountain');
    for (const [clng, clat] of [
      [-73.97015, 40.67252],
      [-73.96935, 40.67242],
    ] as const) {
      customColliders.addLngLatCircle('grand-army-prospect', clng, clat, 1.9, 'Grand Army column');
    }
    for (const [plng, plat] of [
      [-73.97055, 40.67238],
      [-73.96898, 40.67222],
    ] as const) {
      const pp = lngLatToLocal(plng, plat);
      customColliders.addObb('grand-army-prospect', pp.x, pp.z, 4.2, 1.4, ARCH_UX, ARCH_UZ, ARCH_VX, ARCH_VZ, 'Grand Army pavilion');
    }
    // 3. Greenmarket tent tables
    for (const t of [
      { lng: -73.97082, lat: 40.67212, angle: 0.35 },
      { lng: -73.97065, lat: 40.67188, angle: 0.38 },
      { lng: -73.97048, lat: 40.67164, angle: 0.42 },
      { lng: -73.97092, lat: 40.67142, angle: 0.45 },
      { lng: -73.97074, lat: 40.67118, angle: 0.48 },
      { lng: -73.97056, lat: 40.67096, angle: 0.50 },
    ]) {
      const tp = lngLatToLocal(t.lng, t.lat);
      const ux = Math.cos(t.angle);
      const uz = Math.sin(t.angle);
      const vx = -uz;
      const vz = ux;
      customColliders.addObb('grand-army-prospect', tp.x + vx * 0.55, tp.z + vz * 0.55, 1.45, 0.55, ux, uz, vx, vz, 'Greenmarket stand');
    }
    // 4. Endale Arch flanking sandstone abutments (5m central passage remains open!)
    const ea = lngLatToLocal(-73.97082, 40.67038);
    for (const side of [-1, 1] as const) {
      customColliders.addObb('grand-army-prospect', ea.x + 0.82 * side * 4.4, ea.z + 0.57 * side * 4.4, 1.9, 3.2, 0.82, 0.57, -0.57, 0.82, 'Endale Arch');
    }
    // 5. Prospect Park Picnic House main brick pavilion
    const ph = lngLatToLocal(-73.97125, 40.66565);
    customColliders.addObb('grand-army-prospect', ph.x, ph.z, 8.8, 4.8, 0.72, -0.69, 0.69, 0.72, 'Prospect Park Picnic House');
  }

  const addMerged = (parent: THREE.Group, acc: GeomAccum, mat: THREE.Material, name: string) => {
    const m = accumToMesh(acc, mat, name);
    if (m) {
      parent.add(m);
      disposables.push(m.geometry);
    }
  };
  addMerged(plazaGroup, plazaStone, stoneMat, 'gap-stone');
  addMerged(plazaGroup, plazaMetal, metalMat, 'gap-metal');
  addMerged(plazaGroup, plazaGlass, glassMat, 'gap-glass');
  addMerged(plazaGroup, plazaGlow, glowMat, 'gap-glow');
  addMerged(plazaGroup, plazaWater, waterMat, 'gap-water');

  // Bailey Fountain animated sparkling water jets (1 InstancedMesh, 32 droplets)
  const FOUNTAIN_DROPS = 32;
  const dropGeo = new THREE.OctahedronGeometry(0.16, 0);
  const dropMat = new THREE.MeshBasicMaterial({
    color: '#d8f4ff',
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const fountainDrops = new THREE.InstancedMesh(dropGeo, dropMat, FOUNTAIN_DROPS);
  fountainDrops.name = 'bailey-fountain-jets';
  fountainDrops.frustumCulled = false;
  plazaGroup.add(fountainDrops);
  disposables.push(dropGeo, dropMat);

  plazaGroup.updateMatrixWorld(true);
  const plazaBounds = new THREE.Box3().setFromObject(plazaGroup);
  plazaBounds.expandByScalar(14);
  root.add(plazaGroup);

  // --- SUB-ZONE 2: PROSPECT PARK LAWN (Endale Arch, Picnic House, Picnickers, Frisbee, Yoga, Dogs, BBQ) ---
  const lawnGroup = new THREE.Group();
  lawnGroup.name = 'prospect-park-lawn';
  const lawnStone = makeAccum();
  const lawnMetal = makeAccum();
  const lawnGlass = makeAccum();

  buildParkStructures(lawnStone, lawnMetal, lawnGlass, getTerrainY);
  const { frisbees, smokePuffs } = buildProspectParkLawnLife(lawnStone, lawnMetal, lawnGroup, getTerrainY);

  addMerged(lawnGroup, lawnStone, stoneMat, 'pp-lawn-matte');
  addMerged(lawnGroup, lawnMetal, metalMat, 'pp-lawn-metal');
  addMerged(lawnGroup, lawnGlass, glassMat, 'pp-lawn-glass');
  if (frisbees.length > 0) {
    disposables.push(frisbees[0].mesh.geometry);
    for (const f of frisbees) disposables.push(f.mesh.material as THREE.Material);
  }
  if (smokePuffs.length > 0) {
    disposables.push(smokePuffs[0].mesh.geometry, smokePuffs[0].mesh.material as THREE.Material);
  }

  lawnGroup.updateMatrixWorld(true);
  const lawnBounds = new THREE.Box3().setFromObject(lawnGroup);
  lawnBounds.expandByScalar(18);
  root.add(lawnGroup);

  // --- SUB-ZONE 3: PROSPECT PARK INSTANCED CYCLISTS & WALKERS ---
  const crowdGroup = new THREE.Group();
  crowdGroup.name = 'prospect-park-crowd';

  const splines: PathSpline[] = [
    buildPathSpline(PARK_DRIVE_LOOP, getTerrainY),
    buildPathSpline(MEADOW_WALK_LOOP, getTerrainY),
    buildPathSpline(GAP_PROMENADE_LOOP, getTerrainY),
  ];

  const CYCLIST_COUNT = 44;
  const WALKER_COUNT = 52;
  const STROLLER_WALKER_COUNT = 16;
  const TOTAL_SHADOWS = CYCLIST_COUNT + WALKER_COUNT + STROLLER_WALKER_COUNT;

  const cyclistGeo = buildCyclistGeometry();
  const walkerGeo = buildWalkerGeometry(false);
  const strollerWalkerGeo = buildWalkerGeometry(true);
  const shadowGeo = new THREE.CircleGeometry(0.55, 8);
  shadowGeo.rotateX(-Math.PI / 2);
  disposables.push(cyclistGeo, walkerGeo, strollerWalkerGeo, shadowGeo);

  const cyclistInst = new THREE.InstancedMesh(cyclistGeo, crowdMat, CYCLIST_COUNT);
  const walkerInst = new THREE.InstancedMesh(walkerGeo, crowdMat, WALKER_COUNT);
  const strollerInst = new THREE.InstancedMesh(strollerWalkerGeo, crowdMat, STROLLER_WALKER_COUNT);
  const shadowInst = new THREE.InstancedMesh(shadowGeo, shadowMat, TOTAL_SHADOWS);

  cyclistInst.frustumCulled = false;
  walkerInst.frustumCulled = false;
  strollerInst.frustumCulled = false;
  shadowInst.frustumCulled = false;

  crowdGroup.add(cyclistInst, walkerInst, strollerInst, shadowInst);

  const JERSEY_PALETTE = [
    '#e8453c', '#2d82d6', '#f2bd38', '#38a86b', '#e86ca8',
    '#f27d38', '#8c5ad6', '#2bb5ad', '#f0f2f5', '#2c3540',
  ];

  const cyclists: CrowdActor[] = [];
  const walkers: CrowdActor[] = [];
  const strollerWalkers: CrowdActor[] = [];

  // 44 cyclists riding counter-clockwise on the Prospect Park Drive Loop (2 lanes: fast peloton & casual)
  for (let i = 0; i < CYCLIST_COUNT; i++) {
    const fast = i % 3 !== 0;
    cyclists.push({
      splineIdx: 0,
      dist: (i / CYCLIST_COUNT) * splines[0].totalLen,
      speed: fast ? 8.2 + (i % 5) * 0.75 : 5.4 + (i % 4) * 0.55,
      dir: 1,
      lateral: fast ? -2.2 + (i % 3) * 0.65 : 0.6 + (i % 2) * 0.8,
      phase: i * 1.13,
    });
    _tmpColor.set(JERSEY_PALETTE[i % JERSEY_PALETTE.length]);
    cyclistInst.setColorAt(i, _tmpColor);
  }
  if (cyclistInst.instanceColor) cyclistInst.instanceColor.needsUpdate = true;

  // 52 walkers & joggers distributed across Park Drive pedestrian lane, Long Meadow paths, & GAP oval
  for (let i = 0; i < WALKER_COUNT; i++) {
    const splineIdx = i < 24 ? 0 : i < 42 ? 1 : 2;
    const isJogger = i % 3 === 0;
    const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
    walkers.push({
      splineIdx,
      dist: ((i * 73.7) % splines[splineIdx].totalLen),
      speed: isJogger ? 3.4 + (i % 4) * 0.3 : 1.35 + (i % 4) * 0.16,
      dir,
      lateral: splineIdx === 0 ? (dir > 0 ? 4.4 : 5.6) : (dir > 0 ? 1.1 : -1.1),
      phase: i * 0.91,
    });
    _tmpColor.set(JERSEY_PALETTE[(i + 3) % JERSEY_PALETTE.length]);
    walkerInst.setColorAt(i, _tmpColor);
  }
  if (walkerInst.instanceColor) walkerInst.instanceColor.needsUpdate = true;

  // 16 stroller-pushing parents strolling along Long Meadow, Park Drive, & Grand Army Plaza
  for (let i = 0; i < STROLLER_WALKER_COUNT; i++) {
    const splineIdx = i < 6 ? 0 : i < 12 ? 1 : 2;
    const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
    strollerWalkers.push({
      splineIdx,
      dist: ((i * 97.3) % splines[splineIdx].totalLen),
      speed: 1.45 + (i % 3) * 0.15,
      dir,
      lateral: splineIdx === 0 ? 4.9 : (dir > 0 ? 0.8 : -0.8),
      phase: i * 1.47,
    });
    _tmpColor.set(JERSEY_PALETTE[(i + 6) % JERSEY_PALETTE.length]);
    strollerInst.setColorAt(i, _tmpColor);
  }
  if (strollerInst.instanceColor) strollerInst.instanceColor.needsUpdate = true;

  // Compute tight bounding box for the crowd sub-zone from all spline points
  const crowdBounds = new THREE.Box3();
  for (const sp of splines) {
    for (const pt of sp.pts) {
      crowdBounds.expandByPoint(new THREE.Vector3(pt.x, pt.y, pt.z));
    }
  }
  crowdBounds.min.addScalar(-14);
  crowdBounds.max.addScalar(14);
  crowdBounds.max.y += 6;
  root.add(crowdGroup);

  const subZones: GrandArmySubZone[] = [
    { object: plazaGroup, bounds: plazaBounds, kind: 'plaza' },
    { object: lawnGroup, bounds: lawnBounds, kind: 'lawn' },
    { object: crowdGroup, bounds: crowdBounds, kind: 'crowd' },
  ];

  // Zero-allocation scratch objects for animate()
  const _dummy = new THREE.Object3D();
  const _pos = new THREE.Vector3();
  let initializedCrowd = false;

  const updateCrowd = (dt: number, time: number, stepOnly: boolean) => {
    let shadowIdx = 0;

    // 1. Cyclists
    for (let i = 0; i < cyclists.length; i++) {
      const a = cyclists[i];
      a.dist += a.speed * a.dir * dt;
      if (stepOnly) continue;
      const heading = samplePathSpline(splines[a.splineIdx], a.dist, a.lateral, _pos);
      const bob = Math.sin(time * 9.5 + a.phase) * 0.04;
      _dummy.position.set(_pos.x, _pos.y + bob, _pos.z);
      _dummy.rotation.set(0, a.dir > 0 ? heading : heading + Math.PI, Math.sin(time * 3.0 + a.phase) * 0.06);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      cyclistInst.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(_pos.x, _pos.y + 0.06, _pos.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1.15, 1, 1.55);
      _dummy.updateMatrix();
      shadowInst.setMatrixAt(shadowIdx++, _dummy.matrix);
    }

    // 2. Walkers & Joggers
    for (let i = 0; i < walkers.length; i++) {
      const a = walkers[i];
      a.dist += a.speed * a.dir * dt;
      if (stepOnly) continue;
      const heading = samplePathSpline(splines[a.splineIdx], a.dist, a.lateral, _pos);
      const freq = a.speed > 2.5 ? 11.0 : 6.2;
      const bob = Math.abs(Math.sin(time * freq + a.phase)) * (a.speed > 2.5 ? 0.11 : 0.05);
      _dummy.position.set(_pos.x, _pos.y + bob, _pos.z);
      _dummy.rotation.set(0, a.dir > 0 ? heading : heading + Math.PI, Math.sin(time * freq + a.phase) * 0.05);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      walkerInst.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(_pos.x, _pos.y + 0.06, _pos.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(0.85, 1, 0.85);
      _dummy.updateMatrix();
      shadowInst.setMatrixAt(shadowIdx++, _dummy.matrix);
    }

    // 3. Stroller Walkers
    for (let i = 0; i < strollerWalkers.length; i++) {
      const a = strollerWalkers[i];
      a.dist += a.speed * a.dir * dt;
      if (stepOnly) continue;
      const heading = samplePathSpline(splines[a.splineIdx], a.dist, a.lateral, _pos);
      const bob = Math.abs(Math.sin(time * 5.6 + a.phase)) * 0.04;
      _dummy.position.set(_pos.x, _pos.y + bob, _pos.z);
      _dummy.rotation.set(0, a.dir > 0 ? heading : heading + Math.PI, 0);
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
      cyclistInst.instanceMatrix.needsUpdate = true;
      walkerInst.instanceMatrix.needsUpdate = true;
      strollerInst.instanceMatrix.needsUpdate = true;
      shadowInst.instanceMatrix.needsUpdate = true;
    }
  };

  // Seed initial transforms once so first visible frame has no zero-scale artifacts
  updateCrowd(0, 0, false);
  initializedCrowd = true;

  const animate = (
    dt: number,
    time: number,
    playerX: number,
    playerZ: number,
    cameraMode: string,
  ): void => {
    const safeDt = Math.min(dt, 0.08);

    // 1. Bailey Fountain parabolic water jets (only when plaza is visible & within 450m)
    if (plazaGroup.visible) {
      const fdx = fountainCenter.x - playerX;
      const fdz = fountainCenter.z - playerZ;
      if (fdx * fdx + fdz * fdz < 450 * 450) {
        for (let i = 0; i < FOUNTAIN_DROPS; i++) {
          const ring = i < 16 ? 0 : 1;
          const angle = ((i % 16) / 16) * Math.PI * 2 + ring * 0.2;
          const cycle = ((time * (ring === 0 ? 1.15 : 0.95) + i * 0.27) % 1.0);
          const rStart = ring === 0 ? 1.1 : 3.2;
          const rSpan = ring === 0 ? 4.8 : 5.4;
          const rad = rStart + cycle * rSpan;
          const arcY = (ring === 0 ? 4.6 : 2.9) * 4 * cycle * (1 - cycle);
          const sc = 0.65 + Math.sin(cycle * Math.PI) * 0.65;
          _dummy.position.set(
            fountainCenter.x + Math.cos(angle) * rad,
            fountainCenter.y + 1.2 + arcY,
            fountainCenter.z + Math.sin(angle) * rad,
          );
          _dummy.rotation.set(time * 2 + i, angle, 0);
          _dummy.scale.set(sc, sc * 1.4, sc);
          _dummy.updateMatrix();
          fountainDrops.setMatrixAt(i, _dummy.matrix);
        }
        fountainDrops.instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Lawn frisbees & BBQ smoke (only when lawn sub-zone is visible & not overhead)
    if (lawnGroup.visible && cameraMode !== 'overhead') {
      for (let i = 0; i < frisbees.length; i++) {
        const f = frisbees[i];
        const raw = (time * f.speed + f.phase) % 2.0;
        const u = raw <= 1.0 ? raw : 2.0 - raw;
        const arc = Math.sin(u * Math.PI) * 2.4;
        f.mesh.position.set(
          f.ax + (f.bx - f.ax) * u,
          f.ay + (f.by - f.ay) * u + arc,
          f.az + (f.bz - f.az) * u,
        );
        f.mesh.rotation.y = time * 14.0;
      }

      for (let i = 0; i < smokePuffs.length; i++) {
        const s = smokePuffs[i];
        const u = (time * 0.28 + s.phase) % 1.0;
        s.mesh.position.set(
          s.baseX + Math.sin(time * 1.1 + s.phase) * 0.45 * u,
          s.baseY + u * 3.4,
          s.baseZ + Math.cos(time * 0.9 + s.phase) * 0.35 * u,
        );
        const sc = 0.45 + u * 1.45;
        s.mesh.scale.set(sc, sc * 0.85, sc);
      }
    }

    // 3. Instanced Park Cyclists & Walkers (skip matrix uploads when culled or overhead)
    if (crowdGroup.visible && cameraMode !== 'overhead') {
      updateCrowd(safeDt, time, false);
    } else if (initializedCrowd) {
      // Advance distances cheaply without touching GPU matrices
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
