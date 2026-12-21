import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';

export interface ManhattanSkylineHandle {
  group: THREE.Group;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
  idx: number[];
}

const _tmpColor = new THREE.Color();

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], col: [], idx: [] };
}

function hexRgb(hex: string, shade = 1.0): [number, number, number] {
  _tmpColor.set(hex);
  return [_tmpColor.r * shade, _tmpColor.g * shade, _tmpColor.b * shade];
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
  yBot: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  rotY: number,
  hex: string,
  shadeTop = 1.08,
  shadeSide = 0.94,
): void {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const yTop = yBot + h;
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);

  const xf = (lx: number, y: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    y,
    cz - lx * sin + lz * cos,
  ];
  const nxf = (lx: number, lz: number): [number, number] => [
    lx * cos + lz * sin,
    -lx * sin + lz * cos,
  ];

  const [rt, gt, bt] = hexRgb(hex, shadeTop);
  const [rs1, gs1, bs1] = hexRgb(hex, shadeSide * 1.06);
  const [rs2, gs2, bs2] = hexRgb(hex, shadeSide * 0.88);
  const [rs3, gs3, bs3] = hexRgb(hex, shadeSide * 0.98);
  const [rs4, gs4, bs4] = hexRgb(hex, shadeSide * 0.84);

  const p0 = xf(-hw, yBot, -hd);
  const p1 = xf(hw, yBot, -hd);
  const p2 = xf(hw, yBot, hd);
  const p3 = xf(-hw, yBot, hd);
  const p4 = xf(-hw, yTop, -hd);
  const p5 = xf(hw, yTop, -hd);
  const p6 = xf(hw, yTop, hd);
  const p7 = xf(-hw, yTop, hd);

  // Top (+y)
  pushQuad(acc, p4[0], p4[1], p4[2], p7[0], p7[1], p7[2], p6[0], p6[1], p6[2], p5[0], p5[1], p5[2], 0, 1, 0, rt, gt, bt);
  // +X
  const nPx = nxf(1, 0);
  pushQuad(acc, p1[0], p1[1], p1[2], p5[0], p5[1], p5[2], p6[0], p6[1], p6[2], p2[0], p2[1], p2[2], nPx[0], 0, nPx[1], rs1, gs1, bs1);
  // -X
  const nNx = nxf(-1, 0);
  pushQuad(acc, p3[0], p3[1], p3[2], p7[0], p7[1], p7[2], p4[0], p4[1], p4[2], p0[0], p0[1], p0[2], nNx[0], 0, nNx[1], rs2, gs2, bs2);
  // +Z
  const nPz = nxf(0, 1);
  pushQuad(acc, p2[0], p2[1], p2[2], p6[0], p6[1], p6[2], p7[0], p7[1], p7[2], p3[0], p3[1], p3[2], nPz[0], 0, nPz[1], rs3, gs3, bs3);
  // -Z
  const nNz = nxf(0, -1);
  pushQuad(acc, p0[0], p0[1], p0[2], p4[0], p4[1], p4[2], p5[0], p5[1], p5[2], p1[0], p1[1], p1[2], nNz[0], 0, nNz[1], rs4, gs4, bs4);
}

/**
 * Push a tapered prism / frustum (n-sided cylinder or chamfered spire / pyramid).
 */
function pushFrustum(
  acc: GeomAccum,
  cx: number,
  yBot: number,
  cz: number,
  rBot: number,
  rTop: number,
  h: number,
  sides: number,
  rotY: number,
  hex: string,
  shadeTop = 1.08,
): void {
  const yTop = yBot + h;
  const [rt, gt, bt] = hexRgb(hex, shadeTop);

  for (let i = 0; i < sides; i++) {
    const a0 = rotY + (i / sides) * Math.PI * 2;
    const a1 = rotY + ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const nz = Math.sin(am);
    // Gentle directional shading around prism faces so towers read cleanly at distance
    const dirShade = 0.86 + 0.18 * (0.5 + 0.5 * (nx * 0.7 - nz * 0.7));
    const [rs, gs, bs] = hexRgb(hex, dirShade);

    const bx0 = cx + c0 * rBot;
    const bz0 = cz + s0 * rBot;
    const bx1 = cx + c1 * rBot;
    const bz1 = cz + s1 * rBot;

    if (rTop <= 0.02) {
      pushTri(acc, bx0, yBot, bz0, cx, yTop, cz, bx1, yBot, bz1, nx, 0.35, nz, rs, gs, bs);
    } else {
      const tx0 = cx + c0 * rTop;
      const tz0 = cz + s0 * rTop;
      const tx1 = cx + c1 * rTop;
      const tz1 = cz + s1 * rTop;
      pushQuad(acc, bx0, yBot, bz0, tx0, yTop, tz0, tx1, yTop, tz1, bx1, yBot, bz1, nx, 0.12, nz, rs, gs, bs);
      pushTri(acc, cx, yTop, cz, tx1, yTop, tz1, tx0, yTop, tz0, 0, 1, 0, rt, gt, bt);
    }
  }
}

