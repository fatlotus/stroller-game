import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

export interface BrooklynWaterfrontHandle {
  group: THREE.Group;
  animate: (dt: number, time: number) => void;
  reground?: (getTerrainY: (lng: number, lat: number) => number) => void;
}

export interface WaterfrontPierZone {
  id: string;
  label: string;
  deckY: number;
  polygon: ReadonlyArray<readonly [number, number]>;
}

/**
 * Open-air canopies that should never be treated as solid wall collisions.
 */
export const NON_SOLID_CANOPY_BINS: ReadonlySet<string> = new Set([
  '3423335', // Pier 2 open-air sky-blue steel shed canopy
]);

/**
 * All 16 NYC DoITT BINs replaced by bespoke photo-accurate architectural models.
 * Solid collision footprints remain active in BuildingStore (except NON_SOLID_CANOPY_BINS).
 */
export const BESPOKE_WATERFRONT_BINS: ReadonlySet<string> = new Set([
  '3413769', // Jane's Carousel Pavilion
  '3000019', // Empire Stores
  '3378511', // St. Ann's Warehouse / 1860 Tobacco Warehouse
  '3346104', // 1 Main Street Clocktower Building
  '3398446', // 1 Hotel Brooklyn Bridge & Pierhouse North
  '3398447', // Pierhouse South
  '3429561', // Pier 1 Entrance Pavilion (2025)
  '3423335', // Pier 2 Sky-Blue Steel Shed Canopy
  '3423338', // Pier 5 Boathouse
  '3393008', // One Brooklyn Bridge Park (360 Furman St)
  '3426346', // Quay Tower (50 Bridge Park Dr)
  '3424597', // The Landing
  '3397706', // Fornino Pizza Pavilion (Pier 6)
  '3335852', // The River Café / Fulton Ferry Barge
  '3335854', // River Café Annex
  '3335858', // Historic Fireboat House / Ice Cream Factory
]);

/**
 * Exact pier deck polygons (WGS84 [lng, lat]) shared by 3D rendering,
 * ElevationField walkability, and HUD sub-zone detection.
 */
export const WATERFRONT_PIER_ZONES: readonly WaterfrontPierZone[] = [
  {
    id: 'fulton-ferry',
    label: 'Fulton Ferry',
    deckY: 1.75,
    polygon: [
      [-73.99515, 40.70312],
      [-73.99498, 40.70300],
      [-73.99455, 40.70338],
      [-73.99415, 40.70348],
      [-73.99458, 40.70408],
      [-73.99482, 40.70422],
      [-73.99514, 40.70392],
      [-73.99502, 40.70360],
    ],
  },
  {
    id: 'janes-carousel-pier',
    label: 'Empire-Fulton Ferry',
    deckY: 1.75,
    polygon: [
      [-73.99362, 40.70454],
      [-73.99296, 40.70392],
      [-73.99186, 40.70409],
      [-73.99212, 40.70468],
      [-73.99341, 40.70465],
    ],
  },
  {
    id: 'pebble-beach',
    label: 'Pebble Beach',
    deckY: 1.65,
    polygon: [
      [-73.99184, 40.70415],
      [-73.99082, 40.70396],
      [-73.98858, 40.70390],
      [-73.98846, 40.70456],
      [-73.98962, 40.70487],
      [-73.99024, 40.70492],
      [-73.99080, 40.70431],
    ],
  },
  {
    id: 'pier-1',
    label: 'Pier 1',
    deckY: 1.65,
    polygon: [
      [-73.99724, 40.70016],
      [-73.99863, 40.70099],
      [-73.99624, 40.70336],
      [-73.99515, 40.70299],
      [-73.99595, 40.70200],
      [-73.99642, 40.70075],
    ],
  },
  {
    id: 'pier-2',
    label: 'Pier 2',
    deckY: 1.65,
    polygon: [
      [-73.99797, 40.69875],
      [-74.00002, 40.69950],
      [-73.99951, 40.70031],
      [-73.99748, 40.69965],
    ],
  },
  {
    id: 'pier-3',
    label: 'Pier 3',
    deckY: 1.65,
    polygon: [
      [-73.99873, 40.69712],
      [-74.00095, 40.69789],
      [-74.00050, 40.69875],
      [-73.99839, 40.69806],
    ],
  },
  {
    id: 'pier-4',
    label: 'Pier 4 Beach',
    deckY: 1.45,
    polygon: [
      [-73.99960, 40.69570],
      [-73.99998, 40.69600],
      [-73.99935, 40.69682],
      [-73.99888, 40.69680],
    ],
  },
  {
    id: 'pier-5',
    label: 'Pier 5',
    deckY: 1.65,
    polygon: [
      [-74.00097, 40.69407],
      [-74.00296, 40.69476],
      [-74.00244, 40.69567],
      [-74.00028, 40.69497],
    ],
  },
  {
    id: 'pier-6',
    label: 'Pier 6',
    deckY: 1.65,
    polygon: [
      [-74.00177, 40.69241],
      [-74.00394, 40.69320],
      [-74.00348, 40.69402],
      [-74.00133, 40.69332],
    ],
  },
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
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getWaterfrontSubZone(
  lng: number,
  lat: number,
): { label: string; onPier: boolean } | null {
  for (let i = 0; i < WATERFRONT_PIER_ZONES.length; i++) {
    const zone = WATERFRONT_PIER_ZONES[i];
    if (pointInLngLatPoly(lng, lat, zone.polygon)) {
      return { label: zone.label, onPier: zone.id.startsWith('pier-') };
    }
  }
  if (lng >= -73.9946 && lng <= -73.9835 && lat >= 40.7014 && lat <= 40.7056) {
    return { label: 'DUMBO', onPier: false };
  }
  if (lng >= -74.0045 && lng <= -73.9946 && lat >= 40.6915 && lat <= 40.7042) {
    return { label: 'Brooklyn Bridge Park', onPier: false };
  }
  return null;
}

// ============================================================================
// Geometry Accumulator & Local-Frame Helpers
// Note: lngLatToLocal maps +x = East, +z = South (-z = North), +y = Up.
// ============================================================================

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
  idx: number[];
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface LocalFrame {
  cx: number;
  cz: number;
  ux: number; // +u unit vector in world XZ
  uz: number;
  vx: number; // +v unit vector in world XZ (perpendicular to u)
  vz: number;
  pt: (u: number, y: number, v: number) => Vec3;
}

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
  return mesh;
}

function pushTri(
  acc: GeomAccum,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  // Enforce outward CCW winding relative to (nx, ny, nz)
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const crossX = uy * vz - uz * vy;
  const crossY = uz * vx - ux * vz;
  const crossZ = ux * vy - uy * vx;
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b);
  if (crossX * nx + crossY * ny + crossZ * nz < 0) {
    acc.idx.push(base, base + 2, base + 1);
  } else {
    acc.idx.push(base, base + 1, base + 2);
  }
}

function pushQuad(
  acc: GeomAccum,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const crossX = uy * vz - uz * vy;
  const crossY = uz * vx - ux * vz;
  const crossZ = ux * vy - uy * vx;
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b, r, g, b);
  if (crossX * nx + crossY * ny + crossZ * nz < 0) {
    acc.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  } else {
    acc.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function pushHex(
  acc: GeomAccum,
  v: Vec3[],
  hex: string,
  shadeTop = 1.06,
  shadeSide = 0.94,
  shadeBot = 0.72,
): void {
  const cx = (v[0].x + v[1].x + v[2].x + v[3].x + v[4].x + v[5].x + v[6].x + v[7].x) / 8;
  const cy = (v[0].y + v[1].y + v[2].y + v[3].y + v[4].y + v[5].y + v[6].y + v[7].y) / 8;
  const cz = (v[0].z + v[1].z + v[2].z + v[3].z + v[4].z + v[5].z + v[6].z + v[7].z) / 8;

  const faces: Array<[number, number, number, number, number]> = [
    [4, 7, 6, 5, shadeTop],
    [0, 1, 2, 3, shadeBot],
    [0, 4, 5, 1, shadeSide * 0.96],
    [1, 5, 6, 2, shadeSide * 1.04],
    [2, 6, 7, 3, shadeSide * 0.98],
    [3, 7, 4, 0, shadeSide * 0.88],
  ];

  for (const [i0, i1, i2, i3, shade] of faces) {
    const a = v[i0];
    const b = v[i1];
    const c = v[i2];
    const d = v[i3];
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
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
    if (nx * fcx + ny * fcy + nz * fcz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const [r, g, bl] = hexRgb(hex, shade);
    pushQuad(acc, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z, nx, ny, nz, r, g, bl);
  }
}

/**
 * Create a horizontal building frame centered at (lng, lat).
 * `degCCW` matches DoITT east-of-north / math CCW degrees (0 = East, 90 = North).
 * In local XZ (+x = East, +z = South): u axis points toward (cos(rad), -sin(rad)).
 */
function makeFrame(lng: number, lat: number, degCCW: number): LocalFrame {
  const c = lngLatToLocal(lng, lat);
  const rad = (degCCW * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uz = -Math.sin(rad);
  // Perpendicular v axis (+90 deg clockwise in map plane: South when u = East, West when u = South, East when u = North)
  const vx = -uz;
  const vz = ux;
  return {
    cx: c.x,
    cz: c.z,
    ux,
    uz,
    vx,
    vz,
    pt: (u, y, v) => ({
      x: c.x + ux * u + vx * v,
      y,
      z: c.z + uz * u + vz * v,
    }),
  };
}

function pushOrientedBox(
  acc: GeomAccum,
  f: LocalFrame,
  u0: number, u1: number,
  y0: number, y1: number,
  v0: number, v1: number,
  hex: string,
  shade = 1.0,
): void {
  const v: Vec3[] = [
    f.pt(u0, y0, v0),
    f.pt(u1, y0, v0),
    f.pt(u1, y0, v1),
    f.pt(u0, y0, v1),
    f.pt(u0, y1, v0),
    f.pt(u1, y1, v0),
    f.pt(u1, y1, v1),
    f.pt(u0, y1, v1),
  ];
  pushHex(acc, v, hex, shade * 1.06, shade * 0.94, shade * 0.72);
}

function pushWorldBox(
  acc: GeomAccum,
  cx: number, cy: number, cz: number,
  sx: number, sy: number, sz: number,
  hex: string,
  shade = 1.0,
): void {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  pushHex(
    acc,
    [
      { x: cx - hx, y: cy - hy, z: cz - hz },
      { x: cx + hx, y: cy - hy, z: cz - hz },
      { x: cx + hx, y: cy - hy, z: cz + hz },
      { x: cx - hx, y: cy - hy, z: cz + hz },
      { x: cx - hx, y: cy + hy, z: cz - hz },
      { x: cx + hx, y: cy + hy, z: cz - hz },
      { x: cx + hx, y: cy + hy, z: cz + hz },
      { x: cx - hx, y: cy + hy, z: cz + hz },
    ],
    hex,
    shade * 1.06,
    shade * 0.94,
    shade * 0.72,
  );
}

function pushBeam(
  acc: GeomAccum,
  p0: Vec3,
  p1: Vec3,
  width: number,
  height: number,
  hex: string,
  shade = 1.0,
): void {
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const fx = dx / len, fy = dy / len, fz = dz / len;
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(fy) > 0.94) { ux = 0; uy = 0; uz = 1; }
  let rx = fy * uz - fz * uy;
  let ry = fz * ux - fx * uz;
  let rz = fx * uy - fy * ux;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen; ry /= rLen; rz /= rLen;
  const ox = ry * fz - rz * fy;
  const oy = rz * fx - rx * fz;
  const oz = rx * fy - ry * fx;
  const hw = width * 0.5, hh = height * 0.5;
  pushHex(
    acc,
    [
      { x: p0.x - rx * hw - ox * hh, y: p0.y - ry * hw - oy * hh, z: p0.z - rz * hw - oz * hh },
      { x: p0.x + rx * hw - ox * hh, y: p0.y + ry * hw - oy * hh, z: p0.z + rz * hw - oz * hh },
      { x: p1.x + rx * hw - ox * hh, y: p1.y + ry * hw - oy * hh, z: p1.z + rz * hw - oz * hh },
      { x: p1.x - rx * hw - ox * hh, y: p1.y - ry * hw - oy * hh, z: p1.z - rz * hw - oz * hh },
      { x: p0.x - rx * hw + ox * hh, y: p0.y - ry * hw + oy * hh, z: p0.z - rz * hw + oz * hh },
      { x: p0.x + rx * hw + ox * hh, y: p0.y + ry * hw + oy * hh, z: p0.z + rz * hw + oz * hh },
      { x: p1.x + rx * hw + ox * hh, y: p1.y + ry * hw + oy * hh, z: p1.z + rz * hw + oz * hh },
      { x: p1.x - rx * hw + ox * hh, y: p1.y - ry * hw + oy * hh, z: p1.z - rz * hw + oz * hh },
    ],
    hex,
    shade * 1.05,
    shade * 0.94,
    shade * 0.78,
  );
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
  shade = 1.0,
  capTop = true,
): void {
  const [cr, cg, cb] = hexRgb(hex, shade);
  const [tr, tg, tb] = hexRgb(hex, shade * 1.08);
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const mx = Math.cos((a0 + a1) * 0.5);
    const mz = Math.sin((a0 + a1) * 0.5);
    pushQuad(
      acc,
      cx + c0 * rBot, yBot, cz + s0 * rBot,
      cx + c1 * rBot, yBot, cz + s1 * rBot,
      cx + c1 * rTop, yTop, cz + s1 * rTop,
      cx + c0 * rTop, yTop, cz + s0 * rTop,
      mx, 0, mz,
      cr, cg, cb,
    );
    if (capTop) {
      pushTri(
        acc,
        cx, yTop, cz,
        cx + c0 * rTop, yTop, cz + s0 * rTop,
        cx + c1 * rTop, yTop, cz + s1 * rTop,
        0, 1, 0,
        tr, tg, tb,
      );
    }
  }
}

function pushDiscOnFrameFace(
  acc: GeomAccum,
  f: LocalFrame,
  uCenter: number,
  yCenter: number,
  vCenter: number,
  axis: 'u+' | 'u-' | 'v+' | 'v-',
  radius: number,
  sides: number,
  hex: string,
): void {
  const [r, g, b] = hexRgb(hex, 1.0);
  const nx = axis === 'u+' ? f.ux : axis === 'u-' ? -f.ux : axis === 'v+' ? f.vx : -f.vx;
  const nz = axis === 'u+' ? f.uz : axis === 'u-' ? -f.uz : axis === 'v+' ? f.vz : -f.vz;
  const center = f.pt(uCenter, yCenter, vCenter);
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    let p0: Vec3;
    let p1: Vec3;
    if (axis === 'u+' || axis === 'u-') {
      p0 = f.pt(uCenter, yCenter + Math.sin(a0) * radius, vCenter + Math.cos(a0) * radius);
      p1 = f.pt(uCenter, yCenter + Math.sin(a1) * radius, vCenter + Math.cos(a1) * radius);
    } else {
      p0 = f.pt(uCenter + Math.cos(a0) * radius, yCenter + Math.sin(a0) * radius, vCenter);
      p1 = f.pt(uCenter + Math.cos(a1) * radius, yCenter + Math.sin(a1) * radius, vCenter);
    }
    pushTri(acc, center.x, center.y, center.z, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, nx, 0, nz, r, g, b);
  }
}

