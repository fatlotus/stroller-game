import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

export type PlaygroundVariant = 'fort' | 'classic' | 'tot' | 'waterfront';

export interface PlaygroundSpec {
  id: string;
  name: string;
  lng: number;
  lat: number;
  angleDeg: number; // rotation in map plane (CCW degrees)
  variant: PlaygroundVariant;
  halfU: number;
  halfV: number;
  fixedY?: number; // when placed on a pier deck (e.g. Pier 6)
  accentHex: string;
}

export interface PlaygroundZoneHandle {
  id: string;
  object: THREE.Group;
  bounds: THREE.Box3;
}

export interface BrooklynPlaygroundsHandle {
  group: THREE.Group;
  zones: PlaygroundZoneHandle[];
  animate: (dt: number, time: number, playerX: number, playerZ: number, cameraMode: string) => void;
  dispose: () => void;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  col: number[];
}

/**
 * 12 real-life Brooklyn neighborhood playgrounds built with the reusable 3D playground factory.
 * (Fort Greene Fort Playground, DeKalb Tot Lot, Domino Park Playground, and Main Street Pirate
 * Ship Playground are already modeled inside their bespoke park modules.)
 */
export const BROOKLYN_PLAYGROUND_SPECS: ReadonlyArray<PlaygroundSpec> = [
  // Brooklyn Heights / DUMBO
  {
    id: 'bh-pierrepont-playground',
    name: 'Pierrepont Playground',
    lng: -73.99755,
    lat: 40.69620,
    angleDeg: -20,
    variant: 'tot',
    halfU: 8.5,
    halfV: 7.0,
    accentHex: '#4f8096',
  },
  {
    id: 'bh-adam-yauch-playground',
    name: 'Adam Yauch Park Playground',
    lng: -73.99885,
    lat: 40.69175,
    angleDeg: -20,
    variant: 'classic',
    halfU: 12.0,
    halfV: 9.0,
    accentHex: '#c87c52',
  },
  {
    id: 'bh-pier6-playground',
    name: 'Pier 6 Playgrounds (Swing Valley)',
    lng: -74.00235,
    lat: 40.69290,
    angleDeg: -20,
    variant: 'waterfront',
    halfU: 11.5,
    halfV: 8.0,
    fixedY: 1.65,
    accentHex: '#5dbce0',
  },
  // Park Slope
  {
    id: 'ps-jj-byrne-playground',
    name: 'J.J. Byrne Playground',
    lng: -73.98455,
    lat: 40.67288,
    angleDeg: -29,
    variant: 'fort',
    halfU: 15.0,
    halfV: 11.0,
    accentHex: '#4f7d58',
  },
  {
    id: 'ps-park-slope-playground',
    name: 'Park Slope Playground',
    lng: -73.97865,
    lat: 40.67668,
    angleDeg: -29,
    variant: 'classic',
    halfU: 12.0,
    halfV: 9.0,
    accentHex: '#5c8498',
  },
  {
    id: 'ps-harmony-playground',
    name: 'Harmony Playground',
    lng: -73.97765,
    lat: 40.66590,
    angleDeg: -29,
    variant: 'fort',
    halfU: 14.5,
    halfV: 11.0,
    accentHex: '#d99848',
  },
  {
    id: 'ps-third-st-playground',
    name: 'Third Street Playground',
    lng: -73.97370,
    lat: 40.66825,
    angleDeg: -29,
    variant: 'classic',
    halfU: 11.0,
    halfV: 8.5,
    accentHex: '#69946b',
  },
  // Williamsburg
  {
    id: 'wb-mccarren-playground',
    name: 'McCarren Park Playground (Abate)',
    lng: -73.95165,
    lat: 40.71965,
    angleDeg: -22,
    variant: 'fort',
    halfU: 15.0,
    halfV: 11.5,
    accentHex: '#d95d39',
  },
  {
    id: 'wb-sheridan-playground',
    name: 'William Sheridan Playground',
    lng: -73.96438,
    lat: 40.71540,
    angleDeg: -22,
    variant: 'classic',
    halfU: 11.5,
    halfV: 9.0,
    accentHex: '#4f85a0',
  },
  {
    id: 'wb-berry-playground',
    name: 'Berry Playground',
    lng: -73.96350,
    lat: 40.71272,
    angleDeg: -22,
    variant: 'tot',
    halfU: 8.5,
    halfV: 7.0,
    accentHex: '#cf744c',
  },
  // Fort Greene
  {
    id: 'fg-edmonds-playground',
    name: 'Edmonds Playground',
    lng: -73.97140,
    lat: 40.68930,
    angleDeg: -3,
    variant: 'classic',
    halfU: 11.5,
    halfV: 8.5,
    accentHex: '#6fa37a',
  },
  {
    id: 'fg-south-oxford-playground',
    name: 'South Oxford Park Playground',
    lng: -73.97255,
    lat: 40.68360,
    angleDeg: -3,
    variant: 'classic',
    halfU: 12.5,
    halfV: 9.5,
    accentHex: '#5d8a66',
  },
];

