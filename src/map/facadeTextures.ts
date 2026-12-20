import * as THREE from 'three';

export interface CutawayUniforms {
  uPlayerPos: { value: THREE.Vector3 };
  uCamPos: { value: THREE.Vector3 };
  uCutawayOn: { value: number };
}

export const cutawayUniforms: CutawayUniforms = {
  uPlayerPos: { value: new THREE.Vector3(0, 1.4, 0) },
  uCamPos: { value: new THREE.Vector3(0, 45, 55) },
  uCutawayOn: { value: 1.0 },
};

const CUTAWAY_VERT_PARS = `
varying vec3 vCutWorldPos;
`;

const CUTAWAY_VERT_BODY = `
vCutWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const CUTAWAY_FRAG_PARS = `
uniform vec3 uPlayerPos;
uniform vec3 uCamPos;
uniform float uCutawayOn;
varying vec3 vCutWorldPos;

float gtsBayer4x4(vec2 fragCoord) {
  vec2 p = mod(floor(fragCoord), 4.0);
  float m0 = mod(p.x, 2.0) * 2.0 + mod(p.y, 2.0);
  float x1 = floor(p.x * 0.5);
  float y1 = floor(p.y * 0.5);
  float m1 = x1 * 2.0 + y1;
  float b0 = (m0 == 0.0) ? 0.0 : (m0 == 1.0) ? 3.0 : (m0 == 2.0) ? 2.0 : 1.0;
  float b1 = (m1 == 0.0) ? 0.0 : (m1 == 1.0) ? 3.0 : (m1 == 2.0) ? 2.0 : 1.0;
  return (b0 * 4.0 + b1) * (1.0 / 16.0);
}
`;

const CUTAWAY_FRAG_BODY = `
if (uCutawayOn > 0.5) {
  vec3 ab = uPlayerPos - uCamPos;
  float abLenSq = max(dot(ab, ab), 0.001);
  float tRaw = dot(vCutWorldPos - uCamPos, ab) / abLenSq;
  float t = clamp(tRaw, 0.0, 1.0);
  vec3 closest = uCamPos + ab * t;
  float perpDist = distance(vCutWorldPos.xz, closest.xz);
  if (tRaw >= 0.0 && t < 0.94 && vCutWorldPos.y > 0.25 && vCutWorldPos.y < uCamPos.y + 30.0 && perpDist < 6.8) {
    float fade = smoothstep(6.8, 2.4, perpDist) * smoothstep(0.94, 0.80, t);
    float keepThreshold = clamp(1.0 - fade * 1.05, 0.0, 1.0);
    if (keepThreshold <= 0.001 || gtsBayer4x4(gl_FragCoord.xy) >= keepThreshold) {
      discard;
    }
  }
}
`;

export function attachCutawayShader(
  mat: THREE.MeshLambertMaterial,
  uniforms: CutawayUniforms = cutawayUniforms,
): THREE.MeshLambertMaterial {
  mat.customProgramCacheKey = () => 'brooklyn-cutaway-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPlayerPos = uniforms.uPlayerPos;
    shader.uniforms.uCamPos = uniforms.uCamPos;
    shader.uniforms.uCutawayOn = uniforms.uCutawayOn;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CUTAWAY_VERT_PARS}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${CUTAWAY_VERT_BODY}`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CUTAWAY_FRAG_PARS}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\n${CUTAWAY_FRAG_BODY}`,
      );
  };
  return mat;
}

export const FACADE_LAYER_INDEX = {
  brownstone: 0,
  limestone: 1,
  federal_brick: 2,
  clapboard: 3,
  prewar_apt: 4,
  industrial: 5,
  civic: 6,
  modern: 7,
  storefront: 8,
  stoopBase: 9,
  roof: 10,
  slateRoof: 11,
  solid: 12,
  foundation: 13,
} as const;

export type FacadeLayerIndex = (typeof FACADE_LAYER_INDEX)[keyof typeof FACADE_LAYER_INDEX];

const ATLAS_SIZE = 512;
const ATLAS_LAYERS = 14;

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function tileCanvasTo512(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = ATLAS_SIZE;
  out.height = ATLAS_SIZE;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  const half = ATLAS_SIZE / 2;
  ctx.drawImage(src, 0, 0, half, half);
  ctx.drawImage(src, half, 0, half, half);
  ctx.drawImage(src, 0, half, half, half);
  ctx.drawImage(src, half, half, half, half);
  return out;
}

function drawGlassPane(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  gw: number,
  gh: number,
  rand: () => number,
  warmChance: number,
  curtainChance = 0.5,
): void {
  const lit = rand() < warmChance;
  const grad = ctx.createLinearGradient(gx, gy, gx, gy + gh);
  if (lit) {
    grad.addColorStop(0, '#cf9e60');
    grad.addColorStop(0.42, '#f0cc86');
    grad.addColorStop(1, '#7c5a37');
  } else {
    const shade = Math.floor(rand() * 20);
    grad.addColorStop(0, `rgb(${54 + shade}, ${72 + shade}, ${92 + shade})`);
    grad.addColorStop(0.5, `rgb(${30 + shade}, ${40 + shade}, ${54 + shade})`);
    grad.addColorStop(1, `rgb(${18 + shade}, ${23 + shade}, ${31 + shade})`);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(gx, gy, gw, gh);

  // Soft curtains / blinds
  if (rand() < curtainChance) {
    const curtainColor = lit ? 'rgba(255,244,218,0.34)' : 'rgba(222,216,204,0.20)';
    ctx.fillStyle = curtainColor;
    if (rand() < 0.55) {
      // Side drapes
      const cw = gw * (0.2 + rand() * 0.14);
      ctx.fillRect(gx, gy, cw, gh);
      ctx.fillRect(gx + gw - cw, gy, cw, gh);
    } else {
      // Upper roller shade
      ctx.fillRect(gx, gy, gw, gh * (0.24 + rand() * 0.28));
    }
  }

  // Diagonal sky glint
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  ctx.beginPath();
  ctx.moveTo(gx, gy + gh * 0.55);
  ctx.lineTo(gx + gw * 0.65, gy);
  ctx.lineTo(gx + gw * 0.86, gy);
  ctx.lineTo(gx, gy + gh * 0.78);
  ctx.closePath();
  ctx.fill();
}

function drawWindow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rand: () => number,
  opts: {
    frame: string;
    lintel: string;
    sill: string;
    panesX?: number;
    panesY?: number;
    warmChance?: number;
    curtainChance?: number;
    arched?: boolean;
    keystone?: boolean;
    shutterColor?: string;
    shutterW?: number;
    lintelH?: number;
  },
): void {
  const lintelH = opts.lintelH ?? 10;

  // Optional flanking shutters
  if (opts.shutterColor) {
    const sw = opts.shutterW ?? 18;
    const drawShutter = (sx: number) => {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(sx + 2, y + 2, sw, h);
      ctx.fillStyle = opts.shutterColor!;
      ctx.fillRect(sx, y, sw, h);
      // Louver slats
      ctx.fillStyle = 'rgba(0,0,0,0.26)';
      for (let sy = y + 6; sy < y + h - 4; sy += 6) {
        ctx.fillRect(sx + 2, sy, sw - 4, 2);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(sx, y, 2, h);
    };
    drawShutter(x - sw - 3);
    drawShutter(x + w + 3);
  }

  ctx.save();
  if (opts.arched) {
    const r = w / 2;
    // Recessed arch shadow
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.arc(x + r, y + r, r + 4, Math.PI, 0);
    ctx.lineTo(x + w + 4, y + h + 3);
    ctx.lineTo(x - 4, y + h + 3);
    ctx.closePath();
    ctx.fill();

    // Molded arch surround / hood
    ctx.fillStyle = opts.lintel;
    ctx.beginPath();
    ctx.arc(x + r, y + r, r + 9, Math.PI, 0);
    ctx.lineTo(x + w + 9, y + r + 8);
    ctx.lineTo(x + w + 2, y + r + 8);
    ctx.arc(x + r, y + r, r + 2, 0, Math.PI, true);
    ctx.lineTo(x - 9, y + r + 8);
    ctx.closePath();
    ctx.fill();

    // Outer frame clipped to arch
    ctx.beginPath();
    ctx.arc(x + r, y + r, r, Math.PI, 0);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fillStyle = opts.frame;
    ctx.fill();

    // Glass clipped inside arch
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + r, y + r, r - 3, Math.PI, 0);
    ctx.lineTo(x + w - 3, y + h - 3);
    ctx.lineTo(x + 3, y + h - 3);
    ctx.closePath();
    ctx.clip();
    drawGlassPane(ctx, x + 3, y + 3, w - 6, h - 6, rand, opts.warmChance ?? 0.36, opts.curtainChance ?? 0.55);

    // Transom & radial fanlight muntins
    ctx.fillStyle = opts.frame;
    ctx.fillRect(x, y + r - 2, w, 4);
    ctx.strokeStyle = opts.frame;
    ctx.lineWidth = 2.5;
    for (let a = 1; a <= 3; a++) {
      const ang = Math.PI + (Math.PI * a) / 4;
      ctx.beginPath();
      ctx.moveTo(x + r, y + r);
      ctx.lineTo(x + r + Math.cos(ang) * r, y + r + Math.sin(ang) * r);
      ctx.stroke();
    }
    const px = opts.panesX ?? 2;
    const py = opts.panesY ?? 2;
    for (let i = 1; i < px; i++) {
      ctx.fillRect(x + 3 + ((w - 6) * i) / px - 1.5, y + r, 3, h - r);
    }
    for (let j = 1; j < py; j++) {
      ctx.fillRect(x + 3, y + r + ((h - r - 3) * j) / py - 1.5, w - 6, 3);
    }
    ctx.restore();

    if (opts.keystone) {
      ctx.fillStyle = '#e7dfd0';
      ctx.beginPath();
      ctx.moveTo(x + r - 9, y - 14);
      ctx.lineTo(x + r + 9, y - 14);
      ctx.lineTo(x + r + 6, y + 4);
      ctx.lineTo(x + r - 6, y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  } else {
    // Stone/concrete recessed shadow around frame
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);

    // Lintel above
    ctx.fillStyle = opts.lintel;
    ctx.fillRect(x - 6, y - lintelH, w + 12, lintelH);
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(x - 6, y - 2, w + 12, 2);

    if (opts.keystone) {
      ctx.fillStyle = 'rgba(255,250,240,0.8)';
      ctx.beginPath();
      ctx.moveTo(x + w / 2 - 9, y - lintelH - 5);
      ctx.lineTo(x + w / 2 + 9, y - lintelH - 5);
      ctx.lineTo(x + w / 2 + 6, y + 1);
      ctx.lineTo(x + w / 2 - 6, y + 1);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.2)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Outer frame
    ctx.fillStyle = opts.frame;
    ctx.fillRect(x, y, w, h);

    // Glass
    const gx = x + 3;
    const gy = y + 3;
    const gw = w - 6;
    const gh = h - 6;
    drawGlassPane(ctx, gx, gy, gw, gh, rand, opts.warmChance ?? 0.34, opts.curtainChance ?? 0.45);

    // Mullions / muntins
    ctx.fillStyle = opts.frame;
    const px = opts.panesX ?? 1;
    const py = opts.panesY ?? 2;
    for (let i = 1; i < px; i++) {
      ctx.fillRect(gx + (gw * i) / px - 1.5, gy, 3, gh);
    }
    for (let j = 1; j < py; j++) {
      ctx.fillRect(gx, gy + (gh * j) / py - 1.5, gw, 3);
    }
  }

  // Sill below
  ctx.fillStyle = opts.sill;
  ctx.fillRect(x - 6, y + h, w + 12, 7);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(x - 5, y + h + 7, w + 10, 3);
  ctx.restore();
}

// 1. Carved chocolate brownstone masonry, recessed tall arched parlor windows, warm curtains
function makeBrownstoneTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(101);

  ctx.fillStyle = '#7e5540';
  ctx.fillRect(0, 0, size, size);

  const rows = 24;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const cols = 4;
    const cw = size / cols;
    const offset = r % 2 === 0 ? 0 : cw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const tone = Math.floor((rand() - 0.5) * 24);
      ctx.fillStyle = `rgb(${128 + tone}, ${86 + Math.floor(tone * 0.7)}, ${66 + Math.floor(tone * 0.56)})`;
      ctx.fillRect(c * cw + offset + 1, y + 1, cw - 2, rh - 2);
      // Slight chisel highlight
      ctx.fillStyle = 'rgba(255,220,195,0.06)';
      ctx.fillRect(c * cw + offset + 2, y + 2, cw - 4, 2);
    }
    ctx.fillStyle = 'rgba(36,20,14,0.28)';
    ctx.fillRect(0, y, size, 1.5);
  }

  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = `rgba(34,20,14,${0.03 + rand() * 0.045})`;
    ctx.fillRect(rand() * size, 0, 5 + rand() * 14, size);
  }

  const floors = 2;
  const colsW = 3;
  const floorH = size / floors;
  const colW = size / colsW;

  for (let f = 0; f < floors; f++) {
    // Carved brownstone cornice belt course
    ctx.fillStyle = '#5a3b2c';
    ctx.fillRect(0, f * floorH, size, 12);
    ctx.fillStyle = '#9a7059';
    ctx.fillRect(0, f * floorH + 2, size, 4);
    // Dentils
    ctx.fillStyle = '#4a3023';
    for (let dx = 4; dx < size; dx += 18) {
      ctx.fillRect(dx, f * floorH + 10, 8, 5);
    }

    for (let c = 0; c < colsW; c++) {
      const ww = 66;
      const wh = 152;
      const wx = c * colW + (colW - ww) / 2;
      const wy = f * floorH + 44;
      drawWindow(ctx, wx, wy, ww, wh, rand, {
        frame: '#231b17',
        lintel: '#5e4031',
        sill: '#573a2c',
        panesX: 2,
        panesY: 2,
        warmChance: 0.44,
        curtainChance: 0.72,
        arched: true,
      });
    }
  }

  return canvas;
}

// 2. Pale creamy Beaux-Arts carved limestone blocks, ornate keystones, dark-mullion windows
function makeLimestoneTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(155);

  ctx.fillStyle = '#ddd4c1';
  ctx.fillRect(0, 0, size, size);

  const rows = 20;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const cols = 4;
    const cw = size / cols;
    const offset = r % 2 === 0 ? 0 : cw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const tone = Math.floor((rand() - 0.5) * 16);
      ctx.fillStyle = `rgb(${224 + tone}, ${214 + tone}, ${196 + tone})`;
      ctx.fillRect(c * cw + offset + 1, y + 1, cw - 2, rh - 2);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(c * cw + offset + 1, y + 1, cw - 2, 2);
    }
    ctx.fillStyle = 'rgba(110,98,82,0.26)';
    ctx.fillRect(0, y, size, 1.5);
  }

  const floors = 2;
  const colsW = 3;
  const floorH = size / floors;
  const colW = size / colsW;

  for (let f = 0; f < floors; f++) {
    // Beaux-Arts stringcourse with dentil molding
    ctx.fillStyle = '#c2b69f';
    ctx.fillRect(0, f * floorH, size, 14);
    ctx.fillStyle = '#ece5d6';
    ctx.fillRect(0, f * floorH + 2, size, 5);
    ctx.fillStyle = '#9c907b';
    for (let dx = 6; dx < size; dx += 16) {
      ctx.fillRect(dx, f * floorH + 12, 8, 5);
    }

    for (let c = 0; c < colsW; c++) {
      const ww = 64;
      const wh = 152;
      const wx = c * colW + (colW - ww) / 2;
      const wy = f * floorH + 46;
      drawWindow(ctx, wx, wy, ww, wh, rand, {
        frame: '#232629',
        lintel: '#cfc3ac',
        sill: '#c4b79f',
        panesX: 2,
        panesY: 2,
        warmChance: 0.34,
        curtainChance: 0.55,
        keystone: true,
        lintelH: 14,
      });
    }
  }

  return canvas;
}

// 3. Warm Brooklyn red brick, bright white wood lintels & white sash frames, dark forest/charcoal shutters
function makeFederalBrickTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(202);

  ctx.fillStyle = '#bdb19f';
  ctx.fillRect(0, 0, size, size);

  const brickH = 12;
  const brickW = 30;
  for (let y = 0; y < size; y += brickH) {
    const off = (Math.floor(y / brickH) % 2) * (brickW / 2);
    for (let x = -brickW; x < size + brickW; x += brickW) {
      const v = Math.floor((rand() - 0.5) * 34);
      ctx.fillStyle = `rgb(${158 + v}, ${72 + Math.floor(v * 0.5)}, ${52 + Math.floor(v * 0.42)})`;
      ctx.fillRect(x + off + 1, y + 1, brickW - 2, brickH - 2);
    }
  }

  const floors = 2;
  const colsW = 3;
  const floorH = size / floors;
  const colW = size / colsW;
  const shutterColors = ['#1f3328', '#222629', '#1e2c34'];

  for (let f = 0; f < floors; f++) {
    ctx.fillStyle = '#e7dfd0';
    ctx.fillRect(0, f * floorH, size, 8);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, f * floorH + 8, size, 3);

    for (let c = 0; c < colsW; c++) {
      const ww = 58;
      const wh = 140;
      const wx = c * colW + (colW - ww) / 2;
      const wy = f * floorH + 48;
      drawWindow(ctx, wx, wy, ww, wh, rand, {
        frame: '#f2ece1',
        lintel: '#ede6d8',
        sill: '#e3dbcb',
        panesX: 3,
        panesY: 4,
        warmChance: 0.36,
        curtainChance: 0.55,
        shutterColor: shutterColors[(f + c) % shutterColors.length],
        shutterW: 17,
        lintelH: 12,
      });
    }
  }

  return canvas;
}

// 4. Painted horizontal wood-siding clapboard in warm light tint so vertex colors vary cream/sage/slate-blue
function makeClapboardTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(277);

  ctx.fillStyle = '#ece8df';
  ctx.fillRect(0, 0, size, size);

  // Horizontal overlapping wood clapboard courses
  const boardH = 16;
  for (let y = 0; y < size; y += boardH) {
    const tone = Math.floor((rand() - 0.5) * 10);
    ctx.fillStyle = `rgb(${238 + tone}, ${234 + tone}, ${226 + tone})`;
    ctx.fillRect(0, y, size, boardH - 2);
    // Subtle woodgrain streaks
    ctx.fillStyle = 'rgba(130,120,104,0.06)';
    for (let g = 0; g < 3; g++) {
      ctx.fillRect(rand() * size * 0.4, y + 3 + rand() * 8, 90 + rand() * 140, 1.5);
    }
    // Cast lip shadow under each clapboard
    ctx.fillStyle = 'rgba(60,54,44,0.22)';
    ctx.fillRect(0, y + boardH - 2, size, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, y, size, 2);
  }

  // Vertical corner trim boards
  ctx.fillStyle = '#f5f2ec';
  ctx.fillRect(0, 0, 10, size);
  ctx.fillRect(size - 10, 0, 10, size);

  const floors = 2;
  const colsW = 3;
  const floorH = size / floors;
  const colW = size / colsW;
  for (let f = 0; f < floors; f++) {
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, f * floorH, size, 9);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, f * floorH + 9, size, 2);

    for (let c = 0; c < colsW; c++) {
      const ww = 58;
      const wh = 128;
      const wx = c * colW + (colW - ww) / 2;
      const wy = f * floorH + 54;
      // Wide white cottage trim box
      ctx.fillStyle = '#f7f4ee';
      ctx.fillRect(wx - 7, wy - 7, ww + 14, wh + 14);
      drawWindow(ctx, wx, wy, ww, wh, rand, {
        frame: '#f7f4ee',
        lintel: '#fdfbf7',
        sill: '#ebe6dc',
        panesX: 2,
        panesY: 3,
        warmChance: 0.42,
        curtainChance: 0.65,
        shutterColor: '#4c5e63',
        shutterW: 15,
      });
    }
  }

  return canvas;
}

// 5. Warm buff/ochre pre-war apartment brick with stone belt courses & wrought-iron fire escapes
function makePrewarAptTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(311);

  ctx.fillStyle = '#9c8f78';
  ctx.fillRect(0, 0, size, size);

  const brickH = 11;
  const brickW = 28;
  for (let y = 0; y < size; y += brickH) {
    const off = (Math.floor(y / brickH) % 2) * (brickW / 2);
    for (let x = -brickW; x < size + brickW; x += brickW) {
      const v = Math.floor((rand() - 0.5) * 26);
      ctx.fillStyle = `rgb(${182 + v}, ${148 + Math.floor(v * 0.8)}, ${104 + Math.floor(v * 0.65)})`;
      ctx.fillRect(x + off + 1, y + 1, brickW - 2, brickH - 2);
    }
  }

  const floors = 2;
  const colsW = 3;
  const floorH = size / floors;
  const colW = size / colsW;

  for (let f = 0; f < floors; f++) {
    // Limestone belt course
    ctx.fillStyle = '#d4cab6';
    ctx.fillRect(0, f * floorH, size, 12);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, f * floorH + 12, size, 3);

    for (let c = 0; c < colsW; c++) {
      const ww = 62;
      const wh = 138;
      const wx = c * colW + (colW - ww) / 2;
      const wy = f * floorH + 46;
      drawWindow(ctx, wx, wy, ww, wh, rand, {
        frame: '#2a2824',
        lintel: '#d2c7b1',
        sill: '#c4b89f',
        panesX: 2,
        panesY: 2,
        warmChance: 0.35,
      });
    }
  }

  // Subtle dark wrought-iron fire escape spanning center bay
  const feX = colW - 8;
  const feW = colW + 16;
  ctx.fillStyle = 'rgba(20,22,24,0.88)';
  ctx.strokeStyle = '#1c1e20';
  for (let f = 0; f < floors; f++) {
    const landingY = f * floorH + 188;
    // Grate deck
    ctx.fillRect(feX, landingY, feW, 6);
    // Railing posts & top rail
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(feX, landingY - 38);
    ctx.lineTo(feX + feW, landingY - 38);
    ctx.stroke();
    ctx.lineWidth = 2;
    for (let px = feX; px <= feX + feW; px += 14) {
      ctx.beginPath();
      ctx.moveTo(px, landingY);
      ctx.lineTo(px, landingY - 38);
      ctx.stroke();
    }
    // Support brackets
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(feX + 12, landingY + 6);
    ctx.lineTo(feX + 4, landingY + 28);
    ctx.moveTo(feX + feW - 12, landingY + 6);
    ctx.lineTo(feX + feW - 4, landingY + 28);
    ctx.stroke();
  }
  // Diagonal stair stringer linking floors
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(feX + 24, 188);
  ctx.lineTo(feX + feW - 24, floorH + 188);
  ctx.moveTo(feX + 40, 188);
  ctx.lineTo(feX + feW - 8, floorH + 188);
  ctx.stroke();
  // Treads
  ctx.lineWidth = 2;
  for (let s = 1; s < 10; s++) {
    const k = s / 10;
    const sx = feX + 24 + k * (feW - 48);
    const sy = 188 + k * floorH;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 16, sy);
    ctx.stroke();
  }

  return canvas;
}

// 6. Williamsburg weathered ochre/rust warehouse brick with wide steel-mullion factory loft windows
function makeIndustrialTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(303);

  ctx.fillStyle = '#75685d';
  ctx.fillRect(0, 0, size, size);

  const brickH = 14;
  const brickW = 36;
  for (let y = 0; y < size; y += brickH) {
    const off = (Math.floor(y / brickH) % 2) * (brickW / 2);
    for (let x = -brickW; x < size + brickW; x += brickW) {
      const v = Math.floor((rand() - 0.5) * 32);
      ctx.fillStyle = `rgb(${152 + v}, ${106 + Math.floor(v * 0.65)}, ${78 + Math.floor(v * 0.5)})`;
      ctx.fillRect(x + off + 1, y + 1, brickW - 2, brickH - 2);
    }
  }

  // Subtle soot/weather streaks
  for (let i = 0; i < 36; i++) {
    ctx.fillStyle = `rgba(34,26,22,${0.04 + rand() * 0.06})`;
    ctx.fillRect(rand() * size, 0, 6 + rand() * 18, size);
  }

  const floors = 2;
  const colsW = 2;
  const floorH = size / floors;
  const colW = size / colsW;
  for (let f = 0; f < floors; f++) {
    ctx.fillStyle = '#9e968a';
    ctx.fillRect(0, f * floorH, size, 14);
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(0, f * floorH + 14, size, 4);

    for (let c = 0; c < colsW; c++) {
      const wx = c * colW + 22;
      const wy = f * floorH + 38;
      drawWindow(ctx, wx, wy, colW - 44, 178, rand, {
        frame: '#1d1f21',
        lintel: '#4b4540',
        sill: '#9e9589',
        panesX: 5,
        panesY: 3,
        warmChance: 0.44,
        curtainChance: 0.25,
      });
    }
  }

  return canvas;
}

// 7. Pale carved granite/sandstone institutional facade with tall Gothic/Romanesque arched windows
function makeCivicTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(389);

  ctx.fillStyle = '#cdc5b6';
  ctx.fillRect(0, 0, size, size);

  const rows = 16;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const cols = 4;
    const cw = size / cols;
    const offset = r % 2 === 0 ? 0 : cw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const tone = Math.floor((rand() - 0.5) * 18);
      ctx.fillStyle = `rgb(${206 + tone}, ${198 + tone}, ${184 + tone})`;
      ctx.fillRect(c * cw + offset + 1, y + 1, cw - 2, rh - 2);
    }
    ctx.fillStyle = 'rgba(72,66,58,0.28)';
    ctx.fillRect(0, y, size, 2);
  }

  // Tall Gothic/Romanesque pilasters between bays
  const colsW = 3;
  const colW = size / colsW;
  for (let c = 0; c <= colsW; c++) {
    const px = c * colW - 14;
    ctx.fillStyle = '#bdb4a4';
    ctx.fillRect(px, 0, 28, size);
    ctx.fillStyle = '#dfd9cc';
    ctx.fillRect(px + 4, 0, 8, size);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(px + 25, 0, 3, size);
  }

  // Carved horizontal stone bands
  ctx.fillStyle = '#a89f90';
  ctx.fillRect(0, 0, size, 16);
  ctx.fillRect(0, size - 18, size, 18);

  // Tall cathedral/civic arched windows spanning the full tile
  for (let c = 0; c < colsW; c++) {
    const ww = 78;
    const wh = 340;
    const wx = c * colW + (colW - ww) / 2;
    const wy = 92;
    drawWindow(ctx, wx, wy, ww, wh, rand, {
      frame: '#292622',
      lintel: '#a89d8b',
      sill: '#b5aa98',
      panesX: 2,
      panesY: 4,
      warmChance: 0.4,
      curtainChance: 0.15,
      arched: true,
      keystone: true,
    });
  }

  return canvas;
}

// 8. Charcoal/limestone piers, floor-to-ceiling tinted reflective curtain-wall glass, glass balcony railings
function makeModernTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(404);

  ctx.fillStyle = '#3b4046';
  ctx.fillRect(0, 0, size, size);

  const floors = 2;
  const colsW = 3;
  const floorH = size / floors;
  const colW = size / colsW;

  for (let f = 0; f < floors; f++) {
    const slabY = f * floorH;
    // Limestone/concrete slab edge
    ctx.fillStyle = '#d3cdc2';
    ctx.fillRect(0, slabY, size, 18);
    ctx.fillStyle = '#52575e';
    ctx.fillRect(0, slabY + 18, size, 6);

    for (let c = 0; c < colsW; c++) {
      // Limestone/charcoal structural pier
      ctx.fillStyle = c % 2 === 0 ? '#c8c2b7' : '#4a4f57';
      ctx.fillRect(c * colW, slabY + 18, 10, floorH - 18);

      const wx = c * colW + 10;
      const wy = slabY + 24;
      const ww = colW - 14;
      const wh = floorH - 30;

      const lit = rand() < 0.28;
      const grad = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
      if (lit) {
        grad.addColorStop(0, '#9fb0bd');
        grad.addColorStop(0.55, '#e2c28e');
        grad.addColorStop(1, '#4c5b66');
      } else {
        grad.addColorStop(0, '#6e8a9e');
        grad.addColorStop(0.45, '#3b4e5e');
        grad.addColorStop(1, '#202b35');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // Specular reflection slash
      ctx.fillStyle = 'rgba(210,235,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(wx, wy + wh * 0.65);
      ctx.lineTo(wx + ww * 0.6, wy);
      ctx.lineTo(wx + ww * 0.85, wy);
      ctx.lineTo(wx, wy + wh * 0.9);
      ctx.closePath();
      ctx.fill();

      // Anodized mullions
      ctx.fillStyle = '#202327';
      ctx.fillRect(wx, wy, ww, 4);
      ctx.fillRect(wx, wy + wh - 4, ww, 4);
      ctx.fillRect(wx, wy, 4, wh);
      ctx.fillRect(wx + ww - 4, wy, 4, wh);
      ctx.fillRect(wx + ww / 2 - 2, wy, 4, wh);

      // Glass balcony railing
      ctx.fillStyle = 'rgba(224,238,248,0.18)';
      ctx.fillRect(wx, wy + wh * 0.68, ww, wh * 0.3);
      ctx.fillStyle = '#a4abb3';
      ctx.fillRect(wx, wy + wh * 0.68, ww, 3.5);
    }
  }

  return canvas;
}

// Specialized 1: Ground-floor Brooklyn retail/cafe storefront
function makeStorefrontTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(512);

  // Dark painted wood/iron base surround
  ctx.fillStyle = '#2e2a26';
  ctx.fillRect(0, 0, size, size);

  // Upper cornice & signage fascia band
  ctx.fillStyle = '#1f1b18';
  ctx.fillRect(0, 0, size, 128);
  ctx.fillStyle = '#473e35';
  ctx.fillRect(0, 0, size, 22);
  ctx.fillStyle = '#c9a66b';
  ctx.fillRect(0, 22, size, 4);

  // Two distinct storefront bays across 512px
  const bays = [
    { x: 18, w: 230, signColor: '#1f362c', accent: '#f3e3bd', label: 'BAKERY' },
    { x: 266, w: 228, signColor: '#362224', accent: '#f5e6cc', label: 'ESPRESSO' },
  ];

  for (const bay of bays) {
    // Signboard
    ctx.fillStyle = bay.signColor;
    ctx.fillRect(bay.x, 42, bay.w, 64);
    ctx.strokeStyle = '#c9a66b';
    ctx.lineWidth = 3;
    ctx.strokeRect(bay.x + 3, 45, bay.w - 6, 58);

    ctx.fillStyle = bay.accent;
    ctx.font = 'bold 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bay.label, bay.x + bay.w / 2, 75);

    // Recessed door on right side of bay
    const doorW = 68;
    const doorX = bay.x + bay.w - doorW - 6;
    const winW = bay.w - doorW - 18;
    const topY = 148;
    const winH = 278;

    // Plate glass warm amber interior glow
    const grad = ctx.createLinearGradient(bay.x + 6, topY, bay.x + 6, topY + winH);
    grad.addColorStop(0, '#ffd994');
    grad.addColorStop(0.45, '#e8a856');
    grad.addColorStop(1, '#5e3b1f');
    ctx.fillStyle = grad;
    ctx.fillRect(bay.x + 6, topY, winW, winH);

    // Pendant lamps silhouette inside shop window
    ctx.fillStyle = 'rgba(255,248,220,0.85)';
    for (let l = 0; l < 2; l++) {
      const lx = bay.x + 6 + winW * (0.3 + l * 0.42);
      ctx.fillStyle = 'rgba(40,24,12,0.5)';
      ctx.fillRect(lx - 1, topY, 2, 54);
      ctx.fillStyle = 'rgba(255,246,214,0.92)';
      ctx.beginPath();
      ctx.arc(lx, topY + 62, 11, 0, Math.PI * 2);
      ctx.fill();
    }

    // Display counter silhouette
    ctx.fillStyle = 'rgba(42,26,14,0.52)';
    ctx.fillRect(bay.x + 6, topY + winH - 76, winW, 76);

    // Diagonal glass reflection
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.moveTo(bay.x + 6, topY + winH * 0.52);
    ctx.lineTo(bay.x + 6 + winW * 0.72, topY);
    ctx.lineTo(bay.x + 6 + winW * 0.94, topY);
    ctx.lineTo(bay.x + 6, topY + winH * 0.76);
    ctx.closePath();
    ctx.fill();

    // Window framing mullions
    ctx.strokeStyle = '#241f1b';
    ctx.lineWidth = 6;
    ctx.strokeRect(bay.x + 6, topY, winW, winH);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(bay.x + 6, topY + 56);
    ctx.lineTo(bay.x + 6 + winW, topY + 56);
    ctx.stroke();

    // Recessed wooden/glass doorway
    ctx.fillStyle = '#181411';
    ctx.fillRect(doorX - 4, topY - 4, doorW + 8, 360);
    ctx.fillStyle = '#3b281c';
    ctx.fillRect(doorX, topY, doorW, 356);
    const dGrad = ctx.createLinearGradient(doorX + 10, topY + 18, doorX + 10, topY + 230);
    dGrad.addColorStop(0, '#f4cf86');
    dGrad.addColorStop(1, '#6f4826');
    ctx.fillStyle = dGrad;
    ctx.fillRect(doorX + 10, topY + 18, doorW - 20, 212);
    // Brass push handle
    ctx.fillStyle = '#d4af63';
    ctx.fillRect(doorX + 10, topY + 244, 6, 38);

    // Painted bulkhead kickplate under display window
    ctx.fillStyle = '#26211d';
    ctx.fillRect(bay.x + 4, topY + winH + 2, winW + 4, 84);
    ctx.strokeStyle = '#3f3831';
    ctx.lineWidth = 3;
    ctx.strokeRect(bay.x + 14, topY + winH + 14, winW - 16, 60);
  }

  // Subtle street grime along bottom curb edge
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = `rgba(18,16,14,${0.08 + rand() * 0.14})`;
    ctx.fillRect(rand() * size, size - 22 - rand() * 14, 6 + rand() * 20, 36);
  }

  return canvas;
}

// Specialized 2: Rusticated stone raised basement with wrought-iron railings & arched brownstone door
function makeStoopBaseTexture(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(616);

  // Dark rusticated brownstone basement courses
  ctx.fillStyle = '#5c4539';
  ctx.fillRect(0, 0, size, size);

  const rows = 10;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const cols = 4;
    const cw = size / cols;
    const off = r % 2 === 0 ? 0 : cw / 2;
    for (let c = -1; c <= cols; c++) {
      const tone = Math.floor((rand() - 0.5) * 20);
      ctx.fillStyle = `rgb(${102 + tone}, ${77 + Math.floor(tone * 0.72)}, ${64 + Math.floor(tone * 0.6)})`;
      ctx.fillRect(c * cw + off + 3, y + 3, cw - 6, rh - 6);
      // Chiseled bevel highlight
      ctx.fillStyle = 'rgba(255,220,190,0.08)';
      ctx.fillRect(c * cw + off + 3, y + 3, cw - 6, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(c * cw + off + 3, y + rh - 6, cw - 6, 3);
    }
  }

  // Water table cap ledge
  ctx.fillStyle = '#8b6e5d';
  ctx.fillRect(0, 0, size, 18);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 18, size, 5);

  // Arched mahogany brownstone entrance door on left-center
  const doorX = 68;
  const doorY = 128;
  const doorW = 112;
  const doorH = 384;
  ctx.fillStyle = '#473329';
  ctx.beginPath();
  ctx.arc(doorX + doorW / 2, doorY + doorW / 2, doorW / 2 + 12, Math.PI, 0);
  ctx.lineTo(doorX + doorW + 12, size);
  ctx.lineTo(doorX - 12, size);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#331d13';
  ctx.beginPath();
  ctx.arc(doorX + doorW / 2, doorY + doorW / 2, doorW / 2, Math.PI, 0);
  ctx.lineTo(doorX + doorW, size);
  ctx.lineTo(doorX, size);
  ctx.closePath();
  ctx.fill();

  // Warm fanlight transom
  ctx.fillStyle = '#e7bf79';
  ctx.beginPath();
  ctx.arc(doorX + doorW / 2, doorY + doorW / 2, doorW / 2 - 6, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#29170f';
  ctx.fillRect(doorX, doorY + doorW / 2 - 4, doorW, 8);
  // Double mahogany panels
  ctx.strokeStyle = '#533020';
  ctx.lineWidth = 4;
  ctx.strokeRect(doorX + 12, doorY + doorW / 2 + 18, 38, 128);
  ctx.strokeRect(doorX + 62, doorY + doorW / 2 + 18, 38, 128);
  ctx.strokeRect(doorX + 12, doorY + doorW / 2 + 166, 38, 118);
  ctx.strokeRect(doorX + 62, doorY + doorW / 2 + 166, 38, 118);

  // Two barred garden-level windows on right
  for (const wx of [256, 380]) {
    drawWindow(ctx, wx, 210, 82, 166, rand, {
      frame: '#211c18',
      lintel: '#4f3a30',
      sill: '#46332a',
      panesX: 2,
      panesY: 2,
      warmChance: 0.4,
    });
    // Security bars
    ctx.fillStyle = '#18191a';
    for (let bx = wx + 12; bx < wx + 76; bx += 16) {
      ctx.fillRect(bx, 210, 3, 166);
    }
  }

  // Wrought-iron sidewalk areaway railing across lower foreground
  ctx.fillStyle = '#141517';
  ctx.fillRect(0, 396, size, 6);
  ctx.fillRect(0, 496, size, 16);
  for (let rx = 8; rx < size; rx += 18) {
    ctx.fillRect(rx, 392, 4, 110);
    // Finial spear tip
    ctx.beginPath();
    ctx.moveTo(rx - 2, 394);
    ctx.lineTo(rx + 2, 382);
    ctx.lineTo(rx + 6, 394);
    ctx.closePath();
    ctx.fill();
  }

  return canvas;
}

// Specialized 3: Dark textured slate shingles for gabled, mansard, and spire roofs
function makeSlateRoofTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(707);

  ctx.fillStyle = '#2d3138';
  ctx.fillRect(0, 0, size, size);

  const rowH = 16;
  const colW = 24;
  for (let r = 0; r < size / rowH; r++) {
    const y = r * rowH;
    const off = (r % 2) * (colW / 2);
    for (let x = -colW; x < size + colW; x += colW) {
      const shade = Math.floor((rand() - 0.5) * 20);
      const blueBias = Math.floor(rand() * 10);
      ctx.fillStyle = `rgb(${54 + shade}, ${59 + shade}, ${68 + shade + blueBias})`;
      ctx.fillRect(x + off + 1, y + 1, colW - 2, rowH - 2);
      // Slight bottom shadow lip
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.fillRect(x + off, y + rowH - 2, colW, 2);
      // Subtle top mineral sheen
      ctx.fillStyle = 'rgba(200,215,230,0.06)';
      ctx.fillRect(x + off + 1, y + 1, colW - 2, 2);
    }
  }

  return canvas;
}

// Tar-and-gravel flat roof
function makeRoofTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(505);

  ctx.fillStyle = '#47433e';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1800; i++) {
    const shade = 52 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${shade}, ${shade - 3}, ${shade - 6})`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  ctx.strokeStyle = 'rgba(22,20,18,0.45)';
  ctx.lineWidth = 2;
  for (let y = 0; y < size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  return canvas;
}

