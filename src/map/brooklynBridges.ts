import * as THREE from 'three';
import { lngLatToLocal } from '../game/buildingStore';
import { customColliders } from '../game/customColliders';

export interface EastRiverBridgesHandle {
  group: THREE.Group;
  animate: (dt: number, time: number) => void;
}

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

interface BridgeAxis {
  group: THREE.Group;
  toLocalS: (lng: number, lat: number) => number;
  midX: number;
  midZ: number;
  rotY: number;
  mainSpan: number;
}

function makeAccum(): GeomAccum {
  return { pos: [], norm: [], col: [], idx: [] };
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

function makeMesh(acc: GeomAccum, mat: THREE.Material): THREE.Mesh | null {
  const geo = accumToGeometry(acc);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

const _tmpColor = new THREE.Color();

function hexRgb(hex: string, shade = 1.0): [number, number, number] {
  _tmpColor.set(hex);
  return [_tmpColor.r * shade, _tmpColor.g * shade, _tmpColor.b * shade];
}

function pushTri(
  acc: GeomAccum,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
  r: number, g: number, b: number,
): void {
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b);
  acc.idx.push(base, base + 1, base + 2);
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
  const base = acc.pos.length / 3;
  acc.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
  acc.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  acc.col.push(r, g, b, r, g, b, r, g, b, r, g, b);
  acc.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Push a hexahedron given 4 bottom vertices (0..3 CCW seen from above? We compute outward normals per face from centroid)
 * order: 0=(-x,-z), 1=(+x,-z), 2=(+x,+z), 3=(-x,+z) at bottom, and 4..7 same order at top.
 */
function pushHex(acc: GeomAccum, v: Vec3[], hex: string, shadeTop = 1.05, shadeSide = 0.94, shadeBot = 0.72): void {
  const cx = (v[0].x + v[1].x + v[2].x + v[3].x + v[4].x + v[5].x + v[6].x + v[7].x) / 8;
  const cy = (v[0].y + v[1].y + v[2].y + v[3].y + v[4].y + v[5].y + v[6].y + v[7].y) / 8;
  const cz = (v[0].z + v[1].z + v[2].z + v[3].z + v[4].z + v[5].z + v[6].z + v[7].z) / 8;

  const faces: Array<[number, number, number, number, number]> = [
    [4, 7, 6, 5, shadeTop], // top (+y)
    [0, 1, 2, 3, shadeBot], // bottom (-y)
    [0, 4, 5, 1, shadeSide * 0.96], // -z
    [1, 5, 6, 2, shadeSide * 1.03], // +x
    [2, 6, 7, 3, shadeSide * 0.98], // +z
    [3, 7, 4, 0, shadeSide * 0.90], // -x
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

    // Guarantee outward normal away from hex centroid
    const fcx = (a.x + b.x + c.x + d.x) * 0.25 - cx;
    const fcy = (a.y + b.y + c.y + d.y) * 0.25 - cy;
    const fcz = (a.z + b.z + c.z + d.z) * 0.25 - cz;
    const [r, g, bl] = hexRgb(hex, shade);
    if (nx * fcx + ny * fcy + nz * fcz < 0) {
      pushQuad(acc, a.x, a.y, a.z, d.x, d.y, d.z, c.x, c.y, c.z, b.x, b.y, b.z, -nx, -ny, -nz, r, g, bl);
    } else {
      pushQuad(acc, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z, nx, ny, nz, r, g, bl);
    }
  }
}

function pushBox(
  acc: GeomAccum,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  hex: string,
  shade = 1.0,
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const v: Vec3[] = [
    { x: cx - hx, y: cy - hy, z: cz - hz },
    { x: cx + hx, y: cy - hy, z: cz - hz },
    { x: cx + hx, y: cy - hy, z: cz + hz },
    { x: cx - hx, y: cy - hy, z: cz + hz },
    { x: cx - hx, y: cy + hy, z: cz - hz },
    { x: cx + hx, y: cy + hy, z: cz - hz },
    { x: cx + hx, y: cy + hy, z: cz + hz },
    { x: cx - hx, y: cy + hy, z: cz + hz },
  ];
  pushHex(acc, v, hex, shade * 1.05, shade * 0.94, shade * 0.74);
}

function pushTaperedBox(
  acc: GeomAccum,
  x0: number, z0: number, sx0: number, sz0: number, y0: number,
  x1: number, z1: number, sx1: number, sz1: number, y1: number,
  hex: string,
  shade = 1.0,
): void {
  const hx0 = sx0 * 0.5;
  const hz0 = sz0 * 0.5;
  const hx1 = sx1 * 0.5;
  const hz1 = sz1 * 0.5;
  const v: Vec3[] = [
    { x: x0 - hx0, y: y0, z: z0 - hz0 },
    { x: x0 + hx0, y: y0, z: z0 - hz0 },
    { x: x0 + hx0, y: y0, z: z0 + hz0 },
    { x: x0 - hx0, y: y0, z: z0 + hz0 },
    { x: x1 - hx1, y: y1, z: z1 - hz1 },
    { x: x1 + hx1, y: y1, z: z1 - hz1 },
    { x: x1 + hx1, y: y1, z: z1 + hz1 },
    { x: x1 - hx1, y: y1, z: z1 + hz1 },
  ];
  pushHex(acc, v, hex, shade * 1.05, shade * 0.94, shade * 0.74);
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

  // Choose stable reference up vector perpendicular to beam axis
  let ux = 0;
  let uy = 1;
  let uz = 0;
  if (Math.abs(fy) > 0.94) {
    ux = 0;
    uy = 0;
    uz = 1;
  }

  // right = forward x up
  let rx = fy * uz - fz * uy;
  let ry = fz * ux - fx * uz;
  let rz = fx * uy - fy * ux;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // orthoUp = right x forward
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
  pushHex(acc, v, hex, shade * 1.06, shade * 0.94, shade * 0.78);
}

function pushCylinderBetween(
  acc: GeomAccum,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  r0: number,
  r1: number,
  segments: number,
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
    ux = 1;
    uy = 0;
    uz = 0;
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

  const [cr, cg, cb] = hexRgb(hex, shade);
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);

    const n0x = rx * c0 + ox * s0;
    const n0y = ry * c0 + oy * s0;
    const n0z = rz * c0 + oz * s0;

    const n1x = rx * c1 + ox * s1;
    const n1y = ry * c1 + oy * s1;
    const n1z = rz * c1 + oz * s1;

    const p00x = x0 + n0x * r0;
    const p00y = y0 + n0y * r0;
    const p00z = z0 + n0z * r0;

    const p01x = x0 + n1x * r0;
    const p01y = y0 + n1y * r0;
    const p01z = z0 + n1z * r0;

    const p11x = x1 + n1x * r1;
    const p11y = y1 + n1y * r1;
    const p11z = z1 + n1z * r1;

    const p10x = x1 + n0x * r1;
    const p10y = y1 + n0y * r1;
    const p10z = z1 + n0z * r1;

    // Slight top/bottom shade variation on cylindrical cables
    const sideShade = 0.88 + 0.16 * (0.5 * (n0y + n1y) * 0.5 + 0.5);
    const rr = cr * sideShade;
    const rg = cg * sideShade;
    const rb = cb * sideShade;
    // Outward CCW winding: (p00, p10, p11, p01) since f x o = +r for o = r x f
    const base = acc.pos.length / 3;
    acc.pos.push(
      p00x, p00y, p00z,
      p10x, p10y, p10z,
      p11x, p11y, p11z,
      p01x, p01y, p01z,
    );
    acc.norm.push(
      n0x, n0y, n0z,
      n0x, n0y, n0z,
      n1x, n1y, n1z,
      n1x, n1y, n1z,
    );
    acc.col.push(
      rr, rg, rb,
      rr, rg, rb,
      rr, rg, rb,
      rr, rg, rb,
    );
    acc.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function pushCurveTube(
  acc: GeomAccum,
  pts: Vec3[],
  radius: number,
  segments: number,
  hex: string,
): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    pushCylinderBetween(acc, a.x, a.y, a.z, b.x, b.y, b.z, radius, radius, segments, hex);
  }
}

