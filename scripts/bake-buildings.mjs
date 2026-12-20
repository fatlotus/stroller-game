#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/assets');

const DOITT_ENDPOINT = 'https://data.cityofnewyork.us/resource/5zhs-2jue.geojson';
const PLUTO_ENDPOINT = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';

const NEIGHBORHOOD_BOXES = [
  {
    name: 'Brooklyn Heights',
    outFile: 'buildings_bh.json',
    boxes: [
      [-73.998, 40.689, -73.992, 40.696],
      [-73.992, 40.689, -73.987, 40.696],
      [-73.998, 40.696, -73.992, 40.704],
      [-73.992, 40.696, -73.987, 40.704],
    ],
  },
  {
    name: 'Park Slope',
    outFile: 'buildings_ps.json',
    boxes: [
      [-73.987, 40.667, -73.979, 40.673],
      [-73.979, 40.667, -73.971, 40.673],
      [-73.987, 40.673, -73.979, 40.679],
      [-73.979, 40.673, -73.971, 40.679],
      [-73.971, 40.670, -73.966, 40.676],
    ],
  },
  {
    name: 'Williamsburg',
    outFile: 'buildings_wb.json',
    boxes: [
      [-73.968, 40.713, -73.960, 40.719],
      [-73.960, 40.713, -73.951, 40.719],
      [-73.964, 40.719, -73.955, 40.724],
      [-73.961, 40.706, -73.954, 40.713],
    ],
  },
];

function round6(n) {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function normalizeBbl(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim().split('.')[0];
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function parseYear(raw) {
  const y = parseInt(String(raw ?? ''), 10);
  return Number.isFinite(y) && y > 1700 ? y : 0;
}

function classifyBuilding({ bin, rawHeightFeet, rawYear, lat, pluto }) {
  const height =
    Number.isFinite(rawHeightFeet) && rawHeightFeet > 0
      ? Math.max(4, Math.min(180, +(rawHeightFeet * 0.3048).toFixed(2)))
      : 12;

  const plutoYear = parseYear(pluto?.yearbuilt);
  const doittYear = parseYear(rawYear);
  const year = plutoYear > 0 ? plutoYear : doittYear;

  const numFloorsRaw = Number(pluto?.numfloors);
  const floors = Math.max(
    1,
    Math.min(60, Math.round(Number.isFinite(numFloorsRaw) && numFloorsRaw > 0 ? numFloorsRaw : height / 3.4)),
  );

  const bldgclass = String(pluto?.bldgclass ?? '').trim().toUpperCase();
  const comarea = Number(pluto?.comarea);
  const storefront =
    (Number.isFinite(comarea) && comarea > 0) || /^(K|S|O|RM|C7|RC)/.test(bldgclass);

  const hash = hashString(String(bin ?? ''));
  const bucket = hash % 100;

  let style;
  if (/^(M|W|P|Q)/.test(bldgclass)) {
    style = 'civic';
  } else if (year >= 1998 || height >= 32) {
    style = 'modern';
  } else if (
    /^(E|F)/.test(bldgclass) ||
    (lat >= 40.706 && year <= 1965 && height >= 12 && !/^(A|B)/.test(bldgclass))
  ) {
    style = 'industrial';
  } else if (/^(A1|A2|A3|A9)/.test(bldgclass) || (floors <= 2.5 && height < 10.5)) {
    style = 'clapboard';
  } else if (/^(C1|C2|C3|C4|C7|D)/.test(bldgclass) && floors >= 4) {
    style = 'prewar_apt';
  } else if (/^(A4|C6)/.test(bldgclass)) {
    style = bucket < 55 ? 'brownstone' : bucket < 80 ? 'limestone' : 'federal_brick';
  } else if (/^(B1|B2|B3|B9|A5|C0|S)/.test(bldgclass)) {
    style =
      bucket < 45
        ? 'federal_brick'
        : bucket < 75
          ? 'brownstone'
          : bucket < 90
            ? 'limestone'
            : 'clapboard';
  } else {
    // Fallback (no PLUTO match or uncommon class): realistic varied mix
    if (year >= 1998 || height >= 32) {
      style = 'modern';
    } else if (height >= 16 && floors >= 5) {
      style = bucket < 65 ? 'prewar_apt' : bucket < 85 ? 'industrial' : 'modern';
    } else if (lat >= 40.706) {
      // Williamsburg mix
      style =
        bucket < 30
          ? 'federal_brick'
          : bucket < 55
            ? 'industrial'
            : bucket < 75
              ? 'prewar_apt'
              : bucket < 88
                ? 'clapboard'
                : 'brownstone';
    } else if (year > 0 && year <= 1905) {
      style =
        bucket < 50
          ? 'brownstone'
          : bucket < 74
            ? 'limestone'
            : bucket < 92
              ? 'federal_brick'
              : 'clapboard';
    } else {
      style =
        bucket < 38
          ? 'brownstone'
          : bucket < 66
            ? 'federal_brick'
            : bucket < 82
              ? 'limestone'
              : bucket < 93
                ? 'prewar_apt'
                : 'clapboard';
    }
  }

  let roofShape;
  if (/^M1/.test(bldgclass)) {
    roofShape = 'spire';
  } else if (height >= 22 && floors >= 6) {
    roofShape = 'setback';
  } else if ((style === 'clapboard' || floors <= 2.5) && height < 11.5) {
    roofShape = 'gabled';
  } else if (
    (style === 'brownstone' || style === 'limestone') &&
    year > 0 &&
    year <= 1885 &&
    hash % 3 === 0
  ) {
    roofShape = 'mansard';
  } else {
    roofShape = 'flat';
  }

  return { height, year, floors, style, roofShape, storefront };
}

async function fetchJsonWithRetry(url, headers = {}, retries = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 750 * attempt));
      }
    }
  }
  throw lastErr;
}