// Specialized 4: Plain rusticated stone masonry for hillside foundation skirts (no doors, windows, or railings)
function makeFoundationTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const rand = seededRand(818);

  // Mortar bed
  ctx.fillStyle = '#4e4842';
  ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    const cols = 4;
    const cw = size / cols;
    const off = r % 2 === 0 ? 0 : cw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const tone = Math.floor((rand() - 0.5) * 18);
      ctx.fillStyle = `rgb(${112 + tone}, ${105 + tone}, ${98 + tone})`;
      ctx.fillRect(c * cw + off + 2, y + 2, cw - 4, rh - 4);
      // Subtle top chisel highlight & bottom shadow
      ctx.fillStyle = 'rgba(255,250,242,0.08)';
      ctx.fillRect(c * cw + off + 2, y + 2, cw - 4, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(c * cw + off + 2, y + rh - 5, cw - 4, 3);
    }
  }

  // Subtle vertical weathering streaks
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = `rgba(26,22,18,${0.04 + rand() * 0.05})`;
    ctx.fillRect(rand() * size, 0, 4 + rand() * 12, size);
  }

  return canvas;
}

export interface FacadeMaterialSet {
  atlasSolid: THREE.MeshLambertMaterial;
  atlasCutaway: THREE.MeshLambertMaterial;
  cutawayUniforms: CutawayUniforms;
  dispose: () => void;
}