function pushSphere(
  acc: GeomAccum,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  segW: number,
  segH: number,
  hex: string,
  shade = 1.0,
): void {
  const [cr, cg, cb] = hexRgb(hex, shade);
  for (let iy = 0; iy < segH; iy++) {
    const v0 = iy / segH;
    const v1 = (iy + 1) / segH;
    const phi0 = v0 * Math.PI;
    const phi1 = v1 * Math.PI;
    const y0 = Math.cos(phi0);
    const y1 = Math.cos(phi1);
    const r0 = Math.sin(phi0);
    const r1 = Math.sin(phi1);

    for (let ix = 0; ix < segW; ix++) {
      const a0 = (ix / segW) * Math.PI * 2;
      const a1 = ((ix + 1) / segW) * Math.PI * 2;
      const ca0 = Math.cos(a0);
      const sa0 = Math.sin(a0);
      const ca1 = Math.cos(a1);
      const sa1 = Math.sin(a1);

      const n00x = r0 * ca0, n00y = y0, n00z = r0 * sa0;
      const n01x = r0 * ca1, n01y = y0, n01z = r0 * sa1;
      const n11x = r1 * ca1, n11y = y1, n11z = r1 * sa1;
      const n10x = r1 * ca0, n10y = y1, n10z = r1 * sa0;

      const p00x = cx + radius * n00x, p00y = cy + radius * n00y, p00z = cz + radius * n00z;
      const p01x = cx + radius * n01x, p01y = cy + radius * n01y, p01z = cz + radius * n01z;
      const p11x = cx + radius * n11x, p11y = cy + radius * n11y, p11z = cz + radius * n11z;
      const p10x = cx + radius * n10x, p10y = cy + radius * n10y, p10z = cz + radius * n10z;

      const light = 0.85 + 0.18 * (0.5 * (y0 + y1) * 0.5 + 0.5);
      const rr = cr * light;
      const rg = cg * light;
      const rb = cb * light;

      // Outward CCW winding: (p00, p01, p11, p10)
      const base = acc.pos.length / 3;
      acc.pos.push(
        p00x, p00y, p00z,
        p01x, p01y, p01z,
        p11x, p11y, p11z,
        p10x, p10y, p10z,
      );
      acc.norm.push(
        n00x, n00y, n00z,
        n01x, n01y, n01z,
        n11x, n11y, n11z,
        n10x, n10y, n10z,
      );
      acc.col.push(
        rr, rg, rb,
        rr, rg, rb,
        rr, rg, rb,
        rr, rg, rb,
      );
      if (iy > 0) {
        acc.idx.push(base, base + 1, base + 2);
      }
      if (iy < segH - 1) {
        acc.idx.push(base, base + 2, base + 3);
      }
    }
  }
}

/**
 * Push a sloped deck strip between s0 and s1 with constant width and height.
 */
function pushDeckSegment(
  acc: GeomAccum,
  xCenter: number,
  width: number,
  thickness: number,
  s0: number,
  y0: number,
  s1: number,
  y1: number,
  hex: string,
  shade = 1.0,
): void {
  const hw = width * 0.5;
  const v: Vec3[] = [
    { x: xCenter - hw, y: y0 - thickness, z: s0 },
    { x: xCenter + hw, y: y0 - thickness, z: s0 },
    { x: xCenter + hw, y: y1 - thickness, z: s1 },
    { x: xCenter - hw, y: y1 - thickness, z: s1 },
    { x: xCenter - hw, y: y0, z: s0 },
    { x: xCenter + hw, y: y0, z: s0 },
    { x: xCenter + hw, y: y1, z: s1 },
    { x: xCenter - hw, y: y1, z: s1 },
  ];
  pushHex(acc, v, hex, shade * 1.03, shade * 0.90, shade * 0.72);
}

/**
 * Build a local-aligned bridge group centered at the midpoint between its two towers,
 * with local +Z running strictly from Brooklyn tower -> Manhattan tower.
 */
function createBridgeAxis(
  name: string,
  bkTowerLngLat: [number, number],
  mnTowerLngLat: [number, number],
): BridgeAxis {
  const bt = lngLatToLocal(bkTowerLngLat[0], bkTowerLngLat[1]);
  const mt = lngLatToLocal(mnTowerLngLat[0], mnTowerLngLat[1]);
  const midX = (bt.x + mt.x) * 0.5;
  const midZ = (bt.z + mt.z) * 0.5;
  const dx = mt.x - bt.x;
  const dz = mt.z - bt.z;
  const mainSpan = Math.hypot(dx, dz);
  const ux = dx / mainSpan;
  const uz = dz / mainSpan;
  const rotY = Math.atan2(ux, uz);

  const group = new THREE.Group();
  group.name = name;
  group.position.set(midX, 0, midZ);
  group.rotation.y = rotY;

  return {
    group,
    midX,
    midZ,
    rotY,
    mainSpan,
    toLocalS: (lng: number, lat: number) => {
      const p = lngLatToLocal(lng, lat);
      return (p.x - midX) * ux + (p.z - midZ) * uz;
    },
  };
}

/**
 * Transform a local bridge point (x, y, s) to the root coordinate space
 * so shared pulsing aviation beacons can live in a single merged draw call!
 */
function toWorldPoint(axis: BridgeAxis, lx: number, ly: number, ls: number): Vec3 {
  const c = Math.cos(axis.rotY);
  const s = Math.sin(axis.rotY);
  return {
    x: axis.midX + lx * c + ls * s,
    y: ly,
    z: axis.midZ - lx * s + ls * c,
  };
}

function addBeaconPoint(beaconAcc: GeomAccum, axis: BridgeAxis, lx: number, ly: number, ls: number, radius = 0.85): void {
  const p = toWorldPoint(axis, lx, ly, ls);
  pushSphere(beaconAcc, p.x, p.y, p.z, radius, 8, 6, '#ff2626', 1.15);
}

/**
 * Build a 6-car brushed-steel NYC subway train along local +Z, centered at (0, 0, 0).
 */
function buildSubwayTrain(
  bodyMat: THREE.Material,
  glowMat: THREE.Material,
  accentHex: string,
): THREE.Group {
  const bodyAcc = makeAccum();
  const glowAcc = makeAccum();

  const carCount = 6;
  const carLen = 18.0;
  const carGap = 0.75;
  const pitch = carLen + carGap;
  const startZ = -((carCount - 1) * pitch) * 0.5;
  const carW = 3.05;
  const carH = 3.55;

  for (let i = 0; i < carCount; i++) {
    const cz = startZ + i * pitch;
    // Undercarriage / bogies
    pushBox(bodyAcc, 0, 0.35, cz, carW * 0.88, 0.7, carLen * 0.94, '#24272b');
    // Main brushed stainless-steel car body
    pushBox(bodyAcc, 0, 2.05, cz, carW, carH - 0.85, carLen, '#ced4da');
    // Curved dark steel roof cap + HVAC units
    pushBox(bodyAcc, 0, 3.52, cz, carW * 0.92, 0.32, carLen * 0.98, '#8d969f');
    pushBox(bodyAcc, 0, 3.74, cz - 4.2, carW * 0.58, 0.24, 3.2, '#626970');
    pushBox(bodyAcc, 0, 3.74, cz + 4.2, carW * 0.58, 0.24, 3.2, '#626970');
    // Route accent band along both flanks (B/D/N/Q or JMZ)
    pushBox(bodyAcc, carW * 0.506, 1.52, cz, 0.06, 0.22, carLen * 0.99, accentHex);
    pushBox(bodyAcc, -carW * 0.506, 1.52, cz, 0.06, 0.22, carLen * 0.99, accentHex);
    // Side dark window band backing
    pushBox(bodyAcc, carW * 0.504, 2.42, cz, 0.04, 0.95, carLen * 0.92, '#2d3136');
    pushBox(bodyAcc, -carW * 0.504, 2.42, cz, 0.04, 0.95, carLen * 0.92, '#2d3136');

    // Warm glowing amber passenger windows (3 groups along each car side)
    for (const wz of [-6.0, -2.0, 2.0, 6.0]) {
      pushBox(glowAcc, carW * 0.515, 2.42, cz + wz, 0.05, 0.72, 2.55, '#ffd27a');
      pushBox(glowAcc, -carW * 0.515, 2.42, cz + wz, 0.05, 0.72, 2.55, '#ffd27a');
    }

    // Coupler vestibule between cars
    if (i < carCount - 1) {
      pushBox(bodyAcc, 0, 1.8, cz + pitch * 0.5, carW * 0.54, 2.1, carGap + 0.15, '#34383d');
    }
  }

  // Front (+Z) bright warm-white headlights & rear (-Z) ruby red taillights
  const frontZ = startZ + (carCount - 1) * pitch + carLen * 0.5 + 0.06;
  const backZ = startZ - carLen * 0.5 - 0.06;
  pushBox(glowAcc, -0.95, 1.35, frontZ, 0.48, 0.36, 0.12, '#fff7dc');
  pushBox(glowAcc, 0.95, 1.35, frontZ, 0.48, 0.36, 0.12, '#fff7dc');
  pushBox(glowAcc, 0, 3.05, frontZ, 0.52, 0.32, 0.10, accentHex); // front route bullet

  pushBox(glowAcc, -0.95, 1.35, backZ, 0.46, 0.34, 0.12, '#ff2e2e');
  pushBox(glowAcc, 0.95, 1.35, backZ, 0.46, 0.34, 0.12, '#ff2e2e');

  const g = new THREE.Group();
  const bodyMesh = makeMesh(bodyAcc, bodyMat);
  const glowMesh = makeMesh(glowAcc, glowMat);
  if (bodyMesh) g.add(bodyMesh);
  if (glowMesh) g.add(glowMesh);
  return g;
}

/**
 * 1. BROOKLYN BRIDGE (1883)
 * Neo-Gothic Granite Towers + Roebling Diagonal Stay Web + Elevated Wooden Promenade
 */
