import maplibregl, { type CustomLayerInterface, type CustomRenderMethodInput } from 'maplibre-gl';
import * as THREE from 'three';
import {
  CHANGING_TABLE_VENUE_IDS,
  VENUES,
  VENUE_CATEGORY_META,
} from '../../shared/brooklynData';
import type {
  BakedTreeTuple,
  BuildingStyle,
  GearId,
  RemotePlayer,
  RoofShape,
} from '../../shared/types';
import {
  BROOKLYN_ORIGIN,
  ORIGIN_METER_SCALE,
  lngLatToLocal,
  lngLatToLocalInto,
  localToLngLat,
  type BuildingStore,
  type Point2D,
  type StoredBuilding,
} from '../game/buildingStore';
import { TERRAIN_EXAGGERATION, type ElevationField } from '../game/elevationField';
import { createBqePromenade, type BqePromenadeHandle } from './bqePromenade';
import {
  createEastRiverBridges,
  type EastRiverBridgesHandle,
} from './brooklynBridges';
import {
  BESPOKE_WATERFRONT_BINS,
  WATERFRONT_PIER_ZONES,
  createBrooklynWaterfront,
  type BrooklynWaterfrontHandle,
} from './brooklynWaterfront';
import {
  DOMINO_CUSTOM_LANDMARK_BINS,
  createDominoWaterfront,
  type DominoWaterfrontHandle,
} from './dominoWaterfront';
import {
  createManhattanSkyline,
  type ManhattanSkylineHandle,
} from './manhattanSkyline';
import {
  GRAND_ARMY_CUSTOM_BINS,
  createGrandArmyProspect,
  isProspectParkClearZone,
  type GrandArmyProspectHandle,
} from './grandArmyProspect';
import {
  FORT_GREENE_CUSTOM_BINS,
  createFortGreenePark,
  isFortGreeneParkClearZone,
  type FortGreeneParkHandle,
} from './fortGreenePark';
import {
  createMcCarrenPark,
  isMcCarrenParkClearZone,
  type McCarrenParkHandle,
} from './mccarrenPark';
import {
  DOWNTOWN_BROOKLYN_CUSTOM_BINS,
  createDowntownBrooklynSkyline,
  type DowntownBrooklynSkylineHandle,
} from './downtownBrooklynSkyline';
import {
  BROOKLYN_PLAYGROUND_ELEV_POINTS,
  createBrooklynPlaygrounds,
  isBrooklynPlaygroundClearZone,
  type BrooklynPlaygroundsHandle,
} from './brooklynPlaygrounds';
import {
  FACADE_LAYER_INDEX,
  createFacadeMaterials,
  type FacadeMaterialSet,
} from './facadeTextures';
import {
  createNpcMesh,
  createPlayerGearGroup,
  createVenueBeaconMesh,
  type AnimatedEntity,
  type NpcKind,
  type VenueBeaconHandle,
} from './strollerMeshFactory';

const CORNICE_BASE_COLOR = new THREE.Color('#5c4b3f');
const WATER_TOWER_WOOD_COLOR = new THREE.Color('#7a5c44');
const WATER_TOWER_ROOF_COLOR = new THREE.Color('#453e38');
const WATER_TOWER_STEEL_COLOR = new THREE.Color('#2b2d30');

const WB_SHORELINE_PTS: ReadonlyArray<readonly [number, number]> = [
  [40.7060, -73.9698],
  [40.7105, -73.9694],
  [40.713213, -73.968849],
  [40.716484, -73.967364],
  [40.7195, -73.9648],
  [40.7215, -73.9630],
  [40.7240, -73.9608],
];

function isWestOfWilliamsburgShoreline(lng: number, lat: number): boolean {
  if (lat < 40.7060 || lat > 40.7240) return false;
  for (let i = 0; i < WB_SHORELINE_PTS.length - 1; i++) {
    const [lat0, lng0] = WB_SHORELINE_PTS[i];
    const [lat1, lng1] = WB_SHORELINE_PTS[i + 1];
    if (lat >= lat0 && lat <= lat1) {
      const t = (lat - lat0) / (lat1 - lat0);
      const shoreLng = lng0 + t * (lng1 - lng0);
      return lng < shoreLng;
    }
  }
  return false;
}

function isInsideDominoZone(lng: number, lat: number): boolean {
  const dE = (lng - -73.968849) * 84410;
  const dN = (lat - 40.713213) * 111132;
  const s = dE * 0.3260 + dN * 0.9454;
  const u = dE * 0.9454 - dN * 0.3260;
  return s >= -22 && s <= 390 && u >= -5 && u <= 106;
}

const AWNING_PALETTE: Array<[number, number, number]> = [
  [0.12, 0.34, 0.24], // forest green
  [0.52, 0.14, 0.16], // burgundy
  [0.14, 0.22, 0.38], // navy
  [0.72, 0.44, 0.14], // warm terracotta gold
  [0.16, 0.17, 0.19], // charcoal
  [0.64, 0.26, 0.18], // bistro rust
];

// Piecewise-linear East River eastern shoreline [lat, minLandLng] for rejecting water-spawning park trees
const BBP_SHORELINE: ReadonlyArray<readonly [number, number]> = [
  [40.6915, -74.0012],
  [40.6935, -74.0002],
  [40.6955, -73.9992],
  [40.6970, -73.9981],
  [40.6985, -73.9973],
  [40.7000, -73.9966],
  [40.7015, -73.9958],
  [40.7030, -73.9950],
  [40.7044, -73.9942],
];

const WILLIAMSBURG_SHORELINE: ReadonlyArray<readonly [number, number]> = [
  [40.7130, -73.9675],
  [40.7155, -73.9673],
  [40.7170, -73.9662],
  [40.7180, -73.9646],
  [40.7190, -73.9628],
  [40.7205, -73.9625],
  [40.7225, -73.9618],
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

function interpolateShorelineLng(
  lat: number,
  pts: ReadonlyArray<readonly [number, number]>,
): number {
  if (lat <= pts[0][0]) return pts[0][1];
  const last = pts[pts.length - 1];
  if (lat >= last[0]) return last[1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [lat0, lng0] = pts[i];
    const [lat1, lng1] = pts[i + 1];
    if (lat >= lat0 && lat <= lat1) {
      const t = (lat - lat0) / Math.max(1e-9, lat1 - lat0);
      return lng0 + (lng1 - lng0) * t;
    }
  }
  return last[1];
}

function isOnAllowedWaterfrontPier(lng: number, lat: number): boolean {
  for (let i = 0; i < WATERFRONT_PIER_ZONES.length; i++) {
    const zone = WATERFRONT_PIER_ZONES[i];
    if (zone.id === 'pier-2' || zone.id === 'pier-5') continue;
    if (pointInLngLatPoly(lng, lat, zone.polygon)) {
      return true;
    }
  }
  return false;
}

function isInEastRiverWater(lng: number, lat: number): boolean {
  if (isOnAllowedWaterfrontPier(lng, lat)) return false;
  if (lat >= 40.691 && lat <= 40.7044) {
    return lng < interpolateShorelineLng(lat, BBP_SHORELINE);
  }
  if (lat > 40.7044 && lat <= 40.706 && lng < -73.986) {
    return true;
  }
  if (lat >= 40.712 && lat <= 40.725) {
    return lng < interpolateShorelineLng(lat, WILLIAMSBURG_SHORELINE);
  }
  return false;
}

interface NpcSyncItem {
  id: number;
  lng: number;
  lat: number;
  heading: number;
  speed: number;
  kind: NpcKind;
  color: string;
}

interface GeomAccum {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  layer: number[];
  idx: number[];
}

type ExtendedStoredBuilding = StoredBuilding & {
  floors?: number;
  roofShape?: RoofShape;
  storefront?: boolean;
};

const CHUNK_SIZE = 180;
const TREE_CHUNK_SIZE = 200;

interface TreeEntry {
  lng: number;
  lat: number;
  x: number;
  z: number;
  seed: number;
  scale: number;
  colorIdx: number;
}

interface TreeElevSample {
  lng: number;
  lat: number;
  buildY: number;
}

interface TreeChunk {
  key: string;
  group: THREE.Group;
  trunkInst: THREE.InstancedMesh;
  canopyInst: THREE.InstancedMesh;
  trees: TreeEntry[];
  elevSamples: TreeElevSample[];
  bounds: THREE.Box3;
  centerX: number;
  centerZ: number;
}

interface TileElevSample {
  lng: number;
  lat: number;
  buildY: number;
}

interface BuildingChunk {
  key: string;
  tileKey: string;
  group: THREE.Group;
  bounds: THREE.Box3;
  centerX: number;
  centerZ: number;
  buildings: StoredBuilding[];
  elevSamples: TileElevSample[];
  mesh: THREE.Mesh | null;
  cutawayActive: boolean;
}

interface PendingBuildingChunk {
  key: string;
  tileKey: string;
  buildings: StoredBuilding[];
  collectFallbackTrees: boolean;
  centerX: number;
  centerZ: number;
}

interface PendingTreeChunk {
  key: string;
  trees: TreeEntry[];
  centerX: number;
  centerZ: number;
}

type RegroundableWaterfrontHandle = BrooklynWaterfrontHandle & {
  reground?: (getTerrainY: (lng: number, lat: number) => number) => void;
};

type CorridorAwareBqeHandle = BqePromenadeHandle & {
  corridorBounds?: Array<{ object: THREE.Object3D; bounds: THREE.Box3 }>;
};

function boxDistSqXZ(px: number, pz: number, box: THREE.Box3): number {
  let dx = 0;
  if (px < box.min.x) dx = box.min.x - px;
  else if (px > box.max.x) dx = px - box.max.x;
  let dz = 0;
  if (pz < box.min.z) dz = box.min.z - pz;
  else if (pz > box.max.z) dz = pz - box.max.z;
  return dx * dx + dz * dz;
}

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], uv: [], col: [], layer: [], idx: [] };
}

function pushTri(
  acc: GeomAccum,
  ax: number, ay: number, az: number, au: number, av: number,
  bx: number, by: number, bz: number, bu: number, bv: number,
  cx: number, cy: number, cz: number, cu: number, cv: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
  layer: number,
): void {
  // Enforce guaranteed outward CCW front-facing winding relative to (nx, ny, nz)
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const crossX = uy * vz - uz * vy;
  const crossY = uz * vx - ux * vz;
  const crossZ = ux * vy - uy * vx;
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  acc.uv.push(au, av, bu, bv, cu, cv);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b);
  acc.layer.push(layer, layer, layer);
  if (crossX * nx + crossY * ny + crossZ * nz < 0) {
    acc.idx.push(base, base + 2, base + 1);
  } else {
    acc.idx.push(base, base + 1, base + 2);
  }
}

function pushQuad(
  acc: GeomAccum,
  x0: number, y0: number, z0: number, u0: number, v0: number,
  x1: number, y1: number, z1: number, u1: number, v1: number,
  x2: number, y2: number, z2: number, u2: number, v2: number,
  x3: number, y3: number, z3: number, u3: number, v3: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
  layer: number,
): void {
  const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
  const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
  const crossX = uy * vz - uz * vy;
  const crossY = uz * vx - ux * vz;
  const crossZ = ux * vy - uy * vx;
  const base = acc.pos.length / 3;
  acc.pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3);
  acc.uv.push(u0, v0, u1, v1, u2, v2, u3, v3);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b, r, g, b);
  acc.layer.push(layer, layer, layer, layer);
  if (crossX * nx + crossY * ny + crossZ * nz < 0) {
    acc.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  } else {
    acc.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function computeTriNormal(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): [number, number, number] {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  // Ensure roof normals always point generally upward
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return [nx, ny, nz];
}

function insetPolygon(poly: Point2D[], cx: number, cz: number, fraction: number): Point2D[] {
  const k = 1 - fraction;
  return poly.map((p) => ({
    x: cx + (p.x - cx) * k,
    z: cz + (p.z - cz) * k,
  }));
}

function accumToGeometry(acc: GeomAccum): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  const vertCount = acc.pos.length / 3;
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.setAttribute('aTexLayer', new THREE.Float32BufferAttribute(acc.layer, 1));
  geo.setIndex(
    vertCount > 65535
      ? new THREE.Uint32BufferAttribute(acc.idx, 1)
      : new THREE.Uint16BufferAttribute(acc.idx, 1),
  );
  geo.computeBoundingSphere();
  return geo;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function buildingTint(style: BuildingStyle, id: string): [number, number, number] {
  const h = hashString(id);
  const t = ((h % 100) / 100 - 0.5) * 0.24;

  switch (style) {
    case 'clapboard': {
      // Soft cream, sage, dusty blue, butter yellow, warm shell
      const swatches: Array<[number, number, number]> = [
        [0.98, 0.96, 0.90], // warm cream
        [0.84, 0.91, 0.84], // sage
        [0.81, 0.88, 0.95], // dusty blue
        [0.99, 0.94, 0.78], // butter yellow
        [0.93, 0.92, 0.89], // chalk white
        [0.94, 0.86, 0.80], // warm putty
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.16, sg + t * 0.16, sb + t * 0.16];
    }
    case 'brownstone': {
      // Warm chocolate, mahogany, sandstone, espresso-rose
      const swatches: Array<[number, number, number]> = [
        [1.04, 0.92, 0.86],
        [0.90, 0.78, 0.72],
        [1.08, 0.97, 0.86],
        [0.96, 0.82, 0.78],
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.28, sg + t * 0.22, sb + t * 0.18];
    }
    case 'limestone': {
      // Ivory, warm grey, champagne
      const swatches: Array<[number, number, number]> = [
        [1.02, 1.01, 0.96],
        [0.95, 0.94, 0.91],
        [1.00, 0.96, 0.90],
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.2, sg + t * 0.2, sb + t * 0.18];
    }
    case 'federal_brick':
      return [1.0 + t * 0.65, 0.96 + t * 0.52, 0.94 + t * 0.45];
    case 'prewar_apt':
      return [1.02 + t * 0.48, 0.98 + t * 0.44, 0.91 + t * 0.36];
    case 'industrial':
      return [0.98 + t * 0.6, 0.95 + t * 0.55, 0.92 + t * 0.5];
    case 'civic':
      return [0.99 + t * 0.28, 0.98 + t * 0.26, 0.95 + t * 0.24];
    case 'glass_tower': {
      // Crisp cool-blue, teal-tinted, and neutral silver curtain walls
      const swatches: Array<[number, number, number]> = [
        [0.90, 0.96, 1.04],
        [0.86, 0.95, 0.98],
        [0.94, 0.97, 1.00],
        [0.92, 0.94, 0.99],
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.14, sg + t * 0.14, sb + t * 0.14];
    }
    case 'white_precast': {
      // Pearlescent white, warm alabaster, light limestone precast
      const swatches: Array<[number, number, number]> = [
        [1.00, 1.00, 0.99],
        [0.98, 0.97, 0.94],
        [0.95, 0.96, 0.96],
        [1.02, 1.00, 0.97],
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.10, sg + t * 0.10, sb + t * 0.10];
    }
    case 'loft_brick': {
      // Charcoal, kiln red-brown, dark ironspot, smoked buff
      const swatches: Array<[number, number, number]> = [
        [0.94, 0.90, 0.88],
        [1.02, 0.88, 0.82],
        [0.86, 0.85, 0.86],
        [0.98, 0.92, 0.85],
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.18, sg + t * 0.16, sb + t * 0.14];
    }
    case 'concrete_loft': {
      // Raw board-formed grey, warm greige, weathered concrete
      const swatches: Array<[number, number, number]> = [
        [0.94, 0.94, 0.93],
        [0.98, 0.96, 0.92],
        [0.88, 0.90, 0.91],
        [0.96, 0.94, 0.90],
      ];
      const [sr, sg, sb] = swatches[h % swatches.length];
      return [sr + t * 0.14, sg + t * 0.14, sb + t * 0.14];
    }
    case 'modern':
    default:
      return [0.98 + t * 0.38, 0.99 + t * 0.38, 1.02 + t * 0.42];
  }
}

function pushFlatRoofCap(
  acc: GeomAccum,
  poly: Point2D[],
  holes: Point2D[][],
  y: number,
  tr: number,
  tg: number,
  tb: number,
): void {
  const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
  const holeContours = holes.map((ring) => ring.map((p) => new THREE.Vector2(p.x, p.z)));
  try {
    const allPts = contour.slice();
    for (const hole of holeContours) allPts.push(...hole);
    const tris = THREE.ShapeUtils.triangulateShape(contour, holeContours);
    const rr = 0.86 + (tr - 1) * 0.35;
    const rg = 0.85 + (tg - 1) * 0.35;
    const rb = 0.84 + (tb - 1) * 0.35;
    for (const [ia, ib, ic] of tris) {
      const pa = allPts[ia];
      const pb = allPts[ib];
      const pc = allPts[ic];
      pushTri(
        acc,
        pa.x, y, pa.y, pa.x / 12, pa.y / 12,
        pb.x, y, pb.y, pb.x / 12, pb.y / 12,
        pc.x, y, pc.y, pc.x / 12, pc.y / 12,
        0, 1, 0,
        rr, rg, rb,
        FACADE_LAYER_INDEX.roof,
      );
    }
  } catch {
    // Skip degenerate polygon
  }
}

function pushCorniceBand(
  acc: GeomAccum,
  poly: Point2D[],
  yBase: number,
  corniceDepth: number,
  corniceH: number,
  cr: number,
  cg: number,
  cb: number,
): void {
  const cBottom = yBase - 0.12;
  const cTop = yBase + corniceH;
  const br = cr * CORNICE_BASE_COLOR.r;
  const bg = cg * CORNICE_BASE_COLOR.g;
  const bb = cb * CORNICE_BASE_COLOR.b;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const c = poly[(i + 1) % poly.length];
    const dx = c.x - a.x;
    const dz = c.z - a.z;
    const edgeLen = Math.hypot(dx, dz);
    if (edgeLen < 0.15) continue;

    const nx = dz / edgeLen;
    const nz = -dx / edgeLen;
    const ox = nx * corniceDepth;
    const oz = nz * corniceDepth;

    pushQuad(
      acc,
      a.x + ox, cBottom, a.z + oz, 0, 0,
      c.x + ox, cBottom, c.z + oz, 1, 0,
      c.x + ox, cTop, c.z + oz, 1, 1,
      a.x + ox, cTop, a.z + oz, 0, 1,
      nx, 0, nz,
      br, bg, bb,
      FACADE_LAYER_INDEX.solid,
    );
    pushQuad(
      acc,
      a.x, cTop, a.z, 0, 0,
      c.x, cTop, c.z, 1, 0,
      c.x + ox, cTop, c.z + oz, 1, 1,
      a.x + ox, cTop, a.z + oz, 0, 1,
      0, 1, 0,
      br * 1.08, bg * 1.08, bb * 1.08,
      FACADE_LAYER_INDEX.solid,
    );
  }
}

