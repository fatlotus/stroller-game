import * as THREE from 'three';
import { GEAR_BY_ID } from '../../shared/gear';
import type { GearId } from '../../shared/types';

export interface AnimatedEntity {
  group: THREE.Group;
  animate: (dt: number, speed: number, time: number) => void;
}

function markShared<T extends { userData: Record<string, unknown> }>(obj: T): T {
  obj.userData.shared = true;
  return obj;
}

const _stdMatCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string, roughness = 0.72, metalness = 0.1): THREE.MeshStandardMaterial {
  const key = `${color}|${roughness}|${metalness}`;
  let cached = _stdMatCache.get(key);
  if (!cached) {
    cached = markShared(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
    _stdMatCache.set(key, cached);
  }
  return cached;
}

const _basicMatCache = new Map<string, THREE.MeshBasicMaterial>();
function basicMat(color: string, opacity = 1): THREE.MeshBasicMaterial {
  const key = `${color}|${opacity}`;
  let cached = _basicMatCache.get(key);
  if (!cached) {
    cached = markShared(
      new THREE.MeshBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity,
        side: THREE.DoubleSide,
      }),
    );
    _basicMatCache.set(key, cached);
  }
  return cached;
}

const _playerShadowMat = markShared(
  new THREE.MeshBasicMaterial({
    color: '#090807',
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  }),
);

const _playerMergedMat = markShared(
  new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.14,
  }),
);

interface MergedPart {
  geo: THREE.BufferGeometry;
  color: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  matrix?: THREE.Matrix4;
  disposeGeo?: boolean;
}