function buildBrooklynBridge(
  masonryMat: THREE.Material,
  steelMat: THREE.Material,
  lampMat: THREE.Material,
  beaconAcc: GeomAccum,
): THREE.Group {
  const BK_APPROACH: [number, number] = [-73.99037, 40.70049];
  const BK_ANCHOR: [number, number] = [-73.99230, 40.70226];
  const BK_TOWER: [number, number] = [-73.99438, 40.70418];
  const MN_TOWER: [number, number] = [-73.99805, 40.70755];
  const MN_ANCHOR: [number, number] = [-74.00008, 40.70942];

  const axis = createBridgeAxis('brooklyn-bridge', BK_TOWER, MN_TOWER);
  const sBkApp = axis.toLocalS(BK_APPROACH[0], BK_APPROACH[1]);
  const sBkAnc = axis.toLocalS(BK_ANCHOR[0], BK_ANCHOR[1]);
  const sBkTwr = axis.toLocalS(BK_TOWER[0], BK_TOWER[1]);
  const sMnTwr = axis.toLocalS(MN_TOWER[0], MN_TOWER[1]);
  const sMnAnc = axis.toLocalS(MN_ANCHOR[0], MN_ANCHOR[1]);
  const sMnApp = sMnAnc + 150;

  const T = Math.abs(sMnTwr);
  const A = Math.max(Math.abs(sBkAnc), Math.abs(sMnAnc));

  const deckY = (s: number): number => {
    if (s >= -A && s <= A) {
      const u = s / A;
      return 41.1 - 17.1 * u * u;
    }
    if (s < -A) {
      const t = Math.min(1, (-A - s) / Math.max(1, -A - sBkApp));
      return 24.0 * (1 - t) + 5.2 * t;
    }
    const t = Math.min(1, (s - A) / Math.max(1, sMnApp - A));
    return 24.0 * (1 - t) + 12.0 * t;
  };

  // Historically faithful 4-cable X stations: outer piers & central pier edges flanking promenade
  const CABLE_XS = [-12.6, -2.0, 2.0, 12.6];
  const TOWER_H = 84.3;
  const SADDLE_Y = 82.8;

  const mainCableY = (s: number): number => {
    const absS = Math.abs(s);
    if (absS <= T) {
      const u = absS / T;
      return 42.9 + (SADDLE_Y - 42.9) * u * u;
    }
    const u = Math.min(1, (absS - T) / Math.max(1, A - T));
    // Parabolic catenary dipping cleanly into anchorage portal
    return SADDLE_Y * (1 - u) + 26.2 * u - 14.5 * u * (1 - u);
  };

  const masonryAcc = makeAccum();
  const steelAcc = makeAccum();
  const lampAcc = makeAccum();

  const GRANITE_LIGHT = '#b8aca0';
  const GRANITE_MID = '#9c9084';
  const GRANITE_DARK = '#7d7267';
  const GRANITE_WET = '#5a554f';
  const VOUSSOIR = '#c8bdb1';
  const TIMBER = '#a8845c';
  const ASPHALT = '#373a3e';
  const STEEL_GREEN = '#6c7670';
  const CABLE_COL = '#c4bfb2';
  const STAY_COL = '#9aa19b';

  // --- Twin Neo-Gothic Granite Towers ---
  for (const ts of [sBkTwr, sMnTwr]) {
    const td = deckY(ts);
    // Underwater & waterline granite caisson with cutwater prows
    pushBox(masonryAcc, 0, -1.5, ts, 44.0, 9.0, 20.0, GRANITE_WET);
    pushTaperedBox(masonryAcc, -22.0, ts, 4.0, 20.0, -6.0, -25.0, ts, 2.0, 10.0, 7.5, GRANITE_WET);
    pushTaperedBox(masonryAcc, 22.0, ts, 4.0, 20.0, -6.0, 25.0, ts, 2.0, 10.0, 7.5, GRANITE_WET);
    pushBox(masonryAcc, 0, 5.2, ts, 45.2, 1.8, 21.2, GRANITE_DARK);

    // Lower solid masonry plinth rising from waterline to deck
    pushTaperedBox(masonryAcc, 0, ts, 39.2, 15.6, 6.0, 0, ts, 34.4, 11.4, td - 0.5, GRANITE_LIGHT);
    // Stepped stringcourse belt below deck
    pushBox(masonryAcc, 0, td - 0.9, ts, 35.8, 1.8, 12.6, GRANITE_MID);
    pushBox(masonryAcc, 0, 18.0, ts, 37.6, 1.6, 14.4, GRANITE_DARK);

    // Projecting buttress pilasters along lower plinth (3 pier lines)
    for (const bx of [-13.6, 0, 13.6]) {
      pushTaperedBox(masonryAcc, bx, ts, 5.8, 17.2, 6.0, bx, ts, 4.8, 13.2, td + 0.5, GRANITE_MID);
    }
    // Outer cutwater flanking buttresses
    for (const side of [-1, 1]) {
      pushTaperedBox(masonryAcc, side * 18.2, ts, 4.4, 15.0, 6.0, side * 16.0, ts, 3.6, 11.0, td + 0.5, GRANITE_MID);
    }

    // 3 Heavy Tapered Piers framing two pointed Gothic lancet arches
    const archSpringY = 56.5;
    const archApexY = 73.2;
    const spandrelTopY = 76.8;

    // Outer piers: inner faces at ±11.1, outer faces tapering ~16.2 -> 14.8
    for (const side of [-1, 1]) {
      pushTaperedBox(
        masonryAcc,
        side * 13.7, ts, 5.4, 10.6, td - 0.2,
        side * 13.1, ts, 4.6, 8.2, spandrelTopY,
        GRANITE_LIGHT,
      );
      // Buttress ribs on face of outer piers
      pushTaperedBox(
        masonryAcc,
        side * 13.7, ts, 2.8, 12.2, td - 0.2,
        side * 13.1, ts, 2.2, 9.6, spandrelTopY + 1.0,
        GRANITE_MID,
      );
    }
    // Central pier: ±2.3m at base tapering slightly to ±2.05m
    pushTaperedBox(masonryAcc, 0, ts, 4.8, 10.6, td - 0.2, 0, ts, 4.2, 8.2, spandrelTopY, GRANITE_LIGHT);
    pushTaperedBox(masonryAcc, 0, ts, 2.4, 12.2, td - 0.2, 0, ts, 1.9, 9.6, spandrelTopY + 1.0, GRANITE_MID);

    // Pointed Gothic Lancet Arches over both roadway bays (centered at x = ±6.7m)
    const archSegs = 9;
    for (const baySide of [-1, 1]) {
      const xOuter = baySide * 11.2;
      const xInner = baySide * 2.15;
      const xMid = (xOuter + xInner) * 0.5;
      const halfOpen = Math.abs(xOuter - xInner) * 0.5;

      for (const sideSign of [-1, 1]) {
        const xJamb = xMid + sideSign * halfOpen;
        for (let k = 0; k < archSegs; k++) {
          const t0 = k / archSegs;
          const t1 = (k + 1) / archSegs;
          // Ogival Gothic curve meeting cleanly at pointed apex
          const f0 = 1 - Math.pow(1 - t0, 1.65);
          const f1 = 1 - Math.pow(1 - t1, 1.65);
          const gx0 = xJamb - sideSign * halfOpen * t0;
          const gx1 = xJamb - sideSign * halfOpen * t1;
          const gy0 = archSpringY + (archApexY - archSpringY) * f0;
          const gy1 = archSpringY + (archApexY - archSpringY) * f1;
          const slabZ = 8.4 - 0.8 * (t0 + t1) * 0.5;

          // Fill solid masonry spandrel above each arch curve segment up to spandrelTopY
          const v: Vec3[] = [
            { x: gx0, y: gy0, z: ts - slabZ * 0.5 },
            { x: gx1, y: gy1, z: ts - slabZ * 0.5 },
            { x: gx1, y: gy1, z: ts + slabZ * 0.5 },
            { x: gx0, y: gy0, z: ts + slabZ * 0.5 },
            { x: gx0, y: spandrelTopY, z: ts - slabZ * 0.5 },
            { x: gx1, y: spandrelTopY, z: ts - slabZ * 0.5 },
            { x: gx1, y: spandrelTopY, z: ts + slabZ * 0.5 },
            { x: gx0, y: spandrelTopY, z: ts + slabZ * 0.5 },
          ];
          pushHex(masonryAcc, v, GRANITE_LIGHT, 1.04, 0.96, 0.78);

          // Proud stone voussoir trim outlining the pointed lancet curve
          pushBeam(masonryAcc, gx0, gy0 + 0.55, ts + slabZ * 0.5 + 0.25, gx1, gy1 + 0.55, ts + slabZ * 0.5 + 0.25, 0.65, 1.35, VOUSSOIR);
          pushBeam(masonryAcc, gx0, gy0 + 0.55, ts - slabZ * 0.5 - 0.25, gx1, gy1 + 0.55, ts - slabZ * 0.5 - 0.25, 0.65, 1.35, VOUSSOIR);
        }
      }
      // Gothic keystone finial
      pushBox(masonryAcc, xMid, archApexY + 1.0, ts, 1.4, 2.2, 9.2, VOUSSOIR);
    }

    // Upper Attic, Machicolated Cornice & Stepped Capstone (reaching exact 84.3m)
    pushBox(masonryAcc, 0, 77.6, ts, 31.6, 1.8, 9.6, GRANITE_DARK);
    pushBox(masonryAcc, 0, 79.4, ts, 33.4, 1.8, 11.2, VOUSSOIR);
    // Corbel dentil brackets under overhanging Gothic cornice
    for (let dx = -15; dx <= 15; dx += 2.5) {
      pushBox(masonryAcc, dx, 78.2, ts + 5.15, 0.85, 1.6, 0.95, GRANITE_DARK);
      pushBox(masonryAcc, dx, 78.2, ts - 5.15, 0.85, 1.6, 0.95, GRANITE_DARK);
    }
    // Recessed attic frieze + top coping stone
    pushBox(masonryAcc, 0, 81.6, ts, 30.8, 2.6, 8.8, GRANITE_MID);
    pushBox(masonryAcc, 0, 83.6, ts, 32.2, 1.4, 9.8, GRANITE_LIGHT); // Top = 84.3m

    // 4 Iron cable saddle housings atop granite crown
    for (const cx of CABLE_XS) {
      pushBox(steelAcc, cx, 83.4, ts, 1.8, 2.0, 4.6, '#484d52');
    }

    // Twin flagpoles rising cleanly above outer pier crowns + waving stylized flags
    for (const side of [-1, 1]) {
      const fx = side * 12.6;
      pushCylinderBetween(steelAcc, fx, TOWER_H, ts, fx, TOWER_H + 11.2, ts, 0.16, 0.08, 6, '#bfc5c9');
      pushSphere(lampAcc, fx, TOWER_H + 11.4, ts, 0.35, 6, 4, '#d9b44a');
      // Subtle US-inspired banner
      pushBox(steelAcc, fx + 2.4, TOWER_H + 9.2, ts, 4.8, 2.9, 0.18, '#b53a3a');
      pushBox(steelAcc, fx + 1.0, TOWER_H + 9.9, ts, 2.0, 1.45, 0.22, '#2d4b7a');
    }

    // Pulsing red aviation beacons on twin peaks
    addBeaconPoint(beaconAcc, axis, -12.6, TOWER_H + 12.1, ts, 0.92);
    addBeaconPoint(beaconAcc, axis, 12.6, TOWER_H + 12.1, ts, 0.92);
  }

  // --- Massive Granite Anchorages (34m × 30m × 28m) ---
  for (const ancS of [sBkAnc, sMnAnc]) {
    const ad = deckY(ancS);
    const ancTop = ad + 2.6;
    pushBox(masonryAcc, 0, (ancTop - 4.0) * 0.5, ancS, 34.0, ancTop + 4.0, 30.0, GRANITE_LIGHT);
    if (ancS === sBkAnc && customColliders.beginSource('brooklyn-bridge-anchorage')) {
      const sinR = Math.sin(axis.rotY);
      const cosR = Math.cos(axis.rotY);
      customColliders.addBox(
        'brooklyn-bridge-anchorage',
        axis.midX + sinR * ancS,
        axis.midZ + cosR * ancS,
        34.0,
        30.0,
        axis.rotY,
        'Brooklyn Bridge anchorage',
      );
    }
    pushBox(masonryAcc, 0, ancTop + 0.4, ancS, 36.0, 1.6, 32.0, VOUSSOIR);
    pushBox(masonryAcc, 0, 5.0, ancS, 35.6, 2.2, 31.6, GRANITE_DARK);

    // Recessed masonry arch reliefs on flanks
    for (const side of [-1, 1]) {
      for (const rz of [-8.0, 0, 8.0]) {
        pushBox(masonryAcc, side * 17.2, ad * 0.48, ancS + rz, 0.9, ad * 0.56, 5.0, GRANITE_DARK);
        pushBox(masonryAcc, side * 17.3, ad * 0.78, ancS + rz, 1.1, 1.5, 5.6, VOUSSOIR);
      }
    }
    // Cable entry portals facing river
    const riverDir = ancS < 0 ? 1 : -1;
    for (const cx of CABLE_XS) {
      pushBox(masonryAcc, cx, 26.2, ancS + riverDir * 15.1, 2.6, 3.6, 1.8, GRANITE_DARK);
    }
  }

  // --- Romanesque Stone Ramp Viaduct Piers on Brooklyn & Manhattan approaches ---
  for (let s = sBkApp + 20; s < sBkAnc - 18; s += 28) {
    const yTop = deckY(s) - 2.6;
    if (yTop < 1.5) continue;
    pushBox(masonryAcc, 0, yTop * 0.5 - 1.0, s, 26.0, yTop + 2.0, 6.2, '#a38d7c');
    pushBox(masonryAcc, 0, yTop - 0.5, s, 27.6, 1.4, 7.6, GRANITE_MID);
    // Twin arch cutout look
    for (const rx of [-7.2, 7.2]) {
      pushBox(masonryAcc, rx, yTop * 0.42, s, 6.4, Math.max(1.2, yTop * 0.62), 6.5, '#68594f');
    }
  }
  for (let s = sMnAnc + 24; s <= sMnApp - 12; s += 30) {
    const yTop = deckY(s) - 2.6;
    if (yTop < 1.5) continue;
    pushBox(masonryAcc, 0, yTop * 0.5 - 1.0, s, 26.0, yTop + 2.0, 6.2, GRANITE_MID);
    pushBox(masonryAcc, 0, yTop - 0.5, s, 27.6, 1.4, 7.6, GRANITE_DARK);
  }

  // --- Deck, Twin Charcoal Roadways, Elevated Central Wooden Promenade & Stiffening Trusses ---
  const segStep = 18;
  for (let s = sBkApp; s < sMnApp; s += segStep) {
    const s1 = Math.min(sMnApp, s + segStep);
    const y0 = deckY(s);
    const y1 = deckY(s1);
    const midS = (s + s1) * 0.5;
    const midY = (y0 + y1) * 0.5;

    // Steel sub-deck structural plate
    pushDeckSegment(steelAcc, 0, 26.6, 1.4, s, y0 - 0.4, s1, y1 - 0.4, '#4c5250');
    // Twin charcoal asphalt roadways (each 9.2m wide)
    pushDeckSegment(masonryAcc, -7.8, 9.2, 0.5, s, y0, s1, y1, ASPHALT);
    pushDeckSegment(masonryAcc, 7.8, 9.2, 0.5, s, y0, s1, y1, ASPHALT);
    // Warm cedar elevated central pedestrian promenade (+2.4m above roadway!)
    pushDeckSegment(masonryAcc, 0, 4.6, 0.55, s, y0 + 2.4, s1, y1 + 2.4, TIMBER, 1.0 + (Math.round(s / segStep) % 2 === 0 ? 0.04 : -0.03));
    // Promenade wooden parapet railings
    pushDeckSegment(steelAcc, -2.25, 0.28, 1.05, s, y0 + 3.45, s1, y1 + 3.45, STEEL_GREEN);
    pushDeckSegment(steelAcc, 2.25, 0.28, 1.05, s, y0 + 3.45, s1, y1 + 3.45, STEEL_GREEN);

    // Weathered green-grey steel stiffening trusses along suspension spans
    if (midS >= sBkAnc && midS <= sMnAnc) {
      const trussH = 4.2;
      for (const tx of CABLE_XS) {
        // Top chord
        pushBeam(steelAcc, tx, y0 + trussH, s, tx, y1 + trussH, s1, 0.34, 0.36, STEEL_GREEN);
        // Vertical post
        pushBeam(steelAcc, tx, y0, s, tx, y0 + trussH, s, 0.26, 0.26, STEEL_GREEN);
        // Cross diagonals
        pushBeam(steelAcc, tx, y0, s, tx, y1 + trussH, s1, 0.18, 0.18, STEEL_GREEN, 0.92);
        pushBeam(steelAcc, tx, y0 + trussH, s, tx, y1, s1, 0.18, 0.18, STEEL_GREEN, 0.92);
      }
      // Floor cross-beams beneath deck
      pushBeam(steelAcc, -13.2, midY - 1.3, midS, 13.2, midY - 1.3, midS, 0.75, 1.1, '#4b524f');
    } else {
      // Side approach steel railings
      pushDeckSegment(steelAcc, -12.9, 0.45, 1.4, s, y0 + 1.4, s1, y1 + 1.4, STEEL_GREEN);
      pushDeckSegment(steelAcc, 12.9, 0.45, 1.4, s, y0 + 1.4, s1, y1 + 1.4, STEEL_GREEN);
    }
  }

  // --- 4 Main Suspension Cables (Parabolic Catenary) ---
  for (const cx of CABLE_XS) {
    const pts: Vec3[] = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const s = -A + (2 * A * i) / steps;
      pts.push({ x: cx, y: mainCableY(s), z: s });
    }
    pushCurveTube(steelAcc, pts, 0.38, 6, CABLE_COL);
  }

  // --- Vertical Suspender Cables (every 15m across main + side spans) ---
  for (const cx of CABLE_XS) {
    for (let s = -A + 18; s <= A - 18; s += 15) {
      if (Math.abs(s - sBkTwr) < 8 || Math.abs(s - sMnTwr) < 8) continue;
      const topY = mainCableY(s);
      const botY = deckY(s);
      if (topY - botY > 1.2) {
        pushCylinderBetween(steelAcc, cx, topY, s, cx, botY, s, 0.085, 0.085, 4, STAY_COL);
      }
    }
  }

  // --- Iconic Roebling Diagonal Stay Cable Web fanning straight from every tower saddle! ---
  const mainStayOffsets = [32, 52, 72, 92, 112, 132, 152, 172, 192, 212, 232];
  const sideStayOffsets = [32, 56, 80, 104, 128, 152, 176, 200, 224];
  for (const ts of [sBkTwr, sMnTwr]) {
    const riverDir = ts < 0 ? 1 : -1;
    for (const cx of CABLE_XS) {
      for (const d of mainStayOffsets) {
        const targetS = ts + riverDir * d;
        if (Math.abs(targetS) > T - 10) continue;
        pushCylinderBetween(steelAcc, cx, SADDLE_Y - 0.6, ts, cx, deckY(targetS) + 0.6, targetS, 0.095, 0.095, 4, STAY_COL);
      }
      for (const d of sideStayOffsets) {
        const targetS = ts - riverDir * d;
        if (Math.abs(targetS) > A - 20) continue;
        pushCylinderBetween(steelAcc, cx, SADDLE_Y - 0.6, ts, cx, deckY(targetS) + 0.6, targetS, 0.095, 0.095, 4, STAY_COL);
      }
    }
  }

  // --- Glowing Warm Vintage Promenade Globe Lamps ---
  for (let s = sBkAnc + 16; s <= sMnAnc - 16; s += 30) {
    if (Math.abs(s - sBkTwr) < 10 || Math.abs(s - sMnTwr) < 10) continue;
    const py = deckY(s) + 2.4;
    for (const lx of [-2.15, 2.15]) {
      pushCylinderBetween(steelAcc, lx, py, s, lx, py + 3.4, s, 0.11, 0.08, 4, '#2f3432');
      pushSphere(lampAcc, lx, py + 3.7, s, 0.42, 6, 5, '#ffd789');
    }
  }

  const m1 = makeMesh(masonryAcc, masonryMat);
  const m2 = makeMesh(steelAcc, steelMat);
  const m3 = makeMesh(lampAcc, lampMat);
  if (m1) axis.group.add(m1);
  if (m2) axis.group.add(m2);
  if (m3) axis.group.add(m3);

  return axis.group;
}