/**
 * Extrude a closed WGS84 polygon into a solid pier slab (top surface + concrete apron + dark skirt down to yBot)
 * with marine timber pilings along its outer edges.
 */
function pushPierSlab(
  matteAcc: GeomAccum,
  pilingAcc: GeomAccum,
  polygon: ReadonlyArray<readonly [number, number]>,
  yBot: number,
  yTop: number,
  topHex: string,
  edgeHex = '#aba397',
  pilingSpacing = 12,
): void {
  const pts = polygon.map(([lng, lat]) => lngLatToLocal(lng, lat));
  if (pts.length < 3) return;

  // Ensure CCW signed area in (x, z)
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.z - b.x * a.z;
  }
  const poly = area < 0 ? pts.slice().reverse() : pts;

  const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
  const [tr, tg, tb] = hexRgb(topHex, 1.03);
  try {
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [ia, ib, ic] of tris) {
      const a = poly[ia];
      const b = poly[ib];
      const c = poly[ic];
      pushTri(matteAcc, a.x, yTop, a.z, b.x, yTop, b.z, c.x, yTop, c.z, 0, 1, 0, tr, tg, tb);
    }
  } catch {
    // Skip degenerate polygon
  }

  const [er, eg, eb] = hexRgb(edgeHex, 0.92);
  const [wr, wg, wb] = hexRgb('#5d5852', 0.85);
  const waterlineY = 0.25;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const nx = dz / len;
    const nz = -dx / len;

    // Upper concrete fascia apron (waterline to deck top)
    pushQuad(
      matteAcc,
      a.x, waterlineY, a.z,
      b.x, waterlineY, b.z,
      b.x, yTop, b.z,
      a.x, yTop, a.z,
      nx, 0, nz,
      er, eg, eb,
    );
    // Lower dark bulkhead skirt below waterline
    pushQuad(
      matteAcc,
      a.x, yBot, a.z,
      b.x, yBot, b.z,
      b.x, waterlineY, b.z,
      a.x, waterlineY, a.z,
      nx, 0, nz,
      wr, wg, wb,
    );

    // Marine timber pilings studded just outside pier edge
    const steps = Math.max(1, Math.floor(len / pilingSpacing));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = a.x + dx * t + nx * 0.45;
      const pz = a.z + dz * t + nz * 0.45;
      pushCylinder(pilingAcc, px, yBot, pz, 0.26, 0.24, yTop + 0.12, 6, '#3d3630', 1.0, true);
    }
  }
}

/**
 * Push a thin polygon overlay (lawn, sand, meadow) sitting slightly above yDeck.
 */
function pushPolyOverlay(
  acc: GeomAccum,
  polygon: ReadonlyArray<readonly [number, number]>,
  y: number,
  hex: string,
  shade = 1.0,
): void {
  const pts = polygon.map(([lng, lat]) => lngLatToLocal(lng, lat));
  if (pts.length < 3) return;
  const contour = pts.map((p) => new THREE.Vector2(p.x, p.z));
  const [r, g, b] = hexRgb(hex, shade);
  try {
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [ia, ib, ic] of tris) {
      const a = pts[ia];
      const b2 = pts[ib];
      const c = pts[ic];
      pushTri(acc, a.x, y, a.z, b2.x, y, b2.z, c.x, y, c.z, 0, 1, 0, r, g, b);
    }
  } catch {
    // Skip degenerate overlay
  }
}

function pushPerimeterRailings(
  steelAcc: GeomAccum,
  polygon: ReadonlyArray<readonly [number, number]>,
  yDeck: number,
  railH: number,
  hex: string,
  postSpacing = 5.5,
  skipIndices?: ReadonlySet<number>,
): void {
  for (let i = 0; i < polygon.length; i++) {
    if (skipIndices?.has(i)) continue;
    const a = lngLatToLocal(polygon[i][0], polygon[i][1]);
    const b = lngLatToLocal(polygon[(i + 1) % polygon.length][0], polygon[(i + 1) % polygon.length][1]);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1.5) continue;
    pushBeam(steelAcc, { x: a.x, y: yDeck + railH, z: a.z }, { x: b.x, y: yDeck + railH, z: b.z }, 0.14, 0.12, hex);
    pushBeam(steelAcc, { x: a.x, y: yDeck + railH * 0.52, z: a.z }, { x: b.x, y: yDeck + railH * 0.52, z: b.z }, 0.08, 0.08, hex);
    const nPosts = Math.max(1, Math.floor(len / postSpacing));
    for (let s = 0; s <= nPosts; s++) {
      const t = s / nPosts;
      const px = a.x + (b.x - a.x) * t;
      const pz = a.z + (b.z - a.z) * t;
      pushWorldBox(steelAcc, px, yDeck + railH * 0.5, pz, 0.14, railH, 0.14, hex);
    }
  }
}

function pushParkLamp(steelAcc: GeomAccum, lampAcc: GeomAccum, lng: number, lat: number, yBase: number): void {
  const p = lngLatToLocal(lng, lat);
  pushCylinder(steelAcc, p.x, yBase, p.z, 0.12, 0.08, yBase + 4.4, 6, '#2a3338', 1.0, false);
  pushWorldBox(lampAcc, p.x, yBase + 4.55, p.z, 0.48, 0.34, 0.48, '#fff0c4', 1.05);
}

interface SectionAccum {
  matte: GeomAccum;
  steel: GeomAccum;
  glass: GeomAccum;
  lamp: GeomAccum;
  piling: GeomAccum;
}

function makeSectionAccum(): SectionAccum {
  return {
    matte: makeAccum(),
    steel: makeAccum(),
    glass: makeAccum(),
    lamp: makeAccum(),
    piling: makeAccum(),
  };
}

interface WaterfrontMaterials {
  matte: THREE.MeshLambertMaterial;
  steel: THREE.MeshLambertMaterial;
  glass: THREE.MeshLambertMaterial;
  clearGlass: THREE.MeshLambertMaterial;
  lamp: THREE.MeshBasicMaterial;
  piling: THREE.MeshLambertMaterial;
  dispose: () => void;
}

function createMaterials(): WaterfrontMaterials {
  const matte = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.FrontSide });
  const steel = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.FrontSide });
  const glass = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const clearGlass = new THREE.MeshLambertMaterial({
    color: '#d8edf5',
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lamp = new THREE.MeshBasicMaterial({ vertexColors: true });
  const piling = new THREE.MeshLambertMaterial({ vertexColors: true });

  return {
    matte,
    steel,
    glass,
    clearGlass,
    lamp,
    piling,
    dispose: () => {
      matte.dispose();
      steel.dispose();
      glass.dispose();
      clearGlass.dispose();
      lamp.dispose();
      piling.dispose();
    },
  };
}

function finalizeSection(name: string, sec: SectionAccum, mats: WaterfrontMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const m1 = makeMesh(sec.matte, mats.matte, `${name}-matte`);
  const m2 = makeMesh(sec.steel, mats.steel, `${name}-steel`);
  const m3 = makeMesh(sec.glass, mats.glass, `${name}-glass`);
  const m4 = makeMesh(sec.lamp, mats.lamp, `${name}-lamp`);
  const m5 = makeMesh(sec.piling, mats.piling, `${name}-piling`);
  if (m1) g.add(m1);
  if (m2) g.add(m2);
  if (m3) g.add(m3);
  if (m4) g.add(m4);
  if (m5) g.add(m5);
  return g;
}

// ============================================================================
// SECTION 1: DUMBO + Empire-Fulton Ferry + Fulton Ferry Landing
// ============================================================================

function buildJanesCarousel(sec: SectionAccum, mats: WaterfrontMaterials, parent: THREE.Group): THREE.Group {
  const jcZone = WATERFRONT_PIER_ZONES[1];
  const deckY = jcZone.deckY;
  pushPierSlab(sec.matte, sec.piling, jcZone.polygon, -8.5, deckY, '#c9c3b8', '#8f887d', 10);
  pushPerimeterRailings(sec.steel, jcZone.polygon, deckY, 1.15, '#2d373d', 6, new Set([0, 1, 2]));
  // Waterfront promenade lamp on Jane's Carousel pier east walkway
  pushParkLamp(sec.steel, sec.lamp, -73.99215, 40.70452, deckY);

  const f = makeFrame(-73.99238, 40.70444, -0.1);
  const hw = 10.8;
  const hd = 10.95;
  const roofBot = deckY + 8.3;
  const roofTop = deckY + 9.4;

  // Plinth & waterfront step deck around pavilion
  pushOrientedBox(sec.matte, f, -hw - 2.4, hw + 2.4, -8.5, deckY, -hd - 2.4, hd + 2.4, '#c7c1b6', 0.98);
  pushOrientedBox(sec.matte, f, -hw - 0.3, hw + 0.3, deckY, deckY + 0.14, -hd - 0.3, hd + 0.3, '#dcd7cd', 1.0);

  // Translucent Jean Nouvel acrylic enclosure (custom MeshLambertMaterial with opacity 0.30)
  const acrylicGeo = new THREE.BoxGeometry(hw * 2 - 0.25, roofBot - deckY - 0.15, hd * 2 - 0.25);
  const acrylicMesh = new THREE.Mesh(acrylicGeo, mats.clearGlass);
  acrylicMesh.position.set(f.cx, (deckY + roofBot) * 0.5, f.cz);
  acrylicMesh.rotation.y = (-0.1 * Math.PI) / 180;
  acrylicMesh.frustumCulled = false;
  acrylicMesh.name = 'janes-carousel-acrylic';
  parent.add(acrylicMesh);

  // Silver-white steel horizontal roof fascia & ribbed soffit
  pushOrientedBox(sec.steel, f, -hw - 0.2, hw + 0.2, roofBot, roofTop, -hd - 0.2, hd + 0.2, '#e6eaed', 1.04);
  pushOrientedBox(sec.steel, f, -hw + 0.6, hw - 0.6, roofBot - 0.25, roofBot + 0.05, -hd + 0.6, hd - 0.6, '#b7c0c7', 0.96);
  // Central skylight oculus ring on roof
  pushCylinder(sec.glass, f.cx, roofTop - 0.05, f.cz, 6.2, 6.2, roofTop + 0.18, 16, '#88b9cf', 1.05, true);
  pushCylinder(sec.steel, f.cx, roofTop, f.cz, 6.6, 6.6, roofTop + 0.22, 16, '#dde2e6', 1.0, false);

  // Slim white corner structural mullions & accordion-folded side door frames
  for (const su of [-1, 1]) {
    for (const sv of [-1, 1]) {
      const cu = su * (hw - 0.25);
      const cv = sv * (hd - 0.25);
      pushOrientedBox(sec.steel, f, cu - 0.28, cu + 0.28, deckY, roofBot, cv - 0.28, cv + 0.28, '#e3e7ea', 1.02);
      // Accordion bifold jamb frame
      pushOrientedBox(sec.steel, f, cu - 0.55, cu + 0.55, deckY, roofBot, cv - 1.4, cv + 1.4, '#c7cfd4', 0.96);
    }
  }
  // Slender perimeter columns inside glass
  for (const off of [-6.0, 6.0]) {
    pushOrientedBox(sec.steel, f, off - 0.18, off + 0.18, deckY, roofBot, -hd + 0.35, -hd + 0.71, '#cfd5d9');
    pushOrientedBox(sec.steel, f, off - 0.18, off + 0.18, deckY, roofBot, hd - 0.71, hd - 0.35, '#cfd5d9');
  }

  // Animated 1922 Carousel inside the pavilion
  const carMatte = makeAccum();
  const carLamp = makeAccum();
  const carSteel = makeAccum();
  const R = 7.4;

  // Circular timber platform
  pushCylinder(carMatte, 0, 0.14, 0, R, R, 0.55, 18, '#8a623c', 1.02, true);
  // Central ornate hub column
  pushCylinder(carMatte, 0, 0.55, 0, 1.5, 1.35, 5.2, 12, '#d8b46c', 1.04, true);
  pushCylinder(carMatte, 0, 1.2, 0, 1.72, 1.72, 4.6, 12, '#3d7470', 0.96, false);
  // Ornate scalloped gold/ochre/teal canopy crown
  pushCylinder(carMatte, 0, 4.85, 0, R - 0.1, R - 0.1, 5.75, 16, '#c98836', 1.05, true);
  pushCylinder(carMatte, 0, 5.0, 0, R - 0.02, R - 0.02, 5.58, 16, '#2f6b6d', 1.0, false);
  // Sloped carousel tent cap
  for (let i = 0; i < 16; i++) {
    const a0 = (i / 16) * Math.PI * 2;
    const a1 = ((i + 1) / 16) * Math.PI * 2;
    const [r, g, b] = hexRgb(i % 2 === 0 ? '#e3b857' : '#a84232', 1.04);
    pushTri(
      carMatte,
      Math.cos(a0) * (R - 0.05), 5.75, Math.sin(a0) * (R - 0.05),
      Math.cos(a1) * (R - 0.05), 5.75, Math.sin(a1) * (R - 0.05),
      0, 7.1, 0,
      Math.cos((a0 + a1) * 0.5) * 0.25, 0.96, Math.sin((a0 + a1) * 0.5) * 0.25,
      r, g, b,
    );
  }
  // Glowing golden light ring around canopy cornice
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    pushWorldBox(carLamp, Math.cos(a) * (R + 0.05), 5.28, Math.sin(a) * (R + 0.05), 0.34, 0.34, 0.34, '#ffe9a8', 1.0);
  }
  // 12 brass poles & colorful sculpted horses
  const horseColors = ['#f5efe4', '#8f5232', '#2f2d2c', '#d4a36a', '#c95c48', '#467a8a'];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rad = i % 2 === 0 ? R - 1.3 : R - 2.6;
    const hx = Math.cos(a) * rad;
    const hz = Math.sin(a) * rad;
    const bob = i % 2 === 0 ? 0.35 : 0;
    pushCylinder(carSteel, hx, 0.55, hz, 0.07, 0.07, 4.9, 5, '#e2be58', 1.05, false);
    const hc = horseColors[i % horseColors.length];
    pushWorldBox(carMatte, hx, 1.85 + bob, hz, 1.25, 0.65, 0.45, hc, 1.04);
    pushWorldBox(carMatte, hx + Math.cos(a + Math.PI / 2) * 0.45, 2.38 + bob, hz + Math.sin(a + Math.PI / 2) * 0.45, 0.36, 0.62, 0.36, hc, 1.04);
  }

  const carouselGroup = new THREE.Group();
  carouselGroup.name = 'janes-carousel-spinner';
  carouselGroup.position.set(f.cx, deckY, f.cz);
  const cm1 = makeMesh(carMatte, mats.matte, 'carousel-body');
  const cm2 = makeMesh(carSteel, mats.steel, 'carousel-poles');
  const cm3 = makeMesh(carLamp, mats.lamp, 'carousel-lights');
  if (cm1) carouselGroup.add(cm1);
  if (cm2) carouselGroup.add(cm2);
  if (cm3) carouselGroup.add(cm3);
  parent.add(carouselGroup);
  return carouselGroup;
}