function mergeColoredParts(parts: MergedPart[]): THREE.BufferGeometry {
  const prepared: Array<{ geo: THREE.BufferGeometry; shouldDispose: boolean; part: MergedPart }> = [];
  let totalVerts = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    let g: THREE.BufferGeometry = part.geo;
    let shouldDispose = false;
    if (g.index !== null) {
      g = g.toNonIndexed();
      shouldDispose = true;
    }
    if (!g.getAttribute('normal')) {
      if (!shouldDispose) {
        g = g.clone();
        shouldDispose = true;
      }
      g.computeVertexNormals();
    }
    const posAttr = g.getAttribute('position');
    if (posAttr) {
      totalVerts += posAttr.count;
      prepared.push({ geo: g, shouldDispose, part });
    } else if (shouldDispose) {
      g.dispose();
    }
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpMat = new THREE.Matrix4();
  const tmpNormalMat = new THREE.Matrix3();
  const tmpColor = new THREE.Color();

  let offset = 0;
  for (let p = 0; p < prepared.length; p++) {
    const { geo, shouldDispose, part } = prepared[p];
    const posAttr = geo.getAttribute('position');
    const normAttr = geo.getAttribute('normal');
    const count = posAttr.count;

    if (part.matrix) {
      tmpMat.copy(part.matrix);
    } else {
      const [px, py, pz] = part.pos ?? [0, 0, 0];
      const [rx, ry, rz] = part.rot ?? [0, 0, 0];
      const [sx, sy, sz] = part.scale ?? [1, 1, 1];
      tmpPos.set(px, py, pz);
      tmpEuler.set(rx, ry, rz);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(sx, sy, sz);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    }

    tmpNormalMat.getNormalMatrix(tmpMat);
    tmpColor.set(part.color);
    const cr = tmpColor.r;
    const cg = tmpColor.g;
    const cb = tmpColor.b;

    for (let i = 0; i < count; i++) {
      tmpPos.fromBufferAttribute(posAttr, i).applyMatrix4(tmpMat);
      tmpNorm.fromBufferAttribute(normAttr, i).applyMatrix3(tmpNormalMat).normalize();

      positions[offset] = tmpPos.x;
      positions[offset + 1] = tmpPos.y;
      positions[offset + 2] = tmpPos.z;

      normals[offset] = tmpNorm.x;
      normals[offset + 1] = tmpNorm.y;
      normals[offset + 2] = tmpNorm.z;

      colors[offset] = cr;
      colors[offset + 1] = cg;
      colors[offset + 2] = cb;

      offset += 3;
    }

    if (shouldDispose) {
      geo.dispose();
    }
    if (part.disposeGeo) {
      part.geo.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

const _playerSharedGeo = {
  shadow: null as THREE.CircleGeometry | null,
  ring: null as THREE.RingGeometry | null,
  leg: null as THREE.BufferGeometry | null,
};

function getPlayerLegGeo(): THREE.BufferGeometry {
  if (!_playerSharedGeo.leg) {
    const legBox = new THREE.BoxGeometry(0.18, 0.74, 0.2);
    const shoeBox = new THREE.BoxGeometry(0.19, 0.1, 0.29);
    _playerSharedGeo.leg = markShared(
      mergeColoredParts([
        { geo: legBox, color: '#1e2022', pos: [0, -0.37, 0], disposeGeo: true },
        { geo: shoeBox, color: '#ece6da', pos: [0, -0.74, -0.05], disposeGeo: true },
      ]),
    );
  }
  return _playerSharedGeo.leg;
}

/**
 * Articulated 3D Brooklyn parent + stroller / baby carrier / wagon facing -Z (North).
 * Scaled ~1.32x real height for crisp natural proportions in close third-person street view.
 * Static parent upper-body parts, gear chassis parts, and wheel pairs are merged to minimize draw calls.
 */
export function createPlayerGearGroup(gearId: GearId, isLocal: boolean): AnimatedEntity {
  const gear = GEAR_BY_ID[gearId] ?? GEAR_BY_ID.uppababy;
  const group = new THREE.Group();
  const root = new THREE.Group();
  root.scale.setScalar(1.32);
  group.add(root);

  // 1. Soft ground shadow disc
  const shadowGeo = (_playerSharedGeo.shadow ??= markShared(new THREE.CircleGeometry(1.15, 24)));
  const shadow = new THREE.Mesh(shadowGeo, _playerShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  root.add(shadow);

  // 2. Subtle player halo ring underneath
  const ringColor = isLocal ? '#e5a93c' : '#68b5e8';
  const ringGeo = (_playerSharedGeo.ring ??= markShared(new THREE.RingGeometry(1.02, 1.18, 32)));
  const ring = new THREE.Mesh(ringGeo, basicMat(ringColor, isLocal ? 0.78 : 0.6));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.05;
  root.add(ring);

  // === STYLISH BROOKLYN PARENT ===
  const parent = new THREE.Group();
  const parentZ = gear.type === 'carrier' ? 0 : 0.82;
  parent.position.set(0, 0, parentZ);
  root.add(parent);

  const coatColor = isLocal ? '#2c2926' : '#3d5a73';
  const skinColor = '#d9b191';
  const hairColor = isLocal ? '#3c2a1e' : '#241c17';

  // 3 & 4. Articulated legs (each merges trouser + sneaker into 1 draw call)
  const legGeo = getPlayerLegGeo();
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.13, 0.76, 0);
  leftLeg.add(new THREE.Mesh(legGeo, _playerMergedMat));
  parent.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.13, 0.76, 0);
  rightLeg.add(new THREE.Mesh(legGeo, _playerMergedMat));
  parent.add(rightLeg);

  // 5. Merged parent upper body (torso, scarf, head, hair, shades, arms, hands, carrier/matcha)
  const parentParts: MergedPart[] = [];
  parentParts.push({
    geo: new THREE.BoxGeometry(0.48, 0.66, 0.28),
    color: coatColor,
    pos: [0, 1.09, 0],
    disposeGeo: true,
  });
  parentParts.push({
    geo: new THREE.BoxGeometry(0.36, 0.14, 0.31),
    color: gear.accentColor,
    pos: [0, 1.4, 0],
    disposeGeo: true,
  });
  parentParts.push({
    geo: new THREE.SphereGeometry(0.19, 14, 12),
    color: skinColor,
    pos: [0, 1.64, 0],
    disposeGeo: true,
  });
  parentParts.push({
    geo: new THREE.SphereGeometry(0.205, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
    color: hairColor,
    pos: [0, 1.66, 0.02],
    disposeGeo: true,
  });
  parentParts.push({
    geo: new THREE.BoxGeometry(0.24, 0.06, 0.06),
    color: '#111111',
    pos: [0, 1.64, -0.17],
    disposeGeo: true,
  });

  if (gear.type === 'carrier') {
    const armGeo = new THREE.BoxGeometry(0.13, 0.54, 0.13);
    parentParts.push({
      geo: armGeo,
      color: coatColor,
      pos: [-0.27, 1.08, -0.16],
      rot: [0.78, 0, 0],
    });
    parentParts.push({
      geo: armGeo,
      color: coatColor,
      pos: [0.27, 1.08, -0.2],
      rot: [1.05, 0, 0],
      disposeGeo: true,
    });
    // Iced matcha latte cup in right hand
    parentParts.push({
      geo: new THREE.CylinderGeometry(0.045, 0.036, 0.15, 10),
      color: '#88b36d',
      pos: [0.28, 1.13, -0.44],
      disposeGeo: true,
    });
    parentParts.push({
      geo: new THREE.CylinderGeometry(0.048, 0.048, 0.02, 10),
      color: '#ece8e0',
      pos: [0.28, 1.21, -0.44],
      disposeGeo: true,
    });
    // Artipoppe woven linen herringbone carrier strapped to chest
    parentParts.push({
      geo: new THREE.BoxGeometry(0.38, 0.44, 0.18),
      color: gear.primaryColor,
      pos: [0, 1.12, -0.2],
      disposeGeo: true,
    });
    const strapGeo = new THREE.BoxGeometry(0.09, 0.42, 0.05);
    parentParts.push({
      geo: strapGeo,
      color: gear.secondaryColor,
      pos: [-0.14, 1.28, -0.15],
      rot: [0, 0, -0.22],
    });
    parentParts.push({
      geo: strapGeo,
      color: gear.secondaryColor,
      pos: [0.14, 1.28, -0.15],
      rot: [0, 0, 0.22],
      disposeGeo: true,
    });
    // Baby snuggled facing inward with knit beanie
    parentParts.push({
      geo: new THREE.SphereGeometry(0.115, 12, 10),
      color: '#e8c4a6',
      pos: [0, 1.38, -0.22],
      disposeGeo: true,
    });
    parentParts.push({
      geo: new THREE.SphereGeometry(0.122, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      color: '#f1e7d7',
      pos: [0, 1.4, -0.22],
      disposeGeo: true,
    });
  } else {
    // Handlebar in parent local space (parent is at z = 0.82):
    // stroller handle: y = 1.08, z = 0.49 - 0.82 = -0.33
    // wagon handle:    y = 1.00, z = 0.52 - 0.82 = -0.30
    const isWagon = gear.type === 'wagon';
    const shoulderY = 1.32;
    const shoulderZ = -0.02;
    const handY = isWagon ? 1.0 : 1.08;
    const handZ = isWagon ? -0.3 : -0.33;
    const armX = isWagon ? 0.3 : 0.27;
    const dy = handY - shoulderY;
    const dz = handZ - shoulderZ;
    const armLen = Math.hypot(dy, dz) + 0.06;
    const armRotX = Math.atan2(-dz, -dy);

    const armGeo = new THREE.BoxGeometry(0.125, armLen, 0.125);
    parentParts.push({
      geo: armGeo,
      color: coatColor,
      pos: [-armX, (shoulderY + handY) * 0.5, (shoulderZ + handZ) * 0.5],
      rot: [armRotX, 0, 0],
    });
    parentParts.push({
      geo: armGeo,
      color: coatColor,
      pos: [armX, (shoulderY + handY) * 0.5, (shoulderZ + handZ) * 0.5],
      rot: [armRotX, 0, 0],
      disposeGeo: true,
    });

    // Hands gripping the handlebar
    const handGeo = new THREE.SphereGeometry(0.068, 10, 8);
    parentParts.push({
      geo: handGeo,
      color: skinColor,
      pos: [-armX, handY, handZ],
    });
    parentParts.push({
      geo: handGeo,
      color: skinColor,
      pos: [armX, handY, handZ],
      disposeGeo: true,
    });
  }

  const parentBodyMesh = new THREE.Mesh(mergeColoredParts(parentParts), _playerMergedMat);
  parent.add(parentBodyMesh);

  // === GEAR MODEL (merged static chassis + merged front/rear wheel axles) ===
  const wheels: THREE.Object3D[] = [];
  const wheelMat = mat('#151517', 0.85, 0.15);
  const frameColor = '#1f2124';

  const addWheelAxle = (xs: number[], y: number, z: number, radius: number, width = 0.08) => {
    const cylGeo = new THREE.CylinderGeometry(radius, radius, width, 14);
    const axleParts: MergedPart[] = xs.map((x, idx) => ({
      geo: cylGeo,
      color: '#151517',
      pos: [x, 0, 0],
      rot: [0, 0, Math.PI / 2],
      disposeGeo: idx === xs.length - 1,
    }));
    const axleMesh = new THREE.Mesh(mergeColoredParts(axleParts), wheelMat);
    axleMesh.position.set(0, y, z);
    root.add(axleMesh);
    wheels.push(axleMesh);
  };

  if (gear.type === 'wagon') {
    // WonderFold W4 four-seater luxury stroller wagon
    const wRadius = 0.24;
    addWheelAxle([-0.56, 0.56], wRadius, -0.56, wRadius, 0.1);
    addWheelAxle([-0.56, 0.56], wRadius, 0.28, wRadius, 0.1);

    const wagonParts: MergedPart[] = [];
    // Deep wagon tub
    wagonParts.push({
      geo: new THREE.BoxGeometry(0.98, 0.62, 1.18),
      color: gear.primaryColor,
      pos: [0, 0.56, -0.14],
      disposeGeo: true,
    });
    // Accent bumper rail
    wagonParts.push({
      geo: new THREE.BoxGeometry(1.04, 0.08, 1.24),
      color: gear.accentColor,
      pos: [0, 0.87, -0.14],
      disposeGeo: true,
    });
    // 4 canopy posts
    const postGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.58, 6);
    const postCoords: Array<[number, number]> = [
      [-0.46, -0.66],
      [-0.46, 0.38],
      [0.46, -0.66],
      [0.46, 0.38],
    ];
    for (let i = 0; i < postCoords.length; i++) {
      const [px, pz] = postCoords[i];
      wagonParts.push({
        geo: postGeo,
        color: frameColor,
        pos: [px, 1.14, pz],
        disposeGeo: i === postCoords.length - 1,
      });
    }
    // Overhead canopy roof
    wagonParts.push({
      geo: new THREE.BoxGeometry(1.02, 0.08, 1.14),
      color: '#24262a',
      pos: [0, 1.44, -0.14],
      disposeGeo: true,
    });
    // Push handlebar
    wagonParts.push({
      geo: new THREE.CylinderGeometry(0.032, 0.032, 0.94, 8),
      color: gear.accentColor,
      pos: [0, 1.0, 0.52],
      rot: [0, 0, Math.PI / 2],
      disposeGeo: true,
    });

    root.add(new THREE.Mesh(mergeColoredParts(wagonParts), _playerMergedMat));
  } else if (gear.type !== 'carrier') {
    // Classic luxury strollers (UPPAbaby Vista / Bugaboo Fox / Doona) & 3-wheel Jogging Stroller (Thule)
    const isJogger = gear.type === 'jogger';
    const isDoona = gear.id === 'doona';
    const frontR = isJogger ? 0.25 : isDoona ? 0.14 : 0.17;
    const rearR = isJogger ? 0.27 : isDoona ? 0.16 : 0.22;

    if (isJogger) {
      addWheelAxle([0], frontR, -0.82, frontR, 0.09);
    } else {
      addWheelAxle([-0.34, 0.34], frontR, -0.58, frontR);
    }
    addWheelAxle([-0.38, 0.38], rearR, 0.18, rearR, 0.09);

    const strollerParts: MergedPart[] = [];
    // Under-seat cargo basket
    if (!isDoona) {
      strollerParts.push({
        geo: new THREE.BoxGeometry(0.56, 0.18, 0.66),
        color: '#1b1b1d',
        pos: [0, 0.34, -0.18],
        disposeGeo: true,
      });
    }
    // Main tubular rails from rear wheels to handlebar
    const strutGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.92, 6);
    strollerParts.push({
      geo: strutGeo,
      color: frameColor,
      pos: [-0.34, 0.72, 0.28],
      rot: [0.45, 0, 0],
    });
    strollerParts.push({
      geo: strutGeo,
      color: frameColor,
      pos: [0.34, 0.72, 0.28],
      rot: [0.45, 0, 0],
      disposeGeo: true,
    });
    // Bassinet / seat body
    const bodyW = isDoona ? 0.56 : 0.68;
    const bodyL = isDoona ? 0.74 : 0.94;
    const bodyH = isDoona ? 0.38 : 0.4;
    strollerParts.push({
      geo: new THREE.BoxGeometry(bodyW, bodyH, bodyL),
      color: gear.primaryColor,
      pos: [0, isDoona ? 0.62 : 0.82, -0.22],
      disposeGeo: true,
    });
    // Arched hood canopy
    strollerParts.push({
      geo: new THREE.SphereGeometry(bodyW * 0.52, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
      color: gear.secondaryColor,
      pos: [0, isDoona ? 0.78 : 0.98, -0.02],
      scale: [1, 0.92, 1.05],
      disposeGeo: true,
    });
    // Baby peeking out under canopy
    strollerParts.push({
      geo: new THREE.SphereGeometry(0.12, 10, 8),
      color: '#f2dfd0',
      pos: [0, isDoona ? 0.84 : 1.04, -0.34],
      disposeGeo: true,
    });
    // Leather-wrapped handlebar
    strollerParts.push({
      geo: new THREE.CylinderGeometry(0.032, 0.032, 0.7, 8),
      color: gear.accentColor,
      pos: [0, 1.08, 0.49],
      rot: [0, 0, Math.PI / 2],
      disposeGeo: true,
    });

    root.add(new THREE.Mesh(mergeColoredParts(strollerParts), _playerMergedMat));
  }

  const isJoggerGear = gear.type === 'jogger';
  let walkPhase = 0;
  return {
    group,
    animate: (dt: number, speed: number, time: number) => {
      const absSpeed = Math.abs(speed);
      if (absSpeed > 0.4) {
        const joggingFast = isJoggerGear && absSpeed > 9.5;
        const cadence = joggingFast ? Math.min(19, absSpeed * 0.95) : Math.min(14, absSpeed * 0.9);
        walkPhase += dt * cadence;
        const maxSwing = joggingFast ? 0.9 : 0.65;
        const swing = Math.sin(walkPhase) * Math.min(maxSwing, absSpeed * (joggingFast ? 0.065 : 0.055));
        leftLeg.rotation.x = swing;
        rightLeg.rotation.x = -swing;
        parent.position.y = Math.abs(Math.sin(walkPhase)) * (joggingFast ? 0.095 : 0.055);
        const targetLean = joggingFast ? -0.18 : 0;
        parent.rotation.x += (targetLean - parent.rotation.x) * Math.min(1, dt * 10);
        for (const w of wheels) {
          w.rotation.x -= dt * speed * 1.4;
        }
      } else {
        leftLeg.rotation.x *= Math.max(0, 1 - dt * 10);
        rightLeg.rotation.x *= Math.max(0, 1 - dt * 10);
        parent.rotation.x *= Math.max(0, 1 - dt * 10);
        parent.position.y = Math.sin(time * 2.2) * 0.015;
      }
      // Subtle ring breathe
      const pulse = 1 + Math.sin(time * 3) * 0.04;
      ring.scale.set(pulse, pulse, 1);
    },
  };
}

export type NpcKind =
  | 'pedestrian'
  | 'dogwalker'
  | 'jogger'
  | 'bike'
  | 'stroller_parent'
  | 'coffee_walker';

function hashNpcSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

const _lambertMatCache = new Map<string, THREE.MeshLambertMaterial>();
function lambertMat(color: string): THREE.MeshLambertMaterial {
  let cached = _lambertMatCache.get(color);
  if (!cached) {
    cached = markShared(new THREE.MeshLambertMaterial({ color }));
    _lambertMatCache.set(color, cached);
  }
  return cached;
}

const _npcShadowMat = markShared(
  new THREE.MeshBasicMaterial({
    color: '#080706',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  }),
);

const _npcShadowGeoCache = new Map<number, THREE.CircleGeometry>();
function getNpcShadowGeo(radius: number): THREE.CircleGeometry {
  let g = _npcShadowGeoCache.get(radius);
  if (!g) {
    g = markShared(new THREE.CircleGeometry(radius, 16));
    _npcShadowGeoCache.set(radius, g);
  }
  return g;
}

const _npcStrollerWheelGeoCache = new Map<number, THREE.CylinderGeometry>();
function getNpcStrollerWheelGeo(radius: number): THREE.CylinderGeometry {
  let g = _npcStrollerWheelGeoCache.get(radius);
  if (!g) {
    g = markShared(new THREE.CylinderGeometry(radius, radius, 0.065, 12));
    _npcStrollerWheelGeoCache.set(radius, g);
  }
  return g;
}

const _npcGeo = {
  leg: null as THREE.BoxGeometry | null,
  torso: null as THREE.BoxGeometry | null,
  head: null as THREE.SphereGeometry | null,
  hair: null as THREE.SphereGeometry | null,
  arm: null as THREE.BoxGeometry | null,
  tote: null as THREE.BoxGeometry | null,
  toteStrap: null as THREE.BoxGeometry | null,
  scarfCoffee: null as THREE.BoxGeometry | null,
  scarfPed: null as THREE.BoxGeometry | null,
  dogBody: null as THREE.BoxGeometry | null,
  dogHead: null as THREE.SphereGeometry | null,
  dogLeg: null as THREE.BoxGeometry | null,
  leash: null as THREE.BufferGeometry | null,
  bikeWheel: null as THREE.CylinderGeometry | null,
  bikeFrame: null as THREE.BoxGeometry | null,
  strollerStrut: null as THREE.CylinderGeometry | null,
  strollerBassinet: null as THREE.BoxGeometry | null,
  strollerCanopy: null as THREE.SphereGeometry | null,
  strollerBaby: null as THREE.SphereGeometry | null,
  strollerHandle: null as THREE.CylinderGeometry | null,
  coffeeCup: null as THREE.CylinderGeometry | null,
  coffeeLid: null as THREE.CylinderGeometry | null,
  coffeeStraw: null as THREE.CylinderGeometry | null,
  headband: null as THREE.CylinderGeometry | null,
  pedArm: null as THREE.BufferGeometry | null,
  joggerArm: null as THREE.BufferGeometry | null,
};

function getNpcPedArmGeo(): THREE.BufferGeometry {
  if (!_npcGeo.pedArm) {
    const g = new THREE.BoxGeometry(0.11, 0.5, 0.11);
    g.translate(0, -0.22, 0);
    _npcGeo.pedArm = markShared(g);
  }
  return _npcGeo.pedArm;
}

function getNpcJoggerArmGeo(): THREE.BufferGeometry {
  if (!_npcGeo.joggerArm) {
    const upper = new THREE.BoxGeometry(0.105, 0.28, 0.105);
    const forearm = new THREE.BoxGeometry(0.095, 0.26, 0.095);
    _npcGeo.joggerArm = markShared(
      mergeColoredParts([
        { geo: upper, color: '#ffffff', pos: [0, -0.13, 0], disposeGeo: true },
        { geo: forearm, color: '#ffffff', pos: [0, -0.27, -0.11], rot: [1.15, 0, 0], disposeGeo: true },
      ]),
    );
  }
  return _npcGeo.joggerArm;
}

let _leashLineMat: THREE.LineBasicMaterial | null = null;
const _npcMergedMat = markShared(new THREE.MeshLambertMaterial({ vertexColors: true }));
const _npcBodyGeoCache = new Map<string, THREE.BufferGeometry>();

function makeTransformMatrix(
  px: number,
  py: number,
  pz: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  return m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(1, 1, 1));
}

function getNpcBodyGeometry(kind: NpcKind, color: string): THREE.BufferGeometry {
  const cacheKey = `${kind}:${color}`;
  const cached = _npcBodyGeoCache.get(cacheKey);
  if (cached) return cached;

  const seed = hashNpcSeed(color);
  const skinTones = ['#dfb89a', '#c6936e', '#ecd0b6', '#8d5b3c', '#b77f56'];
  const hairTones = ['#2a1e16', '#3c2a1e', '#171514', '#5c3c24', '#85603c'];
  const toteColors = ['#e6dcc8', '#d2a36b', '#526856', '#3d516b', '#b85a47'];
  const scarfColors = ['#c95742', '#d4a146', '#4c6d5c', '#546e8a', '#dfd4c1'];

  const skinColor = skinTones[seed % skinTones.length];
  const hairColor = hairTones[(seed >> 2) % hairTones.length];
  const coatColor = color;

  const torsoGeo = (_npcGeo.torso ??= new THREE.BoxGeometry(0.42, 0.62, 0.25));
  const headGeo = (_npcGeo.head ??= new THREE.SphereGeometry(0.18, 12, 10));
  const hairGeo = (_npcGeo.hair ??= new THREE.SphereGeometry(
    0.192,
    10,
    8,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.56,
  ));
  const armGeo = (_npcGeo.arm ??= new THREE.BoxGeometry(0.11, 0.5, 0.11));

  // For prop-bearing NPCs we bake bodyMesh in group space so wheels/dogs stay planted on the sidewalk.
  const personZ = kind === 'stroller_parent' ? 0.42 : 0;
  const parts: MergedPart[] = [];

  parts.push({ geo: torsoGeo, color: coatColor, pos: [0, 1.04, personZ] });
  parts.push({ geo: headGeo, color: skinColor, pos: [0, 1.56, personZ] });
  parts.push({ geo: hairGeo, color: hairColor, pos: [0, 1.58, personZ + 0.02] });

  const leftArmRotX =
    kind === 'bike'
      ? 0.85
      : kind === 'stroller_parent'
        ? 0.88
        : kind === 'jogger'
          ? -0.35
          : 0.12;
  const rightArmRotX =
    kind === 'dogwalker'
      ? 0.52
      : kind === 'bike'
        ? 0.85
        : kind === 'stroller_parent'
          ? 0.88
          : kind === 'coffee_walker'
            ? 0.82
            : kind === 'jogger'
              ? 0.35
              : -0.12;

  const leftArmMat = makeTransformMatrix(-0.26, 1.28, personZ, leftArmRotX);
  const rightArmMat = makeTransformMatrix(0.26, 1.28, personZ, rightArmRotX);
  const armOffsetMat = makeTransformMatrix(0, -0.22, 0);

  const hasArticulatedArms = kind === 'jogger' || kind === 'pedestrian';
  if (!hasArticulatedArms) {
    parts.push({
      geo: armGeo,
      color: coatColor,
      matrix: leftArmMat.clone().multiply(armOffsetMat),
    });
    parts.push({
      geo: armGeo,
      color: coatColor,
      matrix: rightArmMat.clone().multiply(armOffsetMat),
    });
  }

  const addCanvasTote = (side: -1 | 1) => {
    const toteColor = toteColors[(seed >> 1) % toteColors.length];
    parts.push({
      geo: (_npcGeo.tote ??= new THREE.BoxGeometry(0.1, 0.34, 0.28)),
      color: toteColor,
      pos: [side * 0.28, 0.88, personZ + 0.02],
      rot: [0, 0, side * 0.08],
    });
    parts.push({
      geo: (_npcGeo.toteStrap ??= new THREE.BoxGeometry(0.05, 0.28, 0.06)),
      color: '#cbbca2',
      pos: [side * 0.23, 1.18, personZ + 0.02],
    });
  };

  if (kind === 'dogwalker') {
    const dogFur = seed % 2 === 0 ? '#b98b5b' : '#4a3d33';
    const dogX = 0.32;
    const dogZ = -0.95;
    parts.push({
      geo: (_npcGeo.dogBody ??= new THREE.BoxGeometry(0.24, 0.23, 0.48)),
      color: dogFur,
      pos: [dogX, 0.29, dogZ],
    });
    parts.push({
      geo: (_npcGeo.dogHead ??= new THREE.SphereGeometry(0.125, 8, 8)),
      color: dogFur,
      pos: [dogX, 0.43, dogZ - 0.25],
    });
    const dLegGeo = (_npcGeo.dogLeg ??= new THREE.BoxGeometry(0.06, 0.18, 0.06));
    for (const [lx, lz] of [
      [-0.08, -0.16],
      [0.08, -0.16],
      [-0.08, 0.16],
      [0.08, 0.16],
    ]) {
      parts.push({
        geo: dLegGeo,
        color: dogFur,
        pos: [dogX + lx, 0.09, dogZ + lz],
      });
    }
  } else if (kind === 'bike') {
    const wheelGeo = (_npcGeo.bikeWheel ??= new THREE.CylinderGeometry(0.32, 0.32, 0.06, 12));
    parts.push({
      geo: wheelGeo,
      color: '#151515',
      pos: [0, 0.32, -0.68],
      rot: [0, 0, Math.PI / 2],
    });
    parts.push({
      geo: wheelGeo,
      color: '#151515',
      pos: [0, 0.32, 0.54],
      rot: [0, 0, Math.PI / 2],
    });
    parts.push({
      geo: (_npcGeo.bikeFrame ??= new THREE.BoxGeometry(0.08, 0.14, 1.15)),
      color: '#d95d39',
      pos: [0, 0.56, -0.08],
    });
  } else if (kind === 'stroller_parent') {
    const strollerPalettes = [
      { body: '#404a4f', canopy: '#2b3236', accent: '#9e7045' },
      { body: '#4f5d4f', canopy: '#344035', accent: '#b88b58' },
      { body: '#6e5e56', canopy: '#4b3f39', accent: '#2c2c2c' },
      { body: '#36495c', canopy: '#223140', accent: '#a8764a' },
    ];
    const pal = strollerPalettes[seed % strollerPalettes.length];

    const addSwivelWheel = (x: number, r: number, z: number) => {
      parts.push({
        geo: getNpcStrollerWheelGeo(r),
        color: '#151517',
        pos: [x, r, z],
        rot: [0, 0, Math.PI / 2],
      });
    };

    // Compact Brooklyn stroller wheels
    addSwivelWheel(-0.27, 0.13, -0.78);
    addSwivelWheel(0.27, 0.13, -0.78);
    addSwivelWheel(-0.29, 0.17, -0.18);
    addSwivelWheel(0.29, 0.17, -0.18);

    // Side rails leading up to handlebar
    const strutGeo = (_npcGeo.strollerStrut ??= new THREE.CylinderGeometry(0.02, 0.02, 0.78, 6));
    for (const sx of [-0.27, 0.27]) {
      parts.push({
        geo: strutGeo,
        color: '#222427',
        pos: [sx, 0.58, -0.09],
        rot: [0.42, 0, 0],
      });
    }

    // Compact bassinet body
    parts.push({
      geo: (_npcGeo.strollerBassinet ??= new THREE.BoxGeometry(0.54, 0.32, 0.74)),
      color: pal.body,
      pos: [0, 0.64, -0.5],
    });

    // Arched hood canopy
    parts.push({
      geo: (_npcGeo.strollerCanopy ??= new THREE.SphereGeometry(
        0.29,
        12,
        8,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.52,
      )),
      color: pal.canopy,
      pos: [0, 0.78, -0.34],
      scale: [1, 0.9, 1.05],
    });

    // Baby peeking out
    parts.push({
      geo: (_npcGeo.strollerBaby ??= new THREE.SphereGeometry(0.095, 8, 8)),
      color: '#f0dac8',
      pos: [0, 0.82, -0.62],
    });

    // Handlebar positioned right at parent's hands
    parts.push({
      geo: (_npcGeo.strollerHandle ??= new THREE.CylinderGeometry(0.026, 0.026, 0.56, 8)),
      color: pal.accent,
      pos: [0, 0.94, 0.08],
      rot: [0, 0, Math.PI / 2],
    });
  } else if (kind === 'coffee_walker') {
    parts.push({
      geo: (_npcGeo.scarfCoffee ??= new THREE.BoxGeometry(0.35, 0.12, 0.29)),
      color: scarfColors[seed % scarfColors.length],
      pos: [0, 1.33, personZ],
    });

    // Canvas tote bag on left shoulder
    addCanvasTote(-1);

    // Iced coffee / matcha cup held level in bent right hand
    const isMatcha = seed % 2 === 0;
    const cupMat = rightArmMat.clone().multiply(makeTransformMatrix(0, -0.44, -0.06, -0.82));
    parts.push({
      geo: (_npcGeo.coffeeCup ??= new THREE.CylinderGeometry(0.046, 0.036, 0.15, 10)),
      color: isMatcha ? '#88b36d' : '#c9a684',
      matrix: cupMat,
    });
    parts.push({
      geo: (_npcGeo.coffeeLid ??= new THREE.CylinderGeometry(0.05, 0.05, 0.022, 10)),
      color: '#f1ede6',
      matrix: cupMat.clone().multiply(makeTransformMatrix(0, 0.082, 0)),
    });
    parts.push({
      geo: (_npcGeo.coffeeStraw ??= new THREE.CylinderGeometry(0.008, 0.008, 0.1, 6)),
      color: '#3d6a49',
      matrix: cupMat.clone().multiply(makeTransformMatrix(0.008, 0.125, -0.008, 0.22)),
    });
  } else if (kind === 'pedestrian') {
    if (seed % 2 === 0) {
      addCanvasTote(seed % 4 === 0 ? -1 : 1);
    } else {
      parts.push({
        geo: (_npcGeo.scarfPed ??= new THREE.BoxGeometry(0.34, 0.11, 0.28)),
        color: scarfColors[seed % scarfColors.length],
        pos: [0, 1.33, personZ],
      });
    }
  } else if (kind === 'jogger') {
    parts.push({
      geo: (_npcGeo.headband ??= new THREE.CylinderGeometry(0.188, 0.188, 0.05, 12)),
      color: scarfColors[seed % scarfColors.length],
      pos: [0, 1.63, personZ],
    });
  }

  const merged = markShared(mergeColoredParts(parts));
  _npcBodyGeoCache.set(cacheKey, merged);
  return merged;
}

const _beaconGeo = {
  disc: null as THREE.CircleGeometry | null,
  ring: null as THREE.RingGeometry | null,
  beam: null as THREE.CylinderGeometry | null,
  gem: null as THREE.OctahedronGeometry | null,
};

export function createNpcMesh(kind: NpcKind, color: string): AnimatedEntity {
  const group = new THREE.Group();
  group.scale.setScalar(1.25);

  const seed = hashNpcSeed(color);

  const shadowRadius = kind === 'stroller_parent' ? 0.88 : kind === 'bike' ? 0.72 : 0.55;
  const shadow = new THREE.Mesh(getNpcShadowGeo(shadowRadius), _npcShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.03, kind === 'stroller_parent' ? -0.18 : 0);
  group.add(shadow);

  // Person sub-group so stroller_parent stands behind the stroller cleanly
  const person = new THREE.Group();
  if (kind === 'stroller_parent') {
    person.position.set(0, 0, 0.42);
  }
  group.add(person);

  const leftLeg = new THREE.Group();
  const rightLeg = new THREE.Group();
  const legGeo = (_npcGeo.leg ??= markShared(new THREE.BoxGeometry(0.155, 0.72, 0.16)));
  const legMat = lambertMat(seed % 3 === 0 ? '#2b333d' : '#222426');

  leftLeg.position.set(-0.11, 0.72, 0);
  const ll = new THREE.Mesh(legGeo, legMat);
  ll.position.y = -0.36;
  leftLeg.add(ll);

  rightLeg.position.set(0.11, 0.72, 0);
  const rl = new THREE.Mesh(legGeo, legMat);
  rl.position.y = -0.36;
  rightLeg.add(rl);

  person.add(leftLeg, rightLeg);

  let leftArm: THREE.Group | null = null;
  let rightArm: THREE.Group | null = null;
  if (kind === 'jogger' || kind === 'pedestrian') {
    const armGeo = kind === 'jogger' ? getNpcJoggerArmGeo() : getNpcPedArmGeo();
    const armMat = lambertMat(color);
    leftArm = new THREE.Group();
    leftArm.position.set(-0.26, 1.28, 0);
    leftArm.add(new THREE.Mesh(armGeo, armMat));

    rightArm = new THREE.Group();
    rightArm.position.set(0.26, 1.28, 0);
    rightArm.add(new THREE.Mesh(armGeo, armMat));

    person.add(leftArm, rightArm);
    if (kind === 'jogger') {
      person.rotation.x = -0.10;
    }
  }

  // Single merged draw call for torso, head, hair, posed arms, accessories, and props
  const bodyMesh = new THREE.Mesh(getNpcBodyGeometry(kind, color), _npcMergedMat);
  const isPropNpc = kind === 'dogwalker' || kind === 'bike' || kind === 'stroller_parent';
  if (isPropNpc) {
    group.add(bodyMesh);
  } else {
    person.add(bodyMesh);
  }

  if (kind === 'dogwalker') {
    const leashGeo = (_npcGeo.leash ??= markShared(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0.26, 0.92, -0.2),
        new THREE.Vector3(0.32, 0.46, -1.08),
      ]),
    ));
    const leash = new THREE.Line(
      leashGeo,
      (_leashLineMat ??= markShared(new THREE.LineBasicMaterial({ color: '#b54c3a' }))),
    );
    group.add(leash);
  }

  let phase = Math.random() * Math.PI * 2;
  return {
    group,
    animate: (dt: number, speed: number) => {
      phase += dt * Math.max(2, speed * 2.2);
      const swing = Math.sin(phase) * (kind === 'jogger' ? 0.65 : kind === 'bike' ? 0.2 : 0.4);
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;

      if (leftArm && rightArm) {
        const armAmp = kind === 'jogger' ? 0.72 : 0.45;
        const armBias = kind === 'jogger' ? 0.38 : 0;
        // Opposite phase to legs (positive rx swings downward arm forward toward -Z)
        leftArm.rotation.x = -swing * armAmp + armBias;
        rightArm.rotation.x = swing * armAmp + armBias;
      }

      if (kind === 'jogger') {
        person.position.y = Math.abs(Math.sin(phase)) * 0.06;
      } else if (kind !== 'bike') {
        person.position.y = Math.abs(Math.sin(phase)) * 0.03;
      }
    },
  };
}

