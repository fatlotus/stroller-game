import maplibregl, { type CustomLayerInterface, type CustomRenderMethodInput } from 'maplibre-gl';
import * as THREE from 'three';
import { VENUES, VENUE_CATEGORY_META } from '../../shared/brooklynData';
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
  attachCutawayShader,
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

const ALL_STYLES: BuildingStyle[] = [
  'brownstone',
  'limestone',
  'federal_brick',
  'clapboard',
  'prewar_apt',
  'industrial',
  'civic',
  'modern',
];

const AWNING_PALETTE: Array<[number, number, number]> = [
  [0.12, 0.34, 0.24], // forest green
  [0.52, 0.14, 0.16], // burgundy
  [0.14, 0.22, 0.38], // navy
  [0.72, 0.44, 0.14], // warm terracotta gold
  [0.16, 0.17, 0.19], // charcoal
  [0.64, 0.26, 0.18], // bistro rust
];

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
}

type ExtendedStoredBuilding = StoredBuilding & {
  floors?: number;
  roofShape?: RoofShape;
  storefront?: boolean;
};

interface TreeEntry {
  lng: number;
  lat: number;
  x: number;
  z: number;
  seed: number;
  scale: number;
  colorIdx: number;
}

interface InstancedTreeBatch {
  group: THREE.Group;
  trunkInst: THREE.InstancedMesh;
  canopyInst: THREE.InstancedMesh;
  trees: TreeEntry[];
}

interface TileElevSample {
  lng: number;
  lat: number;
  buildY: number;
}

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], uv: [], col: [] };
}

function pushTri(
  acc: GeomAccum,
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

function pushQuad(
  acc: GeomAccum,
  x0: number, y0: number, z0: number, u0: number, v0: number,
  x1: number, y1: number, z1: number, u1: number, v1: number,
  x2: number, y2: number, z2: number, u2: number, v2: number,
  x3: number, y3: number, z3: number, u3: number, v3: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  pushTri(acc, x0, y0, z0, u0, v0, x1, y1, z1, u1, v1, x2, y2, z2, u2, v2, nx, ny, nz, r, g, b);
  pushTri(acc, x0, y0, z0, u0, v0, x2, y2, z2, u2, v2, x3, y3, z3, u3, v3, nx, ny, nz, r, g, b);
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
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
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
    case 'modern':
    default:
      return [0.98 + t * 0.38, 0.99 + t * 0.38, 1.02 + t * 0.42];
  }
}

function pushFlatRoofCap(
  roofAccum: GeomAccum,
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
        roofAccum,
        pa.x, y, pa.y, pa.x / 12, pa.y / 12,
        pb.x, y, pb.y, pb.x / 12, pb.y / 12,
        pc.x, y, pc.y, pc.x / 12, pc.y / 12,
        0, 1, 0,
        rr, rg, rb,
      );
    }
  } catch {
    // Skip degenerate polygon
  }
}

function pushCorniceBand(
  corniceAccum: GeomAccum,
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
      corniceAccum,
      a.x + ox, cBottom, a.z + oz, 0, 0,
      c.x + ox, cBottom, c.z + oz, 1, 0,
      c.x + ox, cTop, c.z + oz, 1, 1,
      a.x + ox, cTop, a.z + oz, 0, 1,
      nx, 0, nz,
      cr, cg, cb,
    );
    pushQuad(
      corniceAccum,
      a.x, cTop, a.z, 0, 0,
      c.x, cTop, c.z, 1, 0,
      c.x + ox, cTop, c.z + oz, 1, 1,
      a.x + ox, cTop, a.z + oz, 0, 1,
      0, 1, 0,
      cr * 1.08, cg * 1.08, cb * 1.08,
    );
  }
}