function buildEmpireStores(sec: SectionAccum): void {
  const f = makeFrame(-73.99167, 40.70362, -2.7);
  const hu = 70.1; // 140.3m total length E-W
  const hv = 31.2; // 62.5m total depth N-S
  const baseY = -8.0;
  const brickTop = 17.6;

  // Main 19th-century weathered red-brown brick coffee warehouse mass
  pushOrientedBox(sec.matte, f, -hu, hu, baseY, brickTop, -hv, hv, '#6b382b', 0.98);
  // Dark granite base plinth
  pushOrientedBox(sec.matte, f, -hu - 0.15, hu + 0.15, baseY, 1.8, -hv - 0.15, hv + 0.15, '#524e4b', 0.92);
  // Subtle brick parapet cornice cap
  pushOrientedBox(sec.matte, f, -hu - 0.35, hu + 0.35, brickTop - 0.7, brickTop + 0.45, -hv - 0.35, hv + 0.35, '#542a20', 0.95);
  // Pilaster dividers breaking the 7 historic contiguous store bays
  for (let u = -hu + 20; u < hu - 10; u += 20) {
    pushOrientedBox(sec.matte, f, u - 0.7, u + 0.7, 0.5, brickTop + 0.6, -hv - 0.38, -hv + 0.4, '#5a2e23', 1.0);
    pushOrientedBox(sec.matte, f, u - 0.7, u + 0.7, 0.5, brickTop + 0.6, hv - 0.4, hv + 0.38, '#5a2e23', 1.0);
  }

  // Arched brick window bays with warm glowing interiors + dark slate-charcoal hinged iron shutters
  // On both parkfront (v = -hv) and Water St (v = +hv) elevations
  const floorYs = [2.4, 6.8, 10.6, 14.3];
  for (const side of [-1, 1]) {
    const vFace = side * hv;
    const vOut = side * (hv + 0.28);
    const vShut = side * (hv + 0.42);
    for (let u = -hu + 6; u <= hu - 6; u += 7.6) {
      for (let fi = 0; fi < floorYs.length; fi++) {
        const fy = floorYs[fi];
        const wH = fi === 0 ? 3.9 : 2.95;
        const wW = fi === 0 ? 3.6 : 2.6;
        // Recessed warm interior window glow
        pushOrientedBox(sec.lamp, f, u - wW * 0.5, u + wW * 0.5, fy - 1.5, fy + wH - 1.6, vFace - side * 0.05, vOut, fi === 0 ? '#f0c478' : '#e8be76', 0.94);
        // Arch cap band
        pushOrientedBox(sec.matte, f, u - wW * 0.56, u + wW * 0.56, fy + wH - 1.65, fy + wH - 1.15, vFace - side * 0.05, vOut + side * 0.14, '#8d5642', 1.02);
        // Dark slate-charcoal hinged iron shutters flanking each arched bay
        const sw = wW * 0.36;
        pushOrientedBox(sec.steel, f, u - wW * 0.5 - sw - 0.18, u - wW * 0.5 - 0.08, fy - 1.5, fy + wH - 1.65, vFace, vShut, '#2f3e42', 0.96);
        pushOrientedBox(sec.steel, f, u + wW * 0.5 + 0.08, u + wW * 0.5 + sw + 0.18, fy - 1.5, fy + wH - 1.65, vFace, vShut, '#2f3e42', 0.96);
      }
    }
  }
  // West & East end gable windows
  for (const side of [-1, 1]) {
    const uFace = side * hu;
    const uOut = side * (hu + 0.32);
    for (let v = -hv + 8; v <= hv - 8; v += 9.5) {
      for (const fy of [2.5, 7.0, 10.8, 14.4]) {
        pushOrientedBox(sec.lamp, f, uFace - side * 0.05, uOut, fy - 1.3, fy + 1.4, v - 1.4, v + 1.4, '#e5b870', 0.92);
        pushOrientedBox(sec.steel, f, uFace, uOut + side * 0.12, fy - 1.3, fy + 1.4, v - 2.3, v - 1.45, '#2f3e42', 0.96);
        pushOrientedBox(sec.steel, f, uFace, uOut + side * 0.12, fy - 1.3, fy + 1.4, v + 1.45, v + 2.3, '#2f3e42', 0.96);
      }
    }
  }

  // Recessed 2-story obsidian-black steel-and-glass rooftop addition (S9 Architecture)
  const addU = hu - 11.0;
  const addV = hv - 6.5;
  const addTop = 25.8;
  pushOrientedBox(sec.steel, f, -addU, addU, brickTop, addTop, -addV, addV, '#1f2428', 0.96);
  // Curtain wall reflective glass bands
  pushOrientedBox(sec.glass, f, -addU - 0.12, addU + 0.12, brickTop + 0.5, brickTop + 3.8, -addV - 0.12, addV + 0.12, '#3c5a6c', 1.0);
  pushOrientedBox(sec.glass, f, -addU - 0.12, addU + 0.12, brickTop + 4.4, addTop - 0.7, -addV - 0.12, addV + 0.12, '#355162', 1.0);
  // Obsidian steel mullions across rooftop glass
  for (let u = -addU; u <= addU; u += 6.2) {
    pushOrientedBox(sec.steel, f, u - 0.25, u + 0.25, brickTop, addTop + 0.25, -addV - 0.22, -addV + 0.1, '#1a1e22');
    pushOrientedBox(sec.steel, f, u - 0.25, u + 0.25, brickTop, addTop + 0.25, addV - 0.1, addV + 0.22, '#1a1e22');
  }
  // Mid-floor horizontal steel slab band
  pushOrientedBox(sec.steel, f, -addU - 0.35, addU + 0.35, brickTop + 3.8, brickTop + 4.45, -addV - 0.35, addV + 0.35, '#1b2024');
  // Lush green planted sedum rooftop terrace + timber deck perimeter
  pushOrientedBox(sec.matte, f, -addU + 1.5, addU - 1.5, addTop, addTop + 0.55, -addV + 1.5, addV - 1.5, '#5a7f46', 1.06);
  pushOrientedBox(sec.matte, f, -hu + 2.0, hu - 2.0, brickTop, brickTop + 0.35, -hv + 1.2, -addV, '#9b744d', 1.0);
}

function buildStAnnsWarehouse(sec: SectionAccum): void {
  const f = makeFrame(-73.99297, 40.70366, -91.1);
  // Note: deg=-91.1° => u points roughly South (along 59.1m), v points roughly West (Old Dock St / Brooklyn Bridge), -v points East (New Dock St / Empire Stores)
  const hu = 29.5;
  const hv = 28.0;
  const baseY = -8.0;
  const brickTop = 9.2;
  const glassTop = 13.4;

  // Lower 2 stories: historic 1860 Tobacco Warehouse dark brick ruin shell
  pushOrientedBox(sec.matte, f, -hu, hu, baseY, brickTop, -hv, hv - 12.0, '#723b2c', 0.98);
  // Brick coping cap
  pushOrientedBox(sec.matte, f, -hu - 0.25, hu + 0.25, brickTop - 0.45, brickTop + 0.25, -hv - 0.25, hv - 11.75, '#562b20', 0.95);

  // Open-air Triangle Garden walled courtyard along the west edge (Old Dock St / Brooklyn Bridge, v = hv-12 .. hv)
  const wallT = 1.1;
  pushOrientedBox(sec.matte, f, -hu, hu, baseY, brickTop * 0.72, hv - wallT, hv, '#6c382a', 0.95);
  pushOrientedBox(sec.matte, f, -hu, -hu + wallT, baseY, brickTop * 0.72, hv - 12.0, hv, '#6c382a', 0.95);
  pushOrientedBox(sec.matte, f, hu - wallT, hu, baseY, brickTop * 0.72, hv - 12.0, hv, '#6c382a', 0.95);
  pushOrientedBox(sec.matte, f, -hu + wallT, hu - wallT, 0.0, 2.2, hv - 12.0, hv - wallT, '#5d844b', 1.04);

  // Arched brick window & doorway openings along brick walls
  for (let u = -hu + 5.5; u <= hu - 5.5; u += 7.2) {
    // Ground-floor warm arched theater entrance on east side (New Dock St / Empire Stores, -v)
    pushOrientedBox(sec.lamp, f, u - 1.5, u + 1.5, 0.6, 4.4, -hv - 0.22, -hv + 0.1, '#f3ca7d', 0.95);
    // Upper arched ruin window
    pushOrientedBox(sec.steel, f, u - 1.35, u + 1.35, 5.4, 8.0, -hv - 0.22, -hv + 0.1, '#262426', 0.92);
    // West garden wall arches (Old Dock St / Brooklyn Bridge, +v)
    pushOrientedBox(sec.steel, f, u - 1.35, u + 1.35, 0.6, 4.4, hv - 0.1, hv + 0.22, '#2d2825', 0.92);
  }
  for (let v = -hv + 5; v <= hv - 16; v += 7.0) {
    pushOrientedBox(sec.lamp, f, hu - 0.1, hu + 0.22, 0.6, 4.4, v - 1.5, v + 1.5, '#f3ca7d', 0.95);
    pushOrientedBox(sec.steel, f, hu - 0.1, hu + 0.22, 5.4, 8.0, v - 1.3, v + 1.3, '#262426', 0.92);
    pushOrientedBox(sec.steel, f, -hu - 0.22, -hu + 0.1, 5.4, 8.0, v - 1.3, v + 1.3, '#262426', 0.92);
  }

  // Signature luminous translucent glass-brick clerestory box floating above historic brick walls
  pushOrientedBox(sec.lamp, f, -hu + 1.2, hu - 1.2, brickTop + 0.1, glassTop, -hv + 1.2, hv - 13.2, '#f5ead0', 0.98);
  // Thin matte-black steel cornice cap & vertical corner mullions
  pushOrientedBox(sec.steel, f, -hu + 0.8, hu - 0.8, glassTop, glassTop + 0.45, -hv + 0.8, hv - 12.8, '#23272b', 0.94);
  for (let u = -hu + 1.2; u <= hu - 1.2; u += 8.0) {
    pushOrientedBox(sec.steel, f, u - 0.12, u + 0.12, brickTop, glassTop + 0.1, -hv + 1.05, -hv + 1.25, '#3b3d3e');
  }

  // Iconic vertical glowing "THEATER" marquee sign pillar at Water St / Dock St corner
  const sp = f.pt(hu + 0.6, 0, hv - 12.6);
  pushWorldBox(sec.steel, sp.x, 7.2, sp.z, 0.65, 11.4, 0.65, '#20262b');
  pushWorldBox(sec.lamp, sp.x, 8.0, sp.z, 0.82, 6.2, 0.42, '#6be0f2', 1.0);
  pushWorldBox(sec.lamp, sp.x, 11.5, sp.z, 0.84, 0.9, 0.44, '#ffd76a', 1.0);
}

