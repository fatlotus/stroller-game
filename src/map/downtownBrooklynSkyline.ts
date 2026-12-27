import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

/**
 * NYC DoITT BINs replaced by bespoke architectural models in the Downtown Brooklyn skyline
 * so generic DoITT extrusions never overlap or Z-fight with them.
 */
export const DOWNTOWN_BROOKLYN_CUSTOM_BINS: ReadonlySet<string> = new Set([
  '3000370', // The Brooklyn Tower (9 DeKalb Ave)
  '3059183', // Williamsburgh Savings Bank Tower (One Hanson Place)
  '3396962', // Brooklyn Point (138 Willoughby St)
  '3397720', // AVA DoBro (100 Willoughby St)
  '3329438', // 11 Hoyt Street
  '3429595', // The Everly / 180 Ashland
  '3424451', // 388 Bridge Street
  '3418263', // The Hub (333 Schermerhorn St)
  '3430107', // The Brook (589 Fulton St)
  '3424470', // The Ashland (250 Ashland Pl)
  '3426190', // City Point Tower Two
  '3397861', // City Point Tower One
  '3397012', // The Brooklyner (111 Lawrence St)
  '3424477', // 570 Fulton
  '3429537', // 505 State St / Alloy
  '3430308', // 1 Willoughby Square
  '3391840', // Toren
  '3429042', // 101 Fleet Place
  '3426373', // 180 Myrtle / Fleet cluster
  '3428715', // 300 Ashland
  '3347736', // MetroTech / Jay St tower
  '3000259', // 2 MetroTech / Jay St
  '3393888', // Myrtle/Flatbush tower
  '3394020', // Flatbush corridor tower
  '3392968', // Tillary/Flatbush tower
]);

export interface DowntownBrooklynSkylineHandle {
  group: THREE.Group;
  bounds: THREE.Box3;
  dispose: () => void;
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

  pushQuad(acc, p4[0], p4[1], p4[2], p7[0], p7[1], p7[2], p6[0], p6[1], p6[2], p5[0], p5[1], p5[2], 0, 1, 0, rt, gt, bt);
  const nPx = nxf(1, 0);
  pushQuad(acc, p1[0], p1[1], p1[2], p5[0], p5[1], p5[2], p6[0], p6[1], p6[2], p2[0], p2[1], p2[2], nPx[0], 0, nPx[1], rs1, gs1, bs1);
  const nNx = nxf(-1, 0);
  pushQuad(acc, p3[0], p3[1], p3[2], p7[0], p7[1], p7[2], p4[0], p4[1], p4[2], p0[0], p0[1], p0[2], nNx[0], 0, nNx[1], rs2, gs2, bs2);
  const nPz = nxf(0, 1);
  pushQuad(acc, p2[0], p2[1], p2[2], p6[0], p6[1], p6[2], p7[0], p7[1], p7[2], p3[0], p3[1], p3[2], nPz[0], 0, nPz[1], rs3, gs3, bs3);
  const nNz = nxf(0, -1);
  pushQuad(acc, p0[0], p0[1], p0[2], p4[0], p4[1], p4[2], p5[0], p5[1], p5[2], p1[0], p1[1], p1[2], nNz[0], 0, nNz[1], rs4, gs4, bs4);
}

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
  geo.computeBoundingBox();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/**
 * The Brooklyn Tower (9 DeKalb Ave, BIN 3000370) — 325m supertall hero landmark!
 * Historic white marble Dime Savings Bank rotunda base crowned by a dramatic fluted
 * matte-charcoal & bronze hexagonal shaft, tiered setbacks, and glowing crown lattice.
 */