async function fetchDoittBox(box) {
  const [minLng, minLat, maxLng, maxLat] = box;
  const where = `within_box(the_geom, ${maxLat.toFixed(5)}, ${minLng.toFixed(5)}, ${minLat.toFixed(5)}, ${maxLng.toFixed(5)})`;
  const limit = 1000;
  let offset = 0;
  const all = [];

  while (true) {
    const url = new URL(DOITT_ENDPOINT);
    url.searchParams.set('$select', 'the_geom,height_roof,construction_year,name,bin,mappluto_bbl');
    url.searchParams.set('$limit', String(limit));
    url.searchParams.set('$offset', String(offset));
    url.searchParams.set('$where', where);

    const data = await fetchJsonWithRetry(url.toString(), {
      Accept: 'application/geo+json, application/json',
    });
    const features = data.features ?? [];
    all.push(...features);
    if (features.length < limit) break;
    offset += limit;
    if (offset >= 10000) break;
  }

  return all;
}

async function fetchPlutoBox(box) {
  const [minLng, minLat, maxLng, maxLat] = box;
  // Pad slightly so edge-straddling tax lots still match
  const pad = 0.0005;
  const where = `latitude between ${(minLat - pad).toFixed(5)} and ${(maxLat + pad).toFixed(5)} and longitude between ${(minLng - pad).toFixed(5)} and ${(maxLng + pad).toFixed(5)}`;
  const limit = 2000;
  let offset = 0;
  const all = [];

  while (true) {
    const url = new URL(PLUTO_ENDPOINT);
    url.searchParams.set('$select', 'bbl,bldgclass,numfloors,yearbuilt,comarea,histdist,landuse');
    url.searchParams.set('$limit', String(limit));
    url.searchParams.set('$offset', String(offset));
    url.searchParams.set('$where', where);

    const rows = await fetchJsonWithRetry(url.toString(), {
      Accept: 'application/json',
    });
    if (!Array.isArray(rows) || rows.length === 0) break;
    all.push(...rows);
    if (rows.length < limit) break;
    offset += limit;
    if (offset >= 20000) break;
  }

  return all;
}