function buildClocktowerBuilding(sec: SectionAccum): void {
  const f = makeFrame(-73.99021, 40.70356, 88.1);
  // deg=88.1° => u points roughly North (along 62.4m), v points roughly East (along 45.4m)
  const hu = 31.2;
  const hv = 22.7;
  const baseY = -8.0;
  const mainTop = 49.5;

  // 12-story pale creamy ivory-grey reinforced concrete Gair loft block
  pushOrientedBox(sec.matte, f, -hu, hu, baseY, mainTop, -hv, hv, '#dbd6c9', 0.98);
  // Recessed base lobby arcade band
  pushOrientedBox(sec.matte, f, -hu - 0.25, hu + 0.25, baseY, 5.2, -hv - 0.25, hv + 0.25, '#c6c0b2', 0.95);
  // Projecting classical cornice crown at 12th floor
  pushOrientedBox(sec.matte, f, -hu - 0.9, hu + 0.9, mainTop - 1.4, mainTop + 0.9, -hv - 0.9, hv + 0.9, '#e4dfd3', 1.04);

  // Rhythmic vertical concrete piers & multi-pane dark industrial window bands
  for (let u = -hu + 3.5; u <= hu - 3.5; u += 6.6) {
    pushOrientedBox(sec.matte, f, u - 0.55, u + 0.55, 5.0, mainTop - 1.2, -hv - 0.45, -hv + 0.2, '#e2ddd1', 1.02);
    pushOrientedBox(sec.matte, f, u - 0.55, u + 0.55, 5.0, mainTop - 1.2, hv - 0.2, hv + 0.45, '#e2ddd1', 1.02);
  }
  for (let v = -hv + 3.5; v <= hv - 3.5; v += 6.4) {
    pushOrientedBox(sec.matte, f, -hu - 0.45, -hu + 0.2, 5.0, mainTop - 1.2, v - 0.55, v + 0.55, '#e2ddd1', 1.02);
    pushOrientedBox(sec.matte, f, hu - 0.2, hu + 0.45, 5.0, mainTop - 1.2, v - 0.55, v + 0.55, '#e2ddd1', 1.02);
  }
  for (let fy = 7.4; fy < mainTop - 2.5; fy += 3.9) {
    pushOrientedBox(sec.glass, f, -hu - 0.14, hu + 0.14, fy - 1.15, fy + 1.15, -hv - 0.14, hv + 0.14, '#3a4a54', 0.96);
    // Concrete floor spandrel ledge
    pushOrientedBox(sec.matte, f, -hu - 0.32, hu + 0.32, fy - 1.65, fy - 1.15, -hv - 0.32, hv + 0.32, '#cfc9ba', 0.98);
  }

  // Prominent Square Clocktower rising centered near the waterfront edge
  const tw = 8.4;
  const twBase = mainTop;
  const twTop = 68.5;
  const vOff = 4.2;
  const tv0 = -vOff - tw;
  const tv1 = -vOff + tw;
  pushOrientedBox(sec.matte, f, -tw, tw, twBase, twTop, tv0, tv1, '#dfd9cc', 1.02);
  pushOrientedBox(sec.matte, f, -tw - 0.6, tw + 0.6, twTop - 1.0, twTop + 0.6, tv0 - 0.6, tv1 + 0.6, '#c9c2b2', 1.0);

  // Arched belvedere windows below clock faces
  for (const off of [-4.2, 0, 4.2]) {
    pushOrientedBox(sec.glass, f, off - 1.25, off + 1.25, twBase + 2.4, twBase + 8.6, tv0 - 0.25, tv1 + 0.25, '#344754', 0.96);
    pushOrientedBox(sec.glass, f, -tw - 0.25, tw + 0.25, twBase + 2.4, twBase + 8.6, -vOff + off - 1.25, -vOff + off + 1.25, '#344754', 0.96);
  }

  // 4 Iconic Verdigris Patina-Green Circular Clock Faces (radius 2.65m) on all 4 elevations!
  const clockY = 63.4;
  pushDiscOnFrameFace(sec.steel, f, 0, clockY, tv1 + 0.35, 'v+', 2.95, 16, '#2b3e38');
  pushDiscOnFrameFace(sec.lamp, f, 0, clockY, tv1 + 0.48, 'v+', 2.55, 16, '#6ebaa6');
  pushDiscOnFrameFace(sec.steel, f, 0, clockY, tv0 - 0.35, 'v-', 2.95, 16, '#2b3e38');
  pushDiscOnFrameFace(sec.lamp, f, 0, clockY, tv0 - 0.48, 'v-', 2.55, 16, '#6ebaa6');
  pushDiscOnFrameFace(sec.steel, f, tw + 0.35, clockY, -vOff, 'u+', 2.95, 16, '#2b3e38');
  pushDiscOnFrameFace(sec.lamp, f, tw + 0.48, clockY, -vOff, 'u+', 2.55, 16, '#6ebaa6');
  pushDiscOnFrameFace(sec.steel, f, -tw - 0.35, clockY, -vOff, 'u-', 2.95, 16, '#2b3e38');
  pushDiscOnFrameFace(sec.lamp, f, -tw - 0.48, clockY, -vOff, 'u-', 2.55, 16, '#6ebaa6');

  // Steep bronze-slate pyramidal hipped mansard roof (68.5..76.5m)
  const rTop = 76.5;
  const rBotPts = [
    f.pt(-tw - 0.4, twTop + 0.3, tv0 - 0.4),
    f.pt(tw + 0.4, twTop + 0.3, tv0 - 0.4),
    f.pt(tw + 0.4, twTop + 0.3, tv1 + 0.4),
    f.pt(-tw - 0.4, twTop + 0.3, tv1 + 0.4),
  ];
  const rTopPts = [
    f.pt(-tw * 0.45, rTop, -vOff - tw * 0.45),
    f.pt(tw * 0.45, rTop, -vOff - tw * 0.45),
    f.pt(tw * 0.45, rTop, -vOff + tw * 0.45),
    f.pt(-tw * 0.45, rTop, -vOff + tw * 0.45),
  ];
  pushHex(sec.matte, [...rBotPts, ...rTopPts], '#5c5347', 1.04, 0.94, 0.72);

  // Glass penthouse lantern atop roof (76.5..80.8m)
  pushOrientedBox(sec.glass, f, -3.4, 3.4, rTop, 80.5, -vOff - 3.4, -vOff + 3.4, '#6b94ab', 1.02);
  pushOrientedBox(sec.steel, f, -3.65, 3.65, 80.4, 80.8, -vOff - 3.65, -vOff + 3.65, '#2b3035', 0.96);
}

function buildFultonFerryAndRiverCafe(sec: SectionAccum): void {
  const ffZone = WATERFRONT_PIER_ZONES[0];
  pushPierSlab(sec.matte, sec.piling, ffZone.polygon, -8.5, ffZone.deckY, '#9a8062', '#6e5c48', 8);
  pushPerimeterRailings(sec.steel, ffZone.polygon, ffZone.deckY, 1.15, '#2b383e', 6, new Set([0, 1, 2, 3]));

  // NYC Ferry white curved barrel-vault canopy on Fulton Ferry pier
  const fc = makeFrame(-73.99502, 40.70372, -118);
  pushOrientedBox(sec.steel, fc, -5.5, 5.5, 1.75, 4.9, -2.4, 2.4, '#e6ebee', 1.04);
  pushOrientedBox(sec.glass, fc, -5.0, 5.0, 1.9, 4.3, -2.5, 2.5, '#598299', 0.96);
  pushOrientedBox(sec.steel, fc, -5.8, 5.8, 4.9, 5.45, -2.8, 2.8, '#dce3e8', 1.06);
  // Gangway ramp down to floating landing
  pushBeam(sec.steel, fc.pt(0, 1.85, 2.4), fc.pt(0, 1.5, 7.6), 2.4, 0.3, '#88939a');

  // Historic Fireboat House / Brooklyn Ice Cream Factory (BIN 3335858)
  const fb = makeFrame(-73.99413, 40.70349, 87.9);
  pushOrientedBox(sec.matte, fb, -4.75, 4.75, -8.5, 4.6, -3.8, 3.8, '#f0ece1', 1.02);
  pushOrientedBox(sec.lamp, fb, -4.85, 4.85, 2.0, 3.2, -3.9, 3.9, '#ffdca0', 0.96);
  // Pitched terracotta-red hipped roof
  pushHex(
    sec.matte,
    [
      fb.pt(-5.25, 4.6, -4.3),
      fb.pt(5.25, 4.6, -4.3),
      fb.pt(5.25, 4.6, 4.3),
      fb.pt(-5.25, 4.6, 4.3),
      fb.pt(-2.2, 6.9, -0.4),
      fb.pt(2.2, 6.9, -0.4),
      fb.pt(2.2, 6.9, 0.4),
      fb.pt(-2.2, 6.9, 0.4),
    ],
    '#a84636',
    1.04,
    0.94,
    0.72,
  );
  // White corner cupola lantern
  pushOrientedBox(sec.matte, fb, -0.9, 0.9, 6.6, 8.2, -0.9, 0.9, '#f2efe6', 1.04);
  pushOrientedBox(sec.matte, fb, -1.1, 1.1, 8.2, 8.85, -1.1, 1.1, '#a84636', 1.04);

  // The River Café floating barge & dining pavilion (BIN 3335852 & 3335854)
  const rc = makeFrame(-73.99476, 40.70383, -117.6);
  // Dark steel floating barge hull extending deep below waterline
  pushOrientedBox(sec.steel, rc, -19.0, 19.0, -8.5, 2.0, -11.5, 11.5, '#2d3338', 0.92);
  // Cream-white & mahogany glass dining room pavilion
  pushOrientedBox(sec.matte, rc, -16.5, 16.5, 2.0, 5.8, -9.2, 9.2, '#ebe4d6', 1.0);
  pushOrientedBox(sec.lamp, rc, -15.8, 15.8, 2.4, 5.0, -9.4, 9.4, '#ffe1a6', 0.96);
  // Pitched copper-slate dining roof
  pushHex(
    sec.matte,
    [
      rc.pt(-17.4, 5.8, -10.0),
      rc.pt(17.4, 5.8, -10.0),
      rc.pt(17.4, 5.8, 10.0),
      rc.pt(-17.4, 5.8, 10.0),
      rc.pt(-14.0, 7.6, -2.0),
      rc.pt(14.0, 7.6, -2.0),
      rc.pt(14.0, 7.6, 2.0),
      rc.pt(-14.0, 7.6, 2.0),
    ],
    '#5c736b',
    1.04,
    0.94,
    0.72,
  );
  // Lush garden terrace boxes beside annex
  const annex = makeFrame(-73.99441, 40.70377, -46.9);
  pushOrientedBox(sec.matte, annex, -8.5, 8.5, -8.5, 4.9, -7.2, 7.2, '#5a3a28', 0.96);
  pushOrientedBox(sec.matte, annex, -8.0, 8.0, 4.9, 5.45, -6.7, 6.7, '#588248', 1.04);

  // Emily Warren Roebling Plaza (granite paved plaza beneath Brooklyn Bridge tower)
  const plaza: ReadonlyArray<readonly [number, number]> = [
    [-73.99438, 40.70355],
    [-73.99312, 40.70358],
    [-73.99325, 40.70438],
    [-73.99425, 40.70435],
  ];
  pushPierSlab(sec.matte, sec.piling, plaza, -8.5, 1.72, '#cfc8bc', '#9c9488', 14);
}