function pushSpireCone(
  acc: GeomAccum,
  cx: number,
  baseY: number,
  cz: number,
  radius: number,
  height: number,
  r: number,
  g: number,
  b: number,
): void {
  const sides = 8;
  const peakY = baseY + height;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius;
    const z0 = cz + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius;
    const z1 = cz + Math.sin(a1) * radius;
    const [nx, ny, nz] = computeTriNormal(x0, baseY, z0, x1, baseY, z1, cx, peakY, cz);
    pushTri(
      acc,
      x0, baseY, z0, 0, 0,
      x1, baseY, z1, 1, 0,
      cx, peakY, cz, 0.5, height / 3.5,
      nx, ny, nz,
      r, g, b,
      FACADE_LAYER_INDEX.slateRoof,
    );
  }
}

function pushStaticBox(
  acc: GeomAccum,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  r: number,
  g: number,
  b: number,
): void {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const x0 = cx - hw, x1 = cx + hw;
  const y0 = cy - hh, y1 = cy + hh;
  const z0 = cz - hd, z1 = cz + hd;
  const layer = FACADE_LAYER_INDEX.solid;

  // Front (+Z), Back (-Z), Right (+X), Left (-X), Top (+Y)
  pushQuad(acc, x0, y0, z1, 0, 0, x1, y0, z1, 1, 0, x1, y1, z1, 1, 1, x0, y1, z1, 0, 1, 0, 0, 1, r, g, b, layer);
  pushQuad(acc, x1, y0, z0, 0, 0, x0, y0, z0, 1, 0, x0, y1, z0, 1, 1, x1, y1, z0, 0, 1, 0, 0, -1, r, g, b, layer);
  pushQuad(acc, x1, y0, z1, 0, 0, x1, y0, z0, 1, 0, x1, y1, z0, 1, 1, x1, y1, z1, 0, 1, 1, 0, 0, r, g, b, layer);
  pushQuad(acc, x0, y0, z0, 0, 0, x0, y0, z1, 1, 0, x0, y1, z1, 1, 1, x0, y1, z0, 0, 1, -1, 0, 0, r, g, b, layer);
  pushQuad(acc, x0, y1, z1, 0, 0, x1, y1, z1, 1, 0, x1, y1, z0, 1, 1, x0, y1, z0, 0, 1, 0, 1, 0, r, g, b, layer);
}

function pushStaticCylinder(
  acc: GeomAccum,
  cx: number,
  baseY: number,
  cz: number,
  rBottom: number,
  rTop: number,
  height: number,
  sides: number,
  r: number,
  g: number,
  b: number,
): void {
  const topY = baseY + height;
  const layer = FACADE_LAYER_INDEX.solid;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const cm = Math.cos((a0 + a1) * 0.5);
    const sm = Math.sin((a0 + a1) * 0.5);

    const bx0 = cx + c0 * rBottom, bz0 = cz + s0 * rBottom;
    const bx1 = cx + c1 * rBottom, bz1 = cz + s1 * rBottom;
    const tx0 = cx + c0 * rTop, tz0 = cz + s0 * rTop;
    const tx1 = cx + c1 * rTop, tz1 = cz + s1 * rTop;

    pushQuad(
      acc,
      bx0, baseY, bz0, 0, 0,
      bx1, baseY, bz1, 1, 0,
      tx1, topY, tz1, 1, 1,
      tx0, topY, tz0, 0, 1,
      cm, 0, sm,
      r, g, b,
      layer,
    );
    // Bottom cap so upward street views see solid water tower underside
    pushTri(
      acc,
      cx, baseY, cz, 0.5, 0.5,
      bx0, baseY, bz0, 0, 0,
      bx1, baseY, bz1, 1, 0,
      0, -1, 0,
      r * 0.85, g * 0.85, b * 0.85,
      layer,
    );
  }
}

function pushStaticCone(
  acc: GeomAccum,
  cx: number,
  baseY: number,
  cz: number,
  radius: number,
  height: number,
  sides: number,
  r: number,
  g: number,
  b: number,
): void {
  const peakY = baseY + height;
  const layer = FACADE_LAYER_INDEX.solid;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius;
    const z0 = cz + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius;
    const z1 = cz + Math.sin(a1) * radius;
    const [nx, ny, nz] = computeTriNormal(x0, baseY, z0, x1, baseY, z1, cx, peakY, cz);
    pushTri(
      acc,
      x0, baseY, z0, 0, 0,
      x1, baseY, z1, 1, 0,
      cx, peakY, cz, 0.5, 1,
      nx, ny, nz,
      r, g, b,
      layer,
    );
    // Bottom cap for overhanging cone eaves
    pushTri(
      acc,
      cx, baseY, cz, 0.5, 0.5,
      x0, baseY, z0, 0, 0,
      x1, baseY, z1, 1, 0,
      0, -1, 0,
      r * 0.8, g * 0.8, b * 0.8,
      layer,
    );
  }
}

export class Brooklyn3DLayer implements CustomLayerInterface {
  public readonly id = 'brooklyn-3d-world';
  public readonly type = 'custom' as const;
  public readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private worldMatrix = new THREE.Matrix4();
  private materials: FacadeMaterialSet | null = null;

  private buildingsRoot = new THREE.Group();
  private buildingChunks = new Map<string, BuildingChunk>();
  private tileChunkKeys = new Map<string, string[]>();
  private builtTiles = new Set<string>();
  private treesRoot = new THREE.Group();
  private entitiesRoot = new THREE.Group();
  private venuesRoot = new THREE.Group();

  private localGearId: GearId = 'uppababy';
  private localEntity: AnimatedEntity | null = null;
  private remoteEntities = new Map<string, { entity: AnimatedEntity; gearId: GearId }>();
  private npcEntities = new Map<number, AnimatedEntity>();
  private npcNeedsGroundY = new Set<number>();
  private npcPrevVisible = new Map<number, boolean>();
  private venueBeacons = new Map<string, VenueBeaconHandle>();
  private venuePositions = new Map<string, { x: number; z: number }>();

  private trunkMat = new THREE.MeshLambertMaterial({ color: '#4e3c2e' });

  private sharedTrunk = new THREE.CylinderGeometry(0.11, 0.25, 3.2, 5, 1, true);
  private sharedCanopy = new THREE.IcosahedronGeometry(1.85, 0);

  private placedTreeCells = new Set<string>();
  private censusTreeEntries: TreeEntry[] = [];
  private censusTreeChunks = new Map<string, TreeChunk>();
  private censusTreesRequested = false;
  private parkTreeEntries: TreeEntry[] = [];
  private parkTreeChunks = new Map<string, TreeChunk>();
  private tileTreeChunks = new Map<string, TreeChunk[]>();
  private tileTreeChunkCount = 0;
  private leafInstMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  private leafCanopyUniforms = {
    uCanopyCamPos: { value: new THREE.Vector3(0, 45, 55) },
    uCanopyFadeOn: { value: 0.0 },
  };
  private leafPalette = [
    new THREE.Color('#4f7342'),
    new THREE.Color('#64854a'),
    new THREE.Color('#7b9452'),
    new THREE.Color('#a88442'),
    new THREE.Color('#9c6239'),
  ];
  private bridges: EastRiverBridgesHandle | null = null;
  private bridgeBounds: Array<{ obj: THREE.Object3D; bounds: THREE.Box3 }> = [];
  private skyline: ManhattanSkylineHandle | null = null;
  private downtownSkyline: DowntownBrooklynSkylineHandle | null = null;
  private waterfront: BrooklynWaterfrontHandle | null = null;
  private waterfrontBounds: Array<{ obj: THREE.Object3D; bounds: THREE.Box3 }> = [];
  private bqe: BqePromenadeHandle | null = null;
  private bqeBounds: THREE.Box3 | null = null;
  private bqeCorridorBounds: Array<{ object: THREE.Object3D; bounds: THREE.Box3 }> | null = null;
  private domino: DominoWaterfrontHandle | null = null;
  private dominoElevSamples: [number, number, number] = [0, 0, 0];
  private grandArmyProspect: GrandArmyProspectHandle | null = null;
  private grandArmyElevSamples: [number, number, number] = [0, 0, 0];
  private fortGreenePark: FortGreeneParkHandle | null = null;
  private fortGreeneElevSamples: [number, number, number] = [0, 0, 0];
  private playgrounds: BrooklynPlaygroundsHandle | null = null;
  private playgroundElevSamples: number[] = [];
  private mccarrenPark: McCarrenParkHandle | null = null;
  private mccarrenElevSamples: [number, number, number] = [0, 0, 0];
  private time = 0;

  // Preallocated scratch objects for zero-alloc frustum culling, tree matrices, and NPC/remote sync
  private tmpMvp = new THREE.Matrix4();
  private tmpProj = new THREE.Matrix4();
  private lastMvp = new THREE.Matrix4();
  private tmpTreeDummy = new THREE.Object3D();
  private tmpRemoteIds = new Set<string>();
  private tmpNpcLocal: Point2D = { x: 0, z: 0 };
  private venueHighlightCache = new Map<string, 'normal' | 'hotspot' | 'errand' | 'diaper'>();
  private lastCssW = 0;
  private lastCssH = 0;
  private modalPaused = false;
  private handleMapResize = (): void => {
    if (!this.map) return;
    const canvas = this.map.getCanvas();
    this.lastCssW = canvas.clientWidth;
    this.lastCssH = canvas.clientHeight;
  };

  public setModalPaused(paused: boolean): void {
    this.modalPaused = paused;
    if (!paused) this.map?.triggerRepaint();
  }
  private tmpProjVec = new THREE.Vector4();
  private tmpFrustum = new THREE.Frustum();
  private tmpSphere = new THREE.Sphere();

  private cameraMode: 'third-person' | 'chase' | 'overhead' = 'third-person';
  private lastPlayerLocal = new THREE.Vector3(0, 0, 0);
  private lastCutawayOn = false;
  private hotSpotVenueSet = new Set<string>();
  private errandVenueSet = new Set<string>();
  private diaperNeeded = false;
  private npcFrameCounter = 0;
  private parkTreeCheckCounter = 0;
  private pendingTileChunks: PendingBuildingChunk[] = [];
  private pendingCensusTreeChunks: PendingTreeChunk[] = [];
  private pendingTreeRegrounds: TreeChunk[] = [];
  private pendingBuildingRegroundChecks: BuildingChunk[] = [];
  private pendingChunkRebuilds: BuildingChunk[] = [];

  // Performance telemetry
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private buildingChunksVisible = 0;
  private treeChunksVisible = 0;
  private npcsVisible = 0;
  private beaconsVisible = 0;