function buildBrooklynTower(
  matteAcc: GeomAccum,
  glassAcc: GeomAccum,
  bronzeAcc: GeomAccum,
  lightAcc: GeomAccum,
): void {
  const { x, z } = lngLatToLocal(-73.98253, 40.69035);
  const rot = (12 * Math.PI) / 180;
  const baseY = -8;
  const groundTop = 12;

  // Classic Dime Savings Bank white marble podium & colonnaded rotunda
  pushBox(matteAcc, x, baseY, z, 52, 26, 44, rot, '#ded8cd');
  pushFrustum(matteAcc, x - 6, groundTop, z + 4, 21, 21, 18, 12, rot, '#e6e0d5', 1.06);
  // Gilded copper bank rotunda dome
  pushFrustum(bronzeAcc, x - 6, groundTop + 18, z + 4, 17, 9, 8, 12, rot, '#7a6347', 1.12);

  // Dark glass podium collar transition (y = 26..58)
  pushFrustum(glassAcc, x, 18, z, 23, 21, 44, 6, rot, '#222b36', 1.04);

  // Main hexagonal tapered charcoal-glass shaft (y = 62..255m)
  pushFrustum(glassAcc, x, 62, z, 20.5, 16.5, 193, 6, rot, '#27313d', 1.08);
  // Dramatic stepped upper shaft (y = 255..302m)
  pushFrustum(glassAcc, x, 255, z, 15.8, 12.6, 47, 6, rot, '#2d3744', 1.10);
  // Fluted chamfered bronze-and-glass crown lantern (y = 302..337m)
  pushFrustum(bronzeAcc, x, 302, z, 12.6, 9.6, 35, 6, rot, '#8c6e46', 1.16);

  // Vertical bronze interlocking pilaster fins accentuating the Brooklyn Tower silhouette
  for (let i = 0; i < 6; i++) {
    const a = rot + (i / 6) * Math.PI * 2;
    const fx = x + Math.cos(a) * 19.5;
    const fz = z + Math.sin(a) * 19.5;
    pushBox(bronzeAcc, fx, 26, fz, 2.4, 228, 3.0, -a, '#7d623e', 1.12, 0.94);

    const fx2 = x + Math.cos(a) * 14.8;
    const fz2 = z + Math.sin(a) * 14.8;
    pushBox(bronzeAcc, fx2, 252, fz2, 1.8, 52, 2.2, -a, '#947448', 1.15, 0.96);

    const cx = x + Math.cos(a + Math.PI / 6) * 11.2;
    const cz = z + Math.sin(a + Math.PI / 6) * 11.2;
    pushBox(bronzeAcc, cx, 300, cz, 1.2, 38, 1.6, -(a + Math.PI / 6), '#a88452', 1.18, 0.98);
  }

  // Horizontal bronze band rings echoing its signature Gothic-Art-Deco rhythm
  for (const bandY of [62, 118, 174, 228, 255, 302, 326]) {
    const rad = bandY < 240 ? 20.6 - (bandY - 62) * 0.02 : bandY < 295 ? 16.0 : 12.4;
    pushFrustum(bronzeAcc, x, bandY, z, rad, rad * 0.98, 2.8, 6, rot, '#8d6f45', 1.12);
  }

  // Warm illuminated crown band + aviation beacon at 337m tip
  pushFrustum(lightAcc, x, 333, z, 9.2, 8.6, 3.6, 6, rot, '#ffe4a8', 1.0);
  pushBox(lightAcc, x, 337, z, 2.6, 4.8, 2.6, 0, '#ff6d52', 1.0, 1.0);
}

/**
 * Williamsburgh Savings Bank Tower / One Hanson Place (BIN 3059183) — 157.5m Fort Greene icon!
 * Neo-Romanesque buff-limestone stepped shaft, 4 glowing illuminated clock faces, and gilded gold dome.
 */