/**
 * 2. MANHATTAN BRIDGE (1909)
 * "Manhattan Bridge Blue" (#4c789a) Beaux-Arts Steel Towers + Double-Decker Truss + Animated B/D/N/Q Subway
 */
function buildManhattanBridge(
  masonryMat: THREE.Material,
  steelMat: THREE.Material,
  glowMat: THREE.Material,
  beaconAcc: GeomAccum,
): { group: THREE.Group; animate: (dt: number, time: number) => void } {
  const BK_APPROACH: [number, number] = [-73.98686, 40.70037];
  const BK_ANCHOR: [number, number] = [-73.98810, 40.70270];
  const BK_TOWER: [number, number] = [-73.98910, 40.70458];
  const MN_TOWER: [number, number] = [-73.99109, 40.70831];
  const MN_ANCHOR: [number, number] = [-73.99209, 40.71019];

  const axis = createBridgeAxis('manhattan-bridge', BK_TOWER, MN_TOWER);
  const sBkApp = axis.toLocalS(BK_APPROACH[0], BK_APPROACH[1]);
  const sBkAnc = axis.toLocalS(BK_ANCHOR[0], BK_ANCHOR[1]);
  const sBkTwr = axis.toLocalS(BK_TOWER[0], BK_TOWER[1]);
  const sMnTwr = axis.toLocalS(MN_TOWER[0], MN_TOWER[1]);
  const sMnAnc = axis.toLocalS(MN_ANCHOR[0], MN_ANCHOR[1]);
  const sMnApp = sMnAnc + 150;

  const T = Math.abs(sMnTwr);
  const A = Math.max(Math.abs(sBkAnc), Math.abs(sMnAnc));

  const deckY = (s: number): number => {
    if (s >= -A && s <= A) {
      const u = s / A;
      return 41.0 - 15.0 * u * u;
    }
    if (s < -A) {
      const t = Math.min(1, (-A - s) / Math.max(1, -A - sBkApp));
      return 26.0 * (1 - t) + 7.5 * t;
    }
    const t = Math.min(1, (s - A) / Math.max(1, sMnApp - A));
    return 26.0 * (1 - t) + 15.0 * t;
  };

  const CABLE_XS = [-14.8, -5.8, 5.8, 14.8];
  const TOWER_H = 102.4;
  const SADDLE_Y = 97.6;

  const mainCableY = (s: number): number => {
    const absS = Math.abs(s);
    if (absS <= T) {
      const u = absS / T;
      return 50.2 + (SADDLE_Y - 50.2) * u * u;
    }
    const u = Math.min(1, (absS - T) / Math.max(1, A - T));
    return SADDLE_Y * (1 - u) + 28.0 * u - 10.5 * u * (1 - u);
  };

  const masonryAcc = makeAccum();
  const steelAcc = makeAccum();

  const MB_BLUE = '#4c789a';
  const MB_BLUE_DARK = '#385b78';
  const MB_BLUE_LIGHT = '#6290b2';
  const GOLD = '#d4a64a';
  const GRANITE = '#bfb6a8';
  const GRANITE_DARK = '#948c80';
  const GRANITE_WET = '#635e58';
  const ASPHALT = '#35383c';

  // --- Twin Beaux-Arts "Manhattan Bridge Blue" Steel Towers ---
  for (const ts of [sBkTwr, sMnTwr]) {
    // Granite river caisson extending beneath water
    pushBox(masonryAcc, 0, 1.5, ts, 46.0, 15.0, 18.0, GRANITE_WET);
    pushBox(masonryAcc, 0, 9.6, ts, 47.4, 1.6, 19.4, GRANITE_DARK);
    // 4 heavy granite column pedestals
    for (const cx of CABLE_XS) {
      pushTaperedBox(masonryAcc, cx, ts, 6.2, 8.6, 10.2, cx, ts, 5.0, 7.0, 12.6, GRANITE);
    }

    // 4 Slender Vertical Steel Columns
    for (const cx of CABLE_XS) {
      pushTaperedBox(steelAcc, cx, ts, 3.0, 5.2, 12.6, cx, ts, 2.35, 3.5, 94.8, MB_BLUE);
      // Decorative side flange ribs
      pushTaperedBox(steelAcc, cx, ts, 3.6, 1.3, 12.6, cx, ts, 2.9, 1.0, 94.8, MB_BLUE_DARK);
    }

    // Horizontal cross-girders + X-lattice bracing below deck (y = 14..36m)
    const lowerBays = [14, 24.5, 35.2];
    for (let i = 0; i < lowerBays.length - 1; i++) {
      const y0 = lowerBays[i];
      const y1 = lowerBays[i + 1];
      for (const [xa, xb] of [[-14.8, -5.8], [-5.8, 5.8], [5.8, 14.8]]) {
        pushBeam(steelAcc, xa, y0, ts, xb, y0, ts, 1.6, 1.3, MB_BLUE_DARK);
        pushBeam(steelAcc, xa, y0, ts, xb, y1, ts, 0.72, 0.72, MB_BLUE);
        pushBeam(steelAcc, xb, y0, ts, xa, y1, ts, 0.72, 0.72, MB_BLUE);
      }
    }
    pushBeam(steelAcc, -16.0, 35.8, ts, 16.0, 35.8, ts, 4.6, 2.2, MB_BLUE_DARK);

    // Above-deck cross-braced bays & 3 Arched Beaux-Arts Portal Crowns
    const portalPairs: Array<[number, number, number]> = [
      [-14.8, -5.8, 69.5],
      [-5.8, 5.8, 72.5],
      [5.8, 14.8, 69.5],
    ];
    for (const [xa, xb, springY] of portalPairs) {
      const midX = (xa + xb) * 0.5;
      const halfW = (xb - xa) * 0.5;
      const crownY = springY + (halfW > 5 ? 9.5 : 8.0);
      // Curved portal arch ribs
      const segs = 10;
      for (let k = 0; k < segs; k++) {
        const a0 = Math.PI * (k / segs);
        const a1 = Math.PI * ((k + 1) / segs);
        const x0 = midX - Math.cos(a0) * halfW;
        const y0 = springY + Math.sin(a0) * (crownY - springY);
        const x1 = midX - Math.cos(a1) * halfW;
        const y1 = springY + Math.sin(a1) * (crownY - springY);
        pushBeam(steelAcc, x0, y0, ts, x1, y1, ts, 2.8, 1.75, MB_BLUE_LIGHT);
      }
      // Mid-level X-lattice brace panel above arch crown
      pushBeam(steelAcc, xa, 81.5, ts, xb, 81.5, ts, 2.4, 1.4, MB_BLUE_DARK);
      pushBeam(steelAcc, xa, 81.5, ts, xb, 91.5, ts, 0.85, 0.85, MB_BLUE);
      pushBeam(steelAcc, xb, 81.5, ts, xa, 91.5, ts, 0.85, 0.85, MB_BLUE);
      pushBeam(steelAcc, xa, 91.5, ts, xb, 91.5, ts, 2.6, 1.6, MB_BLUE_DARK);
    }

    // Ornate Decorative Blue Steel Cornice Crown
    pushBox(steelAcc, 0, 94.2, ts, 35.8, 2.2, 5.2, MB_BLUE_DARK);
    pushBox(steelAcc, 0, 96.2, ts, 37.8, 1.8, 6.6, MB_BLUE_LIGHT);
    for (let dx = -17; dx <= 17; dx += 2.8) {
      pushBox(steelAcc, dx, 95.1, ts + 2.8, 0.9, 1.4, 0.9, MB_BLUE);
      pushBox(steelAcc, dx, 95.1, ts - 2.8, 0.9, 1.4, 0.9, MB_BLUE);
    }

    // 4 Cable Saddles + Stepped Pedestals + Gilded Bronze Finial Spheres (total 102.4m)
    for (const cx of CABLE_XS) {
      pushBox(steelAcc, cx, 98.0, ts, 3.2, 2.4, 4.2, MB_BLUE_DARK);
      pushSphere(steelAcc, cx, TOWER_H - 1.85, ts, 1.85, 10, 7, GOLD, 1.08);
    }

    // Red aviation beacons atop outer finials
    addBeaconPoint(beaconAcc, axis, -14.8, TOWER_H + 0.6, ts, 0.95);
    addBeaconPoint(beaconAcc, axis, 14.8, TOWER_H + 0.6, ts, 0.95);
  }

  // --- Beaux-Arts Pale Granite Anchorages with Classical Colonnades ---
  for (const ancS of [sBkAnc, sMnAnc]) {
    const ad = deckY(ancS);
    const ancTop = ad + 4.0;
    pushBox(masonryAcc, 0, (ancTop - 4.0) * 0.5, ancS, 42.0, ancTop + 4.0, 32.0, GRANITE);
    if (ancS === sBkAnc && customColliders.beginSource('manhattan-bridge-anchorage')) {
      const sinR = Math.sin(axis.rotY);
      const cosR = Math.cos(axis.rotY);
      customColliders.addBox(
        'manhattan-bridge-anchorage',
        axis.midX + sinR * ancS,
        axis.midZ + cosR * ancS,
        42.0,
        32.0,
        axis.rotY,
        'Manhattan Bridge anchorage',
      );
    }
    pushBox(masonryAcc, 0, ancTop + 0.8, ancS, 44.2, 2.0, 34.2, '#cec6b9');
    pushBox(masonryAcc, 0, 4.5, ancS, 43.8, 2.6, 33.8, GRANITE_DARK);

    // Classical colonnade recesses along both flanks
    for (const side of [-1, 1]) {
      for (const rz of [-10.0, -3.5, 3.5, 10.0]) {
        pushBox(masonryAcc, side * 21.2, ad * 0.54, ancS + rz, 1.1, ad * 0.62, 4.0, GRANITE_DARK);
        pushBox(masonryAcc, side * 21.5, ad * 0.88, ancS + rz, 1.4, 1.5, 4.6, '#cec6b9');
      }
    }
    const riverDir = ancS < 0 ? 1 : -1;
    for (const cx of CABLE_XS) {
      pushBox(masonryAcc, cx, 28.0, ancS + riverDir * 16.2, 3.0, 4.2, 1.8, GRANITE_DARK);
    }
  }

  // --- Steel Approach Viaduct Bents ---
  for (let s = sBkApp + 24; s < sBkAnc - 20; s += 32) {
    const yTop = deckY(s) - 1.5;
    if (yTop < 1.5) continue;
    for (const px of [-13.8, 13.8]) {
      pushBeam(steelAcc, px, -2, s, px, yTop, s, 1.8, 1.8, MB_BLUE_DARK);
    }
    pushBeam(steelAcc, -14.8, yTop - 0.8, s, 14.8, yTop - 0.8, s, 2.0, 1.8, MB_BLUE);
    pushBeam(steelAcc, -13.8, 0, s, 13.8, yTop - 1.2, s, 0.7, 0.7, MB_BLUE_DARK);
    pushBeam(steelAcc, 13.8, 0, s, -13.8, yTop - 1.2, s, 0.7, 0.7, MB_BLUE_DARK);
  }
  for (let s = sMnAnc + 24; s <= sMnApp - 16; s += 32) {
    const yTop = deckY(s) - 1.5;
    if (yTop < 1.5) continue;
    for (const px of [-13.8, 13.8]) {
      pushBeam(steelAcc, px, -2, s, px, yTop, s, 1.8, 1.8, MB_BLUE_DARK);
    }
    pushBeam(steelAcc, -14.8, yTop - 0.8, s, 14.8, yTop - 0.8, s, 2.0, 1.8, MB_BLUE);
  }

  // --- Double-Decker Deck & 7.5m Tall Steel Warren Truss Cage ---
  const segStep = 14;
  for (let s = sBkApp; s < sMnApp; s += segStep) {
    const s1 = Math.min(sMnApp, s + segStep);
    const y0 = deckY(s);
    const y1 = deckY(s1);
    const midS = (s + s1) * 0.5;
    const upperOffset = 7.5;

    // Lower deck (subway tracks + center lower roadway)
    pushDeckSegment(steelAcc, 0, 36.4, 1.2, s, y0 - 0.3, s1, y1 - 0.3, MB_BLUE_DARK);
    pushDeckSegment(masonryAcc, 0, 11.2, 0.45, s, y0 + 0.1, s1, y1 + 0.1, ASPHALT);

    // Upper deck roadways (flanking outer bays above subway tracks)
    if (midS >= sBkAnc - 10 && midS <= sMnAnc + 10) {
      pushDeckSegment(steelAcc, -10.3, 10.6, 0.85, s, y0 + upperOffset - 0.2, s1, y1 + upperOffset - 0.2, MB_BLUE);
      pushDeckSegment(steelAcc, 10.3, 10.6, 0.85, s, y0 + upperOffset - 0.2, s1, y1 + upperOffset - 0.2, MB_BLUE);
      pushDeckSegment(masonryAcc, -10.3, 9.6, 0.35, s, y0 + upperOffset + 0.15, s1, y1 + upperOffset + 0.15, ASPHALT);
      pushDeckSegment(masonryAcc, 10.3, 9.6, 0.35, s, y0 + upperOffset + 0.15, s1, y1 + upperOffset + 0.15, ASPHALT);

      // 4 Planes of 7.5m Tall Warren Truss Cage
      for (const tx of CABLE_XS) {
        pushBeam(steelAcc, tx, y0 + upperOffset, s, tx, y1 + upperOffset, s1, 0.65, 0.65, MB_BLUE);
        pushBeam(steelAcc, tx, y0, s, tx, y0 + upperOffset, s, 0.48, 0.48, MB_BLUE_DARK);
        // Alternating Warren diagonals
        const odd = Math.round(s / segStep) % 2 === 0;
        if (odd) {
          pushBeam(steelAcc, tx, y0, s, tx, y1 + upperOffset, s1, 0.42, 0.42, MB_BLUE_LIGHT);
        } else {
          pushBeam(steelAcc, tx, y0 + upperOffset, s, tx, y1, s1, 0.42, 0.42, MB_BLUE_LIGHT);
        }
      }
      // Cross floor beams under lower deck
      pushBeam(steelAcc, -16.8, y0 - 1.2, s, 16.8, y0 - 1.2, s, 0.9, 1.35, MB_BLUE_DARK);
    } else {
      pushDeckSegment(masonryAcc, 0, 34.0, 0.45, s, y0 + 0.1, s1, y1 + 0.1, ASPHALT);
      pushDeckSegment(steelAcc, -17.5, 0.6, 1.8, s, y0 + 1.8, s1, y1 + 1.8, MB_BLUE);
      pushDeckSegment(steelAcc, 17.5, 0.6, 1.8, s, y0 + 1.8, s1, y1 + 1.8, MB_BLUE);
    }
  }

  // --- 4 Main Blue-Steel Suspension Cables + Vertical Suspenders ONLY ---
  for (const cx of CABLE_XS) {
    const pts: Vec3[] = [];
    const steps = 60;
    for (let i = 0; i <= steps; i++) {
      const s = -A + (2 * A * i) / steps;
      pts.push({ x: cx, y: mainCableY(s), z: s });
    }
    pushCurveTube(steelAcc, pts, 0.42, 6, '#5280a4');

    // Vertical suspenders ONLY (NO diagonal stays!)
    for (let s = -A + 18; s <= A - 18; s += 14) {
      if (Math.abs(s - sBkTwr) < 8 || Math.abs(s - sMnTwr) < 8) continue;
      const topY = mainCableY(s);
      const botY = deckY(s) + 7.5;
      if (topY - botY > 1.0) {
        pushCylinderBetween(steelAcc, cx, topY, s, cx, botY, s, 0.095, 0.095, 4, '#6d99ba');
      }
    }
  }

  const m1 = makeMesh(masonryAcc, masonryMat);
  const m2 = makeMesh(steelAcc, steelMat);
  if (m1) axis.group.add(m1);
  if (m2) axis.group.add(m2);

  // --- Animated Silver NYC Subway Train (B/D/N/Q) on lower deck ---
  const train = buildSubwayTrain(steelMat, glowMat, '#f29f05'); // B/D/Q warm orange-gold route bullet
  axis.group.add(train);

  const animate = (_dt: number, time: number): void => {
    const spanLimit = A - 28; // glide cleanly from anchorage portal to anchorage portal
    const period = 36; // seconds per full round-trip
    const phase = ((time * 0.92 + 5.0) % period) / period; // 0..1
    const goingNorth = phase < 0.5;
    const u = goingNorth ? phase * 2 : (phase - 0.5) * 2; // 0..1
    const s = goingNorth
      ? -spanLimit + u * (2 * spanLimit)
      : spanLimit - u * (2 * spanLimit);

    // Outbound vs inbound outer lower-deck track inside blue truss cage
    const trackX = goingNorth ? -10.3 : 10.3;
    const y = deckY(s) + 0.12;
    const slope = (deckY(s + 2) - deckY(s - 2)) / 4;
    train.position.set(trackX, y, s);
    train.rotation.set(-Math.atan(slope), goingNorth ? 0 : Math.PI, 0);
  };

  return { group: axis.group, animate };
}