function buildPebbleBeachAndMainStPark(sec: SectionAccum): void {
  const pbZone = WATERFRONT_PIER_ZONES[2];
  const deckY = pbZone.deckY;
  pushPierSlab(sec.matte, sec.piling, pbZone.polygon, -8.5, deckY, '#c9c1b2', '#8a8275', 10);

  // Main Street Park green lawn
  const msLawn: ReadonlyArray<readonly [number, number]> = [
    [-73.99065, 40.70400],
    [-73.98878, 40.70396],
    [-73.98872, 40.70446],
    [-73.99025, 40.70472],
  ];
  pushPolyOverlay(sec.matte, msLawn, deckY + 0.07, '#5c8c49', 1.03);

  // Tiered weathered-wood Pebble Beach seating steps inside pebble-beach polygon overlooking Manhattan Bridge
  const pb = makeFrame(-73.99105, 40.70412, 11.0);
  for (let i = 0; i < 4; i++) {
    pushOrientedBox(
      sec.matte,
      pb,
      -12.5,
      12.5,
      deckY - 0.1 + i * 0.42,
      deckY + 0.32 + i * 0.42,
      -3.6 + i * 1.15,
      -2.4 + i * 1.15,
      i % 2 === 0 ? '#a1876a' : '#937b61',
      1.0,
    );
  }
  // Curved rocky riprap boulders hugging the actual Pebble Beach cove shoreline
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    const lng = -73.99178 + t * 0.00095;
    const lat = 40.70414 + t * 0.00015 - Math.sin(t * Math.PI) * 0.00008;
    const p = lngLatToLocal(lng, lat);
    pushWorldBox(sec.matte, p.x, deckY - 0.35, p.z, 2.1, 1.5, 1.7, i % 2 === 0 ? '#78736c' : '#66625c', 0.96);
  }

  // Colorful Main Street Pirate Ship Playground (matches aerial photo!)
  const pg = makeFrame(-73.99005, 40.70435, 12);
  pushOrientedBox(sec.matte, pg, -11.5, 11.5, deckY + 0.07, deckY + 0.21, -6.5, 6.5, '#4b8fbd', 1.04); // blue safety surfacing
  pushOrientedBox(sec.matte, pg, -6.2, 6.2, deckY + 0.21, deckY + 1.95, -2.4, 2.4, '#a66b3c', 1.02); // timber ship hull
  pushOrientedBox(sec.matte, pg, -1.8, 1.8, deckY + 1.95, deckY + 3.25, -1.8, 1.8, '#c78c52', 1.04); // deck cabin
  pushCylinder(sec.steel, pg.cx, deckY + 1.95, pg.cz, 0.16, 0.12, deckY + 7.15, 6, '#875732', 1.0, true); // ship mast
  pushOrientedBox(sec.matte, pg, -3.2, 3.2, deckY + 4.35, deckY + 6.55, -0.15, 0.15, '#f2ede2', 1.05); // canvas sail

  // Waterfront promenade lamps placed strictly inside the Pebble Beach & Main St Park pier polygon
  const pebbleLampCoords: ReadonlyArray<readonly [number, number]> = [
    [-73.99155, 40.70414],
    [-73.99092, 40.70418],
    [-73.99020, 40.70468],
    [-73.98948, 40.70468],
    [-73.98878, 40.70446],
  ];
  for (const [lng, lat] of pebbleLampCoords) {
    pushParkLamp(sec.steel, sec.lamp, lng, lat, deckY + 0.05);
  }
}

// ============================================================================
// SECTION 2: Piers 1, 2, 3 + 1 Hotel / Pierhouse + Squibb Park Bridge
// ============================================================================

function buildPier1(sec: SectionAccum): void {
  const p1 = WATERFRONT_PIER_ZONES[3];
  const deckY = p1.deckY;
  pushPierSlab(sec.matte, sec.piling, p1.polygon, -8.5, deckY, '#cec7ba', '#9c9487', 12);
  pushPerimeterRailings(sec.steel, p1.polygon, deckY, 1.15, '#2b393e', 6.5, new Set([3, 4, 5]));

  // Harbor View Lawn (sculpted lush emerald meadow amphitheater)
  const hvl: ReadonlyArray<readonly [number, number]> = [
    [-73.99722, 40.70058],
    [-73.99830, 40.70108],
    [-73.99672, 40.70262],
    [-73.99605, 40.70215],
  ];
  pushPolyOverlay(sec.matte, hvl, deckY + 0.09, '#568a44', 1.04);

  // Bridge View Lawn (north corner of Pier 1)
  const bvl: ReadonlyArray<readonly [number, number]> = [
    [-73.99640, 40.70228],
    [-73.99668, 40.70276],
    [-73.99616, 40.70322],
    [-73.99562, 40.70296],
  ];
  pushPolyOverlay(sec.matte, bvl, deckY + 0.09, '#60964c', 1.04);

  // Granite Prospect: iconic stepped warm-grey granite amphitheater tiers facing Lower Manhattan
  const gp = makeFrame(-73.99768, 40.70122, -46);
  for (let i = 0; i < 6; i++) {
    pushOrientedBox(
      sec.matte,
      gp,
      -20.0,
      20.0,
      deckY + i * 0.45,
      deckY + 0.45 + i * 0.45,
      9.6 - i * 2.1,
      12.0 - i * 2.1,
      i % 2 === 0 ? '#a9a297' : '#b7b0a5',
      1.02,
    );
  }

  // Pier 1 Salt Marsh Cove boulders along south tip
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const p = lngLatToLocal(-73.99732 - t * 0.00125, 40.70016 + t * 0.00072);
    pushWorldBox(sec.matte, p.x, 0.9, p.z, 2.4, 1.65, 2.0, i % 2 === 0 ? '#76716a' : '#635f59', 0.95);
  }

  // Pier 1 Entrance Pavilion (2025, BIN 3429561): 3 warm stone volumes under solar-panel roof w/ oculus
  const pav = makeFrame(-73.99541, 40.70274, -154.0);
  pushOrientedBox(sec.matte, pav, -14.2, -5.8, deckY, deckY + 3.45, -6.2, 6.2, '#d5cec0', 1.02);
  pushOrientedBox(sec.matte, pav, -2.5, 4.5, deckY, deckY + 3.45, -6.8, 6.8, '#d5cec0', 1.02);
  pushOrientedBox(sec.matte, pav, 7.2, 14.2, deckY, deckY + 3.45, -5.8, 5.8, '#d5cec0', 1.02);
  pushOrientedBox(sec.steel, pav, -15.4, 15.4, deckY + 3.4, deckY + 3.95, -9.8, 9.8, '#262d34', 0.96);
  // Central solar roof oculus opening tint
  pushCylinder(sec.glass, pav.cx, deckY + 3.93, pav.cz, 3.2, 3.2, deckY + 4.01, 12, '#78a8c0', 1.04, true);
}

function buildOneHotelPierhouseNorth(sec: SectionAccum): void {
  // --- 1 Hotel Brooklyn Bridge & Pierhouse North (BIN 3398446, 123.3m × 37.8m, -110.1°) ---
  const h1 = makeFrame(-73.99586, 40.70160, -110.1);
  // Split length: Northern half (u = -61.5..-4) = 1 Hotel (36m dark glass + fins), Southern half (u = -4..+61.5) = Pierhouse North (26m limestone terraced)
  // 1 Hotel Brooklyn Bridge (10 stories, h=36m)
  pushOrientedBox(sec.steel, h1, -61.0, -4.0, -8.0, 35.2, -18.5, 18.5, '#262c32', 0.96);
  pushOrientedBox(sec.glass, h1, -61.18, -3.82, 4.5, 34.4, -18.68, 18.68, '#48687a', 1.02);
  // Warm timber-lined lobby base
  pushOrientedBox(sec.matte, h1, -60.5, -4.5, -8.0, 4.6, -18.85, 18.85, '#9d6c43', 1.0);
  // Crisp horizontal projecting dark-bronze sunshade fins on every floor
  for (let fy = 7.4; fy <= 34.0; fy += 3.1) {
    pushOrientedBox(sec.steel, h1, -61.6, -3.4, fy - 0.16, fy + 0.16, -19.25, 19.25, '#2f2926', 0.96);
  }
  // Vertical black steel mullions
  for (let u = -59; u <= -6; u += 5.8) {
    pushOrientedBox(sec.steel, h1, u - 0.22, u + 0.22, 4.2, 35.4, -19.0, 19.0, '#1f252a', 0.94);
  }
  // Harriet's Rooftop glass parapet + green planted terrace + shimmering pool
  pushOrientedBox(sec.glass, h1, -60.5, -4.5, 35.2, 36.8, -18.0, 18.0, '#9cc4d8', 1.05);
  pushOrientedBox(sec.matte, h1, -59.0, -6.0, 35.2, 35.65, -16.5, 16.5, '#548244', 1.04);
  pushOrientedBox(sec.lamp, h1, -46.0, -24.0, 35.58, 35.72, -5.0, 5.0, '#62b8d9', 1.0);

  // Pierhouse North (stepped pale warm-limestone & glass terraced blocks)
  pushOrientedBox(sec.matte, h1, -4.0, 61.0, -8.0, 26.2, -18.4, 18.4, '#d4cbb9', 1.02);
  pushOrientedBox(sec.glass, h1, -3.5, 60.5, 2.8, 25.4, -18.6, 18.6, '#466173', 0.96);
  // Park-facing stepped terrace wings (stepped down to 18.5m and 11.5m) with green roofs (+v faces WNW / Pier 1)
  pushOrientedBox(sec.matte, h1, -2.0, 59.0, -8.0, 18.5, 18.0, 22.2, '#dad2c2', 1.02);
  pushOrientedBox(sec.matte, h1, -1.0, 58.0, 18.5, 19.0, 18.2, 21.5, '#5a8849', 1.05);
  pushOrientedBox(sec.matte, h1, 4.0, 54.0, 26.2, 26.75, -17.0, 17.0, '#5a8849', 1.05);
  for (let u = 0; u <= 58; u += 7.2) {
    pushOrientedBox(sec.matte, h1, u - 0.65, u + 0.65, -4.0, 26.4, -18.9, 18.9, '#d8d0c0', 1.04);
  }
}

function buildPierhouseSouth(sec: SectionAccum): void {
  // --- Pierhouse South (BIN 3398447, 90.8m × 43.9m, -106.6°) ---
  const ps = makeFrame(-73.99638, 40.70047, -106.6);
  pushOrientedBox(sec.matte, ps, -45.0, 45.0, -8.0, 18.3, -21.0, 21.0, '#d6cebd', 1.02);
  pushOrientedBox(sec.glass, ps, -44.6, 44.6, 2.4, 17.6, -21.2, 21.2, '#4a6475', 0.96);
  // Stepped park-facing terrace block (+v faces WNW / Pier 1)
  pushOrientedBox(sec.matte, ps, -42.0, 42.0, -8.0, 11.4, 20.6, 24.8, '#ddd6c6', 1.02);
  pushOrientedBox(sec.matte, ps, -41.0, 41.0, 11.4, 11.9, 20.8, 24.2, '#5c8a4b', 1.05);
  pushOrientedBox(sec.matte, ps, -43.0, 43.0, 18.3, 18.85, -19.5, 19.5, '#5a8749', 1.05);
  for (let u = -40; u <= 40; u += 8.0) {
    pushOrientedBox(sec.matte, ps, u - 0.7, u + 0.7, -4.0, 18.5, -21.5, 21.5, '#dad2c2', 1.04);
  }
}

function buildSquibbParkBridge(sec: SectionAccum): void {
  // --- Squibb Park Bridge: zigzagging 4-span pedestrian bridge descending cleanly from Squibb Park
  // through the open gap between Pierhouse North (BIN 3398446) and Pierhouse South (BIN 3398447) to Pier 1 ---
  const sqPts: Array<{ lng: number; lat: number; y: number }> = [
    { lng: -73.99512, lat: 40.70068, y: 18.5 },
    { lng: -73.99552, lat: 40.70084, y: 13.8 },
    { lng: -73.99592, lat: 40.70089, y: 9.2 },
    { lng: -73.99628, lat: 40.70100, y: 5.0 },
    { lng: -73.99672, lat: 40.70116, y: 2.0 },
  ];
  for (let i = 0; i < sqPts.length - 1; i++) {
    const a = lngLatToLocal(sqPts[i].lng, sqPts[i].lat);
    const b = lngLatToLocal(sqPts[i + 1].lng, sqPts[i + 1].lat);
    const va: Vec3 = { x: a.x, y: sqPts[i].y, z: a.z };
    const vb: Vec3 = { x: b.x, y: sqPts[i + 1].y, z: b.z };
    // Warm timber plank deck + steel stringer + safety cable railings
    pushBeam(sec.matte, va, vb, 3.0, 0.45, '#9d764e', 1.02);
    pushBeam(sec.steel, { x: va.x, y: va.y + 1.15, z: va.z }, { x: vb.x, y: vb.y + 1.15, z: vb.z }, 0.16, 0.14, '#c5ccd1');
    // Slender steel V-piers anchoring each bend down below grade
    if (i > 0) {
      pushBeam(sec.steel, { x: va.x - 1.2, y: -4.0, z: va.z }, va, 0.34, 0.34, '#6d777e');
      pushBeam(sec.steel, { x: va.x + 1.2, y: -4.0, z: va.z }, va, 0.34, 0.34, '#6d777e');
    }
  }
}