export type BeaconHighlight = 'normal' | 'hotspot' | 'errand' | 'diaper';

export interface VenueBeaconHandle {
  group: THREE.Group;
  setHotSpot: (isHotSpot: boolean) => void;
  setHighlight: (mode: BeaconHighlight) => void;
  animate: (time: number) => void;
}

interface BeaconMaterialBundle {
  disc: THREE.MeshBasicMaterial;
  ring: THREE.MeshBasicMaterial;
  beam: THREE.MeshBasicMaterial;
  gem: THREE.MeshLambertMaterial;
}

const _beaconMatCache = new Map<string, BeaconMaterialBundle>();
function getBeaconMaterials(color: string, mode: BeaconHighlight): BeaconMaterialBundle {
  const key =
    mode === 'hotspot'
      ? '__hotspot__'
      : mode === 'errand'
        ? '__errand__'
        : mode === 'diaper'
          ? '__diaper__'
          : color;
  let bundle = _beaconMatCache.get(key);
  if (!bundle) {
    const col =
      mode === 'hotspot'
        ? '#f3c969'
        : mode === 'errand'
          ? '#45d99c'
          : mode === 'diaper'
            ? '#38bdf8'
            : color;
    const emissive =
      mode === 'hotspot'
        ? '#e5a93c'
        : mode === 'errand'
          ? '#25b87d'
          : mode === 'diaper'
            ? '#0ea5e9'
            : color;
    const beamOpacity =
      mode === 'diaper' ? 0.22 : mode === 'errand' ? 0.2 : mode === 'hotspot' ? 0.16 : 0.09;
    bundle = {
      disc: basicMat(col, mode === 'normal' ? 0.3 : 0.38),
      ring: basicMat(col, mode === 'normal' ? 0.8 : 0.92),
      beam: markShared(
        new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: beamOpacity,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
      gem: markShared(
        new THREE.MeshLambertMaterial({
          color: col,
          emissive,
          emissiveIntensity: mode === 'normal' ? 0.65 : 0.85,
        }),
      ),
    };
    _beaconMatCache.set(key, bundle);
  }
  return bundle;
}

export function createVenueBeaconMesh(color: string, isHotSpot: boolean): VenueBeaconHandle {
  const group = new THREE.Group();
  const baseMats = getBeaconMaterials(color, 'normal');
  const hotMats = getBeaconMaterials(color, 'hotspot');
  const errandMats = getBeaconMaterials(color, 'errand');
  const diaperMats = getBeaconMaterials(color, 'diaper');
  let currentMode: BeaconHighlight = isHotSpot ? 'hotspot' : 'normal';
  const initMats = isHotSpot ? hotMats : baseMats;

  // Ground entry disc
  const disc = new THREE.Mesh(
    (_beaconGeo.disc ??= markShared(new THREE.CircleGeometry(2.4, 24))),
    initMats.disc,
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.08;
  disc.matrixAutoUpdate = false;
  disc.updateMatrix();
  group.add(disc);

  // Outer ground ring
  const ring = new THREE.Mesh(
    (_beaconGeo.ring ??= markShared(new THREE.RingGeometry(2.25, 2.6, 24))),
    initMats.ring,
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.1;
  group.add(ring);

  // Slim vertical translucent light beam visible down Brooklyn streets without blocking close views
  const beam = new THREE.Mesh(
    (_beaconGeo.beam ??= markShared(new THREE.CylinderGeometry(0.55, 0.95, 14, 16, 1, true))),
    initMats.beam,
  );
  beam.position.y = 7.0;
  beam.matrixAutoUpdate = false;
  beam.updateMatrix();
  group.add(beam);

  // Floating spinning diamond marker above eye level
  const gem = new THREE.Mesh(
    (_beaconGeo.gem ??= markShared(new THREE.OctahedronGeometry(0.85, 0))),
    initMats.gem,
  );
  gem.position.y = 4.6;
  gem.scale.setScalar(isHotSpot ? 1.3 : 1.0);
  group.add(gem);

  const applyMode = (mode: BeaconHighlight) => {
    if (mode === currentMode) return;
    currentMode = mode;
    const mats =
      mode === 'diaper'
        ? diaperMats
        : mode === 'errand'
          ? errandMats
          : mode === 'hotspot'
            ? hotMats
            : baseMats;
    disc.material = mats.disc;
    ring.material = mats.ring;
    beam.material = mats.beam;
    gem.material = mats.gem;
    gem.scale.setScalar(mode === 'normal' ? 1.0 : 1.3);
  };

  return {
    group,
    setHotSpot: (hot: boolean) => applyMode(hot ? 'hotspot' : 'normal'),
    setHighlight: applyMode,
    animate: (time: number) => {
      const highlighted = currentMode === 'errand' || currentMode === 'diaper';
      gem.rotation.y = time * (currentMode === 'diaper' ? 2.8 : highlighted ? 2.4 : 1.9);
      gem.position.y = 4.6 + Math.sin(time * (currentMode === 'diaper' ? 3.5 : 2.8)) * (highlighted ? 0.55 : 0.4);
      const s = 1 + Math.sin(time * (currentMode === 'diaper' ? 4.4 : 3.2)) * (currentMode !== 'normal' ? 0.16 : 0.06);
      ring.scale.set(s, s, 1);
    },
  };
}