/** Sample points for non-pier playgrounds so terrain regrounding tracks settled DEM tiles. */
export const BROOKLYN_PLAYGROUND_ELEV_POINTS: ReadonlyArray<readonly [number, number]> =
  BROOKLYN_PLAYGROUND_SPECS.filter((s) => s.fixedY === undefined).map(
    (s) => [s.lng, s.lat] as const,
  );

// Precompute fast clear-zone circles so procedural park groves never sprout inside playgrounds
const PLAYGROUND_CLEAR_ZONES = BROOKLYN_PLAYGROUND_SPECS.map((s) => ({
  lng: s.lng,
  lat: s.lat,
  radiusSqM: (Math.hypot(s.halfU, s.halfV) + 4.0) ** 2,
}));

export function isBrooklynPlaygroundClearZone(lng: number, lat: number): boolean {
  for (let i = 0; i < PLAYGROUND_CLEAR_ZONES.length; i++) {
    const z = PLAYGROUND_CLEAR_ZONES[i];
    const dx = (lng - z.lng) * 84410;
    const dy = (lat - z.lat) * 111132;
    if (dx * dx + dy * dy <= z.radiusSqM) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Merged Geometry Helpers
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
): void {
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
    const [r, g, b] = hexRgb(hex, 1.0);
    const p00: [number, number, number] = [cx + c0 * rBot, y0, cz + s0 * rBot];
    const p10: [number, number, number] = [cx + c1 * rBot, y0, cz + s1 * rBot];
    const p11: [number, number, number] = [cx + c1 * rTop, y1, cz + s1 * rTop];
    const p01: [number, number, number] = [cx + c0 * rTop, y1, cz + s0 * rTop];
    pushQuad(acc, p00, p10, p11, p01, Math.cos(am), 0.08, Math.sin(am), r, g, b);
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
// Reusable Playground Builder Factory
// ---------------------------------------------------------------------------

const CEDAR = '#9e6b3f';
const CEDAR_DARK = '#7c522e';
const ROOF_GREEN = '#3f6b50';
const SLIDE_YELLOW = '#ebbf38';
const SLIDE_RED = '#cf4838';
const SWING_GREEN = '#2d5c43';
const FENCE_DARK = '#252a2e';

interface SplashPadEntry {
  zoneObj: THREE.Group;
  center: THREE.Vector3;
}

export function createBrooklynPlaygrounds(
  getTerrainY: (lng: number, lat: number) => number,
): BrooklynPlaygroundsHandle {
  const root = new THREE.Group();
  root.name = 'brooklyn-playgrounds';

  const stoneMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const playMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const metalMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#a9c0b2',
    shininess: 36,
  });
  const waterMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    specular: '#d8f4ff',
    shininess: 68,
  });
  const dropGeo = new THREE.BoxGeometry(0.15, 0.21, 0.15);
  const dropMat = new THREE.MeshBasicMaterial({
    color: '#d8f4ff',
    transparent: true,
    opacity: 0.85,
  });

  const disposables: Array<{ dispose: () => void }> = [
    stoneMat,
    playMat,
    metalMat,
    waterMat,
    dropGeo,
    dropMat,
  ];

  const registerColliders = customColliders.beginSource('brooklyn-playgrounds');
  const zones: PlaygroundZoneHandle[] = [];
  const splashPads: SplashPadEntry[] = [];

  for (const spec of BROOKLYN_PLAYGROUND_SPECS) {
    const zoneGroup = new THREE.Group();
    zoneGroup.name = `playground-${spec.id}`;

    const c = lngLatToLocal(spec.lng, spec.lat);
    const rad = (spec.angleDeg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uz = -Math.sin(rad);
    const vx = -uz;
    const vz = ux;

    const hu = spec.halfU;
    const hv = spec.halfV;

    // Sample terrain height cleanly (or lock to pier deck for Pier 6)
    let baseY: number;
    let skirtBot: number;
    if (spec.fixedY !== undefined) {
      baseY = spec.fixedY;
      skirtBot = baseY - 0.05;
    } else {
      const centerY = getTerrainY(spec.lng, spec.lat);
      const dLng = (hu * 0.85) / 84410;
      const dLat = (hv * 0.85) / 111132;
      const minCornerY = Math.min(
        centerY,
        getTerrainY(spec.lng - dLng, spec.lat - dLat),
        getTerrainY(spec.lng + dLng, spec.lat - dLat),
        getTerrainY(spec.lng + dLng, spec.lat + dLat),
        getTerrainY(spec.lng - dLng, spec.lat + dLat),
      );
      baseY = centerY;
      skirtBot = minCornerY - 1.6;
    }

    const stoneAcc = makeAccum();
    const playAcc = makeAccum();
    const metalAcc = makeAccum();
    const waterAcc = makeAccum();

    const box = (
      acc: GeomAccum,
      u: number,
      y: number,
      v: number,
      bhu: number,
      bhy: number,
      bhv: number,
      hex: string,
    ) =>
      pushBox(
        acc,
        c.x + ux * u + vx * v,
        baseY + y,
        c.z + uz * u + vz * v,
        bhu,
        bhy,
        bhv,
        ux,
        uz,
        vx,
        vz,
        hex,
      );

    const col = (u: number, v: number, bhu: number, bhv: number, label: string) => {
      if (!registerColliders) return;
      customColliders.addObb(
        'brooklyn-playgrounds',
        c.x + ux * u + vx * v,
        c.z + uz * u + vz * v,
        bhu,
        bhv,
        ux,
        uz,
        vx,
        vz,
        label,
      );
    };

    const colCircle = (u: number, v: number, r: number, label: string) => {
      if (!registerColliders) return;
      customColliders.addCircle(
        'brooklyn-playgrounds',
        c.x + ux * u + vx * v,
        c.z + uz * u + vz * v,
        r,
        label,
      );
    };

    // 1. Foundation skirt & multi-tone poured-rubber safety pad (keeps (0,0) clear plaza!)
    const padTopY = 0.24;
    const skirtMid = (skirtBot + (baseY + 0.12)) * 0.5 - baseY;
    const skirtHalfH = Math.max(0.08, (baseY + 0.12 - skirtBot) * 0.5);
    box(stoneAcc, 0, skirtMid, 0, hu + 0.35, skirtHalfH, hv + 0.35, '#a89f90');
    box(playAcc, 0, 0.18, 0, hu, 0.10, hv, '#c89b72'); // terracotta rubber base
    // Accent play zone & bright welcoming center plaza medallion at (0,0)
    box(playAcc, -hu * 0.38, padTopY, -hv * 0.22, hu * 0.42, 0.06, hv * 0.45, spec.accentHex);
    box(playAcc, 0, padTopY + 0.01, 0, 2.2, 0.05, 2.2, '#e2d5be');

    const buildTower = (u: number, v: number, hw: number, hDeck: number, roofH: number, roofHex: string, label: string) => {
      box(playAcc, u, padTopY + hDeck * 0.5, v, hw, hDeck * 0.5, hw, CEDAR);
      for (const su of [-1, 1] as const) {
        for (const sv of [-1, 1] as const) {
          box(
            playAcc,
            u + su * (hw + 0.08),
            padTopY + (hDeck + 2.2) * 0.5,
            v + sv * (hw + 0.08),
            0.18,
            (hDeck + 2.2) * 0.5,
            0.18,
            CEDAR_DARK,
          );
        }
      }
      box(playAcc, u, padTopY + hDeck + 0.45, v + hw, hw, 0.38, 0.12, CEDAR_DARK);
      box(playAcc, u, padTopY + hDeck + 0.45, v - hw, hw, 0.38, 0.12, CEDAR_DARK);
      pushPyramidRoof(
        playAcc,
        c.x + ux * u + vx * v,
        baseY + padTopY + hDeck + 2.2,
        c.z + uz * u + vz * v,
        hw + 0.48,
        hw + 0.48,
        roofH,
        ux,
        uz,
        vx,
        vz,
        roofHex,
      );
      col(u, v, hw + 0.15, hw + 0.15, label);
    };

    const buildSwingSet = (uCenter: number, vCenter: number, bays: 2 | 4, bucketAll: boolean) => {
      const barHalf = bays === 4 ? 4.4 : 2.6;
      const crossH = bays === 4 ? 3.25 : 2.7;
      box(metalAcc, uCenter, crossH, vCenter, barHalf + 0.25, 0.12, 0.12, SWING_GREEN);
      for (const side of [-1, 1] as const) {
        const legU = uCenter + side * barHalf;
        box(metalAcc, legU, crossH * 0.52, vCenter - 0.72, 0.11, crossH * 0.48, 0.11, SWING_GREEN);
        box(metalAcc, legU, crossH * 0.52, vCenter + 0.72, 0.11, crossH * 0.48, 0.11, SWING_GREEN);
        colCircle(legU, vCenter, 0.78, `${spec.name} swing frame`);
      }
      const spacing = bays === 4 ? 2.0 : 1.9;
      for (let si = 0; si < bays; si++) {
        const suOff = uCenter + (si - (bays - 1) * 0.5) * spacing;
        const isBucket = bucketAll || (bays === 4 && si >= 2);
        box(metalAcc, suOff - 0.22, crossH * 0.58, vCenter, 0.03, crossH * 0.36, 0.03, '#7b8287');
        box(metalAcc, suOff + 0.22, crossH * 0.58, vCenter, 0.03, crossH * 0.36, 0.03, '#7b8287');
        box(
          playAcc,
          suOff,
          isBucket ? 0.96 : 0.85,
          vCenter,
          0.32,
          isBucket ? 0.22 : 0.07,
          0.26,
          isBucket ? SLIDE_YELLOW : '#222629',
        );
      }
    };

    const buildBenches = (count: number) => {
      const benchV = hv - 1.55;
      for (let i = 0; i < count; i++) {
        const bu = count === 1 ? 0 : (i / (count - 1) - 0.5) * (hu * 1.15);
        box(playAcc, bu, 0.68, benchV, 1.2, 0.10, 0.38, '#6b4d35');
        box(playAcc, bu, 1.04, benchV + 0.32, 1.2, 0.28, 0.08, '#5c412c');
      }
    };

    // 2. Variant-specific equipment (ALWAYS keeping center (0,0) clear for beacon & strolling!)
    let gateHalf = 2.5;
    let fenceHex = FENCE_DARK;
    let fenceH = 0.68;

    if (spec.variant === 'fort') {
      gateHalf = 2.8; // 5.6m wide stroller gates
      const tAU = -hu * 0.58;
      const tBU = -hu * 0.26;
      const tV = -hv * 0.30;
      buildTower(tAU, tV, 1.9, 2.35, 1.7, ROOF_GREEN, `${spec.name} Fort Keep`);
      buildTower(tBU, tV, 1.65, 1.85, 1.4, '#b5493a', `${spec.name} Fort Tower`);
      // Bridge linking towers
      const midU = (tAU + tBU) * 0.5;
      box(playAcc, midU, 2.15, tV, Math.abs(tBU - tAU) * 0.36, 0.16, 0.9, CEDAR_DARK);
      // Yellow side slide off Tower B
      pushBox(
        playAcc,
        c.x + ux * (tBU + 2.6) + vx * tV,
        baseY + 1.15,
        c.z + uz * (tBU + 2.6) + vz * tV,
        1.8, 0.22, 0.72,
        ux * 0.88, uz * 0.88, vx, vz,
        SLIDE_YELLOW,
      );
      // Red front slide off Tower A
      pushBox(
        playAcc,
        c.x + ux * tAU + vx * (tV + 2.75),
        baseY + 1.2,
        c.z + uz * tAU + vz * (tV + 2.75),
        0.78, 0.22, 1.75,
        ux, uz, vx * 0.88, vz * 0.88,
        SLIDE_RED,
      );
      // 4-bay swing set along south half
      buildSwingSet(0, hv * 0.52, 4, false);
      // Circular Splash Pad on NE quadrant
      const spU = hu * 0.44;
      const spV = -hv * 0.30;
      const spX = c.x + ux * spU + vx * spV;
      const spZ = c.z + uz * spU + vz * spV;
      pushDisc(waterAcc, spX, baseY + 0.32, spZ, 3.6, 18, '#4fa8c2');
      pushCylinder(stoneAcc, spX, baseY + 0.28, spZ, 3.9, 3.8, 0.12, 18, '#d6d1c6', false);
      pushCylinder(metalAcc, spX, baseY + 0.30, spZ, 0.22, 0.16, 2.05, 8, '#cfd8de', true);
      pushCylinder(metalAcc, spX, baseY + 2.30, spZ, 0.36, 0.26, 0.20, 8, '#3a8cb0', true);
      splashPads.push({
        zoneObj: zoneGroup,
        center: new THREE.Vector3(spX, baseY + 0.40, spZ),
      });
      // Seesaw & spring riders on SE quadrant
      box(playAcc, hu * 0.50, 0.82, hv * 0.42, 1.85, 0.11, 0.22, SLIDE_RED);
      box(metalAcc, hu * 0.50, 0.55, hv * 0.42, 0.20, 0.28, 0.20, SWING_GREEN);
      box(playAcc, hu * 0.68, 0.72, hv * 0.20, 0.36, 0.32, 0.60, SLIDE_YELLOW);
      buildBenches(3);
    } else if (spec.variant === 'classic') {
      gateHalf = 2.5; // 5.0m wide stroller gates
      const tU = -hu * 0.46;
      const tV = -hv * 0.28;
      buildTower(tU, tV, 1.8, 2.1, 1.55, ROOF_GREEN, `${spec.name} play tower`);
      // Yellow slide facing East (+u)
      pushBox(
        playAcc,
        c.x + ux * (tU + 2.75) + vx * tV,
        baseY + 1.2,
        c.z + uz * (tU + 2.75) + vz * tV,
        1.75, 0.22, 0.70,
        ux * 0.88, uz * 0.88, vx, vz,
        SLIDE_YELLOW,
      );
      // Climbing ramp facing South (+v)
      box(playAcc, tU, 1.05, tV + 2.65, 0.82, 0.20, 1.15, '#6a8e58');
      // 2-bay swing set on south half
      buildSwingSet(hu * 0.12, hv * 0.48, 2, false);
      // Spring riders on NE quadrant
      box(playAcc, hu * 0.48, 0.72, -hv * 0.26, 0.36, 0.32, 0.60, SLIDE_RED);
      box(playAcc, hu * 0.48, 0.72, -hv * 0.04, 0.36, 0.32, 0.60, '#3d7bb3');
      buildBenches(2);
    } else if (spec.variant === 'tot') {
      gateHalf = 2.25; // 4.5m wide stroller gates
      fenceH = 0.56;
      const tU = -hu * 0.45;
      const tV = -hv * 0.28;
      buildTower(tU, tV, 1.4, 1.35, 1.15, '#4b7a5e', `${spec.name} tot tower`);
      // Low yellow slide facing East
      pushBox(
        playAcc,
        c.x + ux * (tU + 2.15) + vx * tV,
        baseY + 0.90,
        c.z + uz * (tU + 2.15) + vz * tV,
        1.25, 0.18, 0.58,
        ux * 0.88, uz * 0.88, vx, vz,
        SLIDE_YELLOW,
      );
      // Colorful balance stepping pods
      box(playAcc, hu * 0.42, 0.48, -hv * 0.34, 0.48, 0.26, 0.48, SLIDE_RED);
      box(playAcc, hu * 0.58, 0.56, -hv * 0.14, 0.48, 0.34, 0.48, '#3d7bb3');
      box(playAcc, hu * 0.34, 0.44, -hv * 0.06, 0.48, 0.22, 0.48, SLIDE_YELLOW);
      // 2-bay toddler bucket swing set
      buildSwingSet(0, hv * 0.46, 2, true);
      buildBenches(2);
    } else {
      // 'waterfront' (Pier 6 Slide Mountain / Swing Valley / Sandbox Village!)
      gateHalf = 2.7; // 5.4m wide stroller gates
      fenceHex = '#5dbce0';
      fenceH = 0.72;
      // Slide Mountain mound on NW quadrant
      const mU = -hu * 0.48;
      const mV = -hv * 0.24;
      box(playAcc, mU, 0.95, mV, 2.9, 0.72, 2.4, '#5a9455');
      box(playAcc, mU, 1.95, mV, 2.0, 0.65, 1.7, '#4f8096');
      col(mU, mV, 2.95, 2.45, `${spec.name} Slide Mountain`);
      // Twin bright waterfront slides
      pushBox(
        playAcc,
        c.x + ux * (mU + 3.1) + vx * (mV - 0.65),
        baseY + 1.25,
        c.z + uz * (mU + 3.1) + vz * (mV - 0.65),
        1.85, 0.22, 0.62,
        ux * 0.88, uz * 0.88, vx, vz,
        SLIDE_YELLOW,
      );
      pushBox(
        playAcc,
        c.x + ux * (mU + 3.1) + vx * (mV + 0.65),
        baseY + 1.25,
        c.z + uz * (mU + 3.1) + vz * (mV + 0.65),
        1.85, 0.22, 0.62,
        ux * 0.88, uz * 0.88, vx, vz,
        SLIDE_RED,
      );
      // Tan Sandbox Village framed timber box on NE quadrant
      box(playAcc, hu * 0.48, 0.36, -hv * 0.28, 3.0, 0.14, 2.4, '#d9c39b');
      box(playAcc, hu * 0.48, 0.44, -hv * 0.28 - 2.4, 3.1, 0.22, 0.18, CEDAR_DARK);
      box(playAcc, hu * 0.48, 0.44, -hv * 0.28 + 2.4, 3.1, 0.22, 0.18, CEDAR_DARK);
      // 4-bay Swing Valley swing set on south half
      buildSwingSet(0, hv * 0.48, 4, false);
      buildBenches(2);
    }

    // 3. Perimeter fence with TWO wide open stroller gates:
    //    North Gate: u in [-gateHalf, +gateHalf] at v = -hv
    //    East Gate:  v in [-gateHalf, +gateHalf] at u = +hu
    const fenceY = padTopY + fenceH;
    const northSegLen = Math.max(0.5, hu - gateHalf);
    const northSegHalf = northSegLen * 0.5;
    const northSegCenter = gateHalf + northSegHalf;
    // North fence segments
    box(metalAcc, -northSegCenter, fenceY, -hv, northSegHalf, fenceH, 0.11, fenceHex);
    box(metalAcc, northSegCenter, fenceY, -hv, northSegHalf, fenceH, 0.11, fenceHex);
    col(-northSegCenter, -hv, northSegHalf, 0.24, `${spec.name} fence`);
    col(northSegCenter, -hv, northSegHalf, 0.24, `${spec.name} fence`);

    // South fence (continuous)
    box(metalAcc, 0, fenceY, hv, hu, fenceH, 0.11, fenceHex);
    col(0, hv, hu, 0.24, `${spec.name} fence`);

    // West fence (continuous)
    box(metalAcc, -hu, fenceY, 0, 0.11, fenceH, hv, fenceHex);
    col(-hu, 0, 0.24, hv, `${spec.name} fence`);

    // East fence segments
    const eastSegLen = Math.max(0.5, hv - gateHalf);
    const eastSegHalf = eastSegLen * 0.5;
    const eastSegCenter = gateHalf + eastSegHalf;
    box(metalAcc, hu, fenceY, -eastSegCenter, 0.11, fenceH, eastSegHalf, fenceHex);
    box(metalAcc, hu, fenceY, eastSegCenter, 0.11, fenceH, eastSegHalf, fenceHex);
    col(hu, -eastSegCenter, 0.24, eastSegHalf, `${spec.name} fence`);
    col(hu, eastSegCenter, 0.24, eastSegHalf, `${spec.name} fence`);

    // Stone gate pillars flanking North and East openings
    for (const [gu, gv] of [
      [-gateHalf - 0.1, -hv],
      [gateHalf + 0.1, -hv],
      [hu, -gateHalf - 0.1],
      [hu, gateHalf + 0.1],
    ] as const) {
      box(stoneAcc, gu, padTopY + fenceH + 0.12, gv, 0.28, fenceH + 0.16, 0.28, '#d9d2c4');
    }

    const addMerged = (acc: GeomAccum, mat: THREE.Material, name: string) => {
      const m = accumToMesh(acc, mat, name);
      if (m) {
        zoneGroup.add(m);
        disposables.push(m.geometry);
      }
    };

    addMerged(stoneAcc, stoneMat, `pg-${spec.id}-stone`);
    addMerged(playAcc, playMat, `pg-${spec.id}-play`);
    addMerged(metalAcc, metalMat, `pg-${spec.id}-metal`);
    addMerged(waterAcc, waterMat, `pg-${spec.id}-water`);

    zoneGroup.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(zoneGroup);
    bounds.expandByScalar(8);

    root.add(zoneGroup);
    zones.push({ id: spec.id, object: zoneGroup, bounds });
  }

  // Single shared InstancedMesh for animated splash-pad water jets across all 'fort' playgrounds
  const DROPS_PER_PAD = 12;
  const totalDrops = Math.max(1, splashPads.length * DROPS_PER_PAD);
  const splashInst = new THREE.InstancedMesh(dropGeo, dropMat, totalDrops);
  splashInst.name = 'playgrounds-splash-jets';
  splashInst.frustumCulled = false;
  if (splashPads.length > 0) {
    root.add(splashInst);
  }
  disposables.push(splashInst);

  const _dummy = new THREE.Object3D();
  const MAX_SPLASH_DIST_SQ = 260 * 260;

  const animate = (
    _dt: number,
    time: number,
    playerX: number,
    playerZ: number,
    cameraMode: string,
  ): void => {
    if (splashPads.length === 0) return;
    if (cameraMode === 'overhead') {
      splashInst.visible = false;
      return;
    }

    let anyActive = false;
    for (let p = 0; p < splashPads.length; p++) {
      const pad = splashPads[p];
      const dx = pad.center.x - playerX;
      const dz = pad.center.z - playerZ;
      const active = pad.zoneObj.visible && dx * dx + dz * dz < MAX_SPLASH_DIST_SQ;
      if (active) anyActive = true;

      for (let i = 0; i < DROPS_PER_PAD; i++) {
        const idx = p * DROPS_PER_PAD + i;
        if (!active) {
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          splashInst.setMatrixAt(idx, _dummy.matrix);
          continue;
        }
        const angle = (i / DROPS_PER_PAD) * Math.PI * 2;
        const cycle = (time * 1.15 + i * 0.37 + p * 0.19) % 1.0;
        const rad = 0.22 + cycle * 3.1;
        const arcY = 2.35 * 4 * cycle * (1 - cycle);
        const sc = 0.55 + Math.sin(cycle * Math.PI) * 0.65;
        _dummy.position.set(
          pad.center.x + Math.cos(angle) * rad,
          pad.center.y + 1.55 + arcY,
          pad.center.z + Math.sin(angle) * rad,
        );
        _dummy.rotation.set(time * 2 + i, angle, 0);
        _dummy.scale.set(sc, sc * 1.25, sc);
        _dummy.updateMatrix();
        splashInst.setMatrixAt(idx, _dummy.matrix);
      }
    }
    splashInst.visible = anyActive;
    if (anyActive) {
      splashInst.instanceMatrix.needsUpdate = true;
    }
  };

  const dispose = (): void => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return { group: root, zones, animate, dispose };
}