function pushBlockLetter(
  acc: GeomAccum,
  f: LocalFrame,
  uCenter: number,
  yBot: number,
  vCenter: number,
  letter: 'P' | 'I' | 'E' | 'R' | '2',
  hex: string,
): void {
  const h = 3.2;
  const t = 0.52;
  const w = 1.9;
  const bar = (v0: number, v1: number, y0: number, y1: number) => {
    pushOrientedBox(acc, f, uCenter - 0.25, uCenter + 0.25, yBot + y0, yBot + y1, vCenter - v1, vCenter - v0, hex, 1.08);
  };
  if (letter === 'P') {
    bar(-w / 2, -w / 2 + t, 0, h);
    bar(-w / 2, w / 2, h - t, h);
    bar(-w / 2, w / 2, h * 0.45, h * 0.45 + t);
    bar(w / 2 - t, w / 2, h * 0.45, h);
  } else if (letter === 'I') {
    bar(-t / 2, t / 2, 0, h);
  } else if (letter === 'E') {
    bar(-w / 2, -w / 2 + t, 0, h);
    bar(-w / 2, w / 2, h - t, h);
    bar(-w / 2, w / 2 * 0.8, h * 0.46, h * 0.46 + t);
    bar(-w / 2, w / 2, 0, t);
  } else if (letter === 'R') {
    bar(-w / 2, -w / 2 + t, 0, h);
    bar(-w / 2, w / 2, h - t, h);
    bar(-w / 2, w / 2, h * 0.45, h * 0.45 + t);
    bar(w / 2 - t, w / 2, h * 0.45, h);
    bar(w / 2 - t * 1.1, w / 2, 0, h * 0.48);
  } else if (letter === '2') {
    bar(-w / 2, w / 2, h - t, h);
    bar(w / 2 - t, w / 2, h * 0.46, h);
    bar(-w / 2, w / 2, h * 0.44, h * 0.44 + t);
    bar(-w / 2, -w / 2 + t, 0, h * 0.48);
    bar(-w / 2, w / 2, 0, t);
  }
}

function buildPier2(sec: SectionAccum): void {
  const p2 = WATERFRONT_PIER_ZONES[4];
  pushPierSlab(sec.matte, sec.piling, p2.polygon, -8.5, p2.deckY, '#c9c3b8', '#989186', 12);
  pushPerimeterRailings(sec.steel, p2.polygon, p2.deckY, 1.15, '#4aa9cf', 6.5, new Set([3]));

  // Iconic open-air sky-blue corrugated steel shed canopy (BIN 3423335, 160.6m × 88.2m, -24.3°)
  const f = makeFrame(-73.99882, 40.69958, -24.3);
  const deckY = p2.deckY;
  const hu = 74.0;
  const hv = 38.0;
  const colTop = deckY + 6.9;
  const ridgeTop = deckY + 10.6;

  // Low poured-concrete athletic court perimeter walls
  pushOrientedBox(sec.matte, f, -hu, hu, deckY, deckY + 1.1, -hv - 0.5, -hv + 0.5, '#b8b2a8', 0.98);
  pushOrientedBox(sec.matte, f, -hu, hu, deckY, deckY + 1.1, hv - 0.5, hv + 0.5, '#b8b2a8', 0.98);

  // Painted basketball courts (slate-blue & terracotta lanes) on the pier deck
  const bayCentersV = [-24.5, 0.0, 24.5];
  for (let bi = 0; bi < 3; bi++) {
    const bv = bayCentersV[bi];
    // Court surface
    const courtHex = bi === 1 ? '#3d698f' : '#c76947';
    pushOrientedBox(sec.matte, f, -66, -12, deckY + 0.04, deckY + 0.10, bv - 9.5, bv + 9.5, courtHex, 1.02);
    // White court outlines
    pushOrientedBox(sec.matte, f, -66, -65.5, deckY + 0.08, deckY + 0.12, bv - 9.5, bv + 9.5, '#f2efe9');
    pushOrientedBox(sec.matte, f, -12.5, -12, deckY + 0.08, deckY + 0.12, bv - 9.5, bv + 9.5, '#f2efe9');
    // Basketball hoops at east & west ends
    for (const huPos of [-63.5, -39.0, -14.5]) {
      pushWorldBox(sec.steel, f.pt(huPos, 0, bv).x, deckY + 1.6, f.pt(huPos, 0, bv).z, 0.25, 3.2, 0.25, '#2b3238');
      pushOrientedBox(sec.matte, f, huPos - 0.15, huPos + 0.15, deckY + 2.9, deckY + 4.1, bv - 0.9, bv + 0.9, '#f0f2f4');
    }
  }
  // Roller Rink oval at west half under canopy
  pushOrientedBox(sec.matte, f, 10, 62, deckY + 0.04, deckY + 0.10, -12, 12, '#6290ad', 1.02);
  pushOrientedBox(sec.matte, f, 14, 58, deckY + 0.06, deckY + 0.12, -8, 8, '#dce2e6', 1.0);
  // Green play turf & handball concrete walls at south bay
  pushOrientedBox(sec.matte, f, 12, 58, deckY + 0.04, deckY + 0.11, 16, 33, '#579447', 1.04);
  pushOrientedBox(sec.matte, f, 10, 11.2, deckY, deckY + 4.8, -35, -16, '#bab4aa', 0.98);
  pushOrientedBox(sec.matte, f, 36, 37.2, deckY, deckY + 4.8, -35, -16, '#bab4aa', 0.98);

  // Grid of sky-blue steel H-columns standing on tall poured-concrete pedestals (y = deckY..4.1m)
  const colUs = [-72, -48, -24, 0, 24, 48, 72];
  const colVs = [-36.5, -12.2, 12.2, 36.5];
  for (const cu of colUs) {
    for (const cv of colVs) {
      // Concrete pedestal
      pushOrientedBox(sec.matte, f, cu - 0.68, cu + 0.68, deckY, deckY + 2.45, cv - 0.68, cv + 0.68, '#b9b3a9', 0.98);
      // Sky-blue steel H-column
      pushOrientedBox(sec.steel, f, cu - 0.34, cu + 0.34, deckY + 2.45, colTop, cv - 0.34, cv + 0.34, '#4ab5dd', 1.04);
    }
    // White/silver open steel Warren roof trusses spanning across each bay
    for (let bi = 0; bi < 3; bi++) {
      const vL = colVs[bi];
      const vR = colVs[bi + 1];
      const vMid = (vL + vR) * 0.5;
      pushBeam(sec.steel, f.pt(cu, colTop, vL), f.pt(cu, colTop, vR), 0.35, 0.38, '#dce2e6');
      pushBeam(sec.steel, f.pt(cu, colTop, vL), f.pt(cu, ridgeTop - 0.35, vMid), 0.34, 0.34, '#dce2e6');
      pushBeam(sec.steel, f.pt(cu, colTop, vR), f.pt(cu, ridgeTop - 0.35, vMid), 0.34, 0.34, '#dce2e6');
      // Subtle yellow linear court light strip under truss
      pushOrientedBox(sec.lamp, f, cu - 0.25, cu + 0.25, colTop - 0.22, colTop, vMid - 4.5, vMid + 4.5, '#ffdf78', 0.95);
    }
  }

  // 3 parallel pitched gabled shed roofs in unmistakable bright sky-blue corrugated steel (#4ab5dd / #389ec7)
  for (let bi = 0; bi < 3; bi++) {
    const vL = colVs[bi] - 1.2;
    const vR = colVs[bi + 1] + 1.2;
    const vMid = (vL + vR) * 0.5;
    const slopeThick = 0.28;
    // Left roof slope
    pushHex(
      sec.steel,
      [
        f.pt(-hu - 1.0, colTop, vL),
        f.pt(hu + 1.0, colTop, vL),
        f.pt(hu + 1.0, ridgeTop, vMid),
        f.pt(-hu - 1.0, ridgeTop, vMid),
        f.pt(-hu - 1.0, colTop + slopeThick, vL),
        f.pt(hu + 1.0, colTop + slopeThick, vL),
        f.pt(hu + 1.0, ridgeTop + slopeThick, vMid),
        f.pt(-hu - 1.0, ridgeTop + slopeThick, vMid),
      ],
      '#4ab5dd',
      1.08,
      0.95,
      0.8,
    );
    // Right roof slope
    pushHex(
      sec.steel,
      [
        f.pt(-hu - 1.0, ridgeTop, vMid),
        f.pt(hu + 1.0, ridgeTop, vMid),
        f.pt(hu + 1.0, colTop, vR),
        f.pt(-hu - 1.0, colTop, vR),
        f.pt(-hu - 1.0, ridgeTop + slopeThick, vMid),
        f.pt(hu + 1.0, ridgeTop + slopeThick, vMid),
        f.pt(hu + 1.0, colTop + slopeThick, vR),
        f.pt(-hu - 1.0, colTop + slopeThick, vR),
      ],
      '#389ec7',
      1.08,
      0.95,
      0.8,
    );
    // Translucent pale ridge skylight strip
    pushOrientedBox(sec.glass, f, -hu + 4, hu - 4, ridgeTop + 0.22, ridgeTop + 0.65, vMid - 1.4, vMid + 1.4, '#cdebf7', 1.05);
  }

  // Iconic sky-blue entrance truss girder & 3D white block letters "PIER 2" (facing Brooklyn/East)
  pushOrientedBox(sec.steel, f, hu + 0.4, hu + 1.2, colTop - 0.1, colTop + 0.85, -14.0, 14.0, '#4ab5dd', 1.05);
  const letters: Array<'P' | 'I' | 'E' | 'R' | '2'> = ['P', 'I', 'E', 'R', '2'];
  const vPos = [7.8, 4.7, 1.6, -1.8, -6.2];
  for (let i = 0; i < letters.length; i++) {
    pushBlockLetter(sec.matte, f, hu + 0.8, colTop + 0.85, vPos[i], letters[i], '#f5f7f8');
  }
}

function buildPier3(sec: SectionAccum): void {
  const p3 = WATERFRONT_PIER_ZONES[5];
  pushPierSlab(sec.matte, sec.piling, p3.polygon, -8.5, p3.deckY, '#cbc5b9', '#979084', 12);
  pushPerimeterRailings(sec.steel, p3.polygon, p3.deckY, 1.15, '#d5dade', 6.5, new Set([3]));

  // Raised Central Lawn meadow framed by angled granite curbs
  const f = makeFrame(-73.99968, 40.69794, -20.5);
  pushOrientedBox(sec.matte, f, -42, 42, p3.deckY, p3.deckY + 0.48, -28, 28, '#9f998e', 0.98);
  pushOrientedBox(sec.matte, f, -40, 40, p3.deckY + 0.12, p3.deckY + 0.62, -26, 26, '#5f914c', 1.04);

  // Geometric stone & mirrored Pier 3 Labyrinth on east plaza (clearing Central Lawn curb at u=42)
  for (let r = 1; r <= 4; r++) {
    const s = r * 4.2;
    pushOrientedBox(sec.matte, f, 64 - s, 64 + s, p3.deckY + 0.05, p3.deckY + 0.42, -s, -s + 0.65, '#8e887f', 1.0);
    pushOrientedBox(sec.matte, f, 64 - s, 64 + s, p3.deckY + 0.05, p3.deckY + 0.42, s - 0.65, s, '#8e887f', 1.0);
  }
  // Sculptural granite blocks on west tip facing Lower Manhattan skyline
  for (const bv of [-14, -4, 6, 16]) {
    pushOrientedBox(sec.matte, f, -81.5, -78, p3.deckY, p3.deckY + 0.85, bv - 1.6, bv + 1.6, '#b6afa3', 1.02);
  }
  pushParkLamp(sec.steel, sec.lamp, -74.00072, 40.69802, p3.deckY);
  pushParkLamp(sec.steel, sec.lamp, -74.00034, 40.69862, p3.deckY);
}

// ============================================================================
// SECTION 3: Pier 4 Beach & Bird Island, Pier 5 & Marina, Pier 6 + Towers
// ============================================================================

function buildPier4AndBirdIsland(sec: SectionAccum): void {
  const p4 = WATERFRONT_PIER_ZONES[6];
  // Curved golden sand beach
  pushPierSlab(sec.matte, sec.piling, p4.polygon, -8.5, 1.15, '#d6c59f', '#8c816f', 16);
  // Timber kayak launch dock
  const kd = makeFrame(-73.99950, 40.69665, -22);
  pushOrientedBox(sec.matte, kd, -12, 12, -8.5, 0.85, -3.5, 3.5, '#8f6d4a', 1.0);

  // Offshore Bird Island sanctuary mound with riprap boulders & osprey nesting platform
  const bi = lngLatToLocal(-74.00010, 40.69695);
  pushCylinder(sec.matte, bi.x, -8.5, bi.z, 26, 20, 1.2, 14, '#736d64', 0.94, true);
  pushCylinder(sec.matte, bi.x, 1.1, bi.z, 19, 13, 2.7, 12, '#5e884a', 1.02, true);
  // Low native coastal shrub mounds
  pushCylinder(sec.matte, bi.x - 5, 2.5, bi.z + 3, 4.5, 2.2, 4.4, 7, '#4c733d', 1.0, true);
  pushCylinder(sec.matte, bi.x + 6, 2.5, bi.z - 2, 5.0, 2.6, 4.7, 7, '#648d4f', 1.0, true);
  // Tall wooden osprey nesting platform
  pushCylinder(sec.matte, bi.x, 2.2, bi.z, 0.25, 0.2, 9.8, 6, '#6e5239', 1.0, false);
  pushWorldBox(sec.matte, bi.x, 9.9, bi.z, 2.4, 0.35, 2.4, '#8a6c4c', 1.02);
}