function summarize(buildings) {
  const styles = {};
  const roofs = {};
  let storefronts = 0;
  for (const b of buildings) {
    styles[b.style] = (styles[b.style] || 0) + 1;
    roofs[b.roofShape] = (roofs[b.roofShape] || 0) + 1;
    if (b.storefront) storefronts++;
  }
  return { count: buildings.length, storefronts, styles, roofs };
}

async function bakeNeighborhood(nb) {
  console.log(`\n=== Baking ${nb.name} (${nb.boxes.length} boxes) ===`);

  const plutoMap = new Map();
  let plutoAvailable = true;
  try {
    for (const box of nb.boxes) {
      const rows = await fetchPlutoBox(box);
      for (const row of rows) {
        const key = normalizeBbl(row.bbl);
        if (key) plutoMap.set(key, row);
      }
    }
    console.log(`PLUTO records indexed: ${plutoMap.size}`);
  } catch (err) {
    plutoAvailable = false;
    console.warn(`PLUTO fetch failed for ${nb.name}, falling back deterministically:`, err.message);
  }

  const seenIds = new Set();
  const buildings = [];
  let matchedPluto = 0;
  let totalFeatures = 0;

  for (const box of nb.boxes) {
    const features = await fetchDoittBox(box);
    totalFeatures += features.length;
    console.log(`  Box [${box.join(', ')}] -> ${features.length} DoITT features`);

    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      if (!f?.geometry) continue;

      const props = f.properties ?? {};
      const baseId = props.bin ? String(props.bin) : `b-${nb.outFile}-${box[0]}-${box[1]}-${i}`;
      const bblKey = normalizeBbl(props.mappluto_bbl);
      const pluto = plutoAvailable && bblKey ? plutoMap.get(bblKey) : undefined;
      if (pluto) matchedPluto++;

      const polygons =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];

      for (let pIdx = 0; pIdx < polygons.length; pIdx++) {
        const id = polygons.length > 1 ? `${baseId}-${pIdx}` : baseId;
        if (seenIds.has(id)) continue;

        const poly = polygons[pIdx];
        if (!poly || !poly[0] || poly[0].length < 4) continue;

        const rings = poly.map((ring) => ring.map((pt) => [round6(pt[0]), round6(pt[1])]));
        const sampleLat = rings[0][0][1];

        const classified = classifyBuilding({
          bin: id,
          rawHeightFeet: Number(props.height_roof),
          rawYear: props.construction_year,
          lat: sampleLat,
          pluto,
        });

        seenIds.add(id);
        buildings.push({
          id,
          height: classified.height,
          year: classified.year,
          floors: classified.floors,
          style: classified.style,
          roofShape: classified.roofShape,
          storefront: classified.storefront,
          name: props.name ? String(props.name) : null,
          rings,
        });
      }
    }
  }

  const outPath = path.join(OUT_DIR, nb.outFile);
  await fs.writeFile(outPath, JSON.stringify({ buildings }), 'utf8');
  const stats = summarize(buildings);
  console.log(
    `Saved ${outPath} | totalFeatures=${totalFeatures} uniqueBuildings=${stats.count} plutoMatches=${matchedPluto} (${((matchedPluto / Math.max(1, totalFeatures)) * 100).toFixed(1)}%) storefronts=${stats.storefronts}`,
  );
  console.log(`  Styles:`, JSON.stringify(stats.styles));
  console.log(`  Roofs: `, JSON.stringify(stats.roofs));
  return { name: nb.name, outFile: nb.outFile, plutoMatched: matchedPluto, ...stats };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const results = [];
  for (const nb of NEIGHBORHOOD_BOXES) {
    results.push(await bakeNeighborhood(nb));
  }
  console.log('\n=== BAKE SUMMARY ===');
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error('Bake failed:', err);
  process.exit(1);
});