/**
 * 3. WILLIAMSBURG BRIDGE (1903)
 * Industrial Silver-Steel Open-Lattice Towers + 12m Deep Stiffening Truss + Straight Backstays + JMZ Train
 */
function buildWilliamsburgBridge(
  masonryMat: THREE.Material,
  steelMat: THREE.Material,
  glowMat: THREE.Material,
  beaconAcc: GeomAccum,
): { group: THREE.Group; animate: (dt: number, time: number) => void } {
  const BK_APPROACH: [number, number] = [-73.96120, 40.71045];
  const BK_ANCHOR: [number, number] = [-73.96685, 40.71204];
  const BK_TOWER: [number, number] = [-73.96905, 40.71265];
  const MN_TOWER: [number, number] = [-73.97455, 40.71415];
  const MN_ANCHOR: [number, number] = [-73.97675, 40.71476];
  const MN_APPROACH: [number, number] = [-73.98100, 40.71595];

  const axis = createBridgeAxis('williamsburg-bridge', BK_TOWER, MN_TOWER);
  const sBkApp = axis.toLocalS(BK_APPROACH[0], BK_APPROACH[1]);
  const sBkAnc = axis.toLocalS(BK_ANCHOR[0], BK_ANCHOR[1]);
  const sBkTwr = axis.toLocalS(BK_TOWER[0], BK_TOWER[1]);
  const sMnTwr = axis.toLocalS(MN_TOWER[0], MN_TOWER[1]);
  const sMnAnc = axis.toLocalS(MN_ANCHOR[0], MN_ANCHOR[1]);
  const sMnApp = axis.toLocalS(MN_APPROACH[0], MN_APPROACH[1]);

  const T = Math.abs(sMnTwr);
  const A = Math.max(Math.abs(sBkAnc), Math.abs(sMnAnc));

  const deckY = (s: number): number => {
    if (s >= -A && s <= A) {
      const u = s / A;
      return 41.1 - 14.1 * u * u;
    }
    if (s < -A) {
      const t = Math.min(1, (-A - s) / Math.max(1, -A - sBkApp));
      return 27.0 * (1 - t) + 8.0 * t;
    }
    const t = Math.min(1, (s - A) / Math.max(1, sMnApp - A));
    return 27.0 * (1 - t) + 10.0 * t;
  };

  // Williamsburg famously pairs its 4 main cables close together on the outer trusses
  const CABLE_XS = [-13.8, -11.2, 11.2, 13.8];
  const TOWER_H = 94.5;
  const SADDLE_Y = 92.2;

  const mainSpanCableY = (s: number): number => {
    const u = Math.min(1, Math.abs(s) / T);
    return 54.1 + (SADDLE_Y - 54.1) * u * u;
  };

  const masonryAcc = makeAccum();
  const steelAcc = makeAccum();

  const WB_SILVER = '#74797f';
  const WB_DARK = '#474c52';
  const WB_LIGHT = '#90969d';
  const CABLE_COL = '#a3aab2';
  const GRANITE = '#a6a097';
  const GRANITE_DARK = '#7b766f';
  const GRANITE_WET = '#5a5753';
  const ASPHALT = '#35373a';

  // --- Industrial Battered Open-Steel Lattice Towers (94.5m tall) ---
  for (const ts of [sBkTwr, sMnTwr]) {
    // Heavy twin granite river caissons linked by stone apron
    pushBox(masonryAcc, 0, -1.5, ts, 49.0, 9.0, 24.0, GRANITE_WET);
    for (const side of [-1, 1]) {
      pushTaperedBox(masonryAcc, side * 19.2, ts, 12.6, 22.8, 3.0, side * 19.2, ts, 10.6, 20.6, 10.5, GRANITE_DARK);
    }
    pushBox(masonryAcc, 0, 5.2, ts, 44.0, 3.6, 16.0, GRANITE_WET);

    // 4 Inward-Battered Open-Lattice Steel Legs (wide A-frame footprint tapering dramatically upward)
    const legPos = (sideX: number, sideZ: number, y: number): Vec3 => {
      const t = (y - 10.5) / (SADDLE_Y - 10.5);
      return {
        x: sideX * (19.2 * (1 - t) + 12.5 * t),
        y,
        z: ts + sideZ * (8.6 * (1 - t) + 2.6 * t),
      };
    };

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const b = legPos(sx, sz, 10.5);
        const top = legPos(sx, sz, SADDLE_Y);
        pushBeam(steelAcc, b.x, b.y, b.z, top.x, top.y, top.z, 2.3, 2.3, WB_SILVER);
      }
      // Side X-bracing along both battered faces
      const levels = [10.5, 23.0, 35.5, 49.0, 62.5, 76.0, 88.0];
      for (let i = 0; i < levels.length - 1; i++) {
        const y0 = levels[i];
        const y1 = levels[i + 1];
        const b0 = legPos(sx, -1, y0);
        const b1 = legPos(sx, 1, y0);
        const t0 = legPos(sx, -1, y1);
        const t1 = legPos(sx, 1, y1);
        pushBeam(steelAcc, b0.x, b0.y, b0.z, b1.x, b1.y, b1.z, 1.0, 1.0, WB_DARK);
        pushBeam(steelAcc, b0.x, b0.y, b0.z, t1.x, t1.y, t1.z, 0.72, 0.72, WB_LIGHT);
        pushBeam(steelAcc, b1.x, b1.y, b1.z, t0.x, t0.y, t0.z, 0.72, 0.72, WB_LIGHT);
      }
    }

    // Transverse horizontal X-bracing portal trusses (leaving open clearance for the 12m deep deck truss!)
    const portals: Array<[number, number]> = [
      [14.0, 24.0],
      [25.0, 34.8],
      [53.0, 62.5], // clears deckY(~36.7) + 12m truss = 48.7m!
      [66.0, 77.5],
      [84.5, 92.5], // top cable saddle portal truss
    ];
    for (const [py0, py1] of portals) {
      for (const sz of [-1, 1]) {
        const l0 = legPos(-1, sz, py0);
        const r0 = legPos(1, sz, py0);
        const l1 = legPos(-1, sz, py1);
        const r1 = legPos(1, sz, py1);
        pushBeam(steelAcc, l0.x, l0.y, l0.z, r0.x, r0.y, r0.z, 1.4, 1.5, WB_DARK);
        pushBeam(steelAcc, l1.x, l1.y, l1.z, r1.x, r1.y, r1.z, 1.4, 1.5, WB_DARK);
        // X-bracing divided into 3 bays for authentic industrial lattice density
        for (let b = 0; b < 3; b++) {
          const u0 = b / 3;
          const u1 = (b + 1) / 3;
          const x00 = l0.x + (r0.x - l0.x) * u0;
          const x01 = l0.x + (r0.x - l0.x) * u1;
          const x10 = l1.x + (r1.x - l1.x) * u0;
          const x11 = l1.x + (r1.x - l1.x) * u1;
          pushBeam(steelAcc, x00, py0, l0.z, x11, py1, l1.z, 0.72, 0.72, WB_LIGHT);
          pushBeam(steelAcc, x01, py0, l0.z, x10, py1, l1.z, 0.72, 0.72, WB_LIGHT);
          if (b > 0) {
            pushBeam(steelAcc, x00, py0, l0.z, x10, py1, l1.z, 0.75, 0.75, WB_DARK);
          }
        }
      }
    }

    // Heavy top saddle deck plate + 4 saddle housings (94.5m crown)
    pushBox(steelAcc, 0, TOWER_H - 1.2, ts, 32.0, 2.4, 7.6, WB_DARK);
    for (const cx of CABLE_XS) {
      pushBox(steelAcc, cx, SADDLE_Y + 1.2, ts, 1.9, 2.6, 4.8, WB_SILVER);
    }

    // Red aviation beacons atop outer tower corners
    addBeaconPoint(beaconAcc, axis, -12.5, TOWER_H + 1.2, ts, 0.95);
    addBeaconPoint(beaconAcc, axis, 12.5, TOWER_H + 1.2, ts, 0.95);
  }

  // --- Heavy Granite Anchorages ---
  for (const ancS of [sBkAnc, sMnAnc]) {
    const ad = deckY(ancS);
    const ancTop = ad + 4.5;
    pushBox(masonryAcc, 0, (ancTop - 4.0) * 0.5, ancS, 44.0, ancTop + 4.0, 34.0, GRANITE);
    pushBox(masonryAcc, 0, ancTop + 0.8, ancS, 46.2, 1.9, 36.2, GRANITE_DARK);
    pushBox(masonryAcc, 0, 5.2, ancS, 45.6, 2.4, 35.6, GRANITE_WET);
    const riverDir = ancS < 0 ? 1 : -1;
    for (const cx of CABLE_XS) {
      pushBox(masonryAcc, cx, 29.0, ancS + riverDir * 17.2, 2.8, 4.6, 2.0, GRANITE_DARK);
    }
  }

  // --- Tall Industrial Steel Viaduct Bents (side spans AND long approaches!) ---
  const placeBent = (s: number) => {
    const yTop = deckY(s) - 1.0;
    if (yTop < 1.5) return;
    pushBeam(steelAcc, -16.5, -2, s, -12.8, yTop, s, 1.7, 1.7, WB_DARK);
    pushBeam(steelAcc, 16.5, -2, s, 12.8, yTop, s, 1.7, 1.7, WB_DARK);
    pushBeam(steelAcc, -14.0, yTop - 0.8, s, 14.0, yTop - 0.8, s, 2.1, 1.9, WB_SILVER);
    if (yTop > 10) {
      const yMid = yTop * 0.5;
      pushBeam(steelAcc, -14.6, yMid, s, 14.6, yMid, s, 1.2, 1.2, WB_DARK);
      pushBeam(steelAcc, -16.0, 0, s, 14.6, yMid, s, 0.7, 0.7, WB_SILVER);
      pushBeam(steelAcc, 16.0, 0, s, -14.6, yMid, s, 0.7, 0.7, WB_SILVER);
      pushBeam(steelAcc, -14.6, yMid, s, 12.8, yTop - 1.0, s, 0.7, 0.7, WB_SILVER);
      pushBeam(steelAcc, 14.6, yMid, s, -12.8, yTop - 1.0, s, 0.7, 0.7, WB_SILVER);
    }
  };

  for (let s = sBkApp + 24; s < sBkAnc - 20; s += 38) placeBent(s);
  for (let s = sBkAnc + 32; s < sBkTwr - 22; s += 38) placeBent(s);
  for (let s = sMnTwr + 28; s < sMnAnc - 22; s += 38) placeBent(s);
  for (let s = sMnAnc + 28; s <= sMnApp - 18; s += 38) placeBent(s);

  // --- Deck + Unmistakable 12.0m Deep Stiffening Truss Cage ---
  const segStep = 14;
  for (let s = sBkApp; s < sMnApp; s += segStep) {
    const s1 = Math.min(sMnApp, s + segStep);
    const y0 = deckY(s);
    const y1 = deckY(s1);
    const midS = (s + s1) * 0.5;

    // Wide steel roadway deck plate & twin outer asphalt roadways + central JMZ track bed
    pushDeckSegment(steelAcc, 0, 36.2, 1.35, s, y0 - 0.35, s1, y1 - 0.35, WB_DARK);
    pushDeckSegment(masonryAcc, -11.4, 11.4, 0.42, s, y0 + 0.08, s1, y1 + 0.08, ASPHALT);
    pushDeckSegment(masonryAcc, 11.4, 11.4, 0.42, s, y0 + 0.08, s1, y1 + 0.08, ASPHALT);
    pushDeckSegment(masonryAcc, 0, 9.6, 0.36, s, y0, s1, y1, '#2b2d30');

    // Full 12.0m deep stiffening truss across main span + side spans!
    const inSuspension = midS >= sBkAnc && midS <= sMnAnc;
    const trussH = inSuspension ? 12.0 : 4.2;

    if (inSuspension) {
      // 4 Truss planes: outer main trusses (±12.6m) + inner JMZ divider trusses (±4.8m)
      for (const tx of [-12.6, -4.8, 4.8, 12.6]) {
        const isOuter = Math.abs(tx) > 8;
        const barW = isOuter ? 0.72 : 0.48;
        const diagW = isOuter ? 0.52 : 0.34;
        // Top chord + bottom chord
        pushBeam(steelAcc, tx, y0 + trussH, s, tx, y1 + trussH, s1, barW, barW * 1.1, WB_SILVER);
        // Vertical post
        pushBeam(steelAcc, tx, y0, s, tx, y0 + trussH, s, barW * 0.8, barW * 0.8, WB_DARK);
        // Dense industrial Warren diagonals
        pushBeam(steelAcc, tx, y0, s, tx, y1 + trussH, s1, diagW, diagW, WB_LIGHT);
        pushBeam(steelAcc, tx, y0 + trussH, s, tx, y1, s1, diagW, diagW, WB_SILVER);
      }
      // Overhead transverse sway portal struts tying the 12m deep truss cage together!
      pushBeam(steelAcc, -12.6, y0 + trussH, s, 12.6, y0 + trussH, s, 0.65, 0.85, WB_DARK);
      pushBeam(steelAcc, -16.8, y0 - 1.3, s, 16.8, y0 - 1.3, s, 0.95, 1.4, WB_DARK);
    } else {
      // Approach viaduct shallower girder truss
      for (const tx of [-17.4, 17.4]) {
        pushBeam(steelAcc, tx, y0 + trussH, s, tx, y1 + trussH, s1, 0.46, 0.46, WB_SILVER);
        pushBeam(steelAcc, tx, y0, s, tx, y0 + trussH, s, 0.36, 0.36, WB_DARK);
        pushBeam(steelAcc, tx, y0, s, tx, y1 + trussH, s1, 0.28, 0.28, WB_LIGHT);
      }
    }
  }

  // --- Main Catenary Cables (main span ONLY) + Vertical Suspenders + STRAIGHT UNLOADED BACKSTAYS ---
  for (const cx of CABLE_XS) {
    // Main river span parabolic catenary
    const pts: Vec3[] = [];
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const s = -T + (2 * T * i) / steps;
      pts.push({ x: cx, y: mainSpanCableY(s), z: s });
    }
    pushCurveTube(steelAcc, pts, 0.42, 6, CABLE_COL);

    // Vertical suspenders across main river span ONLY!
    for (let s = -T + 16; s <= T - 16; s += 14) {
      const topY = mainSpanCableY(s);
      const botY = deckY(s) + 12.0;
      if (topY - botY > 0.8) {
        pushCylinderBetween(steelAcc, cx, topY, s, cx, botY, s, 0.095, 0.095, 4, '#9098a0');
      }
    }

    // Historically accurate ARROW-STRAIGHT unloaded backstays from tower tops straight to anchorages!
    pushCylinderBetween(steelAcc, cx, SADDLE_Y, sBkTwr, cx, 29.0, sBkAnc, 0.42, 0.42, 6, CABLE_COL);
    pushCylinderBetween(steelAcc, cx, SADDLE_Y, sMnTwr, cx, 29.0, sMnAnc, 0.42, 0.42, 6, CABLE_COL);
  }

  const m1 = makeMesh(masonryAcc, masonryMat);
  const m2 = makeMesh(steelAcc, steelMat);
  if (m1) axis.group.add(m1);
  if (m2) axis.group.add(m2);

  // --- Animated JMZ Silver Subway Train gliding right through the 12m deep center truss! ---
  const train = buildSubwayTrain(steelMat, glowMat, '#996633'); // J/M/Z iconic Nassau brown route bullet
  axis.group.add(train);

  const animate = (_dt: number, time: number): void => {
    const spanLimit = A - 22;
    const period = 32; // slightly livelier pace, offset from Manhattan Bridge
    const phase = ((time * 0.96 + 17.5) % period) / period;
    const goingNorth = phase < 0.5;
    const u = goingNorth ? phase * 2 : (phase - 0.5) * 2;
    const s = goingNorth
      ? -spanLimit + u * (2 * spanLimit)
      : spanLimit - u * (2 * spanLimit);

    const trackX = goingNorth ? -2.2 : 2.2;
    const y = deckY(s) + 0.14;
    const slope = (deckY(s + 2) - deckY(s - 2)) / 4;
    train.position.set(trackX, y, s);
    train.rotation.set(-Math.atan(slope), goingNorth ? 0 : Math.PI, 0);
  };

  return { group: axis.group, animate };
}