function buildOneHansonPlace(
  matteAcc: GeomAccum,
  glassAcc: GeomAccum,
  bronzeAcc: GeomAccum,
  lightAcc: GeomAccum,
): void {
  const { x, z } = lngLatToLocal(-73.97771, 40.68552);
  const rot = (30 * Math.PI) / 180;
  const baseY = -8;

  // Monumental arched limestone base (y = -8..48m)
  pushBox(matteAcc, x, baseY, z, 36, 56, 30, rot, '#d6cab5');
  // Recessed dark arched banking hall window accents
  pushBox(glassAcc, x, 14, z, 36.8, 22, 16, rot, '#2f3d4a', 1.02);
  pushBox(glassAcc, x, 14, z, 18, 22, 30.8, rot, '#2f3d4a', 1.02);

  // Mid-tier setback limestone shaft (y = 48..106m)
  pushBox(matteAcc, x, 48, z, 26, 58, 24, rot, '#dfd4c1');
  // Corner piers
  pushBox(matteAcc, x, 106, z, 22, 24, 22, rot, '#e5dbc9');
  // Clock-tower crown section (y = 130..146m)
  pushBox(matteAcc, x, 130, z, 16.5, 16, 16.5, rot, '#ebe2d1');

  // Four iconic glowing 17-foot clock faces facing all 4 cardinal directions
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const clockOffsets: ReadonlyArray<readonly [number, number, number]> = [
    [0, 8.6, 0],
    [0, -8.6, 0],
    [8.6, 0, Math.PI / 2],
    [-8.6, 0, Math.PI / 2],
  ];
  for (const [lx, lz, extraRot] of clockOffsets) {
    const cx = x + lx * cos + lz * sin;
    const cz = z - lx * sin + lz * cos;
    pushBox(lightAcc, cx, 134.5, cz, 5.8, 5.8, 1.0, rot + extraRot, '#fff2c2', 1, 1);
    pushBox(bronzeAcc, cx, 136.8, cz, 0.8, 2.2, 1.2, rot + extraRot, '#3a3026', 1, 1);
  }

  // Cornice collar + recessed observation lantern
  pushBox(matteAcc, x, 146, z, 18.0, 2.6, 18.0, rot, '#cfc3ae');
  pushFrustum(matteAcc, x, 148.6, z, 7.6, 7.2, 8.4, 8, rot, '#dfd5c3', 1.08);
  // Gleaming gilded copper-gold dome (y = 157..169m)!
  pushFrustum(bronzeAcc, x, 157, z, 7.6, 5.4, 5.5, 12, rot, '#d4a644', 1.18);
  pushFrustum(bronzeAcc, x, 162.5, z, 5.4, 2.2, 4.2, 12, rot, '#e2b855', 1.2);
  pushFrustum(bronzeAcc, x, 166.7, z, 2.2, 0.3, 3.2, 10, rot, '#f0cc6c', 1.2);
}

interface TowerSpec {
  bin: string;
  label: string;
  lng: number;
  lat: number;
  w: number;
  d: number;
  h: number; // height above Brooklyn terrain (~12m)
  rotDeg: number;
  hex: string;
  mat: 'matte' | 'glass' | 'bronze';
  setback?: { fracH: number; scale: number; hex?: string; mat?: 'matte' | 'glass' | 'bronze' };
  bandHex?: string;
  crown?: 'flat' | 'pyramid' | 'lantern';
  beacon?: boolean;
}