function buildPier5AndMarina(sec: SectionAccum, boatAcc: GeomAccum): void {
  const p5 = WATERFRONT_PIER_ZONES[7];
  pushPierSlab(sec.matte, sec.piling, p5.polygon, -8.5, p5.deckY, '#c9c3b8', '#968f84', 12);
  pushPerimeterRailings(sec.steel, p5.polygon, p5.deckY, 1.15, '#d5dade', 6.5, new Set([3]));

  const f = makeFrame(-74.00166, 40.69487, -19.5);
  const deckY = p5.deckY;

  // 3 Full-Size Emerald AstroTurf Soccer Fields end-to-end with crisp white pitch markings & goals
  const fieldCentersU = [-54, 0, 54];
  for (const cu of fieldCentersU) {
    pushOrientedBox(sec.matte, f, cu - 24.5, cu + 24.5, deckY + 0.04, deckY + 0.12, -32, 32, '#438a40', 1.04);
    // White touchlines, center line & penalty boxes
    pushOrientedBox(sec.matte, f, cu - 24.2, cu + 24.2, deckY + 0.10, deckY + 0.14, -31.7, -31.2, '#f4f6f4');
    pushOrientedBox(sec.matte, f, cu - 24.2, cu + 24.2, deckY + 0.10, deckY + 0.14, 31.2, 31.7, '#f4f6f4');
    pushOrientedBox(sec.matte, f, cu - 24.2, cu - 23.7, deckY + 0.10, deckY + 0.14, -31.7, 31.7, '#f4f6f4');
    pushOrientedBox(sec.matte, f, cu + 23.7, cu + 24.2, deckY + 0.10, deckY + 0.14, -31.7, 31.7, '#f4f6f4');
    pushOrientedBox(sec.matte, f, cu - 24.0, cu + 24.0, deckY + 0.10, deckY + 0.14, -0.22, 0.22, '#f4f6f4');
    // Soccer goals
    for (const gv of [-30.6, 30.6]) {
      pushOrientedBox(sec.steel, f, cu - 3.6, cu + 3.6, deckY + 2.4, deckY + 2.58, gv - 0.12, gv + 0.12, '#f2f4f6');
      pushOrientedBox(sec.steel, f, cu - 3.6, cu - 3.42, deckY + 0.1, deckY + 2.5, gv - 0.12, gv + 0.12, '#f2f4f6');
      pushOrientedBox(sec.steel, f, cu + 3.42, cu + 3.6, deckY + 0.1, deckY + 2.5, gv - 0.12, gv + 0.12, '#f2f4f6');
    }
  }
  // Slender perimeter netting poles & stadium floodlight masts
  for (const cu of [-82, -27, 27, 82]) {
    for (const cv of [-35.5, 35.5]) {
      const p = f.pt(cu, deckY, cv);
      pushCylinder(sec.steel, p.x, deckY, p.z, 0.22, 0.16, deckY + 13.5, 6, '#bfc8cf', 1.0, false);
      pushOrientedBox(sec.lamp, f, cu - 0.8, cu + 0.8, deckY + 13.2, deckY + 14.0, cv - 0.5, cv + 0.5, '#fff4cf', 1.0);
    }
  }

  // Picnic Peninsula: light-blue sunshade canopies on east end of Pier 5 (+u toward Furman St / Boathouse)
  for (let i = 0; i < 4; i++) {
    const pv = -24 + i * 15;
    pushOrientedBox(sec.steel, f, 83, 91, deckY + 2.8, deckY + 3.05, pv - 3.6, pv + 3.6, '#5cb5db', 1.05);
    pushOrientedBox(sec.steel, f, 86.8, 87.2, deckY, deckY + 2.8, pv - 0.2, pv + 0.2, '#4a5459');
  }

  // Pier 5 Boathouse (BIN 3423338, 57m × 23.3m, h=5.2m, -110.1°)
  const bh = makeFrame(-73.99904, 40.69480, -110.1);
  pushOrientedBox(sec.steel, bh, -28.0, 28.0, -8.5, 5.1, -11.0, 11.0, '#2e3338', 0.96);
  pushOrientedBox(sec.glass, bh, -27.2, 27.2, 0.8, 4.1, -11.2, 11.2, '#54788c', 0.98);
  // Overhanging warm timber soffit
  pushOrientedBox(sec.matte, bh, -29.2, 29.2, 4.3, 4.75, -12.2, 12.2, '#a37245', 1.02);

  // ONE°15 Brooklyn Marina: wave-attenuator pier & floating finger slips north of Pier 5
  const waA = lngLatToLocal(-74.00244, 40.69567);
  const waB = lngLatToLocal(-74.00110, 40.69685);
  pushBeam(sec.matte, { x: waA.x, y: 0.9, z: waA.z }, { x: waB.x, y: 0.9, z: waB.z }, 3.8, 2.2, '#b3aca0');
  const dA = lngLatToLocal(-74.00150, 40.69542);
  const dB = lngLatToLocal(-74.00028, 40.69648);
  pushBeam(sec.matte, { x: dA.x, y: 0.55, z: dA.z }, { x: dB.x, y: 0.55, z: dB.z }, 2.6, 0.9, '#9f7c56');

  // 22 stylized white sailboats & yachts with tall slender masts in bobbing group
  for (let i = 0; i < 22; i++) {
    const row = i % 2;
    const t = (Math.floor(i / 2) + 0.5) / 11;
    const bx = dA.x + (dB.x - dA.x) * t + (row === 0 ? -10 : 10);
    const bz = dA.z + (dB.z - dA.z) * t + (row === 0 ? -6 : 6);
    const boatLen = 7.5 + (i % 4) * 2.1;
    const boatW = 2.6 + (i % 3) * 0.5;
    const bf = makeFrame(-74.00150, 40.69542, row === 0 ? -135 : 45);
    const boatPt: Vec3 = { x: bx, y: 0.65, z: bz };
    const localB: LocalFrame = { ...bf, cx: bx, cz: bz, pt: (u, y, v) => ({ x: bx + bf.ux * u + bf.vx * v, y, z: bz + bf.uz * u + bf.vz * v }) };
    pushOrientedBox(boatAcc, localB, -boatLen * 0.5, boatLen * 0.5, -0.4, 0.95, -boatW * 0.5, boatW * 0.5, '#f2f4f5', 1.04);
    pushOrientedBox(boatAcc, localB, -boatLen * 0.25, boatLen * 0.22, 0.95, 1.85, -boatW * 0.36, boatW * 0.36, '#395569', 0.96);
    if (i % 3 !== 0) {
      pushCylinder(boatAcc, boatPt.x, 0.9, boatPt.z, 0.11, 0.06, 11.5 + (i % 3) * 2.2, 5, '#dce2e6', 1.05, false);
    }
  }
}

function buildPier6(sec: SectionAccum, boatAcc: GeomAccum): void {
  const p6 = WATERFRONT_PIER_ZONES[8];
  pushPierSlab(sec.matte, sec.piling, p6.polygon, -8.5, p6.deckY, '#cec7ba', '#989185', 12);

  // Signature sky-blue perimeter steel trellis/railing frames along Pier 6 edges!
  pushPerimeterRailings(sec.steel, p6.polygon, p6.deckY, 3.2, '#5dbce0', 9.0, new Set([3]));

  const f = makeFrame(-74.00265, 40.69322, -19.8);
  const deckY = p6.deckY;

  // Liberty Lawn (lush green western triangular lawn)
  const llPoly: ReadonlyArray<readonly [number, number]> = [
    [-74.00382, 40.69324],
    [-74.00260, 40.69278],
    [-74.00342, 40.69390],
  ];
  pushPolyOverlay(sec.matte, llPoly, deckY + 0.08, '#528c42', 1.04);

  // Colorful Flower Field meadow beds (gold / lavender / sage)
  const ffColors = ['#e0b84c', '#8c72b8', '#689e52', '#d97a68'];
  for (let i = 0; i < 4; i++) {
    pushOrientedBox(sec.matte, f, -38 + i * 16, -24 + i * 16, deckY + 0.06, deckY + 0.35, -18, 12, ffColors[i], 1.04);
  }

  // 3 Sand Volleyball Courts with white nets & poles
  for (let i = 0; i < 3; i++) {
    const cu = 26 + i * 17;
    pushOrientedBox(sec.matte, f, cu - 7.5, cu + 7.5, deckY + 0.05, deckY + 0.14, -22, -4, '#e3d2ab', 1.02);
    pushOrientedBox(sec.steel, f, cu - 0.15, cu + 0.15, deckY + 1.4, deckY + 2.45, -21.5, -4.5, '#f0f2f4', 1.0);
    pushOrientedBox(sec.steel, f, cu - 0.15, cu + 0.15, deckY + 0.1, deckY + 2.6, -21.8, -21.4, '#cfd6db');
    pushOrientedBox(sec.steel, f, cu - 0.15, cu + 0.15, deckY + 0.1, deckY + 2.6, -4.6, -4.2, '#cfd6db');
  }

  // Fornino Pizza Pavilion (BIN 3397706, 19.1m × 18.0m, h=3.6m) w/ rooftop terrace & coral umbrellas
  const fn = makeFrame(-74.00167, 40.69293, -23.7);
  pushOrientedBox(sec.matte, fn, -9.5, 9.5, deckY, deckY + 3.6, -9.0, 9.0, '#966d48', 1.0);
  pushOrientedBox(sec.glass, fn, -9.7, 9.7, deckY + 0.6, deckY + 3.1, -9.2, 9.2, '#4f6d7d', 0.96);
  pushOrientedBox(sec.glass, fn, -9.5, 9.5, deckY + 3.6, deckY + 4.7, -9.0, 9.0, '#b5d6e3', 1.04);
  for (const [uu, vv] of [[-4.5, -4], [4.5, -4], [-4.5, 4], [4.5, 4]]) {
    const up = fn.pt(uu, deckY + 3.6, vv);
    pushCylinder(sec.steel, up.x, deckY + 3.6, up.z, 0.08, 0.08, deckY + 6.0, 5, '#464a4e', 1.0, false);
    pushCylinder(sec.matte, up.x, deckY + 5.7, up.z, 2.2, 0.25, deckY + 6.6, 8, '#eb6e78', 1.06, true);
  }

  // NYC Ferry Pier 6 / Atlantic Ave Landing on south edge (+v extends SSW into water)
  const fy = makeFrame(-74.00220, 40.69257, -19.8);
  pushOrientedBox(sec.matte, fy, -12, 12, -8.5, 1.5, 8, 18, '#b8b2a8', 0.96);
  pushOrientedBox(sec.steel, fy, -9, 9, 1.5, 5.2, 10, 16, '#eef2f5', 1.06);
  pushOrientedBox(sec.glass, fy, -8.5, 8.5, 1.8, 4.4, 9.9, 16.1, '#6290a8', 0.96);
  pushBeam(sec.steel, fy.pt(0, 1.7, -1), fy.pt(0, 1.5, 9), 2.5, 0.3, '#88939a');
  for (const du of [-13.5, 13.5]) {
    const dp = fy.pt(du, 0, 14);
    pushCylinder(sec.piling, dp.x, -8.5, dp.z, 0.55, 0.45, 4.5, 7, '#2d2824', 0.95, true);
  }

  // Pilot Oyster Bar 2-masted historic sailing schooner moored along NW edge of Pier 6
  const sc = makeFrame(-74.00336, 40.69408, -20);
  pushOrientedBox(boatAcc, sc, -18, 18, -0.5, 2.1, -4.4, 4.4, '#362d27', 0.96);
  pushOrientedBox(boatAcc, sc, -14, 13, 2.1, 2.8, -3.6, 3.6, '#b88b5a', 1.02);
  pushCylinder(boatAcc, sc.pt(-6, 2.1, 0).x, 2.1, sc.pt(-6, 2.1, 0).z, 0.24, 0.14, 21.0, 6, '#7a5837', 1.0, false);
  pushCylinder(boatAcc, sc.pt(7, 2.1, 0).x, 2.1, sc.pt(7, 2.1, 0).z, 0.24, 0.14, 19.5, 6, '#7a5837', 1.0, false);
}

function buildOneBrooklynBridgePark(sec: SectionAccum): void {
  // --- One Brooklyn Bridge Park (BIN 3393008, 113.4m × 104.2m, h=58.2m, 69.9°) ---
  const ob = makeFrame(-74.00015, 40.69351, 69.9);
  pushOrientedBox(sec.matte, ob, -56.5, 56.5, -8.0, 56.0, -51.5, 51.5, '#dad5cb', 0.98);
  // Harbor-facing dark recessed window grid bands (14 industrial stories)
  for (let fy2 = 5.5; fy2 < 54.0; fy2 += 3.9) {
    pushOrientedBox(sec.glass, ob, -56.68, 56.68, fy2 - 1.25, fy2 + 1.25, -51.68, 51.68, '#3f525e', 0.95);
  }
  // Pronounced vertical concrete pilasters on main facades
  for (let u = -50; u <= 50; u += 10) {
    pushOrientedBox(sec.matte, ob, u - 0.95, u + 0.95, -8.0, 56.4, -52.1, 52.1, '#e1dcd2', 1.02);
  }
  // Rooftop mechanical penthouse & parapet
  pushOrientedBox(sec.matte, ob, -57.2, 57.2, 55.6, 57.2, -52.2, 52.2, '#c8c2b7', 1.0);
  pushOrientedBox(sec.matte, ob, -28, 28, 56.0, 62.5, -18, 18, '#cbc6bc', 0.98);
}