function pushSpireCone(
  slateAccum: GeomAccum,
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
      slateAccum,
      x0, baseY, z0, 0, 0,
      x1, baseY, z1, 1, 0,
      cx, peakY, cz, 0.5, height / 3.5,
      nx, ny, nz,
      r, g, b,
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
  private awningMat: THREE.MeshLambertMaterial | null = null;

  private buildingsRoot = new THREE.Group();
  private tileGroups = new Map<string, THREE.Group>();
  private treesRoot = new THREE.Group();
  private entitiesRoot = new THREE.Group();
  private venuesRoot = new THREE.Group();

  private localGearId: GearId = 'uppababy';
  private localEntity: AnimatedEntity | null = null;
  private remoteEntities = new Map<string, { entity: AnimatedEntity; gearId: GearId }>();
  private npcEntities = new Map<number, AnimatedEntity>();
  private venueBeacons = new Map<string, VenueBeaconHandle>();
  private venuePositions = new Map<string, { x: number; z: number }>();

  private waterTowerWoodMat = new THREE.MeshLambertMaterial({ color: '#7a5c44' });
  private waterTowerRoofMat = new THREE.MeshLambertMaterial({ color: '#453e38' });
  private waterTowerSteelMat = new THREE.MeshLambertMaterial({ color: '#2b2d30' });
  private trunkMat = new THREE.MeshLambertMaterial({ color: '#4e3c2e' });
  private leafMats = [
    new THREE.MeshLambertMaterial({ color: '#4f7342' }), // deep Brooklyn plane tree green
    new THREE.MeshLambertMaterial({ color: '#64854a' }), // sunlit park green
    new THREE.MeshLambertMaterial({ color: '#7b9452' }), // warm olive
    new THREE.MeshLambertMaterial({ color: '#a88442' }), // golden honey autumn
    new THREE.MeshLambertMaterial({ color: '#9c6239' }), // warm amber oak
  ];

  private sharedTowerBarrel = new THREE.CylinderGeometry(1.55, 1.65, 3.2, 10);
  private sharedTowerCone = new THREE.ConeGeometry(1.85, 1.45, 10);
  private sharedTowerLeg = new THREE.BoxGeometry(0.18, 2.2, 0.18);
  private sharedBulkhead = new THREE.BoxGeometry(3.2, 2.4, 3.8);
  private sharedPenthouse = new THREE.BoxGeometry(4.4, 2.8, 4.8);
  private sharedTrunk = new THREE.CylinderGeometry(0.11, 0.25, 3.2, 6);
  private sharedCanopy = new THREE.DodecahedronGeometry(1.85, 0);
  private sharedCanopySub = new THREE.DodecahedronGeometry(1.32, 0);

  private placedTreeCells = new Set<string>();
  private censusTreeEntries: TreeEntry[] = [];
  private censusTreeBatch: InstancedTreeBatch | null = null;
  private censusTreesRequested = false;
  private parkTreeEntries: TreeEntry[] = [];
  private parkTreeBatch: InstancedTreeBatch | null = null;
  private tileTreeBatches = new Map<string, InstancedTreeBatch>();
  private tileWaterTowers = new Map<string, Array<{ x: number; y: number; z: number }>>();
  private tileBulkheads = new Map<string, Array<{ x: number; y: number; z: number }>>();
  private tileElevSamples = new Map<string, TileElevSample[]>();
  private leafInstMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  private leafPalette = [
    new THREE.Color('#4f7342'),
    new THREE.Color('#64854a'),
    new THREE.Color('#7b9452'),
    new THREE.Color('#a88442'),
    new THREE.Color('#9c6239'),
  ];
  private bridges: EastRiverBridgesHandle | null = null;
  private bqe: BqePromenadeHandle | null = null;
  private time = 0;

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

    // Golden-hour Brooklyn street lighting
    const hemi = new THREE.HemisphereLight('#ffe5ba', '#3e3834', 1.05);
    const sun = new THREE.DirectionalLight('#ffefd1', 1.25);
    sun.position.set(-180, 260, 140);
    const fill = new THREE.DirectionalLight('#9bb8d4', 0.45);
    fill.position.set(160, 120, -180);
    this.scene.add(hemi, sun, fill);

    this.scene.add(this.buildingsRoot, this.treesRoot, this.entitiesRoot, this.venuesRoot);
  }

  public onAdd(map: maplibregl.Map, gl: WebGLRenderingContext): void {
    this.map = map;
    this.materials = createFacadeMaterials();
    this.awningMat = attachCutawayShader(
      new THREE.MeshLambertMaterial({
        color: '#ffffff',
        vertexColors: true,
        side: THREE.DoubleSide,
      }),
      this.materials.cutawayUniforms,
    );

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
      this.venuesRoot.add(handle.group);
      this.venueBeacons.set(v.id, handle);
      this.venuePositions.set(v.id, pos);
    }

    // Ensure any already-loaded tiles build immediately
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
    }

    // Add Triple-Cantilever BQE & Brooklyn Heights Promenade
    if (!this.bqe) {
      this.bqe = createBqePromenade();
      this.scene.add(this.bqe.group);
    }

    // Re-ground buildings, trees, and beacons once DEM tiles finish loading
    map.once('idle', () => {
      this.regroundAll();
    });

    // Initial local parent+stroller
    this.ensureLocalEntity(this.localGearId);
  }

  public onRemove(): void {
    this.materials?.dispose();
    this.materials = null;
    this.awningMat?.dispose();
    this.awningMat = null;
    this.renderer = null;
    this.map = null;
  }

  public setBuildingsVisible(visible: boolean): void {
    this.buildingsRoot.visible = visible;
    this.treesRoot.visible = visible;
    this.map?.triggerRepaint();
  }

  public getVenueLocalPosition(venueId: string): { x: number; z: number } | undefined {
    return this.venuePositions.get(venueId);
  }

  public buildTile(tileKey: string, buildings: StoredBuilding[], isRebuild = false): void {
    if (!this.materials || (!isRebuild && this.tileGroups.has(tileKey))) return;

    if (isRebuild) {
      const oldGroup = this.tileGroups.get(tileKey);
      if (oldGroup) {
        this.buildingsRoot.remove(oldGroup);
        this.disposeGroupGeometries(oldGroup);
        this.tileGroups.delete(tileKey);
      }
    }

    const group = new THREE.Group();
    const wallAccums: Record<BuildingStyle, GeomAccum> = {
      brownstone: makeAccum(),
      limestone: makeAccum(),
      federal_brick: makeAccum(),
      clapboard: makeAccum(),
      prewar_apt: makeAccum(),
      industrial: makeAccum(),
      civic: makeAccum(),
      modern: makeAccum(),
    };
    const storefrontAccum = makeAccum();
    const stoopBaseAccum = makeAccum();
    const roofAccum = makeAccum();
    const slateRoofAccum = makeAccum();
    const corniceAccum = makeAccum();
    const awningAccum = makeAccum();
    const tileTrees: TreeEntry[] = [];
    const waterTowers: Array<{ x: number; y: number; z: number }> = [];
    const bulkheads: Array<{ x: number; y: number; z: number }> = [];
    const elevSamples: TileElevSample[] = [];
    const sampleStep = Math.max(1, Math.floor(buildings.length / 24));

    for (let bi = 0; bi < buildings.length; bi++) {
      const b = buildings[bi];
      const ext = b as ExtendedStoredBuilding;
      const style: BuildingStyle = b.style in wallAccums ? b.style : 'brownstone';
      const floors = ext.floors ?? Math.max(1, Math.round(b.height / 3.4));
      const roofShape: RoofShape = ext.roofShape ?? 'flat';
      const storefront = ext.storefront ?? false;

      const wallAcc = wallAccums[style];
      const [tr, tg, tb] = buildingTint(style, b.id);
      const h = b.height;
      const poly = b.outerMeters;
      if (poly.length < 3) continue;

      const { lng: cLng, lat: cLat } = localToLngLat(b.centroidX, b.centroidZ);
      let baseY = this.elevationField ? this.elevationField.getTerrainY(cLng, cLat) : 0;
      if (baseY === 0 && typeof b.groundElev === 'number' && Number.isFinite(b.groundElev)) {
        baseY = Math.max(0, b.groundElev * TERRAIN_EXAGGERATION);
      }
      const skirtY = baseY - 6.0;
      if (bi % sampleStep === 0 && elevSamples.length < 24) {
        elevSamples.push({ lng: cLng, lat: cLat, buildY: baseY });
      }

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

        // Outward normal for CCW polygon in (x, z)
        const nx = dz / edgeLen;
        const nz = -dx / edgeLen;
        const u0 = cumU / 9.5;
        const u1 = (cumU + edgeLen) / 9.5;
        const gu0 = cumU / 8.5;
        const gu1 = (cumU + edgeLen) / 8.5;

        // Masonry foundation skirt (-6.0m below baseY) so hills never expose floating edges
        pushQuad(
          stoopBaseAccum,
          a.x, skirtY, a.z, gu0, 0,
          c.x, skirtY, c.z, gu1, 0,
          c.x, baseY, c.z, gu1, 1.5,
          a.x, baseY, a.z, gu0, 1.5,
          nx, 0, nz,
          0.60, 0.57, 0.54,
        );

        if (splitGround) {
          const groundAcc = storefront ? storefrontAccum : stoopBaseAccum;
          const gr = storefront ? 0.96 + (tr - 1) * 0.2 : tr * 0.94;
          const gg = storefront ? 0.95 + (tg - 1) * 0.2 : tg * 0.92;
          const gb = storefront ? 0.94 + (tb - 1) * 0.2 : tb * 0.9;
          pushQuad(
            groundAcc,
            a.x, baseY, a.z, gu0, 0,
            c.x, baseY, c.z, gu1, 0,
            c.x, yBaseH, c.z, gu1, 1,
            a.x, yBaseH, a.z, gu0, 1,
            nx, 0, nz,
            gr, gg, gb,
          );
        }

        // Upper floors wall matching real PLUTO floor count
        pushQuad(
          wallAcc,
          a.x, yBaseH, a.z, u0, 0,
          c.x, yBaseH, c.z, u1, 0,
          c.x, yUpperTop, c.z, u1, upperFloors,
          a.x, yUpperTop, a.z, u0, upperFloors,
          nx, 0, nz,
          tr, tg, tb,
        );

        cumU += edgeLen;
      }

      // Subtle 3D colored fabric awning on longest edge of storefront buildings
      if (storefront && splitGround && longestIdx >= 0 && longestLen >= 3.2) {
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

        // Sloped canopy
        const [anx, any, anz] = computeTriNormal(
          ax, yBack, az,
          cx, yBack, cz,
          cx + nx * proj, yFront, cz + nz * proj,
        );
        pushQuad(
          awningAccum,
          ax, yBack, az, 0, 0,
          cx, yBack, cz, 1, 0,
          cx + nx * proj, yFront, cz + nz * proj, 1, 1,
          ax + nx * proj, yFront, az + nz * proj, 0, 1,
          anx, any, anz,
          ar, ag, ab,
        );
        // Front valance lip
        pushQuad(
          awningAccum,
          ax + nx * proj, yValance, az + nz * proj, 0, 0,
          cx + nx * proj, yValance, cz + nz * proj, 1, 0,
          cx + nx * proj, yFront, cz + nz * proj, 1, 1,
          ax + nx * proj, yFront, az + nz * proj, 0, 1,
          nx, 0, nz,
          ar * 0.82, ag * 0.82, ab * 0.82,
        );
      }

      const corniceDepth = style === 'modern' ? 0.25 : 0.45;
      const corniceH = style === 'modern' ? 0.55 : 0.72;
      const cr = tr * 0.76;
      const cg = tg * 0.72;
      const cb = tb * 0.7;

      // 3D Roof Shapes
      if (roofShape === 'gabled') {
        pushCorniceBand(corniceAccum, poly, yRoof, 0.38, 0.36, cr, cg, cb);
        const peakY = yRoof + 2.2;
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
            slateRoofAccum,
            a.x, yRoof, a.z, 0, 0,
            c.x, yRoof, c.z, edgeLen / 4.5, 0,
            b.centroidX, peakY, b.centroidZ, edgeLen / 9.0, 1.4,
            nx, ny, nz,
            sr, sg, sb,
          );
        }
      } else if (roofShape === 'mansard') {
        pushCorniceBand(corniceAccum, poly, yUpperTop, 0.48, 0.44, cr, cg, cb);
        const mansardTop = yRoof + 0.4;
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
            slateRoofAccum,
            a0.x, yUpperTop, a0.z, 0, 0,
            c0.x, yUpperTop, c0.z, edgeLen / 4.5, 0,
            c1.x, mansardTop, c1.z, edgeLen / 4.5, 1.2,
            a1.x, mansardTop, a1.z, 0, 1.2,
            nx, ny, nz,
            sr, sg, sb,
          );
        }
        pushFlatRoofCap(roofAccum, insetPoly, [], mansardTop + 0.04, tr, tg, tb);
      } else if (roofShape === 'setback') {
        // Wedding-cake NYC setback
        pushCorniceBand(corniceAccum, poly, yUpperTop, corniceDepth * 0.9, 0.55, cr, cg, cb);
        pushFlatRoofCap(roofAccum, poly, b.holesMeters, yUpperTop + 0.04, tr, tg, tb);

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
            wallAcc,
            a.x, yUpperTop, a.z, u0, 0,
            c.x, yUpperTop, c.z, u1, 0,
            c.x, yRoof, c.z, u1, topFloors,
            a.x, yRoof, a.z, u0, topFloors,
            nx, 0, nz,
            tr, tg, tb,
          );
          topU += edgeLen;
        }
        pushCorniceBand(corniceAccum, insetPoly, yRoof, corniceDepth * 0.85, corniceH, cr, cg, cb);
        pushFlatRoofCap(roofAccum, insetPoly, [], yRoof + 0.04, tr, tg, tb);

        // Penthouse / water tower on setback crown
        if (bh % 2 === 0) {
          const pent = new THREE.Mesh(this.sharedPenthouse, this.waterTowerRoofMat);
          pent.position.set(b.centroidX, yRoof + 1.4, b.centroidZ);
          group.add(pent);
        } else {
          const tower = this.createWaterTower(b.centroidX, yRoof, b.centroidZ);
          group.add(tower);
        }
      } else if (roofShape === 'spire') {
        pushCorniceBand(corniceAccum, poly, yRoof, 0.42, 0.48, cr, cg, cb);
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
            slateRoofAccum,
            a.x, yRoof, a.z, 0, 0,
            c.x, yRoof, c.z, edgeLen / 4.5, 0,
            b.centroidX, peakY, b.centroidZ, edgeLen / 9.0, 1.4,
            nx, ny, nz,
            sr, sg, sb,
          );
        }
        // Tall tapered church steeple rising +9.5m above roof at centroid
        const span = Math.min(b.maxX - b.minX, b.maxZ - b.minZ);
        const steepleR = Math.max(1.4, Math.min(3.2, span * 0.22));
        // Oxidized Brooklyn copper-verdigris or dark slate steeple
        const copper = bh % 2 === 0;
        pushSpireCone(
          slateRoofAccum,
          b.centroidX,
          yRoof + 0.8,
          b.centroidZ,
          steepleR,
          8.7,
          copper ? 0.56 : 0.82,
          copper ? 0.84 : 0.85,
          copper ? 0.74 : 0.92,
        );
      } else {
        // Classic flat tar-and-gravel roof + overhanging cornice + water towers / stair bulkheads
        pushCorniceBand(corniceAccum, poly, yRoof, corniceDepth, corniceH, cr, cg, cb);
        pushFlatRoofCap(roofAccum, poly, b.holesMeters, yRoof + 0.04, tr, tg, tb);

        if (h >= 15 && bh % 3 === 0) {
          waterTowers.push({ x: b.centroidX, y: yRoof, z: b.centroidZ });
        } else if (h >= 11 && bh % 4 === 1) {
          bulkheads.push({ x: b.centroidX, y: yRoof + 1.2, z: b.centroidZ });
        }
      }

      // Lightweight fallback sidewalk trees only where census hasn't placed one in the cell
      if (!isRebuild && bh % 5 === 0 && poly.length >= 3) {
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
          if (!this.buildingStore.isInsideAnyBuilding(ll.lng, ll.lat, 1.4)) {
            this.placedTreeCells.add(cellKey);
            tileTrees.push({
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

    this.tileWaterTowers.set(tileKey, waterTowers);
    this.tileBulkheads.set(tileKey, bulkheads);
    this.tileElevSamples.set(tileKey, elevSamples);

    ALL_STYLES.forEach((style) => {
      const geo = accumToGeometry(wallAccums[style]);
      if (geo) {
        const mesh = new THREE.Mesh(geo, this.materials!.walls[style]);
        mesh.frustumCulled = false;
        group.add(mesh);
      }
    });

    const pushMesh = (acc: GeomAccum, mat: THREE.Material | null) => {
      if (!mat) return;
      const geo = accumToGeometry(acc);
      if (geo) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        group.add(mesh);
      }
    };

    pushMesh(storefrontAccum, this.materials.storefront);
    pushMesh(stoopBaseAccum, this.materials.stoopBase);
    pushMesh(roofAccum, this.materials.roof);
    pushMesh(slateRoofAccum, this.materials.slateRoof);
    pushMesh(corniceAccum, this.materials.cornice);
    pushMesh(awningAccum, this.awningMat);

    // Instanced rooftop water towers & stair bulkheads (1 draw call each per tile!)
    const dummy = new THREE.Object3D();
    if (waterTowers.length > 0) {
      const legsInst = new THREE.InstancedMesh(this.sharedTowerLeg, this.waterTowerSteelMat, waterTowers.length * 4);
      const barrelInst = new THREE.InstancedMesh(this.sharedTowerBarrel, this.waterTowerWoodMat, waterTowers.length);
      const coneInst = new THREE.InstancedMesh(this.sharedTowerCone, this.waterTowerRoofMat, waterTowers.length);
      let li = 0;
      for (let i = 0; i < waterTowers.length; i++) {
        const wt = waterTowers[i];
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        for (const lx of [-0.95, 0.95]) {
          for (const lz of [-0.95, 0.95]) {
            dummy.position.set(wt.x + lx, wt.y + 1.1, wt.z + lz);
            dummy.updateMatrix();
            legsInst.setMatrixAt(li++, dummy.matrix);
          }
        }
        dummy.position.set(wt.x, wt.y + 3.7, wt.z);
        dummy.updateMatrix();
        barrelInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(wt.x, wt.y + 6.0, wt.z);
        dummy.updateMatrix();
        coneInst.setMatrixAt(i, dummy.matrix);
      }
      legsInst.frustumCulled = false;
      barrelInst.frustumCulled = false;
      coneInst.frustumCulled = false;
      group.add(legsInst, barrelInst, coneInst);
    }

    if (bulkheads.length > 0) {
      const bulkInst = new THREE.InstancedMesh(this.sharedBulkhead, this.waterTowerRoofMat, bulkheads.length);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      for (let i = 0; i < bulkheads.length; i++) {
        const bk = bulkheads[i];
        dummy.position.set(bk.x, bk.y, bk.z);
        dummy.updateMatrix();
        bulkInst.setMatrixAt(i, dummy.matrix);
      }
      bulkInst.frustumCulled = false;
      group.add(bulkInst);
    }

    // Instanced multi-cluster 3D Brooklyn street trees (2 draw calls per tile)
    if (!isRebuild && tileTrees.length > 0) {
      const batch = this.buildInstancedTreeBatch(tileTrees);
      this.tileTreeBatches.set(tileKey, batch);
      this.treesRoot.add(batch.group);
    }

    // Prune any previously placed park grove trees that fall inside newly loaded buildings
    if (!isRebuild && this.parkTreeEntries.length > 0) {
      const remaining = this.parkTreeEntries.filter(
        (e) => !this.buildingStore.isInsideAnyBuilding(e.lng, e.lat, 1.6),
      );
      if (remaining.length !== this.parkTreeEntries.length) {
        this.parkTreeEntries = remaining;
        this.rebuildParkTreeBatch();
      }
    }

    this.buildingsRoot.add(group);
    this.tileGroups.set(tileKey, group);

    // Re-nudge venue beacons outside newly loaded footprints & ground on elevation
    for (const v of VENUES) {
      const safe = this.buildingStore.findSafeStreetPoint(v.lng, v.lat, 3.2);
      const pos = lngLatToLocal(safe.lng, safe.lat);
      const y = this.elevationField?.getPlayerGroundY(safe.lng, safe.lat) ?? 0;
      const handle = this.venueBeacons.get(v.id);
      if (handle) {
        handle.group.position.set(pos.x, y, pos.z);
        this.venuePositions.set(v.id, pos);
      }
    }

    this.map?.triggerRepaint();
  }

  private disposeGroupGeometries(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        const geo = obj.geometry;
        if (
          geo &&
          geo !== this.sharedTowerBarrel &&
          geo !== this.sharedTowerCone &&
          geo !== this.sharedTowerLeg &&
          geo !== this.sharedBulkhead &&
          geo !== this.sharedPenthouse &&
          geo !== this.sharedTrunk &&
          geo !== this.sharedCanopy &&
          geo !== this.sharedCanopySub
        ) {
          geo.dispose();
        }
      }
    });
  }

  public regroundAll(): void {
    if (!this.elevationField) return;

    // 1. Re-ground all instanced tree batches (census, park forests, fallback sidewalk trees)
    if (this.censusTreeBatch) {
      this.updateTreeBatchElevations(this.censusTreeBatch);
    }
    if (this.parkTreeBatch) {
      this.updateTreeBatchElevations(this.parkTreeBatch);
    }
    for (const batch of this.tileTreeBatches.values()) {
      this.updateTreeBatchElevations(batch);
    }

    // 2. Re-ground all venue beacons
    for (const v of VENUES) {
      const safe = this.buildingStore.findSafeStreetPoint(v.lng, v.lat, 3.2);
      const pos = lngLatToLocal(safe.lng, safe.lat);
      const y = this.elevationField.getPlayerGroundY(safe.lng, safe.lat);
      const handle = this.venueBeacons.get(v.id);
      if (handle) {
        handle.group.position.set(pos.x, y, pos.z);
        this.venuePositions.set(v.id, pos);
      }
    }

    // 3. Rebuild any building tile whose live DEM elevation drifted significantly from buildY
    const loadedTiles = this.buildingStore.getAllLoadedTiles();
    for (const [tileKey, samples] of this.tileElevSamples.entries()) {
      if (samples.length === 0) continue;
      let maxDelta = 0;
      let sawNonZero = false;
      for (const s of samples) {
        const liveY = this.elevationField.getTerrainY(s.lng, s.lat);
        if (liveY > 0.01) sawNonZero = true;
        const delta = Math.abs(liveY - s.buildY);
        if (delta > maxDelta) maxDelta = delta;
      }
      if (sawNonZero && maxDelta > 1.5) {
        const list = loadedTiles.get(tileKey);
        if (list && list.length > 0) {
          this.buildTile(tileKey, list, true);
        }
      }
    }

    this.map?.triggerRepaint();
  }

  private populateTreeBatchMatrices(
    trunkInst: THREE.InstancedMesh,
    canopyInst: THREE.InstancedMesh,
    trees: TreeEntry[],
    setColors: boolean,
  ): void {
    const dummy = new THREE.Object3D();
    const paletteLen = this.leafPalette.length;
    let ci = 0;

    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const scale = t.scale;
      const baseY = this.elevationField ? this.elevationField.getTerrainY(t.lng, t.lat) : 0;
      const colorIdx = ((t.colorIdx % paletteLen) + paletteLen) % paletteLen;

      // Trunk (sunk slightly by -0.35m so hillside slopes never expose floating roots)
      dummy.position.set(t.x, baseY + 1.55 * scale - 0.35, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      // Primary crown
      dummy.position.set(t.x, baseY + 3.95 * scale, t.z);
      dummy.rotation.set(0, ((t.seed % 360) * Math.PI) / 180, 0);
      dummy.scale.set(scale * 1.12, scale * 0.92, scale * 1.08);
      dummy.updateMatrix();
      canopyInst.setMatrixAt(ci, dummy.matrix);
      if (setColors) canopyInst.setColorAt(ci, this.leafPalette[colorIdx]);
      ci++;

      // Secondary offset cluster
      const angA = ((t.seed * 73) % 360) * (Math.PI / 180);
      dummy.position.set(
        t.x + Math.cos(angA) * 1.05 * scale,
        baseY + (3.55 + ((t.seed % 12) / 25)) * scale,
        t.z + Math.sin(angA) * 1.05 * scale,
      );
      dummy.rotation.set(0, angA, 0);
      dummy.scale.set(scale * 0.72, scale * 0.65, scale * 0.72);
      dummy.updateMatrix();
      canopyInst.setMatrixAt(ci, dummy.matrix);
      if (setColors) canopyInst.setColorAt(ci, this.leafPalette[(colorIdx + 1) % paletteLen]);
      ci++;

      if (t.seed % 3 !== 0) {
        const angB = angA + 2.25;
        dummy.position.set(
          t.x + Math.cos(angB) * 0.92 * scale,
          baseY + (4.35 + ((t.seed % 10) / 30)) * scale,
          t.z + Math.sin(angB) * 0.92 * scale,
        );
        dummy.rotation.set(0, angB, 0);
        dummy.scale.set(scale * 0.62, scale * 0.58, scale * 0.64);
        dummy.updateMatrix();
        canopyInst.setMatrixAt(ci, dummy.matrix);
        if (setColors) canopyInst.setColorAt(ci, this.leafPalette[(colorIdx + 2) % paletteLen]);
        ci++;
      }
    }

    canopyInst.count = ci;
    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    if (setColors && canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
  }

  private buildInstancedTreeBatch(trees: TreeEntry[]): InstancedTreeBatch {
    const group = new THREE.Group();
    const trunkInst = new THREE.InstancedMesh(this.sharedTrunk, this.trunkMat, trees.length);
    const maxCanopies = trees.length * 3;
    const canopyInst = new THREE.InstancedMesh(this.sharedCanopy, this.leafInstMat, maxCanopies);

    this.populateTreeBatchMatrices(trunkInst, canopyInst, trees, true);

    trunkInst.frustumCulled = false;
    canopyInst.frustumCulled = false;
    group.add(trunkInst, canopyInst);
    return { group, trunkInst, canopyInst, trees };
  }

  private updateTreeBatchElevations(batch: InstancedTreeBatch): void {
    this.populateTreeBatchMatrices(batch.trunkInst, batch.canopyInst, batch.trees, false);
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
        const seed = Math.abs((Math.floor(lng * 1e5) ^ Math.imul(Math.floor(lat * 1e5), 2654435761)) >>> 0);
        entries.push({ lng, lat, x: pos.x, z: pos.z, seed, scale, colorIdx });
      }

      if (entries.length === 0 || !this.map) return;
      this.censusTreeEntries = entries;
      if (this.censusTreeBatch) {
        this.treesRoot.remove(this.censusTreeBatch.group);
      }
      this.censusTreeBatch = this.buildInstancedTreeBatch(this.censusTreeEntries);
      this.treesRoot.add(this.censusTreeBatch.group);
      this.map.triggerRepaint();
    } catch {
      // Gracefully ignore missing census asset
    }
  }

  private rebuildParkTreeBatch(): void {
    if (this.parkTreeBatch) {
      this.treesRoot.remove(this.parkTreeBatch.group);
      this.parkTreeBatch = null;
    }
    if (this.parkTreeEntries.length > 0) {
      this.parkTreeBatch = this.buildInstancedTreeBatch(this.parkTreeEntries);
      this.treesRoot.add(this.parkTreeBatch.group);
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
    }> = [
      {
        name: 'prospect-west',
        minLat: 40.662,
        maxLat: 40.674,
        minLng: -73.972,
        maxLng: -73.963,
        count: 320,
        scaleBoost: 1.28,
      },
      {
        name: 'brooklyn-bridge-park',
        minLat: 40.690,
        maxLat: 40.703,
        minLng: -73.999,
        maxLng: -73.995,
        count: 160,
        scaleBoost: 1.15,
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
        name: 'domino-ersp',
        minLat: 40.714,
        maxLat: 40.722,
        minLng: -73.9685,
        maxLng: -73.9605,
        count: 110,
        scaleBoost: 1.10,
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
      while (placed < z.count && attempts < z.count * 6) {
        attempts++;
        const lat = z.minLat + nextRand() * (z.maxLat - z.minLat);
        const lng = z.minLng + nextRand() * (z.maxLng - z.minLng);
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

    this.rebuildParkTreeBatch();
  }

  private createWaterTower(cx: number, h: number, cz: number): THREE.Group {
    const tower = new THREE.Group();
    tower.position.set(cx, h, cz);
    for (const lx of [-0.95, 0.95]) {
      for (const lz of [-0.95, 0.95]) {
        const leg = new THREE.Mesh(this.sharedTowerLeg, this.waterTowerSteelMat);
        leg.position.set(lx, 1.1, lz);
        tower.add(leg);
      }
    }
    const barrel = new THREE.Mesh(this.sharedTowerBarrel, this.waterTowerWoodMat);
    barrel.position.y = 3.7;
    const cone = new THREE.Mesh(this.sharedTowerCone, this.waterTowerRoofMat);
    cone.position.y = 6.0;
    tower.add(barrel, cone);
    return tower;
  }

  private ensureLocalEntity(gearId: GearId): void {
    if (this.localEntity && this.localGearId === gearId) return;
    if (this.localEntity) {
      this.entitiesRoot.remove(this.localEntity.group);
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
  ): void {
    this.time += dt;

    // 1. Local parent + stroller/carrier
    this.ensureLocalEntity(local.gearId);
    const lp = lngLatToLocal(local.lng, local.lat);
    const ly = local.groundY ?? (this.elevationField?.getPlayerGroundY(local.lng, local.lat) ?? 0);
    if (this.localEntity) {
      this.localEntity.group.rotation.order = 'YXZ';
      this.localEntity.group.position.set(lp.x, ly, lp.z);
      this.localEntity.group.rotation.y = -local.heading;
      // Front wheel is at -Z: positive right-handed rotation.x tilts nose UP on uphill slopes
      this.localEntity.group.rotation.x = local.pitchRad ?? 0;
      this.localEntity.animate(dt, local.speed, this.time);
    }

    // Update shader-level line-of-sight cutaway uniforms
    if (this.materials) {
      const cu = this.materials.cutawayUniforms;
      cu.uPlayerPos.value.set(lp.x, ly + 1.4, lp.z);
      if (cameraEyeLocal) {
        cu.uCamPos.value.set(cameraEyeLocal.x, cameraEyeLocal.y, cameraEyeLocal.z);
        cu.uCutawayOn.value = cutawayOn ? 1.0 : 0.0;
      } else {
        cu.uCutawayOn.value = 0.0;
      }
    }

    // 2. Remote multiplayer parents
    const liveIds = new Set<string>();
    for (const rp of remotes) {
      liveIds.add(rp.id);
      let entry = this.remoteEntities.get(rp.id);
      if (!entry || entry.gearId !== rp.gearId) {
        if (entry) this.entitiesRoot.remove(entry.entity.group);
        entry = {
          entity: createPlayerGearGroup(rp.gearId, false),
          gearId: rp.gearId,
        };
        this.entitiesRoot.add(entry.entity.group);
        this.remoteEntities.set(rp.id, entry);
      }
      const p = lngLatToLocal(rp.lng, rp.lat);
      const ry = this.elevationField?.getPlayerGroundY(rp.lng, rp.lat) ?? 0;
      entry.entity.group.position.set(p.x, ry, p.z);
      entry.entity.group.rotation.y = -rp.heading;
      entry.entity.animate(dt, rp.speed, this.time);
    }
    for (const [id, entry] of this.remoteEntities.entries()) {
      if (!liveIds.has(id)) {
        this.entitiesRoot.remove(entry.entity.group);
        this.remoteEntities.delete(id);
      }
    }

    // 3. Ambient 3D NPCs
    for (const npc of npcs) {
      let ent = this.npcEntities.get(npc.id);
      if (!ent) {
        ent = createNpcMesh(npc.kind, npc.color);
        this.entitiesRoot.add(ent.group);
        this.npcEntities.set(npc.id, ent);
      }
      const p = lngLatToLocal(npc.lng, npc.lat);
      const ny = this.elevationField?.getPlayerGroundY(npc.lng, npc.lat) ?? 0;
      ent.group.position.set(p.x, ny, p.z);
      ent.group.rotation.y = -npc.heading;
      ent.animate(dt, npc.speed, this.time);
    }

    // 4. Venue Beacons animation + multi-Hot Spot highlight
    for (const [id, handle] of this.venueBeacons.entries()) {
      const isHotSpot =
        typeof hotSpotVenueIds === 'string'
          ? id === hotSpotVenueIds
          : hotSpotVenueIds != null
            ? hotSpotVenueIds.has(id)
            : false;
      handle.setHotSpot(isHotSpot);
      handle.animate(this.time);
    }

    // 5. East River Bridges (animated subway trains + aviation beacons)
    this.bridges?.animate(dt, this.time);

    // 6. Triple-Cantilever BQE & Brooklyn Heights Promenade traffic + lamps
    this.bqe?.animate(dt, this.time);
  }

  public render(_gl: WebGLRenderingContext, args: CustomRenderMethodInput): void {
    if (!this.renderer) return;
    const rawMatrix =
      (args as unknown as { defaultProjectionData?: { mainMatrix?: ArrayLike<number> } })
        .defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix;
    const mvp = new THREE.Matrix4().fromArray(rawMatrix as number[]);
    this.camera.projectionMatrix = mvp.multiply(this.worldMatrix);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
