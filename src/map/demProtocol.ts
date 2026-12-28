import maplibregl from 'maplibre-gl';

interface TileBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Exact power-of-two quadtree tile coverage matching scripts/bake-dem.py:
 * 64 tiles at z=14, 16 at z=13, 4 at z=12 (84 tiles total under /assets/dem/).
 */
const BAKED_DEM_BOUNDS: Readonly<Record<number, TileBounds>> = {
  12: { minX: 1205, maxX: 1206, minY: 1539, maxY: 1540 },
  13: { minX: 2410, maxX: 2413, minY: 3078, maxY: 3081 },
  14: { minX: 4820, maxX: 4827, minY: 6156, maxY: 6163 },
};

// Precomputed valid 256x256 solid RGB(128, 0, 0) PNG (= exact 0.0m Terrarium elevation)
const FLAT_ZERO_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAIAAADTED8xAAAB+0lEQVR42u3TQQ0AAAjEMED5SeeNBloJS9Yp+GskwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAABgADAAGAAOAAcAAYAAwABgADAAGAAOAAcAAYAAwABgADAAGAAOAAcAAYAAwABgADAAGAAOAAcAAYAAwABgADAAGAAOAAcAAYAAwABgADAAGAAOAAcAAYAAwABgADAAGwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAAMAAYAA4ABwABgADAAGAADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABgADgAHAAGAAMAAYAAwABoBrAcQ8AoDeAlclAAAAAElFTkSuQmCC';

const FLAT_ZERO_PNG_BYTES: Uint8Array = (() => {
  const binary = atob(FLAT_ZERO_PNG_B64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
})();

function emptyZeroTile(): { data: ArrayBuffer } {
  return { data: FLAT_ZERO_PNG_BYTES.slice().buffer };
}

function isInsideBakedBounds(z: number, x: number, y: number): boolean {
  const b = BAKED_DEM_BOUNDS[z];
  if (!b) return false;
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}

let registered = false;

export function registerBrooklynDemProtocol(): void {
  if (registered) return;
  registered = true;

  maplibregl.addProtocol('brooklyn-dem', async (params, abortController) => {
    const match = /^brooklyn-dem:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!match) {
      return emptyZeroTile();
    }
    const z = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);

    if (!isInsideBakedBounds(z, x, y)) {
      return emptyZeroTile();
    }

    const res = await fetch(`/assets/dem/${z}/${x}/${y}.png`, {
      signal: abortController.signal,
    });
    if (!res.ok) {
      return emptyZeroTile();
    }
    // Guard against Cloudflare Workers SPA fallback returning index.html with 200 OK
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return emptyZeroTile();
    }
    return { data: await res.arrayBuffer() };
  });
}