  constructor(
    private readonly buildingStore: BuildingStore,
    private readonly elevationField?: ElevationField,
  ) {
    const originMerc = maplibregl.MercatorCoordinate.fromLngLat(
      [BROOKLYN_ORIGIN.lng, BROOKLYN_ORIGIN.lat],
      0,
    );
    const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    this.worldMatrix = new THREE.Matrix4()
      .makeTranslation(originMerc.x, originMerc.y, originMerc.z)
      .scale(new THREE.Vector3(ORIGIN_METER_SCALE, -ORIGIN_METER_SCALE, ORIGIN_METER_SCALE))
      .multiply(rotX);

    // Camera-proximity Bayer dither fade on curbside tree canopies so they never blind the camera
    const canopyUniforms = this.leafCanopyUniforms;
    this.leafInstMat.customProgramCacheKey = () => 'brooklyn-tree-canopy-fade-v1';
    this.leafInstMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCanopyCamPos = canopyUniforms.uCanopyCamPos;
      shader.uniforms.uCanopyFadeOn = canopyUniforms.uCanopyFadeOn;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCanopyWorldPos;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vec4 canopyWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  canopyWp = instanceMatrix * canopyWp;
#endif
vCanopyWorldPos = (modelMatrix * canopyWp).xyz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uCanopyCamPos;
uniform float uCanopyFadeOn;
varying vec3 vCanopyWorldPos;`,
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
if (uCanopyFadeOn > 0.5) {
  float canopyCamDist = distance(vCanopyWorldPos, uCanopyCamPos);
  if (canopyCamDist < 4.4) {
    float keep = smoothstep(2.0, 4.4, canopyCamDist);
    vec2 bp = mod(floor(gl_FragCoord.xy), 4.0);
    float m0 = mod(bp.x, 2.0) * 2.0 + mod(bp.y, 2.0);
    float m1 = floor(bp.x * 0.5) * 2.0 + floor(bp.y * 0.5);
    float b0 = (m0 == 0.0) ? 0.0 : (m0 == 1.0) ? 3.0 : (m0 == 2.0) ? 2.0 : 1.0;
    float b1 = (m1 == 0.0) ? 0.0 : (m1 == 1.0) ? 3.0 : (m1 == 2.0) ? 2.0 : 1.0;
    float bayer = (b0 * 4.0 + b1) * (1.0 / 16.0);
    if (keep <= 0.001 || bayer >= keep) {
      discard;
    }
  }
}`,
        );
    };

    // Golden-hour Brooklyn street lighting
    const hemi = new THREE.HemisphereLight('#ffe5ba', '#3e3834', 1.05);
    const sun = new THREE.DirectionalLight('#ffefd1', 1.25);
    sun.position.set(-180, 260, 140);
    const fill = new THREE.DirectionalLight('#9bb8d4', 0.45);
    fill.position.set(160, 120, -180);
    this.scene.add(hemi, sun, fill);

    this.buildingsRoot.matrixAutoUpdate = false;
    this.buildingsRoot.updateMatrix();
    this.treesRoot.matrixAutoUpdate = false;
    this.treesRoot.updateMatrix();
    this.scene.add(this.buildingsRoot, this.treesRoot, this.entitiesRoot, this.venuesRoot);
  }

  public onAdd(map: maplibregl.Map, gl: WebGLRenderingContext): void {
    this.map = map;
    this.handleMapResize();
    map.on('resize', this.handleMapResize);
    this.materials = createFacadeMaterials();

    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: true,
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Build initial venue beacons
    for (const v of VENUES) {
      const meta = VENUE_CATEGORY_META[v.category];
      const handle = createVenueBeaconMesh(meta.color, false);
      const pos = lngLatToLocal(v.lng, v.lat);
      const y = this.elevationField?.getPlayerGroundY(v.lng, v.lat) ?? 0;
      handle.group.position.set(pos.x, y, pos.z);
      handle.group.updateMatrixWorld(true);
      this.venuesRoot.add(handle.group);
      this.venueBeacons.set(v.id, handle);
      this.venuePositions.set(v.id, pos);
    }

    // Ensure any already-loaded tiles queue/build
    for (const [tileKey, list] of this.buildingStore.getAllLoadedTiles().entries()) {
      this.buildTile(tileKey, list);
    }

    // Load real NYC Street Tree Census data
    void this.loadCensusTrees();

    // Populate dense 3D groves in iconic Brooklyn parks
    this.buildParkGroves();

    // Add iconic East River suspension bridges (Brooklyn, Manhattan, Williamsburg)
    if (!this.bridges) {
      this.bridges = createEastRiverBridges();
      this.scene.add(this.bridges.group);
      this.bridges.group.updateMatrixWorld(true);
      this.bridges.group.matrixAutoUpdate = false;
      this.bridgeBounds = this.bridges.group.children.map((obj) => ({
        obj,
        bounds: new THREE.Box3().setFromObject(obj),
      }));
    }

    // Add simplified Lower Manhattan skyline & Statue of Liberty across the East River / NY Harbor
    if (!this.skyline) {
      this.skyline = createManhattanSkyline();
      this.scene.add(this.skyline.group);
    }

    // Add bespoke Downtown Brooklyn skyline (Brooklyn Tower, One Hanson Place, etc.)
    if (!this.downtownSkyline) {
      this.downtownSkyline = createDowntownBrooklynSkyline();
      this.scene.add(this.downtownSkyline.group);
    }

    // Add Triple-Cantilever BQE & Brooklyn Heights Promenade
    if (!this.bqe) {
      this.bqe = createBqePromenade();
      this.scene.add(this.bqe.group);
      this.bqe.group.updateMatrixWorld(true);
      this.bqe.group.matrixAutoUpdate = false;
      const corridorBounds = (this.bqe as CorridorAwareBqeHandle).corridorBounds;
      if (corridorBounds && corridorBounds.length > 0) {
        this.bqeCorridorBounds = corridorBounds;
        this.bqeBounds = null;
      } else {
        this.bqeCorridorBounds = null;
        this.bqeBounds = new THREE.Box3().setFromObject(this.bqe.group);
      }
    }

    // Add photo-accurate Brooklyn Bridge Park waterfront & DUMBO landmarks
    if (!this.waterfront) {
      this.waterfront = createBrooklynWaterfront();
      this.scene.add(this.waterfront.group);
      this.waterfront.group.updateMatrixWorld(true);
      this.waterfrontBounds = this.waterfront.group.children.map((obj) => ({
        obj,
        bounds: new THREE.Box3().setFromObject(obj),
      }));
    }

    // Add bespoke Domino Park Waterfront, SKATE rink, cranes, and hero buildings
    if (!this.domino && this.materials) {
      this.dominoElevSamples = this.readDominoElevSamples();
      this.domino = createDominoWaterfront(this.materials, (lng, lat) =>
        this.elevationField?.getTerrainY(lng, lat) ?? 0,
      );
      this.scene.add(this.domino.group);
    }

    // Add bespoke Grand Army Plaza (Arch, Central Library, Bailey Fountain, Greenmarket)
    // and Prospect Park lawn life + instanced cyclists & walkers
    if (!this.grandArmyProspect) {
      this.grandArmyElevSamples = this.readGrandArmyElevSamples();
      this.grandArmyProspect = createGrandArmyProspect((lng, lat) =>
        this.elevationField?.getTerrainY(lng, lat) ?? 0,
      );
      this.scene.add(this.grandArmyProspect.group);
    }

    // Add bespoke Fort Greene Park (Prison Ship Martyrs' Monument, Visitors Center, Fort Playground, Tennis Courts, Greenmarket)
    if (!this.fortGreenePark) {
      this.fortGreeneElevSamples = this.readFortGreeneElevSamples();
      this.fortGreenePark = createFortGreenePark((lng, lat) =>
        this.elevationField?.getTerrainY(lng, lat) ?? 0,
      );
      this.scene.add(this.fortGreenePark.group);
    }

    // Add reusable 3D playgrounds across all 4 Brooklyn neighborhoods
    if (!this.playgrounds) {
      this.playgroundElevSamples = this.readPlaygroundElevSamples();
      this.playgrounds = createBrooklynPlaygrounds((lng, lat) =>
        this.elevationField?.getTerrainY(lng, lat) ?? 0,
      );
      this.scene.add(this.playgrounds.group);
    }

    // Add bespoke McCarren Park (400m Running Track, Turf Soccer Field, Bleachers, Calisthenics, Market, Articulated Crowd)
    if (!this.mccarrenPark) {
      this.mccarrenElevSamples = this.readMcCarrenElevSamples();
      this.mccarrenPark = createMcCarrenPark((lng, lat) =>
        this.elevationField?.getTerrainY(lng, lat) ?? 0,
      );
      this.scene.add(this.mccarrenPark.group);
    }

    // Initial local parent+stroller
    this.ensureLocalEntity(this.localGearId);
  }

  public onRemove(): void {
    this.map?.off('resize', this.handleMapResize);
    if (this.localEntity) {
      this.entitiesRoot.remove(this.localEntity.group);
      this.disposeObject3D(this.localEntity.group);
      this.localEntity = null;
    }
    for (const entry of this.remoteEntities.values()) {
      this.entitiesRoot.remove(entry.entity.group);
      this.disposeObject3D(entry.entity.group);
    }
    this.remoteEntities.clear();
    for (const chunk of this.buildingChunks.values()) {
      this.buildingsRoot.remove(chunk.group);
      this.disposeGroupGeometries(chunk.group);
    }
    this.buildingChunks.clear();
    for (const chunk of this.censusTreeChunks.values()) this.disposeTreeChunk(chunk);
    this.censusTreeChunks.clear();
    for (const chunk of this.parkTreeChunks.values()) this.disposeTreeChunk(chunk);
    this.parkTreeChunks.clear();
    for (const chunks of this.tileTreeChunks.values()) {
      for (const chunk of chunks) this.disposeTreeChunk(chunk);
    }
    this.tileTreeChunks.clear();
    this.tileTreeChunkCount = 0;
    this.pendingTileChunks = [];
    this.pendingCensusTreeChunks = [];
    this.pendingTreeRegrounds = [];
    this.pendingBuildingRegroundChecks = [];
    this.pendingChunkRebuilds = [];
    this.domino?.dispose();
    this.domino = null;
    this.grandArmyProspect?.dispose();
    this.grandArmyProspect = null;
    this.fortGreenePark?.dispose();
    this.fortGreenePark = null;
    this.playgrounds?.dispose();
    this.playgrounds = null;
    this.mccarrenPark?.dispose();
    this.mccarrenPark = null;
    this.downtownSkyline?.dispose();
    this.downtownSkyline = null;
    this.venueHighlightCache.clear();
    this.materials?.dispose();
    this.materials = null;
    this.renderer = null;
    this.map = null;
  }

  public projectWorldToScreen(
    lng: number,
    lat: number,
    yOffset = 0,
  ): { x: number; y: number } | null {
    if (this.lastCssW <= 0 || this.lastCssH <= 0) return null;
    const local = lngLatToLocal(lng, lat);
    const groundY = this.elevationField ? this.elevationField.getPlayerGroundY(lng, lat) : 0;
    const v = this.tmpProjVec
      .set(local.x, groundY + yOffset, local.z, 1)
      .applyMatrix4(this.lastMvp);
    if (v.w <= 1e-5) return null;
    const ndcX = v.x / v.w;
    const ndcY = v.y / v.w;
    return {
      x: (ndcX * 0.5 + 0.5) * this.lastCssW,
      y: (0.5 - ndcY * 0.5) * this.lastCssH,
    };
  }

  private disposeObject3D(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.Line ||
        child instanceof THREE.Points
      ) {
        const geo = child.geometry as THREE.BufferGeometry | undefined;
        if (
          geo &&
          geo !== this.sharedTrunk &&
          geo !== this.sharedCanopy &&
          !geo.userData?.shared
        ) {
          geo.dispose();
        }
        const mat = child.material;
        if (Array.isArray(mat)) {
          for (let i = 0; i < mat.length; i++) {
            const m = mat[i];
            if (m && !m.userData?.shared && m !== this.trunkMat && m !== this.leafInstMat) {
              m.dispose();
            }
          }
        } else if (
          mat &&
          !mat.userData?.shared &&
          mat !== this.trunkMat &&
          mat !== this.leafInstMat
        ) {
          mat.dispose();
        }
      }
    });
  }

  private disposeTreeChunk(chunk: TreeChunk): void {
    this.treesRoot.remove(chunk.group);
    chunk.trunkInst.dispose();
    chunk.canopyInst.dispose();
  }

  public getPerfStats() {
    return {
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      buildingChunksVisible: this.buildingChunksVisible,
      buildingChunksTotal: this.buildingChunks.size,
      treeChunksVisible: this.treeChunksVisible,
      treeChunksTotal:
        this.censusTreeChunks.size + this.parkTreeChunks.size + this.tileTreeChunkCount,
      npcsVisible: this.npcsVisible,
      npcsTotal: this.npcEntities.size,
      beaconsVisible: this.beaconsVisible,
      beaconsTotal: this.venueBeacons.size,
    };
  }

  public setBuildingsVisible(visible: boolean): void {
    this.buildingsRoot.visible = visible;
    this.treesRoot.visible = visible;
    this.map?.triggerRepaint();
  }

  public getVenueLocalPosition(venueId: string): { x: number; z: number } | undefined {
    return this.venuePositions.get(venueId);
  }

  private setChunkCutaway(chunk: BuildingChunk, wantCutaway: boolean): void {
    if (chunk.cutawayActive === wantCutaway || !this.materials) return;
    chunk.cutawayActive = wantCutaway;
    if (chunk.mesh) {
      chunk.mesh.material = wantCutaway
        ? this.materials.atlasCutaway
        : this.materials.atlasSolid;
    }
  }

  private buildBuildingChunk(
    key: string,
    tileKey: string,
    buildings: StoredBuilding[],
    collectFallbackTrees: boolean,
    tileTreesOut?: TreeEntry[],
  ): BuildingChunk {
    const group = new THREE.Group();
    const accum = makeAccum();
    const elevSamples: TileElevSample[] = [];
    const sampleStep = Math.max(1, Math.floor(buildings.length / 12));

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let bi = 0; bi < buildings.length; bi++) {
      const b = buildings[bi];
      if (
        BESPOKE_WATERFRONT_BINS.has(b.id) ||
        DOMINO_CUSTOM_LANDMARK_BINS.has(b.id) ||
        GRAND_ARMY_CUSTOM_BINS.has(b.id) ||
        FORT_GREENE_CUSTOM_BINS.has(b.id) ||
        DOWNTOWN_BROOKLYN_CUSTOM_BINS.has(b.id)
      ) {
        continue;
      }
      const ext = b as ExtendedStoredBuilding;
      const style: BuildingStyle = b.style in FACADE_LAYER_INDEX ? b.style : 'brownstone';
      const wallLayer = FACADE_LAYER_INDEX[style];
      const isModernStyle =
        style === 'modern' ||
        style === 'glass_tower' ||
        style === 'white_precast' ||
        style === 'loft_brick';
      const floors = ext.floors ?? Math.max(1, Math.round(b.height / 3.4));
      const roofShape: RoofShape = ext.roofShape ?? 'flat';
      const storefront = ext.storefront ?? false;

      const [tr, tg, tb] = buildingTint(style, b.id);
      const h = b.height;
      const poly = b.outerMeters;
      if (poly.length < 3) continue;

      const { lng: cLng, lat: cLat } = localToLngLat(b.centroidX, b.centroidZ);
      let baseY = 0;
      let usedBakedElev = false;
      if (typeof b.groundElev === 'number' && Number.isFinite(b.groundElev)) {
        baseY = Math.max(0, b.groundElev * TERRAIN_EXAGGERATION);
        if (this.elevationField) {
          const liveY = this.elevationField.getTerrainY(cLng, cLat);
          if (Math.abs(baseY - liveY) > 12.0) {
            baseY = liveY;
            usedBakedElev = false;
          } else {
            usedBakedElev = true;
          }
        } else {
          usedBakedElev = true;
        }
      } else if (this.elevationField) {
        baseY = this.elevationField.getTerrainY(cLng, cLat);
      }
      const hasSkirt = baseY > 1.0;
      const skirtY = hasSkirt ? baseY - 6.0 : baseY;
      if (!usedBakedElev && bi % sampleStep === 0 && elevSamples.length < 12) {
        elevSamples.push({ lng: cLng, lat: cLat, buildY: baseY });
      }

      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
      if (skirtY < minY) minY = skirtY;

      const bh = hashString(b.id);
      const splitGround = h >= 7;
      const baseH = splitGround ? (storefront ? 3.5 : 2.4) : 0;

      // Upper tier height depends on roof shape (in building-local meters above baseY)
      const upperTop =
        roofShape === 'mansard'
          ? Math.max(baseH + 0.5, h - 2.2)
          : roofShape === 'setback'
            ? Math.max(baseH + 1.0, h * 0.76)
            : h;

      const yBaseH = baseY + baseH;
      const yUpperTop = baseY + upperTop;
      const yRoof = baseY + h;
      let topY = yRoof;

      const upperFloors = splitGround
        ? Math.max(0.5, (floors - 1) / 2)
        : Math.max(0.5, floors / 2);

      // Track longest edge for storefront fabric awning
      let longestIdx = -1;
      let longestLen = 0;

      // Extrude walls along real NYC DoITT footprint
      let cumU = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const c = poly[(i + 1) % poly.length];
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 0.15) continue;

        if (edgeLen > longestLen) {
          longestLen = edgeLen;
          longestIdx = i;
        }

        // Outward normal for normalized polygon in (x, z)
        // outerMeters is wound CW viewed from above, so a -> c runs right-to-left viewed from outside:
        // assign u1/gu1 at a and u0/gu0 at c so storefront signs read left-to-right.
        const nx = dz / edgeLen;
        const nz = -dx / edgeLen;
        const u0 = cumU / 9.5;
        const u1 = (cumU + edgeLen) / 9.5;
        const gu0 = cumU / 8.5;
        const gu1 = (cumU + edgeLen) / 8.5;

        // Plain rusticated stone foundation skirt (-6.0m below baseY) on hillside buildings
        if (hasSkirt) {
          pushQuad(
            accum,
            a.x, skirtY, a.z, gu1, 0,
            c.x, skirtY, c.z, gu0, 0,
            c.x, baseY, c.z, gu0, 1.5,
            a.x, baseY, a.z, gu1, 1.5,
            nx, 0, nz,
            0.76, 0.74, 0.71,
            FACADE_LAYER_INDEX.foundation,
          );
        }

        if (splitGround) {
          const groundLayer = isModernStyle
            ? FACADE_LAYER_INDEX.modernBase
            : storefront
              ? FACADE_LAYER_INDEX.storefront
              : FACADE_LAYER_INDEX.stoopBase;
          const gr = isModernStyle ? 0.96 : storefront ? 0.96 + (tr - 1) * 0.2 : tr * 0.94;
          const gg = isModernStyle ? 0.96 : storefront ? 0.95 + (tg - 1) * 0.2 : tg * 0.92;
          const gb = isModernStyle ? 0.97 : storefront ? 0.94 + (tb - 1) * 0.2 : tb * 0.9;
          pushQuad(
            accum,
            a.x, baseY, a.z, gu1, 0,
            c.x, baseY, c.z, gu0, 0,
            c.x, yBaseH, c.z, gu0, 1,
            a.x, yBaseH, a.z, gu1, 1,
            nx, 0, nz,
            gr, gg, gb,
            groundLayer,
          );
        }

        // Upper floors wall matching real PLUTO floor count
        pushQuad(
          accum,
          a.x, yBaseH, a.z, u1, 0,
          c.x, yBaseH, c.z, u0, 0,
          c.x, yUpperTop, c.z, u0, upperFloors,
          a.x, yUpperTop, a.z, u1, upperFloors,
          nx, 0, nz,
          tr, tg, tb,
          wallLayer,
        );

        cumU += edgeLen;
      }

      // Subtle 3D colored fabric awning on longest edge of traditional storefront buildings (front + back faces for FrontSide culling)
      if (!isModernStyle && storefront && splitGround && longestIdx >= 0 && longestLen >= 3.2) {
        const a = poly[longestIdx];
        const c = poly[(longestIdx + 1) % poly.length];
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        const nx = dz / len;
        const nz = -dx / len;
        const margin = Math.min(0.6, len * 0.12);
        const ax = a.x + (dx / len) * margin;
        const az = a.z + (dz / len) * margin;
        const cx = c.x - (dx / len) * margin;
        const cz = c.z - (dz / len) * margin;
        const proj = 1.15;
        const yBack = yBaseH - 0.15;
        const yFront = yBaseH - 0.85;
        const yValance = yFront - 0.24;
        const [ar, ag, ab] = AWNING_PALETTE[bh % AWNING_PALETTE.length];

        // Sloped canopy (top + underside)
        const [anx, any, anz] = computeTriNormal(
          ax, yBack, az,
          cx, yBack, cz,
          cx + nx * proj, yFront, cz + nz * proj,
        );
        pushQuad(
          accum,
          ax, yBack, az, 0, 0,
          cx, yBack, cz, 1, 0,
          cx + nx * proj, yFront, cz + nz * proj, 1, 1,
          ax + nx * proj, yFront, az + nz * proj, 0, 1,
          anx, any, anz,
          ar, ag, ab,
          FACADE_LAYER_INDEX.solid,
        );
        pushQuad(
          accum,
          ax, yBack, az, 0, 0,
          cx, yBack, cz, 1, 0,
          cx + nx * proj, yFront, cz + nz * proj, 1, 1,
          ax + nx * proj, yFront, az + nz * proj, 0, 1,
          -anx, -any, -anz,
          ar * 0.72, ag * 0.72, ab * 0.72,
          FACADE_LAYER_INDEX.solid,
        );
        // Front valance lip (front + inner back)
        pushQuad(
          accum,
          ax + nx * proj, yValance, az + nz * proj, 0, 0,
          cx + nx * proj, yValance, cz + nz * proj, 1, 0,
          cx + nx * proj, yFront, cz + nz * proj, 1, 1,
          ax + nx * proj, yFront, az + nz * proj, 0, 1,
          nx, 0, nz,
          ar * 0.82, ag * 0.82, ab * 0.82,
          FACADE_LAYER_INDEX.solid,
        );
        pushQuad(
          accum,
          ax + nx * proj, yValance, az + nz * proj, 0, 0,
          cx + nx * proj, yValance, cz + nz * proj, 1, 0,
          cx + nx * proj, yFront, cz + nz * proj, 1, 1,
          ax + nx * proj, yFront, az + nz * proj, 0, 1,
          -nx, 0, -nz,
          ar * 0.65, ag * 0.65, ab * 0.65,
          FACADE_LAYER_INDEX.solid,
        );
      }

      const corniceDepth = isModernStyle ? 0.22 : 0.45;
      const corniceH = isModernStyle ? 0.45 : 0.72;
      const cr = isModernStyle ? 0.82 : tr * 0.76;
      const cg = isModernStyle ? 0.82 : tg * 0.72;
      const cb = isModernStyle ? 0.84 : tb * 0.7;

      const bakeWaterTower = (wx: number, wy: number, wz: number) => {
        for (const lx of [-0.95, 0.95]) {
          for (const lz of [-0.95, 0.95]) {
            pushStaticBox(
              accum,
              wx + lx, wy + 1.1, wz + lz,
              0.18, 2.2, 0.18,
              WATER_TOWER_STEEL_COLOR.r, WATER_TOWER_STEEL_COLOR.g, WATER_TOWER_STEEL_COLOR.b,
            );
          }
        }
        pushStaticCylinder(
          accum,
          wx, wy + 2.1, wz,
          1.65, 1.55, 3.2, 8,
          WATER_TOWER_WOOD_COLOR.r, WATER_TOWER_WOOD_COLOR.g, WATER_TOWER_WOOD_COLOR.b,
        );
        pushStaticCone(
          accum,
          wx, wy + 5.275, wz,
          1.85, 1.45, 8,
          WATER_TOWER_ROOF_COLOR.r, WATER_TOWER_ROOF_COLOR.g, WATER_TOWER_ROOF_COLOR.b,
        );
      };

      // 3D Roof Shapes
      if (roofShape === 'gabled') {
        pushCorniceBand(accum, poly, yRoof, 0.38, 0.36, cr, cg, cb);
        const peakY = yRoof + 2.2;
        if (peakY > topY) topY = peakY;
        const sr = 0.92 + (tr - 1) * 0.22;
        const sg = 0.92 + (tg - 1) * 0.22;
        const sb = 0.95 + (tb - 1) * 0.22;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const c = poly[(i + 1) % poly.length];
          const edgeLen = Math.hypot(c.x - a.x, c.z - a.z);
          if (edgeLen < 0.1) continue;
          const [nx, ny, nz] = computeTriNormal(
            a.x, yRoof, a.z,
            c.x, yRoof, c.z,
            b.centroidX, peakY, b.centroidZ,
          );
          pushTri(
            accum,
            a.x, yRoof, a.z, 0, 0,
            c.x, yRoof, c.z, edgeLen / 4.5, 0,
            b.centroidX, peakY, b.centroidZ, edgeLen / 9.0, 1.4,
            nx, ny, nz,
            sr, sg, sb,
            FACADE_LAYER_INDEX.slateRoof,
          );
        }
      } else if (roofShape === 'mansard') {
        pushCorniceBand(accum, poly, yUpperTop, 0.48, 0.44, cr, cg, cb);
        const mansardTop = yRoof + 0.4;
        if (mansardTop > topY) topY = mansardTop;
        const insetPoly = insetPolygon(poly, b.centroidX, b.centroidZ, 0.12);
        const sr = 0.88 + (tr - 1) * 0.2;
        const sg = 0.90 + (tg - 1) * 0.2;
        const sb = 0.96 + (tb - 1) * 0.2;
        for (let i = 0; i < poly.length; i++) {
          const j = (i + 1) % poly.length;
          const a0 = poly[i];
          const c0 = poly[j];
          const a1 = insetPoly[i];
          const c1 = insetPoly[j];
          const edgeLen = Math.hypot(c0.x - a0.x, c0.z - a0.z);
          if (edgeLen < 0.15) continue;
          const [nx, ny, nz] = computeTriNormal(
            a0.x, yUpperTop, a0.z,
            c0.x, yUpperTop, c0.z,
            c1.x, mansardTop, c1.z,
          );
          pushQuad(
            accum,
            a0.x, yUpperTop, a0.z, 0, 0,
            c0.x, yUpperTop, c0.z, edgeLen / 4.5, 0,
            c1.x, mansardTop, c1.z, edgeLen / 4.5, 1.2,
            a1.x, mansardTop, a1.z, 0, 1.2,
            nx, ny, nz,
            sr, sg, sb,
            FACADE_LAYER_INDEX.slateRoof,
          );
        }
        pushFlatRoofCap(accum, insetPoly, [], mansardTop + 0.04, tr, tg, tb);
      } else if (roofShape === 'setback') {
        // Wedding-cake NYC setback
        pushCorniceBand(accum, poly, yUpperTop, corniceDepth * 0.9, 0.55, cr, cg, cb);
        pushFlatRoofCap(accum, poly, b.holesMeters, yUpperTop + 0.04, tr, tg, tb);

        const insetPoly = insetPolygon(poly, b.centroidX, b.centroidZ, 0.16);
        const topFloors = Math.max(0.5, (floors * 0.24) / 2);
        let topU = 0;
        for (let i = 0; i < insetPoly.length; i++) {
          const a = insetPoly[i];
          const c = insetPoly[(i + 1) % insetPoly.length];
          const dx = c.x - a.x;
          const dz = c.z - a.z;
          const edgeLen = Math.hypot(dx, dz);
          if (edgeLen < 0.15) continue;
          const nx = dz / edgeLen;
          const nz = -dx / edgeLen;
          const u0 = topU / 9.5;
          const u1 = (topU + edgeLen) / 9.5;
          pushQuad(
            accum,
            a.x, yUpperTop, a.z, u1, 0,
            c.x, yUpperTop, c.z, u0, 0,
            c.x, yRoof, c.z, u0, topFloors,
            a.x, yRoof, a.z, u1, topFloors,
            nx, 0, nz,
            tr, tg, tb,
            wallLayer,
          );
          topU += edgeLen;
        }
        pushCorniceBand(accum, insetPoly, yRoof, corniceDepth * 0.85, corniceH, cr, cg, cb);
        pushFlatRoofCap(accum, insetPoly, [], yRoof + 0.04, tr, tg, tb);

        // Baked penthouse / water tower on setback crown
        if (bh % 2 === 0) {
          pushStaticBox(
            accum,
            b.centroidX, yRoof + 1.4, b.centroidZ,
            4.4, 2.8, 4.8,
            WATER_TOWER_ROOF_COLOR.r, WATER_TOWER_ROOF_COLOR.g, WATER_TOWER_ROOF_COLOR.b,
          );
          if (yRoof + 2.8 > topY) topY = yRoof + 2.8;
        } else {
          bakeWaterTower(b.centroidX, yRoof, b.centroidZ);
          if (yRoof + 6.8 > topY) topY = yRoof + 6.8;
        }
      } else if (roofShape === 'spire') {
        pushCorniceBand(accum, poly, yRoof, 0.42, 0.48, cr, cg, cb);
        const peakY = yRoof + 2.2;
        const sr = 0.85;
        const sg = 0.9;
        const sb = 0.95;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const c = poly[(i + 1) % poly.length];
          const edgeLen = Math.hypot(c.x - a.x, c.z - a.z);
          if (edgeLen < 0.1) continue;
          const [nx, ny, nz] = computeTriNormal(
            a.x, yRoof, a.z,
            c.x, yRoof, c.z,
            b.centroidX, peakY, b.centroidZ,
          );
          pushTri(
            accum,
            a.x, yRoof, a.z, 0, 0,
            c.x, yRoof, c.z, edgeLen / 4.5, 0,
            b.centroidX, peakY, b.centroidZ, edgeLen / 9.0, 1.4,
            nx, ny, nz,
            sr, sg, sb,
            FACADE_LAYER_INDEX.slateRoof,
          );
        }
        // Tall tapered church steeple rising +9.5m above roof at centroid
        const span = Math.min(b.maxX - b.minX, b.maxZ - b.minZ);
        const steepleR = Math.max(1.4, Math.min(3.2, span * 0.22));
        // Oxidized Brooklyn copper-verdigris or dark slate steeple
        const copper = bh % 2 === 0;
        pushSpireCone(
          accum,
          b.centroidX,
          yRoof + 0.8,
          b.centroidZ,
          steepleR,
          8.7,
          copper ? 0.56 : 0.82,
          copper ? 0.84 : 0.85,
          copper ? 0.74 : 0.92,
        );
        if (yRoof + 9.5 > topY) topY = yRoof + 9.5;
      } else {
        // Classic flat tar-and-gravel roof + overhanging cornice + water towers / stair bulkheads
        pushCorniceBand(accum, poly, yRoof, corniceDepth, corniceH, cr, cg, cb);
        pushFlatRoofCap(accum, poly, b.holesMeters, yRoof + 0.04, tr, tg, tb);

        if (!isModernStyle && h >= 15 && bh % 3 === 0) {
          bakeWaterTower(b.centroidX, yRoof, b.centroidZ);
          if (yRoof + 6.8 > topY) topY = yRoof + 6.8;
        } else if (isModernStyle && h >= 15 && bh % 3 === 0) {
          pushStaticBox(
            accum,
            b.centroidX, yRoof + 1.4, b.centroidZ,
            4.4, 2.8, 4.8,
            WATER_TOWER_ROOF_COLOR.r, WATER_TOWER_ROOF_COLOR.g, WATER_TOWER_ROOF_COLOR.b,
          );
          if (yRoof + 2.8 > topY) topY = yRoof + 2.8;
        } else if (h >= 11 && bh % 4 === 1) {
          pushStaticBox(
            accum,
            b.centroidX, yRoof + 1.2, b.centroidZ,
            3.2, 2.4, 3.8,
            WATER_TOWER_ROOF_COLOR.r, WATER_TOWER_ROOF_COLOR.g, WATER_TOWER_ROOF_COLOR.b,
          );
          if (yRoof + 2.4 > topY) topY = yRoof + 2.4;
        }
      }

      if (topY > maxY) maxY = topY;

      // Lightweight fallback sidewalk trees only where census hasn't placed one in the cell
      if (collectFallbackTrees && tileTreesOut && bh % 5 === 0 && poly.length >= 3) {
        const a = poly[0];
        const c = poly[1];
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        const tx = (a.x + c.x) * 0.5 + (dz / len) * 3.8;
        const tz = (a.z + c.z) * 0.5 - (dx / len) * 3.8;
        const cellKey = `${Math.round(tx / 6)}:${Math.round(tz / 6)}`;
        if (!this.placedTreeCells.has(cellKey)) {
          const ll = localToLngLat(tx, tz);
          if (
            !isWestOfWilliamsburgShoreline(ll.lng, ll.lat) &&
            !isInsideDominoZone(ll.lng, ll.lat) &&
            !this.buildingStore.isInsideAnyBuilding(ll.lng, ll.lat, 1.4)
          ) {
            this.placedTreeCells.add(cellKey);
            tileTreesOut.push({
              lng: ll.lng,
              lat: ll.lat,
              x: tx,
              z: tz,
              seed: bh,
              scale: 0.82 + ((bh % 38) / 100),
              colorIdx: bh % this.leafPalette.length,
            });
          }
        }
      }
    }

    // Build ONE single draw-call mesh for the entire 180m building chunk
    let mesh: THREE.Mesh | null = null;
    const geo = accumToGeometry(accum);
    if (geo) {
      mesh = new THREE.Mesh(geo, this.materials!.atlasSolid);
      mesh.frustumCulled = false;
      group.add(mesh);
    }

    const bounds = new THREE.Box3();
    if (Number.isFinite(minX)) {
      bounds.min.set(minX - 6, minY - 10, minZ - 6);
      bounds.max.set(maxX + 6, maxY + 10, maxZ + 6);
    }

    const centerX = Number.isFinite(minX) ? (bounds.min.x + bounds.max.x) * 0.5 : 0;
    const centerZ = Number.isFinite(minZ) ? (bounds.min.z + bounds.max.z) * 0.5 : 0;

    if (mesh) {
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
    }
    group.matrixAutoUpdate = false;
    group.updateMatrixWorld(true);

    return {
      key,
      tileKey,
      group,
      bounds,
      centerX,
      centerZ,
      buildings,
      elevSamples,
      mesh,
      cutawayActive: false,
    };
  }

  private rebuildBuildingChunk(chunk: BuildingChunk): void {
    if (!this.materials) return;
    this.buildingsRoot.remove(chunk.group);
    this.disposeGroupGeometries(chunk.group);
    const next = this.buildBuildingChunk(chunk.key, chunk.tileKey, chunk.buildings, false);
    this.buildingsRoot.add(next.group);
    this.buildingChunks.set(next.key, next);
  }

  private flushPendingTileChunks(maxChunks: number, maxMs: number): boolean {
    if (!this.materials || this.pendingTileChunks.length === 0) return false;
    const deadline = performance.now() + maxMs;
    let builtAny = false;
    let remaining = maxChunks;

    while (remaining > 0 && this.pendingTileChunks.length > 0) {
      const item = this.pendingTileChunks.shift()!;
      const chunkTrees: TreeEntry[] = [];
      const chunk = this.buildBuildingChunk(
        item.key,
        item.tileKey,
        item.buildings,
        item.collectFallbackTrees,
        item.collectFallbackTrees ? chunkTrees : undefined,
      );
      this.buildingsRoot.add(chunk.group);
      this.buildingChunks.set(item.key, chunk);

      let keys = this.tileChunkKeys.get(item.tileKey);
      if (!keys) {
        keys = [];
        this.tileChunkKeys.set(item.tileKey, keys);
      }
      keys.push(item.key);

      if (item.collectFallbackTrees && chunkTrees.length > 0) {
        const treeChunks = this.buildTreeChunksArray(chunkTrees, `${item.key}:`);
        let tileTrees = this.tileTreeChunks.get(item.tileKey);
        if (!tileTrees) {
          tileTrees = [];
          this.tileTreeChunks.set(item.tileKey, tileTrees);
        }
        for (let i = 0; i < treeChunks.length; i++) {
          tileTrees.push(treeChunks[i]);
          this.treesRoot.add(treeChunks[i].group);
        }
        this.tileTreeChunkCount += treeChunks.length;
      }

      builtAny = true;
      remaining--;
      if (performance.now() >= deadline) break;
    }

    return builtAny;
  }

  private flushPendingCensusTreeChunks(maxChunks: number, maxMs: number): boolean {
    if (this.pendingCensusTreeChunks.length === 0) return false;
    const deadline = performance.now() + maxMs;
    let builtAny = false;
    let remaining = maxChunks;

    while (remaining > 0 && this.pendingCensusTreeChunks.length > 0) {
      const item = this.pendingCensusTreeChunks.shift()!;
      const chunk = this.buildTreeChunk(item.key, item.trees);
      this.censusTreeChunks.set(chunk.key, chunk);
      this.treesRoot.add(chunk.group);
      builtAny = true;
      remaining--;
      if (performance.now() >= deadline) break;
    }

    return builtAny;
  }

  public buildTile(tileKey: string, buildings: StoredBuilding[], isRebuild = false): void {
    if (!this.materials || (!isRebuild && this.builtTiles.has(tileKey))) return;

    if (isRebuild) {
      if (this.pendingTileChunks.length > 0) {
        this.pendingTileChunks = this.pendingTileChunks.filter((c) => c.tileKey !== tileKey);
      }
      const oldKeys = this.tileChunkKeys.get(tileKey);
      if (oldKeys) {
        for (const ck of oldKeys) {
          const oldChunk = this.buildingChunks.get(ck);
          if (oldChunk) {
            this.buildingsRoot.remove(oldChunk.group);
            this.disposeGroupGeometries(oldChunk.group);
            this.buildingChunks.delete(ck);
          }
        }
        this.tileChunkKeys.delete(tileKey);
      }
      this.builtTiles.delete(tileKey);
    }

    let tileMinX = Infinity;
    let tileMaxX = -Infinity;
    let tileMinZ = Infinity;
    let tileMaxZ = -Infinity;

    const buckets = new Map<string, StoredBuilding[]>();
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.minX < tileMinX) tileMinX = b.minX;
      if (b.maxX > tileMaxX) tileMaxX = b.maxX;
      if (b.minZ < tileMinZ) tileMinZ = b.minZ;
      if (b.maxZ > tileMaxZ) tileMaxZ = b.maxZ;

      const cx = Math.floor(b.centroidX / CHUNK_SIZE);
      const cz = Math.floor(b.centroidZ / CHUNK_SIZE);
      const ck = `${tileKey}:${cx}:${cz}`;
      let list = buckets.get(ck);
      if (!list) {
        list = [];
        buckets.set(ck, list);
      }
      list.push(b);
    }

    this.tileChunkKeys.set(tileKey, []);
    this.builtTiles.add(tileKey);

    for (const [ck, list] of buckets.entries()) {
      let sx = 0;
      let sz = 0;
      for (let i = 0; i < list.length; i++) {
        sx += list[i].centroidX;
        sz += list[i].centroidZ;
      }
      const inv = list.length > 0 ? 1 / list.length : 1;
      this.pendingTileChunks.push({
        key: ck,
        tileKey,
        buildings: list,
        collectFallbackTrees: !isRebuild,
        centerX: sx * inv,
        centerZ: sz * inv,
      });
    }

    const px = this.lastPlayerLocal.x;
    const pz = this.lastPlayerLocal.z;
    this.pendingTileChunks.sort((a, b) => {
      const da = (a.centerX - px) * (a.centerX - px) + (a.centerZ - pz) * (a.centerZ - pz);
      const db = (b.centerX - px) * (b.centerX - px) + (b.centerZ - pz) * (b.centerZ - pz);
      return da - db;
    });

    // Build the 3 closest chunks immediately so the player's immediate block never flashes empty
    this.flushPendingTileChunks(3, 4);

    if (Number.isFinite(tileMinX)) {
      // Prune only park grove trees within this tile's AABB
      if (!isRebuild && this.parkTreeEntries.length > 0) {
        const padT = 4;
        const affectedKeys = new Set<string>();
        const remaining: TreeEntry[] = [];
        for (let i = 0; i < this.parkTreeEntries.length; i++) {
          const e = this.parkTreeEntries[i];
          if (
            e.x >= tileMinX - padT &&
            e.x <= tileMaxX + padT &&
            e.z >= tileMinZ - padT &&
            e.z <= tileMaxZ + padT &&
            this.buildingStore.isInsideAnyBuilding(e.lng, e.lat, 1.6)
          ) {
            affectedKeys.add(
              `${Math.floor(e.x / TREE_CHUNK_SIZE)}:${Math.floor(e.z / TREE_CHUNK_SIZE)}`,
            );
          } else {
            remaining.push(e);
          }
        }
        if (affectedKeys.size > 0) {
          this.parkTreeEntries = remaining;
          this.rebuildParkTreeChunks(affectedKeys);
        }
      }

      // Re-nudge only venue beacons within this tile's AABB
      const padV = 25;
      for (const v of VENUES) {
        const prevPos = this.venuePositions.get(v.id) ?? lngLatToLocal(v.lng, v.lat);
        if (
          prevPos.x < tileMinX - padV ||
          prevPos.x > tileMaxX + padV ||
          prevPos.z < tileMinZ - padV ||
          prevPos.z > tileMaxZ + padV
        ) {
          continue;
        }
        const safe = this.buildingStore.findSafeStreetPoint(v.lng, v.lat, 3.2);
        const pos = lngLatToLocal(safe.lng, safe.lat);
        const y = this.elevationField?.getPlayerGroundY(safe.lng, safe.lat) ?? 0;
        const handle = this.venueBeacons.get(v.id);
        if (handle) {
          handle.group.position.set(pos.x, y, pos.z);
          handle.group.updateMatrixWorld(true);
          this.venuePositions.set(v.id, pos);
        }
      }
    }

    this.map?.triggerRepaint();
  }

  private disposeGroupGeometries(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        const geo = obj.geometry;
        if (geo && geo !== this.sharedTrunk && geo !== this.sharedCanopy && !geo.userData?.shared) {
          geo.dispose();
        }
      }
    });
  }

  private treeChunkNeedsReground(chunk: TreeChunk): boolean {
    if (!this.elevationField || chunk.elevSamples.length === 0) return false;
    for (let i = 0; i < chunk.elevSamples.length; i++) {
      const s = chunk.elevSamples[i];
      const liveY = this.elevationField.getPlayerGroundY(s.lng, s.lat);
      if (Math.abs(liveY - s.buildY) >= 0.25) return true;
    }
    return false;
  }

  public regroundAll(): void {
    if (!this.elevationField) return;
    const px = this.lastPlayerLocal.x;
    const pz = this.lastPlayerLocal.z;

    // Re-sort any in-flight build queues closest-first to the player's current position
    if (this.pendingTileChunks.length > 1) {
      this.pendingTileChunks.sort((a, b) => {
        const da = (a.centerX - px) * (a.centerX - px) + (a.centerZ - pz) * (a.centerZ - pz);
        const db = (b.centerX - px) * (b.centerX - px) + (b.centerZ - pz) * (b.centerZ - pz);
        return da - db;
      });
    }
    if (this.pendingCensusTreeChunks.length > 1) {
      this.pendingCensusTreeChunks.sort((a, b) => {
        const da = (a.centerX - px) * (a.centerX - px) + (a.centerZ - pz) * (a.centerZ - pz);
        const db = (b.centerX - px) * (b.centerX - px) + (b.centerZ - pz) * (b.centerZ - pz);
        return da - db;
      });
    }

    // 0. Reground bespoke waterfront landmarks if supported
    (this.waterfront as RegroundableWaterfrontHandle | null)?.reground?.((lng, lat) =>
      this.elevationField!.getTerrainY(lng, lat),
    );

    // 1. Queue all tree chunks sorted closest-first so syncFrame time-budgets elevation checks
    const allTrees: TreeChunk[] = [];
    for (const chunk of this.parkTreeChunks.values()) allTrees.push(chunk);
    for (const chunk of this.censusTreeChunks.values()) allTrees.push(chunk);
    for (const chunks of this.tileTreeChunks.values()) {
      for (let i = 0; i < chunks.length; i++) allTrees.push(chunks[i]);
    }
    allTrees.sort((a, b) => {
      const da = (a.centerX - px) * (a.centerX - px) + (a.centerZ - pz) * (a.centerZ - pz);
      const db = (b.centerX - px) * (b.centerX - px) + (b.centerZ - pz) * (b.centerZ - pz);
      return da - db;
    });
    this.pendingTreeRegrounds = allTrees;

    // 2. Re-ground nearby venue beacons (within 2000m, or all if positions not yet populated)
    const checkAllBeacons = this.venuePositions.size === 0;
    const maxBeaconDistSq = 2000 * 2000;
    for (const v of VENUES) {
      const prevPos = this.venuePositions.get(v.id);
      if (!checkAllBeacons && prevPos) {
        const dx = prevPos.x - px;
        const dz = prevPos.z - pz;
        if (dx * dx + dz * dz > maxBeaconDistSq) continue;
      }
      const safe = this.buildingStore.findSafeStreetPoint(v.lng, v.lat, 3.2);
      const pos = lngLatToLocal(safe.lng, safe.lat);
      const y = this.elevationField.getPlayerGroundY(safe.lng, safe.lat);
      const handle = this.venueBeacons.get(v.id);
      if (handle) {
        handle.group.position.set(pos.x, y, pos.z);
        handle.group.updateMatrixWorld(true);
        this.venuePositions.set(v.id, pos);
      }
    }

    // 3. Queue building chunks that lack baked groundElev sorted closest-first
    const allBuildings: BuildingChunk[] = [];
    for (const chunk of this.buildingChunks.values()) {
      if (chunk.elevSamples.length > 0) {
        allBuildings.push(chunk);
      }
    }
    allBuildings.sort((a, b) => {
      const da = (a.centerX - px) * (a.centerX - px) + (a.centerZ - pz) * (a.centerZ - pz);
      const db = (b.centerX - px) * (b.centerX - px) + (b.centerZ - pz) * (b.centerZ - pz);
      return da - db;
    });
    this.pendingBuildingRegroundChecks = allBuildings;

    // 4. Re-ground Domino Park bespoke waterfront if DEM terrain settled
    this.checkRegroundDomino();

    // 5. Re-ground Grand Army Plaza / Prospect Park if DEM terrain settled
    this.checkRegroundGrandArmy();

    // 6. Re-ground Fort Greene Park if DEM terrain settled
    this.checkRegroundFortGreene();

    // 6. Re-ground Brooklyn neighborhood playgrounds if DEM terrain settled
    this.checkRegroundPlaygrounds();

    // 7. Re-ground McCarren Park if DEM terrain settled
    this.checkRegroundMcCarren();

    this.map?.triggerRepaint();
  }

  private static readonly DOMINO_ELEV_POINTS: ReadonlyArray<readonly [number, number]> = [
    [-73.96812, 40.71450], // Water Square / Park
    [-73.96750, 40.71392], // Domino Square / SKATE rink
    [-73.96715, 40.71380], // Domino Square / Kent Ave edge
  ];

  private readDominoElevSamples(): [number, number, number] {
    const pts = Brooklyn3DLayer.DOMINO_ELEV_POINTS;
    return [
      this.elevationField?.getTerrainY(pts[0][0], pts[0][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[1][0], pts[1][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[2][0], pts[2][1]) ?? 0,
    ];
  }

  private checkRegroundDomino(): void {
    if (!this.domino || !this.materials || !this.elevationField) return;
    const live = this.readDominoElevSamples();
    let drifted = false;
    for (let i = 0; i < 3; i++) {
      if (live[i] > 0.05 && Math.abs(live[i] - this.dominoElevSamples[i]) > 0.35) {
        drifted = true;
        break;
      }
    }
    if (!drifted) return;
    this.scene.remove(this.domino.group);
    this.domino.dispose();
    this.dominoElevSamples = live;
    this.domino = createDominoWaterfront(this.materials, (lng, lat) =>
      this.elevationField?.getTerrainY(lng, lat) ?? 0,
    );
    this.scene.add(this.domino.group);
    this.map?.triggerRepaint();
  }

  private static readonly GRAND_ARMY_ELEV_POINTS: ReadonlyArray<readonly [number, number]> = [
    [-73.969905, 40.672996], // Soldiers' and Sailors' Arch
    [-73.96812, 40.67225],   // Central Library
    [-73.9726, 40.6672],     // Long Meadow
  ];

  private readGrandArmyElevSamples(): [number, number, number] {
    const pts = Brooklyn3DLayer.GRAND_ARMY_ELEV_POINTS;
    return [
      this.elevationField?.getTerrainY(pts[0][0], pts[0][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[1][0], pts[1][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[2][0], pts[2][1]) ?? 0,
    ];
  }

  private checkRegroundGrandArmy(): void {
    if (!this.grandArmyProspect || !this.elevationField) return;
    const live = this.readGrandArmyElevSamples();
    let drifted = false;
    for (let i = 0; i < 3; i++) {
      if (live[i] > 0.05 && Math.abs(live[i] - this.grandArmyElevSamples[i]) > 0.35) {
        drifted = true;
        break;
      }
    }
    if (!drifted) return;
    this.scene.remove(this.grandArmyProspect.group);
    this.grandArmyProspect.dispose();
    this.grandArmyElevSamples = live;
    this.grandArmyProspect = createGrandArmyProspect((lng, lat) =>
      this.elevationField?.getTerrainY(lng, lat) ?? 0,
    );
    this.scene.add(this.grandArmyProspect.group);
    this.map?.triggerRepaint();
  }

  private static readonly FORT_GREENE_ELEV_POINTS: ReadonlyArray<readonly [number, number]> = [
    [-73.975474, 40.691897], // Prison Ship Martyrs' Monument
    [-73.97675, 40.69278],   // Fort Playground
    [-73.97555, 40.69022],   // Tennis Courts
  ];

  private readFortGreeneElevSamples(): [number, number, number] {
    const pts = Brooklyn3DLayer.FORT_GREENE_ELEV_POINTS;
    return [
      this.elevationField?.getTerrainY(pts[0][0], pts[0][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[1][0], pts[1][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[2][0], pts[2][1]) ?? 0,
    ];
  }

  private checkRegroundFortGreene(): void {
    if (!this.fortGreenePark || !this.elevationField) return;
    const live = this.readFortGreeneElevSamples();
    let drifted = false;
    for (let i = 0; i < 3; i++) {
      if (live[i] > 0.05 && Math.abs(live[i] - this.fortGreeneElevSamples[i]) > 0.35) {
        drifted = true;
        break;
      }
    }
    if (!drifted) return;
    this.scene.remove(this.fortGreenePark.group);
    this.fortGreenePark.dispose();
    this.fortGreeneElevSamples = live;
    this.fortGreenePark = createFortGreenePark((lng, lat) =>
      this.elevationField?.getTerrainY(lng, lat) ?? 0,
    );
    this.scene.add(this.fortGreenePark.group);
    this.map?.triggerRepaint();
  }

  private readPlaygroundElevSamples(): number[] {
    return BROOKLYN_PLAYGROUND_ELEV_POINTS.map(
      ([lng, lat]) => this.elevationField?.getTerrainY(lng, lat) ?? 0,
    );
  }

  private checkRegroundPlaygrounds(): void {
    if (!this.playgrounds || !this.elevationField) return;
    const live = this.readPlaygroundElevSamples();
    let drifted = false;
    for (let i = 0; i < live.length; i++) {
      if (live[i] > 0.05 && Math.abs(live[i] - (this.playgroundElevSamples[i] ?? 0)) > 0.35) {
        drifted = true;
        break;
      }
    }
    if (!drifted) return;
    this.scene.remove(this.playgrounds.group);
    this.playgrounds.dispose();
    this.playgroundElevSamples = live;
    this.playgrounds = createBrooklynPlaygrounds((lng, lat) =>
      this.elevationField?.getTerrainY(lng, lat) ?? 0,
    );
    this.scene.add(this.playgrounds.group);
    this.map?.triggerRepaint();
  }

  private static readonly MCCARREN_ELEV_POINTS: ReadonlyArray<readonly [number, number]> = [
    [-73.951356, 40.720045], // Track Center
    [-73.95248, 40.72038],   // Farmers Market / Union Ave
    [-73.95085, 40.71985],   // East Bleachers / Lorimer St
  ];

  private readMcCarrenElevSamples(): [number, number, number] {
    const pts = Brooklyn3DLayer.MCCARREN_ELEV_POINTS;
    return [
      this.elevationField?.getTerrainY(pts[0][0], pts[0][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[1][0], pts[1][1]) ?? 0,
      this.elevationField?.getTerrainY(pts[2][0], pts[2][1]) ?? 0,
    ];
  }

  private checkRegroundMcCarren(): void {
    if (!this.mccarrenPark || !this.elevationField) return;
    const live = this.readMcCarrenElevSamples();
    let drifted = false;
    for (let i = 0; i < 3; i++) {
      if (live[i] > 0.05 && Math.abs(live[i] - this.mccarrenElevSamples[i]) > 0.35) {
        drifted = true;
        break;
      }
    }
    if (!drifted) return;
    this.scene.remove(this.mccarrenPark.group);
    this.mccarrenPark.dispose();
    this.mccarrenElevSamples = live;
    this.mccarrenPark = createMcCarrenPark((lng, lat) =>
      this.elevationField?.getTerrainY(lng, lat) ?? 0,
    );
    this.scene.add(this.mccarrenPark.group);
    this.map?.triggerRepaint();
  }

  private sampleTreeElevations(trees: TreeEntry[]): TreeElevSample[] {
    const out: TreeElevSample[] = [];
    if (trees.length === 0) return out;
    const step = Math.max(1, Math.floor(trees.length / 4));
    for (let i = 0; i < trees.length && out.length < 4; i += step) {
      const t = trees[i];
      const y = this.elevationField ? this.elevationField.getPlayerGroundY(t.lng, t.lat) : 0;
      out.push({ lng: t.lng, lat: t.lat, buildY: y });
    }
    return out;
  }

  private populateTreeChunkMatrices(
    trunkInst: THREE.InstancedMesh,
    canopyInst: THREE.InstancedMesh,
    trees: TreeEntry[],
    setColors: boolean,
  ): { minY: number; maxY: number } {
    const dummy = this.tmpTreeDummy;
    const paletteLen = this.leafPalette.length;
    let ci = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const scale = t.scale;
      const baseY = this.elevationField ? this.elevationField.getPlayerGroundY(t.lng, t.lat) : 0;
      if (baseY < minY) minY = baseY;
      if (baseY > maxY) maxY = baseY;
      const colorIdx = ((t.colorIdx % paletteLen) + paletteLen) % paletteLen;

      // Trunk (sunk slightly by -0.35m so hillside slopes never expose floating roots)
      dummy.position.set(t.x, baseY + 1.55 * scale - 0.35, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      // Primary fuller crown
      dummy.position.set(t.x, baseY + 3.95 * scale, t.z);
      dummy.rotation.set(0, ((t.seed % 360) * Math.PI) / 180, 0);
      dummy.scale.set(scale * 1.18, scale * 0.98, scale * 1.14);
      dummy.updateMatrix();
      canopyInst.setMatrixAt(ci, dummy.matrix);
      if (setColors) canopyInst.setColorAt(ci, this.leafPalette[colorIdx]);
      ci++;

      // Secondary fuller offset cluster
      const angA = ((t.seed * 73) % 360) * (Math.PI / 180);
      dummy.position.set(
        t.x + Math.cos(angA) * 1.05 * scale,
        baseY + (3.65 + ((t.seed % 12) / 25)) * scale,
        t.z + Math.sin(angA) * 1.05 * scale,
      );
      dummy.rotation.set(0, angA, 0);
      dummy.scale.set(scale * 0.82, scale * 0.74, scale * 0.82);
      dummy.updateMatrix();
      canopyInst.setMatrixAt(ci, dummy.matrix);
      if (setColors) canopyInst.setColorAt(ci, this.leafPalette[(colorIdx + 1) % paletteLen]);
      ci++;
    }

    canopyInst.count = ci;
    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    if (setColors && canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;

    return {
      minY: Number.isFinite(minY) ? minY : 0,
      maxY: Number.isFinite(maxY) ? maxY : 0,
    };
  }

  private buildTreeChunk(key: string, trees: TreeEntry[]): TreeChunk {
    const group = new THREE.Group();
    const trunkInst = new THREE.InstancedMesh(this.sharedTrunk, this.trunkMat, trees.length);
    const maxCanopies = trees.length * 2;
    const canopyInst = new THREE.InstancedMesh(this.sharedCanopy, this.leafInstMat, maxCanopies);

    const { minY, maxY } = this.populateTreeChunkMatrices(trunkInst, canopyInst, trees, true);
    const elevSamples = this.sampleTreeElevations(trees);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      if (t.x < minX) minX = t.x;
      if (t.x > maxX) maxX = t.x;
      if (t.z < minZ) minZ = t.z;
      if (t.z > maxZ) maxZ = t.z;
    }

    const bounds = new THREE.Box3();
    if (Number.isFinite(minX)) {
      bounds.min.set(minX - 5, minY - 2, minZ - 5);
      bounds.max.set(maxX + 5, maxY + 12, maxZ + 5);
    }

    const centerX = Number.isFinite(minX) ? (bounds.min.x + bounds.max.x) * 0.5 : 0;
    const centerZ = Number.isFinite(minZ) ? (bounds.min.z + bounds.max.z) * 0.5 : 0;

    trunkInst.frustumCulled = false;
    canopyInst.frustumCulled = false;
    trunkInst.matrixAutoUpdate = false;
    canopyInst.matrixAutoUpdate = false;
    trunkInst.updateMatrix();
    canopyInst.updateMatrix();
    group.add(trunkInst, canopyInst);
    group.matrixAutoUpdate = false;
    group.updateMatrixWorld(true);
    return { key, group, trunkInst, canopyInst, trees, elevSamples, bounds, centerX, centerZ };
  }

  private buildTreeChunksArray(trees: TreeEntry[], keyPrefix: string): TreeChunk[] {
    const buckets = new Map<string, TreeEntry[]>();
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const cx = Math.floor(t.x / TREE_CHUNK_SIZE);
      const cz = Math.floor(t.z / TREE_CHUNK_SIZE);
      const ck = `${keyPrefix}${cx}:${cz}`;
      let list = buckets.get(ck);
      if (!list) {
        list = [];
        buckets.set(ck, list);
      }
      list.push(t);
    }
    const chunks: TreeChunk[] = [];
    for (const [ck, list] of buckets.entries()) {
      chunks.push(this.buildTreeChunk(ck, list));
    }
    return chunks;
  }

  private updateTreeChunkElevations(chunk: TreeChunk): void {
    const { minY, maxY } = this.populateTreeChunkMatrices(
      chunk.trunkInst,
      chunk.canopyInst,
      chunk.trees,
      false,
    );
    chunk.elevSamples = this.sampleTreeElevations(chunk.trees);
    chunk.bounds.min.y = minY - 2;
    chunk.bounds.max.y = maxY + 12;
  }

  private async loadCensusTrees(): Promise<void> {
    if (this.censusTreesRequested) return;
    this.censusTreesRequested = true;

    try {
      const res = await fetch('/assets/trees_brooklyn.json');
      if (!res.ok || !this.map) return;
      const data = (await res.json()) as { trees?: BakedTreeTuple[] };
      const tuples = data.trees ?? [];
      if (!this.map || tuples.length === 0) return;

      const paletteLen = this.leafPalette.length;
      const entries: TreeEntry[] = [];
      for (let i = 0; i < tuples.length; i++) {
        const tuple = tuples[i];
        if (!Array.isArray(tuple) || tuple.length < 4) continue;
        const [lng, lat, rawScale, rawColorIdx] = tuple;
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        const pos = lngLatToLocal(lng, lat);
        const cellKey = `${Math.round(pos.x / 6)}:${Math.round(pos.z / 6)}`;
        this.placedTreeCells.add(cellKey);

        const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1.0;
        const colorIdx =
          Number.isFinite(rawColorIdx)
            ? ((Math.floor(rawColorIdx) % paletteLen) + paletteLen) % paletteLen
            : i % paletteLen;
        const seed = Math.abs(
          (Math.floor(lng * 1e5) ^ Math.imul(Math.floor(lat * 1e5), 2654435761)) >>> 0,
        );
        entries.push({ lng, lat, x: pos.x, z: pos.z, seed, scale, colorIdx });
      }

      if (entries.length === 0 || !this.map) return;
      this.censusTreeEntries = entries;
      for (const oldChunk of this.censusTreeChunks.values()) {
        this.disposeTreeChunk(oldChunk);
      }
      this.censusTreeChunks.clear();

      // Time-slice 6,000 census trees across frames using a distance-sorted chunk queue
      const buckets = new Map<string, TreeEntry[]>();
      for (let i = 0; i < entries.length; i++) {
        const t = entries[i];
        const cx = Math.floor(t.x / TREE_CHUNK_SIZE);
        const cz = Math.floor(t.z / TREE_CHUNK_SIZE);
        const ck = `census:${cx}:${cz}`;
        let list = buckets.get(ck);
        if (!list) {
          list = [];
          buckets.set(ck, list);
        }
        list.push(t);
      }

      const pending: PendingTreeChunk[] = [];
      for (const [ck, list] of buckets.entries()) {
        let sx = 0;
        let sz = 0;
        for (let i = 0; i < list.length; i++) {
          sx += list[i].x;
          sz += list[i].z;
        }
        const inv = list.length > 0 ? 1 / list.length : 1;
        pending.push({ key: ck, trees: list, centerX: sx * inv, centerZ: sz * inv });
      }

      const px = this.lastPlayerLocal.x;
      const pz = this.lastPlayerLocal.z;
      pending.sort((a, b) => {
        const da = (a.centerX - px) * (a.centerX - px) + (a.centerZ - pz) * (a.centerZ - pz);
        const db = (b.centerX - px) * (b.centerX - px) + (b.centerZ - pz) * (b.centerZ - pz);
        return da - db;
      });
      this.pendingCensusTreeChunks = pending;

      // Build closest 4 tree chunks immediately; rest stream across frames in syncFrame()
      this.flushPendingCensusTreeChunks(4, 3);
      this.map.triggerRepaint();
    } catch {
      // Gracefully ignore missing census asset
    }
  }

  private rebuildParkTreeChunks(affectedKeys?: Set<string>): void {
    if (!affectedKeys) {
      for (const oldChunk of this.parkTreeChunks.values()) {
        this.disposeTreeChunk(oldChunk);
      }
      this.parkTreeChunks.clear();
      if (this.parkTreeEntries.length > 0) {
        const chunks = this.buildTreeChunksArray(this.parkTreeEntries, '');
        for (const chunk of chunks) {
          this.parkTreeChunks.set(chunk.key, chunk);
          this.treesRoot.add(chunk.group);
        }
      }
      return;
    }

    const buckets = new Map<string, TreeEntry[]>();
    for (const ck of affectedKeys) {
      buckets.set(ck, []);
    }
    for (let i = 0; i < this.parkTreeEntries.length; i++) {
      const t = this.parkTreeEntries[i];
      const ck = `${Math.floor(t.x / TREE_CHUNK_SIZE)}:${Math.floor(t.z / TREE_CHUNK_SIZE)}`;
      const list = buckets.get(ck);
      if (list) list.push(t);
    }

    for (const [ck, list] of buckets.entries()) {
      const oldChunk = this.parkTreeChunks.get(ck);
      if (oldChunk) {
        this.disposeTreeChunk(oldChunk);
        this.parkTreeChunks.delete(ck);
      }
      if (list.length > 0) {
        const nextChunk = this.buildTreeChunk(ck, list);
        this.parkTreeChunks.set(ck, nextChunk);
        this.treesRoot.add(nextChunk.group);
      }
    }
  }

  private buildParkGroves(): void {
    const zones: Array<{
      name: string;
      minLat: number;
      maxLat: number;
      minLng: number;
      maxLng: number;
      count: number;
      scaleBoost: number;
      requirePier?: boolean;
    }> = [
      {
        name: 'prospect-north-woods',
        minLat: 40.6685,
        maxLat: 40.6745,
        minLng: -73.9735,
        maxLng: -73.9642,
        count: 340,
        scaleBoost: 1.32,
      },
      {
        name: 'prospect-west-border',
        minLat: 40.6602,
        maxLat: 40.6712,
        minLng: -73.9798,
        maxLng: -73.9718,
        count: 380,
        scaleBoost: 1.34,
      },
      {
        name: 'prospect-ravine-east',
        minLat: 40.6605,
        maxLat: 40.6695,
        minLng: -73.9718,
        maxLng: -73.9628,
        count: 420,
        scaleBoost: 1.38,
      },
      {
        name: 'prospect-south-lookout',
        minLat: 40.6565,
        maxLat: 40.6615,
        minLng: -73.9782,
        maxLng: -73.9640,
        count: 240,
        scaleBoost: 1.32,
      },
      {
        name: 'bbp-pier1-uplands',
        minLat: 40.7005,
        maxLat: 40.7030,
        minLng: -73.9968,
        maxLng: -73.9955,
        count: 45,
        scaleBoost: 1.15,
      },
      {
        name: 'bbp-pier2-3-uplands',
        minLat: 40.6962,
        maxLat: 40.6998,
        minLng: -73.9985,
        maxLng: -73.9968,
        count: 55,
        scaleBoost: 1.15,
      },
      {
        name: 'bbp-pier5-6-uplands',
        minLat: 40.6922,
        maxLat: 40.6956,
        minLng: -74.0005,
        maxLng: -73.9988,
        count: 50,
        scaleBoost: 1.14,
      },
      {
        name: 'bbp-pier6-flower-field',
        minLat: 40.6928,
        maxLat: 40.6936,
        minLng: -74.0031,
        maxLng: -74.0017,
        count: 28,
        scaleBoost: 1.04,
        requirePier: true,
      },
      {
        name: 'bbp-main-st-park',
        minLat: 40.7040,
        maxLat: 40.7048,
        minLng: -73.9907,
        maxLng: -73.9888,
        count: 28,
        scaleBoost: 1.12,
      },
      {
        name: 'bh-promenade',
        minLat: 40.693,
        maxLat: 40.699,
        minLng: -73.9965,
        maxLng: -73.995,
        count: 70,
        scaleBoost: 1.14,
      },
      {
        name: 'cadman-plaza',
        minLat: 40.695,
        maxLat: 40.699,
        minLng: -73.991,
        maxLng: -73.989,
        count: 65,
        scaleBoost: 1.18,
      },
      {
        name: 'jj-byrne',
        minLat: 40.672,
        maxLat: 40.6735,
        minLng: -73.9855,
        maxLng: -73.9838,
        count: 45,
        scaleBoost: 1.12,
      },
      {
        name: 'mccarren',
        minLat: 40.719,
        maxLat: 40.723,
        minLng: -73.955,
        maxLng: -73.9495,
        count: 220,
        scaleBoost: 1.22,
      },
      {
        name: 'marsha-p-johnson',
        minLat: 40.7204,
        maxLat: 40.7224,
        minLng: -73.9628,
        maxLng: -73.9608,
        count: 42,
        scaleBoost: 1.12,
      },
      {
        name: 'grand-ferry',
        minLat: 40.7165,
        maxLat: 40.7171,
        minLng: -73.9671,
        maxLng: -73.9665,
        count: 14,
        scaleBoost: 1.05,
      },
      {
        name: 'fort-greene-park',
        minLat: 40.6898,
        maxLat: 40.69325,
        minLng: -73.97755,
        maxLng: -73.97335,
        count: 900,
        scaleBoost: 1.32,
      },
    ];

    let state = 133791;
    const nextRand = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };

    const parkCells = new Set<string>();
    const paletteLen = this.leafPalette.length;

    for (const z of zones) {
      let placed = 0;
      let attempts = 0;
      while (placed < z.count && attempts < z.count * 10) {
        attempts++;
        const lat = z.minLat + nextRand() * (z.maxLat - z.minLat);
        const lng = z.minLng + nextRand() * (z.maxLng - z.minLng);
        // Keep Pier 2 courts & Pier 5 soccer fields completely clear of random park trees
        const inPier2 = lat >= 40.6987 && lat <= 40.7003 && lng >= -74.0000 && lng <= -73.9975;
        const inPier5 = lat >= 40.6941 && lat <= 40.6957 && lng >= -74.0030 && lng <= -74.0003;
        if (inPier2 || inPier5) continue;
        // Reject any candidate that falls in the East River water (or outside pier deck when required)
        if (z.requirePier && !isOnAllowedWaterfrontPier(lng, lat)) continue;
        if (isInEastRiverWater(lng, lat)) continue;
        if (isWestOfWilliamsburgShoreline(lng, lat)) continue;
        if (isInsideDominoZone(lng, lat)) continue;
        if (isProspectParkClearZone(lng, lat)) continue;
        if (isFortGreeneParkClearZone(lng, lat)) continue;
        if (isBrooklynPlaygroundClearZone(lng, lat)) continue;
        if (isMcCarrenParkClearZone(lng, lat)) continue;
        if (this.buildingStore.isInsideAnyBuilding(lng, lat, 1.8)) continue;

        const pos = lngLatToLocal(lng, lat);
        const cellKey = `${Math.round(pos.x / 5)}:${Math.round(pos.z / 5)}`;
        if (parkCells.has(cellKey)) continue;
        parkCells.add(cellKey);
        this.placedTreeCells.add(`${Math.round(pos.x / 6)}:${Math.round(pos.z / 6)}`);

        const seed = Math.floor(nextRand() * 100000);
        const scale = (0.82 + ((seed % 38) / 100)) * z.scaleBoost;
        this.parkTreeEntries.push({
          lng,
          lat,
          x: pos.x,
          z: pos.z,
          seed,
          scale,
          colorIdx: seed % paletteLen,
        });
        placed++;
      }
    }

    this.rebuildParkTreeChunks();
  }

  private ensureLocalEntity(gearId: GearId): void {
    if (this.localEntity && this.localGearId === gearId) return;
    if (this.localEntity) {
      this.entitiesRoot.remove(this.localEntity.group);
      this.disposeObject3D(this.localEntity.group);
    }
    this.localGearId = gearId;
    this.localEntity = createPlayerGearGroup(gearId, true);
    this.localEntity.group.rotation.order = 'YXZ';
    this.entitiesRoot.add(this.localEntity.group);
  }

  public syncFrame(
    dt: number,
    local: {
      lng: number;
      lat: number;
      heading: number;
      speed: number;
      gearId: GearId;
      groundY?: number;
      pitchRad?: number;
    },
    remotes: RemotePlayer[],
    npcs: NpcSyncItem[],
    hotSpotVenueIds: string | ReadonlySet<string> | null,
    cameraEyeLocal?: { x: number; y: number; z: number },
    cutawayOn = false,
    cameraMode?: 'third-person' | 'chase' | 'overhead',
    errandVenueIds?: ReadonlySet<string> | null,
    diaperNeeded = false,
  ): void {
    this.time += dt;
    this.diaperNeeded = diaperNeeded;
    if (cameraMode) {
      this.cameraMode = cameraMode;
    }

    // Update local player position first so time-sliced queues prioritize chunks around the player
    this.ensureLocalEntity(local.gearId);
    const lp = lngLatToLocal(local.lng, local.lat);
    const ly = local.groundY ?? (this.elevationField?.getPlayerGroundY(local.lng, local.lat) ?? 0);
    this.lastPlayerLocal.set(lp.x, ly, lp.z);

    let regroundDirty = false;

    // Drain time-sliced building and census tree construction queues
    if (this.pendingTileChunks.length > 0) {
      if (this.flushPendingTileChunks(4, 5)) {
        regroundDirty = true;
      }
    }
    if (this.pendingCensusTreeChunks.length > 0) {
      if (this.flushPendingCensusTreeChunks(5, 4)) {
        regroundDirty = true;
      }
    }

    if (this.pendingTreeRegrounds.length > 0 && this.elevationField) {
      const deadline = performance.now() + 5;
      let budget = 14;
      while (budget > 0 && this.pendingTreeRegrounds.length > 0) {
        const chunk = this.pendingTreeRegrounds.shift()!;
        if (chunk.group.parent !== this.treesRoot) continue;
        if (this.treeChunkNeedsReground(chunk)) {
          this.updateTreeChunkElevations(chunk);
          regroundDirty = true;
        }
        budget--;
        if (performance.now() >= deadline) break;
      }
    }

    // Periodically check visible park tree chunks (e.g. Prospect Park) that were built at y=0 before DEM loaded
    this.parkTreeCheckCounter++;
    if (this.elevationField && this.parkTreeCheckCounter % 30 === 0) {
      let checked = 0;
      for (const chunk of this.parkTreeChunks.values()) {
        if (!chunk.group.visible) continue;
        let hasZeroSample = false;
        for (let i = 0; i < chunk.elevSamples.length; i++) {
          if (chunk.elevSamples[i].buildY < 0.05) {
            hasZeroSample = true;
            break;
          }
        }
        if (hasZeroSample && this.treeChunkNeedsReground(chunk)) {
          this.updateTreeChunkElevations(chunk);
          regroundDirty = true;
          checked++;
          if (checked >= 4) break;
        }
      }
    }

    if (this.pendingBuildingRegroundChecks.length > 0 && this.elevationField) {
      const deadline = performance.now() + 4;
      let budget = 6;
      let queuedKeys: Set<string> | null = null;
      while (budget > 0 && this.pendingBuildingRegroundChecks.length > 0) {
        const chunk = this.pendingBuildingRegroundChecks.shift()!;
        if (this.buildingChunks.get(chunk.key) !== chunk) continue;
        const samples = chunk.elevSamples;
        if (samples.length === 0) continue;
        let maxDelta = 0;
        let sawNonZero = false;
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          const liveY = this.elevationField.getTerrainY(s.lng, s.lat);
          if (liveY > 0.01) sawNonZero = true;
          const delta = Math.abs(liveY - s.buildY);
          if (delta > maxDelta) maxDelta = delta;
        }
        if (sawNonZero && maxDelta > 1.5) {
          if (!queuedKeys) {
            queuedKeys = new Set(this.pendingChunkRebuilds.map((c) => c.key));
          }
          if (!queuedKeys.has(chunk.key)) {
            this.pendingChunkRebuilds.push(chunk);
            queuedKeys.add(chunk.key);
          }
        }
        budget--;
        if (performance.now() >= deadline) break;
      }
    }

    if (this.pendingChunkRebuilds.length > 0) {
      let budget = 2;
      while (budget > 0 && this.pendingChunkRebuilds.length > 0) {
        const chunk = this.pendingChunkRebuilds.shift()!;
        if (this.buildingChunks.get(chunk.key) === chunk) {
          this.rebuildBuildingChunk(chunk);
          regroundDirty = true;
          budget--;
        }
      }
    }

    const hasPendingWork =
      this.pendingTileChunks.length > 0 ||
      this.pendingCensusTreeChunks.length > 0 ||
      this.pendingTreeRegrounds.length > 0 ||
      this.pendingBuildingRegroundChecks.length > 0 ||
      this.pendingChunkRebuilds.length > 0;
    if (!this.modalPaused && (regroundDirty || hasPendingWork)) {
      this.map?.triggerRepaint();
    }

    // 1. Local parent + stroller/carrier
    if (this.localEntity) {
      this.localEntity.group.rotation.order = 'YXZ';
      this.localEntity.group.position.set(lp.x, ly, lp.z);
      this.localEntity.group.rotation.y = -local.heading;
      // Front wheel is at -Z: positive right-handed rotation.x tilts nose UP on uphill slopes
      this.localEntity.group.rotation.x = local.pitchRad ?? 0;
      this.localEntity.animate(dt, local.speed, this.time);
    }

    // Update shader-level line-of-sight cutaway uniforms & tree canopy camera-proximity fade
    const effectiveCutaway = Boolean(cameraEyeLocal) && cutawayOn;
    this.lastCutawayOn = effectiveCutaway;
    if (this.materials) {
      const cu = this.materials.cutawayUniforms;
      cu.uPlayerPos.value.set(lp.x, ly + 1.4, lp.z);
      if (cameraEyeLocal) {
        cu.uCamPos.value.set(cameraEyeLocal.x, cameraEyeLocal.y, cameraEyeLocal.z);
        cu.uCutawayOn.value = effectiveCutaway ? 1.0 : 0.0;
      } else {
        cu.uCutawayOn.value = 0.0;
      }
    }
    if (cameraEyeLocal && this.cameraMode !== 'overhead') {
      this.leafCanopyUniforms.uCanopyCamPos.value.set(
        cameraEyeLocal.x,
        cameraEyeLocal.y,
        cameraEyeLocal.z,
      );
      this.leafCanopyUniforms.uCanopyFadeOn.value = 1.0;
    } else {
      this.leafCanopyUniforms.uCanopyFadeOn.value = 0.0;
    }

    // Cache hot-spot & errand IDs with zero per-frame allocation in render()
    this.hotSpotVenueSet.clear();
    if (typeof hotSpotVenueIds === 'string') {
      this.hotSpotVenueSet.add(hotSpotVenueIds);
    } else if (hotSpotVenueIds != null) {
      hotSpotVenueIds.forEach((id) => this.hotSpotVenueSet.add(id));
    }
    this.errandVenueSet.clear();
    if (errandVenueIds != null) {
      errandVenueIds.forEach((id) => this.errandVenueSet.add(id));
    }

    // 2. Remote multiplayer parents (reuse preallocated Set to avoid per-frame GC)
    const liveIds = this.tmpRemoteIds;
    liveIds.clear();
    for (const rp of remotes) {
      liveIds.add(rp.id);
      let entry = this.remoteEntities.get(rp.id);
      if (!entry || entry.gearId !== rp.gearId) {
        if (entry) {
          this.entitiesRoot.remove(entry.entity.group);
          this.disposeObject3D(entry.entity.group);
        }
        entry = {
          entity: createPlayerGearGroup(rp.gearId, false),
          gearId: rp.gearId,
        };
        entry.entity.group.rotation.order = 'YXZ';
        this.entitiesRoot.add(entry.entity.group);
        this.remoteEntities.set(rp.id, entry);
      }
      const p = lngLatToLocalInto(rp.lng, rp.lat, this.tmpNpcLocal);
      const ry = this.elevationField?.getPlayerGroundY(rp.lng, rp.lat) ?? 0;
      entry.entity.group.rotation.order = 'YXZ';
      entry.entity.group.position.set(p.x, ry, p.z);
      entry.entity.group.rotation.y = -rp.heading;
      if (entry.entity.group.visible) {
        const slope = this.elevationField?.getForwardSlope(rp.lng, rp.lat, rp.heading);
        entry.entity.group.rotation.x = slope ? slope.pitchRad : 0;
        entry.entity.animate(dt, rp.speed, this.time);
      }
    }
    for (const [id, entry] of this.remoteEntities.entries()) {
      if (!liveIds.has(id)) {
        this.entitiesRoot.remove(entry.entity.group);
        this.disposeObject3D(entry.entity.group);
        this.remoteEntities.delete(id);
      }
    }

    // 3. Ambient 3D NPCs (hidden in overhead view; zero-alloc projection & skip elevation/anim when culled)
    this.npcFrameCounter++;
    if (this.cameraMode === 'overhead') {
      for (const ent of this.npcEntities.values()) {
        ent.group.visible = false;
      }
    } else {
      const pScratch = this.tmpNpcLocal;
      for (let i = 0; i < npcs.length; i++) {
        const npc = npcs[i];
        let ent = this.npcEntities.get(npc.id);
        let newlyCreated = false;
        if (!ent) {
          ent = createNpcMesh(npc.kind, npc.color);
          this.entitiesRoot.add(ent.group);
          this.npcEntities.set(npc.id, ent);
          newlyCreated = true;
          this.npcNeedsGroundY.add(npc.id);
        }
        lngLatToLocalInto(npc.lng, npc.lat, pScratch);
        ent.group.position.x = pScratch.x;
        ent.group.position.z = pScratch.z;
        ent.group.rotation.y = -npc.heading;

        const isVisible = ent.group.visible;
        const wasVisible = this.npcPrevVisible.get(npc.id) ?? false;
        if (!isVisible && !newlyCreated) {
          this.npcNeedsGroundY.add(npc.id);
          this.npcPrevVisible.set(npc.id, false);
          continue;
        }

        if (
          newlyCreated ||
          !wasVisible ||
          this.npcNeedsGroundY.has(npc.id) ||
          (this.npcFrameCounter + npc.id) % 8 === 0
        ) {
          const ny = this.elevationField?.getPlayerGroundY(npc.lng, npc.lat) ?? 0;
          ent.group.position.y = ny;
          this.npcNeedsGroundY.delete(npc.id);
        }
        this.npcPrevVisible.set(npc.id, isVisible);
        ent.animate(dt, npc.speed, this.time);
      }
    }

    // 4. Venue Beacons animation + Hot Spot / Errand / Diaper highlight (only update highlight when state changes)
    for (const [id, handle] of this.venueBeacons.entries()) {
      const nextState: 'normal' | 'hotspot' | 'errand' | 'diaper' =
        this.diaperNeeded && CHANGING_TABLE_VENUE_IDS.has(id)
          ? 'diaper'
          : this.errandVenueSet.has(id)
            ? 'errand'
            : this.hotSpotVenueSet.has(id)
              ? 'hotspot'
              : 'normal';
      if (this.venueHighlightCache.get(id) !== nextState) {
        this.venueHighlightCache.set(id, nextState);
        handle.setHighlight(nextState);
      }
      if (handle.group.visible) {
        handle.animate(this.time);
      }
    }

    // 5. East River Bridges (only animate when at least one bridge child is visible)
    if (this.bridges) {
      let anyBridgeVisible = false;
      for (let i = 0; i < this.bridgeBounds.length; i++) {
        if (this.bridgeBounds[i].obj.visible) {
          anyBridgeVisible = true;
          break;
        }
      }
      if (anyBridgeVisible) {
        this.bridges.animate(dt, this.time);
      }
    }

    // 5b. Brooklyn Bridge Park Waterfront & DUMBO (animated carousel & bobbing boats)
    if (this.waterfront) {
      let anyWaterfrontVisible = false;
      for (let i = 0; i < this.waterfrontBounds.length; i++) {
        if (this.waterfrontBounds[i].obj.visible) {
          anyWaterfrontVisible = true;
          break;
        }
      }
      if (anyWaterfrontVisible) {
        this.waterfront.animate(dt, this.time);
      }
    }

    // 6. Triple-Cantilever BQE & Brooklyn Heights Promenade traffic + lamps
    if (this.bqe) {
      let bqeVisible = this.bqe.group.visible;
      if (this.bqeCorridorBounds) {
        bqeVisible = false;
        for (let i = 0; i < this.bqeCorridorBounds.length; i++) {
          if (this.bqeCorridorBounds[i].object.visible) {
            bqeVisible = true;
            break;
          }
        }
      }
      if (bqeVisible) {
        this.bqe.animate(dt, this.time);
      }
    }

    // 7. Domino Park water jets, SKATE ice skaters, and festoon lights
    if (this.domino && this.domino.group.visible) {
      if (this.npcFrameCounter % 30 === 0) {
        this.checkRegroundDomino();
      }
      this.domino.animate(dt, this.time);
    }

    // 8. Grand Army Plaza (Arch, Library, Bailey Fountain) & Prospect Park lawn + instanced crowd
    if (this.grandArmyProspect && this.grandArmyProspect.group.visible) {
      if (this.npcFrameCounter % 30 === 0) {
        this.checkRegroundGrandArmy();
      }
      this.grandArmyProspect.animate(
        dt,
        this.time,
        this.lastPlayerLocal.x,
        this.lastPlayerLocal.z,
        this.cameraMode,
      );
    }

    // 9. Fort Greene Park (Monument, Visitors Center, Playground, Tennis Courts, Greenmarket) + crowd
    if (this.fortGreenePark && this.fortGreenePark.group.visible) {
      if (this.npcFrameCounter % 30 === 0) {
        this.checkRegroundFortGreene();
      }
      this.fortGreenePark.animate(
        dt,
        this.time,
        this.lastPlayerLocal.x,
        this.lastPlayerLocal.z,
        this.cameraMode,
      );
    }

    // 10. Reusable Brooklyn playgrounds (shared splash pad spray jets + terrain reground)
    if (this.playgrounds && this.playgrounds.group.visible) {
      if (this.npcFrameCounter % 30 === 0) {
        this.checkRegroundPlaygrounds();
      }
      this.playgrounds.animate(
        dt,
        this.time,
        this.lastPlayerLocal.x,
        this.lastPlayerLocal.z,
        this.cameraMode,
      );
    }

    // 11. McCarren Park (400m Track, Turf Soccer Field, Bleachers, Market) + articulated crowd
    if (this.mccarrenPark && this.mccarrenPark.group.visible) {
      if (this.npcFrameCounter % 30 === 0) {
        this.checkRegroundMcCarren();
      }
      this.mccarrenPark.animate(
        dt,
        this.time,
        this.lastPlayerLocal.x,
        this.lastPlayerLocal.z,
        this.cameraMode,
      );
    }
  }

  public render(_gl: WebGLRenderingContext, args: CustomRenderMethodInput): void {
    if (!this.renderer) return;
    const rawMatrix =
      (args as unknown as { defaultProjectionData?: { mainMatrix?: ArrayLike<number> } })
        .defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix;

    this.tmpMvp.fromArray(rawMatrix as number[]).multiply(this.worldMatrix);
    this.camera.projectionMatrix.copy(this.tmpMvp);

    // Ensure frustum planes point inward by checking clip w at player position
    const e = this.tmpMvp.elements;
    const px = this.lastPlayerLocal.x;
    const py = this.lastPlayerLocal.y;
    const pz = this.lastPlayerLocal.z;
    const w = e[3] * px + e[7] * py + e[11] * pz + e[15];
    if (w < 0) {
      this.tmpProj.copy(this.tmpMvp);
      const pe = this.tmpProj.elements;
      for (let i = 0; i < 16; i++) pe[i] = -pe[i];
    } else {
      this.tmpProj.copy(this.tmpMvp);
    }
    this.tmpFrustum.setFromProjectionMatrix(this.tmpProj);

    // Cache sign-normalized MVP for fast projectWorldToScreen() (CSS size cached on add/resize)
    this.lastMvp.copy(this.tmpProj);

    const mode = this.cameraMode;
    const bldgMaxDistSq =
      mode === 'third-person' ? 580 * 580 : mode === 'chase' ? 1200 * 1200 : 2200 * 2200;
    const treeMaxDistSq =
      mode === 'third-person' ? 380 * 380 : mode === 'chase' ? 800 * 800 : 1300 * 1300;
    const beaconNormalSq = mode === 'third-person' ? 450 * 450 : 1200 * 1200;
    const beaconHotSq = mode === 'third-person' ? 850 * 850 : 1200 * 1200;
    const npcMaxDistSq =
      mode === 'third-person' ? 145 * 145 : mode === 'chase' ? 240 * 240 : 380 * 380;
    const remoteMaxDistSq = mode === 'third-person' ? 450 * 450 : 1200 * 1200;
    const landmarkDistSq = 4000 * 4000;
    const bridgeDistSq = mode === 'third-person' ? 2400 * 2400 : 4000 * 4000;
    const waterfrontDistSq = mode === 'third-person' ? 1400 * 1400 : 2400 * 2400;
    const bqeDistSq = mode === 'third-person' ? 1500 * 1500 : 2500 * 2500;
    const dominoDistSq = mode === 'third-person' ? 1600 * 1600 : 2600 * 2600;
    const gapPlazaDistSq = mode === 'third-person' ? 1600 * 1600 : 2600 * 2600;
    const fgPlazaDistSq = mode === 'third-person' ? 2000 * 2000 : 3000 * 3000;
    const cutawayDistSq = 38 * 38;

    // 1. Cull BuildingChunks + toggle Early-Z solid vs cutaway materials near player
    let bVis = 0;
    for (const chunk of this.buildingChunks.values()) {
      const distSq = boxDistSqXZ(px, pz, chunk.bounds);
      const visible = distSq <= bldgMaxDistSq && this.tmpFrustum.intersectsBox(chunk.bounds);
      chunk.group.visible = visible;
      if (visible) {
        bVis++;
        const wantCutaway = this.lastCutawayOn && distSq <= cutawayDistSq;
        if (chunk.cutawayActive !== wantCutaway) {
          this.setChunkCutaway(chunk, wantCutaway);
        }
      }
    }
    this.buildingChunksVisible = bVis;

    // 2. Cull TreeChunks (census, park, fallback sidewalk trees)
    let tVis = 0;
    for (const chunk of this.censusTreeChunks.values()) {
      const visible =
        boxDistSqXZ(px, pz, chunk.bounds) <= treeMaxDistSq &&
        this.tmpFrustum.intersectsBox(chunk.bounds);
      chunk.group.visible = visible;
      if (visible) tVis++;
    }
    for (const chunk of this.parkTreeChunks.values()) {
      const visible =
        boxDistSqXZ(px, pz, chunk.bounds) <= treeMaxDistSq &&
        this.tmpFrustum.intersectsBox(chunk.bounds);
      chunk.group.visible = visible;
      if (visible) tVis++;
    }
    for (const chunks of this.tileTreeChunks.values()) {
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const visible =
          boxDistSqXZ(px, pz, chunk.bounds) <= treeMaxDistSq &&
          this.tmpFrustum.intersectsBox(chunk.bounds);
        chunk.group.visible = visible;
        if (visible) tVis++;
      }
    }
    this.treeChunksVisible = tVis;

    // 3. Cull Venue Beacons
    let vVis = 0;
    for (const [id, handle] of this.venueBeacons.entries()) {
      const pos = handle.group.position;
      const dx = pos.x - px;
      const dz = pos.z - pz;
      const isHighlighted =
        this.hotSpotVenueSet.has(id) ||
        this.errandVenueSet.has(id) ||
        (this.diaperNeeded && CHANGING_TABLE_VENUE_IDS.has(id));
      const maxSq = isHighlighted ? beaconHotSq : beaconNormalSq;
      const visible =
        dx * dx + dz * dz <= maxSq &&
        this.tmpFrustum.intersectsSphere(this.tmpSphere.set(pos, 18));
      handle.group.visible = visible;
      if (visible) vVis++;
    }
    this.beaconsVisible = vVis;

    // 4. Cull NPCs (completely hidden in overhead view to save ~192 draw calls)
    let nVis = 0;
    if (mode === 'overhead') {
      for (const ent of this.npcEntities.values()) {
        ent.group.visible = false;
      }
    } else {
      for (const ent of this.npcEntities.values()) {
        const pos = ent.group.position;
        const dx = pos.x - px;
        const dz = pos.z - pz;
        const visible =
          dx * dx + dz * dz <= npcMaxDistSq &&
          this.tmpFrustum.intersectsSphere(this.tmpSphere.set(pos, 3.0));
        ent.group.visible = visible;
        if (visible) nVis++;
      }
    }
    this.npcsVisible = nVis;

    // 5. Cull Remote Players
    for (const entry of this.remoteEntities.values()) {
      const pos = entry.entity.group.position;
      const dx = pos.x - px;
      const dz = pos.z - pz;
      entry.entity.group.visible =
        dx * dx + dz * dz <= remoteMaxDistSq &&
        this.tmpFrustum.intersectsSphere(this.tmpSphere.set(pos, 3.5));
    }

    // 6. Cull East River Bridge children
    for (let i = 0; i < this.bridgeBounds.length; i++) {
      const entry = this.bridgeBounds[i];
      entry.obj.visible =
        boxDistSqXZ(px, pz, entry.bounds) <= bridgeDistSq &&
        this.tmpFrustum.intersectsBox(entry.bounds);
    }

    // 6b. Cull Brooklyn Bridge Park Waterfront & DUMBO sections
    for (let i = 0; i < this.waterfrontBounds.length; i++) {
      const entry = this.waterfrontBounds[i];
      entry.obj.visible =
        boxDistSqXZ(px, pz, entry.bounds) <= waterfrontDistSq &&
        this.tmpFrustum.intersectsBox(entry.bounds);
    }

    // 7. Cull Triple-Cantilever BQE & Promenade (per-corridor when supported)
    if (this.bqe) {
      if (this.bqeCorridorBounds) {
        let anyVisible = false;
        for (let i = 0; i < this.bqeCorridorBounds.length; i++) {
          const entry = this.bqeCorridorBounds[i];
          const vis =
            boxDistSqXZ(px, pz, entry.bounds) <= bqeDistSq &&
            this.tmpFrustum.intersectsBox(entry.bounds);
          entry.object.visible = vis;
          if (vis) anyVisible = true;
        }
        this.bqe.group.visible = anyVisible;
      } else if (this.bqeBounds) {
        this.bqe.group.visible =
          boxDistSqXZ(px, pz, this.bqeBounds) <= bqeDistSq &&
          this.tmpFrustum.intersectsBox(this.bqeBounds);
      }
    }

    // 8. Cull Domino Park Waterfront & Hero Buildings
    if (this.domino) {
      this.domino.group.visible =
        boxDistSqXZ(px, pz, this.domino.bounds) <= dominoDistSq &&
        this.tmpFrustum.intersectsBox(this.domino.bounds);
    }

    // 9. Cull Grand Army Plaza (Arch, Library, Fountain), Prospect Park Lawn, & Instanced Crowd
    if (this.grandArmyProspect) {
      let anyGapVisible = false;
      const lawnDistSq = mode === 'third-person' ? 900 * 900 : 1800 * 1800;
      const crowdDistSq = mode === 'third-person' ? 650 * 650 : 1100 * 1100;
      for (let i = 0; i < this.grandArmyProspect.subZones.length; i++) {
        const sz = this.grandArmyProspect.subZones[i];
        let vis = false;
        if (sz.kind === 'crowd') {
          vis =
            mode !== 'overhead' &&
            boxDistSqXZ(px, pz, sz.bounds) <= crowdDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        } else if (sz.kind === 'lawn') {
          vis =
            boxDistSqXZ(px, pz, sz.bounds) <= lawnDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        } else {
          vis =
            boxDistSqXZ(px, pz, sz.bounds) <= gapPlazaDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        }
        sz.object.visible = vis;
        if (vis) anyGapVisible = true;
      }
      this.grandArmyProspect.group.visible = anyGapVisible;
    }

    // 10. Cull Downtown Brooklyn Skyline
    if (this.downtownSkyline) {
      this.downtownSkyline.group.visible =
        boxDistSqXZ(px, pz, this.downtownSkyline.bounds) <= landmarkDistSq &&
        this.tmpFrustum.intersectsBox(this.downtownSkyline.bounds);
    }

    // 11. Cull Fort Greene Park sub-zones (Monument/Visitors, Playgrounds/Tennis/Market, Crowd)
    if (this.fortGreenePark) {
      let anyFgVisible = false;
      const lawnDistSq = mode === 'third-person' ? 900 * 900 : 1800 * 1800;
      const crowdDistSq = mode === 'third-person' ? 550 * 550 : 1000 * 1000;
      for (let i = 0; i < this.fortGreenePark.subZones.length; i++) {
        const sz = this.fortGreenePark.subZones[i];
        let vis = false;
        if (sz.kind === 'crowd') {
          vis =
            mode !== 'overhead' &&
            boxDistSqXZ(px, pz, sz.bounds) <= crowdDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        } else if (sz.kind === 'lawn') {
          vis =
            boxDistSqXZ(px, pz, sz.bounds) <= lawnDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        } else {
          vis =
            boxDistSqXZ(px, pz, sz.bounds) <= fgPlazaDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        }
        sz.object.visible = vis;
        if (vis) anyFgVisible = true;
      }
      this.fortGreenePark.group.visible = anyFgVisible;
    }

    // 12. Cull Brooklyn Playgrounds individually per neighborhood
    if (this.playgrounds) {
      let anyPgVisible = false;
      const pgDistSq = mode === 'third-person' ? 800 * 800 : 1300 * 1300;
      for (let i = 0; i < this.playgrounds.zones.length; i++) {
        const z = this.playgrounds.zones[i];
        const vis =
          boxDistSqXZ(px, pz, z.bounds) <= pgDistSq &&
          this.tmpFrustum.intersectsBox(z.bounds);
        z.object.visible = vis;
        if (vis) anyPgVisible = true;
      }
      this.playgrounds.group.visible = anyPgVisible;
    }

    // 13. Cull McCarren Park sub-zones (Track/Infield, Bleachers/Market/Lawn, Articulated Crowd)
    if (this.mccarrenPark) {
      let anyMcVisible = false;
      const mcTrackDistSq = mode === 'third-person' ? 1600 * 1600 : 2600 * 2600;
      const lawnDistSq = mode === 'third-person' ? 900 * 900 : 1800 * 1800;
      const crowdDistSq = mode === 'third-person' ? 550 * 550 : 1000 * 1000;
      for (let i = 0; i < this.mccarrenPark.subZones.length; i++) {
        const sz = this.mccarrenPark.subZones[i];
        let vis = false;
        if (sz.kind === 'crowd') {
          vis =
            mode !== 'overhead' &&
            boxDistSqXZ(px, pz, sz.bounds) <= crowdDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        } else if (sz.kind === 'lawn') {
          vis =
            boxDistSqXZ(px, pz, sz.bounds) <= lawnDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        } else {
          vis =
            boxDistSqXZ(px, pz, sz.bounds) <= mcTrackDistSq &&
            this.tmpFrustum.intersectsBox(sz.bounds);
        }
        sz.object.visible = vis;
        if (vis) anyMcVisible = true;
      }
      this.mccarrenPark.group.visible = anyMcVisible;
    }

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }
}