function attachFacadeAtlasShader(
  mat: THREE.MeshLambertMaterial,
  facadeArrayTex: THREE.DataArrayTexture,
  withCutaway: boolean,
  uniforms: CutawayUniforms,
): THREE.MeshLambertMaterial {
  mat.customProgramCacheKey = () =>
    withCutaway ? 'brooklyn-atlas-cutaway-v2' : 'brooklyn-atlas-solid-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFacadeArray = { value: facadeArrayTex };
    if (withCutaway) {
      shader.uniforms.uPlayerPos = uniforms.uPlayerPos;
      shader.uniforms.uCamPos = uniforms.uCamPos;
      shader.uniforms.uCutawayOn = uniforms.uCutawayOn;
    }

    const vertPars = withCutaway
      ? `attribute float aTexLayer;\nvarying vec2 vFacadeUv;\nvarying float vTexLayer;\n${CUTAWAY_VERT_PARS}`
      : `attribute float aTexLayer;\nvarying vec2 vFacadeUv;\nvarying float vTexLayer;`;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${vertPars}`)
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>\nvFacadeUv = uv;\nvTexLayer = aTexLayer;`,
      );

    if (withCutaway) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\n${CUTAWAY_VERT_BODY}`,
      );
    }

    const fragPars = withCutaway
      ? `uniform mediump sampler2DArray uFacadeArray;\nvarying vec2 vFacadeUv;\nvarying float vTexLayer;\n${CUTAWAY_FRAG_PARS}`
      : `uniform mediump sampler2DArray uFacadeArray;\nvarying vec2 vFacadeUv;\nvarying float vTexLayer;`;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragPars}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>\ndiffuseColor *= texture(uFacadeArray, vec3(vFacadeUv, floor(vTexLayer + 0.5)));`,
      );

    if (withCutaway) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\n${CUTAWAY_FRAG_BODY}`,
      );
    }
  };

  return mat;
}

export function createFacadeMaterials(): FacadeMaterialSet {
  const layerCanvases: Array<{ layerIdx: number; canvas: HTMLCanvasElement }> = [
    { layerIdx: FACADE_LAYER_INDEX.brownstone, canvas: makeBrownstoneTexture() },
    { layerIdx: FACADE_LAYER_INDEX.limestone, canvas: makeLimestoneTexture() },
    { layerIdx: FACADE_LAYER_INDEX.federal_brick, canvas: makeFederalBrickTexture() },
    { layerIdx: FACADE_LAYER_INDEX.clapboard, canvas: makeClapboardTexture() },
    { layerIdx: FACADE_LAYER_INDEX.prewar_apt, canvas: makePrewarAptTexture() },
    { layerIdx: FACADE_LAYER_INDEX.industrial, canvas: makeIndustrialTexture() },
    { layerIdx: FACADE_LAYER_INDEX.civic, canvas: makeCivicTexture() },
    { layerIdx: FACADE_LAYER_INDEX.modern, canvas: makeModernTexture() },
    { layerIdx: FACADE_LAYER_INDEX.storefront, canvas: makeStorefrontTexture() },
    { layerIdx: FACADE_LAYER_INDEX.stoopBase, canvas: makeStoopBaseTexture() },
    { layerIdx: FACADE_LAYER_INDEX.roof, canvas: tileCanvasTo512(makeRoofTexture()) },
    { layerIdx: FACADE_LAYER_INDEX.slateRoof, canvas: tileCanvasTo512(makeSlateRoofTexture()) },
    { layerIdx: FACADE_LAYER_INDEX.foundation, canvas: tileCanvasTo512(makeFoundationTexture()) },
  ];

  const rowBytes = ATLAS_SIZE * 4;
  const sliceBytes = ATLAS_SIZE * rowBytes;
  const data = new Uint8Array(sliceBytes * ATLAS_LAYERS);

  // Flip each 512x512 canvas vertically on copy because DataArrayTexture has flipY = false
  for (let i = 0; i < layerCanvases.length; i++) {
    const { layerIdx, canvas } = layerCanvases[i];
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const src = ctx.getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE).data;
    const layerOffset = layerIdx * sliceBytes;
    for (let srcY = 0; srcY < ATLAS_SIZE; srcY++) {
      const dstY = ATLAS_SIZE - 1 - srcY;
      const srcStart = srcY * rowBytes;
      const dstStart = layerOffset + dstY * rowBytes;
      data.set(src.subarray(srcStart, srcStart + rowBytes), dstStart);
    }
  }

  // Layer 12 (solid): pure white RGBA (255,255,255,255) for vertex-colored trims & rooftop props
  const solidStart = FACADE_LAYER_INDEX.solid * sliceBytes;
  data.fill(255, solidStart, solidStart + sliceBytes);

  const facadeArrayTex = new THREE.DataArrayTexture(data, ATLAS_SIZE, ATLAS_SIZE, ATLAS_LAYERS);
  facadeArrayTex.colorSpace = THREE.SRGBColorSpace;
  facadeArrayTex.wrapS = THREE.RepeatWrapping;
  facadeArrayTex.wrapT = THREE.RepeatWrapping;
  facadeArrayTex.magFilter = THREE.LinearFilter;
  facadeArrayTex.minFilter = THREE.LinearMipmapLinearFilter;
  facadeArrayTex.generateMipmaps = true;
  facadeArrayTex.anisotropy = 4;
  facadeArrayTex.needsUpdate = true;

  const atlasSolid = attachFacadeAtlasShader(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
    }),
    facadeArrayTex,
    false,
    cutawayUniforms,
  );

  const atlasCutaway = attachFacadeAtlasShader(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
    }),
    facadeArrayTex,
    true,
    cutawayUniforms,
  );

  return {
    atlasSolid,
    atlasCutaway,
    cutawayUniforms,
    dispose: () => {
      facadeArrayTex.dispose();
      atlasSolid.dispose();
      atlasCutaway.dispose();
    },
  };
}