/**
 * Create all 3 iconic East River suspension bridges positioned at exact real-world WGS84
 * coordinates in local Brooklyn meters (x = East, y = Up, z = South).
 * Merged per material so all 3 bridges + animated subway trains + beacons render in ~11 draw calls!
 */
export function createEastRiverBridges(): EastRiverBridgesHandle {
  const root = new THREE.Group();
  root.name = 'east-river-bridges';

  const masonryMat = new THREE.MeshLambertMaterial({
    color: '#ffffff',
    vertexColors: true,
  });

  // Phong catches golden-hour specular glints on steel trusses, cables & brushed subway cars
  const steelMat = new THREE.MeshPhongMaterial({
    color: '#ffffff',
    vertexColors: true,
    specular: '#6d7782',
    shininess: 34,
  });

  const lampMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    vertexColors: true,
  });

  const beaconMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
  });

  const beaconAcc = makeAccum();

  const brooklyn = buildBrooklynBridge(masonryMat, steelMat, lampMat, beaconAcc);
  const manhattan = buildManhattanBridge(masonryMat, steelMat, lampMat, beaconAcc);
  const williamsburg = buildWilliamsburgBridge(masonryMat, steelMat, lampMat, beaconAcc);

  root.add(brooklyn, manhattan.group, williamsburg.group);

  const beaconMesh = makeMesh(beaconAcc, beaconMat);
  if (beaconMesh) {
    root.add(beaconMesh);
  }

  const animate = (dt: number, time: number): void => {
    manhattan.animate(dt, time);
    williamsburg.animate(dt, time);

    // Subtle NYC aviation beacon pulse (0.35 -> 1.0 brightness)
    const pulse = 0.5 + 0.5 * Math.sin(time * 3.1);
    beaconMat.opacity = 0.35 + 0.65 * Math.pow(pulse, 1.8);
  };

  return { group: root, animate };
}