const DOWNTOWN_TOWERS: ReadonlyArray<TowerSpec> = [
  // Brooklyn Point (138 Willoughby St) — 227m sculpted warm limestone & glass
  {
    bin: '3396962',
    label: 'Brooklyn Point',
    lng: -73.98297,
    lat: 40.69179,
    w: 36,
    d: 32,
    h: 227,
    rotDeg: 2,
    hex: '#d2cabd',
    mat: 'matte',
    setback: { fracH: 0.72, scale: 0.78, hex: '#4f6478', mat: 'glass' },
    bandHex: '#e6dfd3',
    crown: 'flat',
    beacon: true,
  },
  // AVA DoBro (100 Willoughby St) — 191m glass & crisp white horizontal bands
  {
    bin: '3397720',
    label: 'AVA DoBro',
    lng: -73.98501,
    lat: 40.69173,
    w: 34,
    d: 28,
    h: 191,
    rotDeg: 2,
    hex: '#7da0bd',
    mat: 'glass',
    setback: { fracH: 0.80, scale: 0.82, hex: '#d8dee3', mat: 'matte' },
    bandHex: '#dce2e7',
  },
  // 11 Hoyt Street — 189m Studio Gang scalloped pale precast concrete
  {
    bin: '3329438',
    label: '11 Hoyt St',
    lng: -73.98497,
    lat: 40.68979,
    w: 44,
    d: 30,
    h: 189,
    rotDeg: 28,
    hex: '#dfd9ce',
    mat: 'matte',
    setback: { fracH: 0.65, scale: 0.76, hex: '#ebe6dc', mat: 'matte' },
    bandHex: '#cbc2b5',
  },
  // The Everly / 180 Ashland — 186m dark bronze & glass right across from Fort Greene Park
  {
    bin: '3429595',
    label: 'The Everly',
    lng: -73.97895,
    lat: 40.68913,
    w: 30,
    d: 26,
    h: 186,
    rotDeg: 18,
    hex: '#3b4958',
    mat: 'glass',
    setback: { fracH: 0.78, scale: 0.82, hex: '#705841', mat: 'bronze' },
    bandHex: '#7d634a',
    beacon: true,
  },
  // 388 Bridge Street — 181m dark bronze & glass setback tower
  {
    bin: '3424451',
    label: '388 Bridge St',
    lng: -73.98580,
    lat: 40.69164,
    w: 32,
    d: 28,
    h: 181,
    rotDeg: 2,
    hex: '#6d5e52',
    mat: 'bronze',
    setback: { fracH: 0.72, scale: 0.78, hex: '#485b6d', mat: 'glass' },
  },
  // The Hub (333 Schermerhorn St) — 176m charcoal & blue glass
  {
    bin: '3418263',
    label: 'The Hub',
    lng: -73.98088,
    lat: 40.68725,
    w: 32,
    d: 28,
    h: 176,
    rotDeg: 29,
    hex: '#4e6375',
    mat: 'glass',
    setback: { fracH: 0.82, scale: 0.76, hex: '#3e4750', mat: 'matte' },
    crown: 'lantern',
  },
  // The Brook (589 Fulton St) — 175m warm bronze glass
  {
    bin: '3430107',
    label: 'The Brook',
    lng: -73.98194,
    lat: 40.68986,
    w: 30,
    d: 26,
    h: 175,
    rotDeg: 18,
    hex: '#7e6a57',
    mat: 'bronze',
    setback: { fracH: 0.74, scale: 0.80, hex: '#637a8f', mat: 'glass' },
  },
  // The Ashland (250 Ashland Pl) — 173m terracotta/concrete & glass BAM tower
  {
    bin: '3424470',
    label: 'The Ashland',
    lng: -73.97909,
    lat: 40.68751,
    w: 32,
    d: 28,
    h: 173,
    rotDeg: 20,
    hex: '#c8bfb2',
    mat: 'matte',
    setback: { fracH: 0.76, scale: 0.74, hex: '#889eaf', mat: 'glass' },
    bandHex: '#a39889',
  },
  // City Point Tower Two
  {
    bin: '3426190',
    label: 'City Point Tower Two',
    lng: -73.98429,
    lat: 40.69118,
    w: 30,
    d: 28,
    h: 168,
    rotDeg: 2,
    hex: '#6a89a4',
    mat: 'glass',
    setback: { fracH: 0.75, scale: 0.82 },
    bandHex: '#c8d2dc',
  },
  // The Brooklyner (111 Lawrence St)
  {
    bin: '3397012',
    label: 'The Brooklyner',
    lng: -73.98576,
    lat: 40.69295,
    w: 30,
    d: 26,
    h: 160,
    rotDeg: 2,
    hex: '#c9b79f',
    mat: 'matte',
    setback: { fracH: 0.82, scale: 0.78, hex: '#d8c9b4', mat: 'matte' },
  },
  // 570 Fulton
  {
    bin: '3424477',
    label: '570 Fulton St',
    lng: -73.98158,
    lat: 40.68904,
    w: 28,
    d: 24,
    h: 152,
    rotDeg: 28,
    hex: '#5f7487',
    mat: 'glass',
    setback: { fracH: 0.78, scale: 0.76 },
  },
  // 505 State St / Alloy
  {
    bin: '3429537',
    label: '505 State St',
    lng: -73.97933,
    lat: 40.68568,
    w: 28,
    d: 24,
    h: 149,
    rotDeg: 28,
    hex: '#e4e0d8',
    mat: 'matte',
    setback: { fracH: 0.72, scale: 0.82, hex: '#9ab0c1', mat: 'glass' },
  },
  // City Point Tower One
  {
    bin: '3397861',
    label: 'City Point Tower One',
    lng: -73.98333,
    lat: 40.69083,
    w: 28,
    d: 24,
    h: 143,
    rotDeg: 2,
    hex: '#7e97ab',
    mat: 'glass',
    bandHex: '#d5dde4',
  },
  // 1 Willoughby Square — signature cobalt glazed terracotta & glass
  {
    bin: '3430308',
    label: '1 Willoughby Square',
    lng: -73.98668,
    lat: 40.69248,
    w: 36,
    d: 26,
    h: 135,
    rotDeg: 2,
    hex: '#466a8f',
    mat: 'glass',
    setback: { fracH: 0.74, scale: 0.82, hex: '#38587a', mat: 'glass' },
    bandHex: '#5a7ea3',
  },
  // 101 Fleet Place
  {
    bin: '3429042',
    label: '101 Fleet Place',
    lng: -73.97984,
    lat: 40.69182,
    w: 28,
    d: 24,
    h: 126,
    rotDeg: 2,
    hex: '#9da9b3',
    mat: 'glass',
    setback: { fracH: 0.8, scale: 0.78 },
  },
  // 180 Myrtle / Fleet cluster
  {
    bin: '3426373',
    label: '180 Myrtle Ave',
    lng: -73.98016,
    lat: 40.69166,
    w: 26,
    d: 24,
    h: 125,
    rotDeg: 2,
    hex: '#c4b8a8',
    mat: 'matte',
  },
  // Toren
  {
    bin: '3391840',
    label: 'Toren',
    lng: -73.98029,
    lat: 40.68957,
    w: 26,
    d: 24,
    h: 120,
    rotDeg: 2,
    hex: '#2d3339',
    mat: 'glass',
    bandHex: '#dce2e6',
    crown: 'pyramid',
  },
  // 300 Ashland
  {
    bin: '3428715',
    label: '300 Ashland Pl',
    lng: -73.97846,
    lat: 40.68617,
    w: 32,
    d: 24,
    h: 111,
    rotDeg: 28,
    hex: '#c7bcae',
    mat: 'matte',
    setback: { fracH: 0.72, scale: 0.78, hex: '#889fb3', mat: 'glass' },
  },
  // MetroTech / Jay St skyline anchors
  {
    bin: '3347736',
    label: 'Jay St Tower',
    lng: -73.98735,
    lat: 40.69457,
    w: 36,
    d: 30,
    h: 140,
    rotDeg: 2,
    hex: '#8498aa',
    mat: 'glass',
  },
  {
    bin: '3000259',
    label: 'MetroTech Plaza',
    lng: -73.98758,
    lat: 40.69425,
    w: 34,
    d: 28,
    h: 134,
    rotDeg: 2,
    hex: '#c7c1b6',
    mat: 'matte',
  },
  {
    bin: '3393888',
    label: 'Flatbush & Myrtle East',
    lng: -73.98268,
    lat: 40.69441,
    w: 30,
    d: 26,
    h: 130,
    rotDeg: 2,
    hex: '#7e93a6',
    mat: 'glass',
  },
  {
    bin: '3394020',
    label: 'Flatbush Corridor Tower',
    lng: -73.98254,
    lat: 40.69343,
    w: 30,
    d: 26,
    h: 128,
    rotDeg: 2,
    hex: '#b9b0a4',
    mat: 'matte',
  },
  {
    bin: '3392968',
    label: 'Tillary & Flatbush Tower',
    lng: -73.98367,
    lat: 40.69521,
    w: 32,
    d: 26,
    h: 128,
    rotDeg: 2,
    hex: '#698196',
    mat: 'glass',
  },
];