function buildQuayTower(sec: SectionAccum): void {
  // --- Quay Tower (BIN 3426346, 39.6m × 23.2m, h=96.0m, -19.1°) ---
  const qt = makeFrame(-74.00068, 40.69284, -19.1);
  // Opaque dark-charcoal interior core slightly inset inside translucent glass curtain wall
  pushOrientedBox(sec.matte, qt, -19.0, 19.0, -8.0, 94.6, -10.8, 10.8, '#1f262c', 0.95);
  // Soaring 28-story warm burnished copper-bronze metallic facade grid over tinted glass
  pushOrientedBox(sec.glass, qt, -19.6, 19.6, -8.0, 95.0, -11.4, 11.4, '#364d5e', 0.98);
  // Horizontal copper-bronze spandrel bands on every floor
  for (let y = 4.0; y <= 94.0; y += 3.4) {
    pushOrientedBox(sec.steel, qt, -20.0, 20.0, y - 0.48, y + 0.48, -11.85, 11.85, '#a8643c', 1.04);
  }
  // Vertical copper-bronze framing fins
  for (let u = -19.6; u <= 19.6; u += 4.9) {
    pushOrientedBox(sec.steel, qt, u - 0.42, u + 0.42, -8.0, 95.4, -12.0, 12.0, '#8f5130', 1.02);
  }
  // Copper-clad penthouse crown & planted roof terrace
  pushOrientedBox(sec.steel, qt, -17.5, 17.5, 95.0, 100.8, -10.2, 10.2, '#a36038', 1.04);
  pushOrientedBox(sec.matte, qt, -16.5, 16.5, 95.0, 95.6, -9.2, 9.2, '#5a8849', 1.04);
}

function buildTheLanding(sec: SectionAccum): void {
  // --- The Landing (BIN 3424597, 39.7m × 23.1m, h=47.2m, -110.2°) ---
  const tl = makeFrame(-74.00016, 40.69241, -110.2);
  pushOrientedBox(sec.matte, tl, -19.6, 19.6, -8.0, 45.8, -11.4, 11.4, '#6b493c', 0.98);
  pushOrientedBox(sec.glass, tl, -19.75, 19.75, 3.0, 44.8, -11.55, 11.55, '#3b4d5a', 0.96);
  // Crisp pale limestone grid mullions
  for (let y = 3.2; y <= 45.0; y += 3.6) {
    pushOrientedBox(sec.matte, tl, -20.0, 20.0, y - 0.35, y + 0.35, -11.8, 11.8, '#dfd8ca', 1.02);
  }
  for (let u = -19.6; u <= 19.6; u += 6.5) {
    pushOrientedBox(sec.matte, tl, u - 0.38, u + 0.38, 2.8, 45.8, -11.85, 11.85, '#dfd8ca', 1.02);
  }
  // Stepped mechanical penthouse
  pushOrientedBox(sec.matte, tl, -12.0, 12.0, 45.8, 51.2, -7.5, 7.5, '#cec7ba', 1.0);
}

// ============================================================================
// Factory Entry Point
// ============================================================================

interface PierZoneRuntime {
  zone: WaterfrontPierZone;
  baseDeckY: number;
  group: THREE.Group;
  samplePts: Array<readonly [number, number]>;
}

interface BuildingRuntime {
  group: THREE.Group;
  samplePts: Array<readonly [number, number]>;
  maxLift: number;
}

function makePolygonSamplePoints(
  poly: ReadonlyArray<readonly [number, number]>,
): Array<readonly [number, number]> {
  const pts: Array<readonly [number, number]> = [];
  if (poly.length === 0) return pts;
  let sumLng = 0;
  let sumLat = 0;
  for (let i = 0; i < poly.length; i++) {
    sumLng += poly[i][0];
    sumLat += poly[i][1];
  }
  const cLng = sumLng / poly.length;
  const cLat = sumLat / poly.length;
  const inset = (lng: number, lat: number): readonly [number, number] => [
    lng + (cLng - lng) * 0.25,
    lat + (cLat - lat) * 0.25,
  ];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    pts.push(inset(a[0], a[1]));
    pts.push(inset((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5));
  }
  pts.push([cLng, cLat]);
  return pts;
}

function makeBuildingSamplePoints(
  lng: number,
  lat: number,
  dLng: number,
  dLat: number,
): Array<readonly [number, number]> {
  return [
    [lng, lat],
    [lng - dLng, lat - dLat],
    [lng + dLng, lat - dLat],
    [lng + dLng, lat + dLat],
    [lng - dLng, lat + dLat],
  ];
}

const BASE_PIER_DECK_Y: readonly number[] = WATERFRONT_PIER_ZONES.map((z) => z.deckY);

export function createBrooklynWaterfront(): BrooklynWaterfrontHandle {
  const root = new THREE.Group();
  root.name = 'brooklyn-waterfront';
  const mats = createMaterials();

  const pierRuntimes: PierZoneRuntime[] = [];
  const buildingRuntimes: BuildingRuntime[] = [];
  const bobbingMeshes: THREE.Mesh[] = [];

  if (customColliders.beginSource('brooklyn-waterfront')) {
    const addFrameBox = (
      lng: number,
      lat: number,
      degCCW: number,
      halfU: number,
      halfV: number,
      label: string,
    ) => {
      const f = makeFrame(lng, lat, degCCW);
      customColliders.addObb('brooklyn-waterfront', f.cx, f.cz, halfU, halfV, f.ux, f.uz, f.vx, f.vz, label);
    };
    // Jane's Carousel glass pavilion (DUMBO waterfront)
    addFrameBox(-73.99238, 40.70444, -0.1, 10.8, 10.95, "Jane's Carousel pavilion");
    // Fulton Ferry NYC Ferry canopy, Fireboat House & River Cafe floating barge
    addFrameBox(-73.99502, 40.70372, -118, 5.5, 2.4, 'Fulton Ferry terminal');
    addFrameBox(-73.99413, 40.70349, 87.9, 4.75, 3.8, 'Fireboat House');
    addFrameBox(-73.99476, 40.70383, -117.6, 19.0, 11.5, 'The River Café');
    // Main Street Pirate Ship hull (blue safety pad & beacon south of hull stay walkable!)
    addFrameBox(-73.99005, 40.70435, 12, 6.4, 2.6, 'Main Street Pirate Ship');
  }

  const buildPierZoneGroup = (
    zoneIdx: number,
    builder: (sec: SectionAccum, zoneGroup: THREE.Group) => void,
  ): THREE.Group => {
    const zone = WATERFRONT_PIER_ZONES[zoneIdx];
    const baseDeckY = BASE_PIER_DECK_Y[zoneIdx];
    zone.deckY = baseDeckY;
    const sec = makeSectionAccum();
    const extras = new THREE.Group();
    extras.name = `${zone.id}-extras`;
    builder(sec, extras);
    const zoneGroup = finalizeSection(`waterfront-zone-${zone.id}`, sec, mats);
    if (extras.children.length > 0) {
      zoneGroup.add(extras);
    }
    pierRuntimes.push({
      zone,
      baseDeckY,
      group: zoneGroup,
      samplePts: makePolygonSamplePoints(zone.polygon),
    });
    return zoneGroup;
  };

  const buildLandBuildingGroup = (
    name: string,
    builder: (sec: SectionAccum) => void,
    samplePts: Array<readonly [number, number]>,
    maxLift = 8.0,
  ): THREE.Group => {
    const sec = makeSectionAccum();
    builder(sec);
    const bGroup = finalizeSection(`waterfront-bldg-${name}`, sec, mats);
    buildingRuntimes.push({ group: bGroup, samplePts, maxLift });
    return bGroup;
  };

  // Section 1: DUMBO + Empire-Fulton Ferry + Fulton Ferry Landing
  const g1 = new THREE.Group();
  g1.name = 'waterfront-dumbo-fulton';
  let carouselSpinner!: THREE.Group;

  g1.add(
    buildPierZoneGroup(0, (sec) => buildFultonFerryAndRiverCafe(sec)),
    buildPierZoneGroup(1, (sec, extras) => {
      carouselSpinner = buildJanesCarousel(sec, mats, extras);
    }),
    buildPierZoneGroup(2, (sec) => buildPebbleBeachAndMainStPark(sec)),
    buildLandBuildingGroup('empire-stores', buildEmpireStores, makeBuildingSamplePoints(-73.99167, 40.70362, 0.00045, 0.00018), 7.0),
    buildLandBuildingGroup('st-anns', buildStAnnsWarehouse, makeBuildingSamplePoints(-73.99297, 40.70366, 0.00018, 0.00018), 7.0),
    buildLandBuildingGroup('clocktower', buildClocktowerBuilding, makeBuildingSamplePoints(-73.99021, 40.70356, 0.00018, 0.00020), 7.0),
  );

  // Section 2: Piers 1, 2, 3 + 1 Hotel / Pierhouse + Squibb Park Bridge
  const g2 = new THREE.Group();
  g2.name = 'waterfront-piers-1-3';
  const squibbSec = makeSectionAccum();
  buildSquibbParkBridge(squibbSec);
  const squibbGroup = finalizeSection('waterfront-squibb-bridge', squibbSec, mats);

  g2.add(
    buildPierZoneGroup(3, (sec) => buildPier1(sec)),
    buildPierZoneGroup(4, (sec) => buildPier2(sec)),
    buildPierZoneGroup(5, (sec) => buildPier3(sec)),
    buildLandBuildingGroup('1hotel-pierhouse-north', buildOneHotelPierhouseNorth, makeBuildingSamplePoints(-73.99586, 40.70160, 0.00015, 0.00032), 7.0),
    buildLandBuildingGroup('pierhouse-south', buildPierhouseSouth, makeBuildingSamplePoints(-73.99638, 40.70047, 0.00015, 0.00024), 7.0),
    squibbGroup,
  );

  // Section 3: Pier 4 Beach & Bird Island, Pier 5 & Marina, Pier 6 + Towers
  const g3 = new THREE.Group();
  g3.name = 'waterfront-piers-4-6';

  const p5BoatsAcc = makeAccum();
  const p6BoatsAcc = makeAccum();

  g3.add(
    buildPierZoneGroup(6, (sec) => buildPier4AndBirdIsland(sec)),
    buildPierZoneGroup(7, (sec) => {
      buildPier5AndMarina(sec, p5BoatsAcc);
    }),
    buildPierZoneGroup(8, (sec) => {
      buildPier6(sec, p6BoatsAcc);
    }),
    buildLandBuildingGroup('one-bbp', buildOneBrooklynBridgePark, makeBuildingSamplePoints(-74.00015, 40.69351, 0.00038, 0.00032), 8.5),
    buildLandBuildingGroup('quay-tower', buildQuayTower, makeBuildingSamplePoints(-74.00068, 40.69284, 0.00015, 0.00010), 8.5),
    buildLandBuildingGroup('the-landing', buildTheLanding, makeBuildingSamplePoints(-74.00016, 40.69241, 0.00012, 0.00012), 8.5),
  );

  // Keep bobbing marina sailboats & Pilot Oyster Bar schooner at sea level (y = 0)
  // so they always sit flush on the East River surface regardless of pier elevation.
  const p5Boats = makeMesh(p5BoatsAcc, mats.steel, 'waterfront-pier5-boats');
  if (p5Boats) {
    g3.add(p5Boats);
    bobbingMeshes.push(p5Boats);
  }
  const p6Boats = makeMesh(p6BoatsAcc, mats.steel, 'waterfront-pier6-boats');
  if (p6Boats) {
    g3.add(p6Boats);
    bobbingMeshes.push(p6Boats);
  }

  root.add(g1, g2, g3);

  const reground = (getTerrainY: (lng: number, lat: number) => number): void => {
    for (let i = 0; i < pierRuntimes.length; i++) {
      const rt = pierRuntimes[i];
      let maxTerrainY = 0;
      for (let j = 0; j < rt.samplePts.length; j++) {
        const [lng, lat] = rt.samplePts[j];
        const y = getTerrainY(lng, lat);
        if (Number.isFinite(y) && y > maxTerrainY) {
          maxTerrainY = y;
        }
      }
      const targetY = Math.min(3.5, Math.max(rt.baseDeckY, maxTerrainY + 0.25));
      rt.group.position.y = targetY - rt.baseDeckY;
      rt.zone.deckY = targetY;
    }

    for (let i = 0; i < buildingRuntimes.length; i++) {
      const b = buildingRuntimes[i];
      let maxTerrainY = 0;
      for (let j = 0; j < b.samplePts.length; j++) {
        const [lng, lat] = b.samplePts[j];
        const y = getTerrainY(lng, lat);
        if (Number.isFinite(y) && y > maxTerrainY) {
          maxTerrainY = y;
        }
      }
      b.group.position.y = Math.min(b.maxLift, Math.max(0, maxTerrainY));
    }

    root.updateMatrixWorld(true);
  };

  const animate = (dt: number, time: number): void => {
    carouselSpinner.rotation.y += dt * 0.38;
    const bob = Math.sin(time * 1.15) * 0.14;
    for (let i = 0; i < bobbingMeshes.length; i++) {
      bobbingMeshes[i].position.y = bob;
    }
  };

  return { group: root, animate, reground };
}