function makeMesh(acc: GeomAccum, mat: THREE.Material, name: string): THREE.Mesh | null {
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
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

interface TowerSpec {
  lng: number;
  lat: number;
  w: number;
  d: number;
  h: number;
  rotDeg: number;
  hex: string;
  glass?: boolean;
  setback?: { fracH: number; scale: number; hex?: string };
  crown?: 'flat' | 'pyramid' | 'green-pyramid' | 'dome' | 'spire';
  spireH?: number;
  beacon?: boolean;
}

// Simplified architectural Lower Manhattan skyline + Midtown distant anchors
// Positioned at real GPS coordinates across the East River from Brooklyn Heights Promenade
const MANHATTAN_TOWERS: ReadonlyArray<TowerSpec> = [
  // 3 World Trade Center
  { lng: -74.0117, lat: 40.7109, w: 46, d: 40, h: 329, rotDeg: 29, hex: '#8ba4b8', glass: true, setback: { fracH: 0.78, scale: 0.82 } },
  // 4 World Trade Center
  { lng: -74.0119, lat: 40.7101, w: 42, d: 38, h: 298, rotDeg: 29, hex: '#9db4c7', glass: true },
  // 7 World Trade Center
  { lng: -74.0122, lat: 40.7134, w: 44, d: 36, h: 226, rotDeg: 29, hex: '#88a3b8', glass: true },
  // 70 Pine Street (Art Deco limestone + glowing crown + spire)
  { lng: -74.0076, lat: 40.7064, w: 36, d: 34, h: 256, rotDeg: 28, hex: '#d4cab8', setback: { fracH: 0.68, scale: 0.66 }, crown: 'spire', spireH: 34, beacon: true },
  // 40 Wall Street (limestone shaft + iconic green copper pyramid roof)
  { lng: -74.0098, lat: 40.7068, w: 36, d: 36, h: 238, rotDeg: 28, hex: '#cfc5b2', setback: { fracH: 0.72, scale: 0.72 }, crown: 'green-pyramid', spireH: 45 },
  // 8 Spruce Street / Beekman Tower (shimmering stainless steel)
  { lng: -74.0056, lat: 40.7109, w: 36, d: 32, h: 265, rotDeg: 28, hex: '#b8c3cc', glass: true, setback: { fracH: 0.75, scale: 0.76 } },
  // Woolworth Building (cream terracotta + green copper crown)
  { lng: -74.0083, lat: 40.7124, w: 38, d: 32, h: 208, rotDeg: 28, hex: '#dfd7c6', setback: { fracH: 0.56, scale: 0.58 }, crown: 'green-pyramid', spireH: 33 },
  // 30 Park Place (Four Seasons)
  { lng: -74.0093, lat: 40.7131, w: 32, d: 30, h: 282, rotDeg: 28, hex: '#d8cfc0', setback: { fracH: 0.76, scale: 0.74 } },
  // 28 Liberty Street
  { lng: -74.0088, lat: 40.7079, w: 54, d: 30, h: 248, rotDeg: 28, hex: '#5f6c78', glass: true },
  // 140 Broadway
  { lng: -74.0102, lat: 40.7091, w: 46, d: 28, h: 209, rotDeg: 28, hex: '#434b54', glass: true },
  // One New York Plaza (Battery Park waterfront)
  { lng: -74.0118, lat: 40.7022, w: 56, d: 40, h: 237, rotDeg: 18, hex: '#88949e', glass: true },
  // 2 New York Plaza
  { lng: -74.0109, lat: 40.7028, w: 48, d: 38, h: 162, rotDeg: 18, hex: '#6c7985', glass: true },
  // 55 Water Street (massive East River waterfront landmark)
  { lng: -74.0090, lat: 40.7032, w: 72, d: 44, h: 209, rotDeg: 26, hex: '#b6afa4', setback: { fracH: 0.62, scale: 0.72 } },
  // 32 Old Slip
  { lng: -74.0084, lat: 40.7042, w: 46, d: 38, h: 175, rotDeg: 26, hex: '#9ba9b6', glass: true, setback: { fracH: 0.78, scale: 0.78 } },
  // 111 Wall St / 100 Wall / 120 Wall St (East River Wall St pierfront)
  { lng: -74.0068, lat: 40.7048, w: 42, d: 34, h: 152, rotDeg: 28, hex: '#8f9fad', glass: true },
  { lng: -74.0064, lat: 40.7055, w: 36, d: 32, h: 148, rotDeg: 28, hex: '#c8bfb0', setback: { fracH: 0.72, scale: 0.70 } },
  { lng: -74.0074, lat: 40.7053, w: 40, d: 34, h: 168, rotDeg: 28, hex: '#778a9c', glass: true },
  // 180 Maiden Lane / 199 Water / 1 Seaport
  { lng: -74.0056, lat: 40.7062, w: 44, d: 36, h: 169, rotDeg: 28, hex: '#8ea3b5', glass: true },
  { lng: -74.0051, lat: 40.7069, w: 42, d: 34, h: 146, rotDeg: 28, hex: '#b8aa99' },
  { lng: -74.0046, lat: 40.7077, w: 34, d: 30, h: 185, rotDeg: 28, hex: '#87a1b6', glass: true },
  // 60 Wall St & 20 Exchange Place
  { lng: -74.0083, lat: 40.7061, w: 44, d: 36, h: 227, rotDeg: 28, hex: '#9aa8b4', glass: true, crown: 'pyramid', spireH: 18 },
  { lng: -74.0096, lat: 40.7055, w: 34, d: 32, h: 226, rotDeg: 28, hex: '#d3c9b7', setback: { fracH: 0.70, scale: 0.68 } },
  // 17 State St & Battery Park cluster
  { lng: -74.0138, lat: 40.7031, w: 36, d: 32, h: 165, rotDeg: 15, hex: '#7e9bb3', glass: true },
  { lng: -74.0132, lat: 40.7044, w: 42, d: 36, h: 186, rotDeg: 22, hex: '#c5bcb0' },
  { lng: -74.0114, lat: 40.7046, w: 44, d: 36, h: 196, rotDeg: 25, hex: '#6c7e8f', glass: true },
  { lng: -74.0124, lat: 40.7068, w: 40, d: 34, h: 205, rotDeg: 28, hex: '#8b99a6', glass: true },
  // Brookfield Place / 200 West St (iconic pyramid & dome crowns west of WTC)
  { lng: -74.0155, lat: 40.7138, w: 50, d: 38, h: 228, rotDeg: 18, hex: '#8fa5b8', glass: true },
  { lng: -74.0153, lat: 40.7120, w: 42, d: 42, h: 225, rotDeg: 18, hex: '#bfb5a8', crown: 'pyramid', spireH: 22 },
  { lng: -74.0154, lat: 40.7104, w: 42, d: 42, h: 196, rotDeg: 18, hex: '#c2b9ac', crown: 'dome', spireH: 18 },
  // 125 Greenwich / Trinity Place
  { lng: -74.0126, lat: 40.7088, w: 28, d: 28, h: 278, rotDeg: 28, hex: '#7e97ad', glass: true },
  // Municipal Building / Civic Center near Brooklyn Bridge
  { lng: -74.0040, lat: 40.7128, w: 52, d: 36, h: 177, rotDeg: 28, hex: '#d4cbbd', setback: { fracH: 0.72, scale: 0.56 }, crown: 'pyramid', spireH: 20 },
  // Distant Midtown skyline anchors visible looking North from the Promenade
  { lng: -73.9857, lat: 40.7484, w: 54, d: 42, h: 381, rotDeg: 29, hex: '#cfc8bc', setback: { fracH: 0.76, scale: 0.55 }, crown: 'spire', spireH: 62, beacon: true },
  { lng: -73.9754, lat: 40.7516, w: 42, d: 42, h: 268, rotDeg: 29, hex: '#d0d4d8', glass: true, setback: { fracH: 0.72, scale: 0.62 }, crown: 'spire', spireH: 51 },
];

/**
 * One World Trade Center (Freedom Tower) — signature chamfered/octagonal tapered glass tower + spire.
 */
function buildOneWtc(matteAcc: GeomAccum, glassAcc: GeomAccum, lightAcc: GeomAccum): void {
  const { x, z } = lngLatToLocal(-74.01337, 40.71274);
  const rot = (29 * Math.PI) / 180;
  // Concrete/glass square podium base (y = -4 .. 56m)
  pushBox(matteAcc, x, -4, z, 56, 60, 56, rot, '#7c8d9e');
  // Main chamfered tapered 8-sided glass shaft (y = 56 .. 417m)
  pushFrustum(glassAcc, x, 56, z, 37, 25, 361, 8, rot + Math.PI / 8, '#8eb2cf', 1.12);
  // Bright silver communications parapet ring at 417m
  pushFrustum(matteAcc, x, 417, z, 25, 22, 10, 8, rot + Math.PI / 8, '#d4dce3', 1.10);
  // Iconic 124m silver spire rising to 541m
  pushFrustum(matteAcc, x, 427, z, 5.2, 0.8, 114, 6, rot, '#dce3ea', 1.12);
  // Glowing white/amber aviation beacon at 541m tip
  pushBox(lightAcc, x, 536, z, 3.6, 8.0, 3.6, 0, '#fff4cc', 1, 1);
}

/**
 * Simplified, iconic Statue of Liberty on Liberty Island ([-74.0445, 40.6892])
 * clearly recognizable across NY Harbor from the Brooklyn Heights Promenade.
 */
function buildStatueOfLiberty(matteAcc: GeomAccum, lightAcc: GeomAccum): void {
  const { x, z } = lngLatToLocal(-74.0445, 40.6892);
  // Face East-Northeast toward Brooklyn & Lower Manhattan Harbor
  const rot = (-35 * Math.PI) / 180;
  const patina = '#5fa38b';
  const patinaLight = '#71b59d';
  const granite = '#c4baa8';
  const graniteDark = '#a89f8e';
  const gold = '#e5b84c';

  // Liberty Island seawall plinth & green lawn (y = -4 .. 4m)
  pushFrustum(matteAcc, x, -4, z, 72, 68, 7.5, 10, rot, '#628550', 1.04);
  // Fort Wood star-shaped granite bastion (2 overlapped rotated squares = 8-point star)
  pushBox(matteAcc, x, 3.5, z, 42, 9.5, 42, rot, graniteDark);
  pushBox(matteAcc, x, 3.5, z, 42, 9.5, 42, rot + Math.PI / 4, granite);

  // Classical stepped granite pedestal (y = 13 .. 47m)
  pushBox(matteAcc, x, 13, z, 24, 8, 24, rot, granite);
  pushBox(matteAcc, x, 21, z, 19, 20, 19, rot, '#cec5b4');
  // Recessed dark colonnade band & observation balcony cornice
  pushBox(matteAcc, x, 37, z, 19.8, 3.5, 19.8, rot, '#7d7568');
  pushBox(matteAcc, x, 41, z, 21.5, 3.2, 21.5, rot, granite);
  pushBox(matteAcc, x, 44.2, z, 16.5, 3.0, 16.5, rot, '#cfc6b6');

  // Lady Liberty verdigris copper sculpture (y = 47 .. 93m)
  // Flowing tapered draped robe skirt (y = 47 .. 72m)
  pushFrustum(matteAcc, x, 47.2, z, 7.8, 5.2, 24.8, 8, rot, patina, 1.06);
  // Draped upper torso & shoulders (y = 72 .. 80m)
  pushFrustum(matteAcc, x, 72.0, z, 5.4, 4.6, 8.2, 8, rot, patinaLight, 1.08);
  // Head & neck (y = 80 .. 84.8m)
  pushFrustum(matteAcc, x, 80.2, z, 2.3, 2.1, 4.6, 8, rot, patina, 1.08);

  // Iconic 7-ray radiant crown halo
  for (let i = 0; i < 7; i++) {
    const a = rot + ((i - 3) / 6) * Math.PI * 0.9;
    const dx = Math.cos(a) * 3.2;
    const dz = -Math.sin(a) * 3.2;
    pushBox(matteAcc, x + dx, 83.6, z + dz, 0.7, 3.4, 0.7, a, patinaLight);
  }

  // Left arm cradling the Declaration tablet
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const leftX = x - 5.0 * cos;
  const leftZ = z + 5.0 * sin;
  pushBox(matteAcc, leftX, 71.5, leftZ, 3.2, 7.8, 2.0, rot + 0.2, patina);

  // Raised right arm holding the torch high above the crown (y = 78 .. 92m)
  const armX = x + 4.8 * cos;
  const armZ = z - 4.8 * sin;
  pushFrustum(matteAcc, armX, 77.5, armZ, 2.0, 1.4, 13.5, 6, rot, patinaLight, 1.06);

  // Torch balcony & gilded bronze torch cup
  pushFrustum(matteAcc, armX, 90.8, armZ, 2.4, 1.8, 2.2, 8, rot, gold, 1.12);
  // Glowing warm-gold flame beacon visible across NY Harbor!
  pushFrustum(lightAcc, armX, 93.0, armZ, 1.7, 0.2, 5.2, 6, rot, '#ffe47a', 1.0);
}

export function createManhattanSkyline(): ManhattanSkylineHandle {
  const group = new THREE.Group();
  group.name = 'manhattan-skyline-and-liberty';

  const matteAcc = makeAccum();
  const glassAcc = makeAccum();
  const lightAcc = makeAccum();

  buildOneWtc(matteAcc, glassAcc, lightAcc);
  buildStatueOfLiberty(matteAcc, lightAcc);

  for (let i = 0; i < MANHATTAN_TOWERS.length; i++) {
    const t = MANHATTAN_TOWERS[i];
    const { x, z } = lngLatToLocal(t.lng, t.lat);
    const rot = (t.rotDeg * Math.PI) / 180;
    const targetAcc = t.glass ? glassAcc : matteAcc;

    const baseY = -6;
    const totalBodyH = t.h + 6;
    if (t.setback) {
      const lowerH = totalBodyH * t.setback.fracH;
      const upperH = totalBodyH - lowerH;
      pushBox(targetAcc, x, baseY, z, t.w, lowerH, t.d, rot, t.hex);
      pushBox(
        targetAcc,
        x,
        baseY + lowerH,
        z,
        t.w * t.setback.scale,
        upperH,
        t.d * t.setback.scale,
        rot,
        t.setback.hex ?? t.hex,
      );
    } else {
      pushBox(targetAcc, x, baseY, z, t.w, totalBodyH, t.d, rot, t.hex);
    }

    const crownScale = t.setback ? t.setback.scale : 1.0;
    const topR = Math.min(t.w, t.d) * 0.5 * crownScale;

    if (t.crown === 'pyramid' || t.crown === 'green-pyramid') {
      const crownHex = t.crown === 'green-pyramid' ? '#5c937e' : t.hex;
      const pyrH = t.spireH ? t.spireH * 0.55 : 18;
      pushFrustum(matteAcc, x, t.h, z, topR * 1.15, 0.5, pyrH, 4, rot + Math.PI / 4, crownHex, 1.10);
      if (t.spireH && t.spireH > 25) {
        pushFrustum(matteAcc, x, t.h + pyrH * 0.85, z, 1.4, 0.3, t.spireH * 0.55, 4, rot, '#cfd6dc');
      }
    } else if (t.crown === 'dome') {
      pushFrustum(matteAcc, x, t.h, z, topR * 0.95, topR * 0.62, 10, 8, rot, '#98a6b0');
      pushFrustum(matteAcc, x, t.h + 10, z, topR * 0.62, 0.5, 9, 8, rot, '#aebbc4');
    } else if (t.crown === 'spire' && t.spireH) {
      pushFrustum(matteAcc, x, t.h, z, topR * 0.65, topR * 0.25, t.spireH * 0.35, 6, rot, '#d8d2c5');
      pushFrustum(matteAcc, x, t.h + t.spireH * 0.35, z, 2.4, 0.4, t.spireH * 0.65, 6, rot, '#dde3e8');
    }

    if (t.beacon) {
      const tipY = t.h + (t.spireH ?? 0);
      pushBox(lightAcc, x, tipY - 3, z, 3.0, 5.5, 3.0, 0, '#ffe8b5', 1, 1);
    }
  }

  const matteMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const glassMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#a9c6de',
    shininess: 48,
  });
  const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true });

  const matteMesh = makeMesh(matteAcc, matteMat, 'manhattan-skyline-matte');
  const glassMesh = makeMesh(glassAcc, glassMat, 'manhattan-skyline-glass');
  const lightMesh = makeMesh(lightAcc, lightMat, 'manhattan-skyline-lights');

  if (matteMesh) group.add(matteMesh);
  if (glassMesh) group.add(glassMesh);
  if (lightMesh) group.add(lightMesh);

  group.updateMatrixWorld(true);
  group.matrixAutoUpdate = false;

  return { group };
}