export function createDowntownBrooklynSkyline(): DowntownBrooklynSkylineHandle {
  const group = new THREE.Group();
  group.name = 'downtown-brooklyn-skyline';

  const matteAcc = makeAccum();
  const glassAcc = makeAccum();
  const bronzeAcc = makeAccum();
  const lightAcc = makeAccum();

  buildBrooklynTower(matteAcc, glassAcc, bronzeAcc, lightAcc);
  buildOneHansonPlace(matteAcc, glassAcc, bronzeAcc, lightAcc);

  const pickAcc = (kind: 'matte' | 'glass' | 'bronze') =>
    kind === 'glass' ? glassAcc : kind === 'bronze' ? bronzeAcc : matteAcc;

  for (let i = 0; i < DOWNTOWN_TOWERS.length; i++) {
    const t = DOWNTOWN_TOWERS[i];
    const { x, z } = lngLatToLocal(t.lng, t.lat);
    const rot = (t.rotDeg * Math.PI) / 180;
    const baseY = -8;
    const terrainOffset = 12;
    const totalH = t.h + terrainOffset - baseY;
    const target = pickAcc(t.mat);

    if (t.setback) {
      const lowerH = totalH * t.setback.fracH;
      const upperH = totalH - lowerH;
      pushBox(target, x, baseY, z, t.w, lowerH, t.d, rot, t.hex);
      if (t.bandHex) {
        pushBox(matteAcc, x, baseY + lowerH - 1.2, z, t.w + 1.1, 2.4, t.d + 1.1, rot, t.bandHex);
      }
      const upperAcc = pickAcc(t.setback.mat ?? t.mat);
      pushBox(
        upperAcc,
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
      pushBox(target, x, baseY, z, t.w, totalH, t.d, rot, t.hex);
    }

    if (t.bandHex) {
      for (const frac of [0.28, 0.52]) {
        const by = baseY + totalH * frac;
        pushBox(matteAcc, x, by, z, t.w + 0.8, 1.8, t.d + 0.8, rot, t.bandHex);
      }
    }

    const topY = terrainOffset + t.h;
    const cScale = t.setback ? t.setback.scale : 1.0;
    const topR = Math.min(t.w, t.d) * 0.5 * cScale;

    if (t.crown === 'pyramid') {
      pushFrustum(bronzeAcc, x, topY, z, topR * 1.1, 0.5, 12, 4, rot + Math.PI / 4, '#6b7e8e', 1.12);
    } else if (t.crown === 'lantern') {
      pushBox(glassAcc, x, topY, z, t.w * cScale * 0.72, 9, t.d * cScale * 0.72, rot, '#7fa0bc', 1.12);
      pushBox(lightAcc, x, topY + 7.2, z, t.w * cScale * 0.74, 1.6, t.d * cScale * 0.74, rot, '#fff0c4', 1, 1);
    }

    if (t.beacon) {
      pushBox(lightAcc, x, topY + 1, z, 2.2, 3.8, 2.2, 0, '#ff7759', 1, 1);
    }
  }

  // Register solid OBB footprints so players strolling into Downtown Brooklyn collide accurately
  if (customColliders.beginSource('downtown-brooklyn-skyline')) {
    const btPos = lngLatToLocal(-73.98253, 40.69035);
    customColliders.addBox('downtown-brooklyn-skyline', btPos.x, btPos.z, 52, 44, (12 * Math.PI) / 180, 'The Brooklyn Tower');
    const ohPos = lngLatToLocal(-73.97771, 40.68552);
    customColliders.addBox('downtown-brooklyn-skyline', ohPos.x, ohPos.z, 36, 30, (30 * Math.PI) / 180, 'One Hanson Place');
    for (let i = 0; i < DOWNTOWN_TOWERS.length; i++) {
      const t = DOWNTOWN_TOWERS[i];
      const pos = lngLatToLocal(t.lng, t.lat);
      customColliders.addBox('downtown-brooklyn-skyline', pos.x, pos.z, t.w, t.d, (t.rotDeg * Math.PI) / 180, t.label);
    }
  }

  const matteMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const glassMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#b2cce0',
    shininess: 56,
  });
  const bronzeMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#d6b67c',
    shininess: 46,
  });
  const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true });

  const matteMesh = makeMesh(matteAcc, matteMat, 'dobro-skyline-matte');
  const glassMesh = makeMesh(glassAcc, glassMat, 'dobro-skyline-glass');
  const bronzeMesh = makeMesh(bronzeAcc, bronzeMat, 'dobro-skyline-bronze');
  const lightMesh = makeMesh(lightAcc, lightMat, 'dobro-skyline-lights');

  const bounds = new THREE.Box3();
  for (const m of [matteMesh, glassMesh, bronzeMesh, lightMesh]) {
    if (m) {
      group.add(m);
      if (m.geometry.boundingBox) {
        bounds.union(m.geometry.boundingBox);
      }
    }
  }

  group.updateMatrixWorld(true);
  group.matrixAutoUpdate = false;

  const dispose = () => {
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });
  };

  return { group, bounds, dispose };
}
