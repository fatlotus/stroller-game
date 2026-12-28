#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/assets');

const DOITT_ENDPOINT = 'https://data.cityofnewyork.us/resource/5zhs-2jue.geojson';
const PLUTO_ENDPOINT = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';
const TREES_ENDPOINT = 'https://data.cityofnewyork.us/resource/uvpi-gqnh.json';
const TREES_OUT_FILE = 'trees_brooklyn.json';
const MAX_TREES = 8000;

const NON_SOLID_CANOPY_BINS = new Set(['3423335']); // Pier 2 open-air shed canopy

const NEIGHBORHOOD_BOXES = [
  {
    name: 'Brooklyn Heights',
    outFile: 'buildings_bh.json',
    boxes: [
      [-74.005, 40.689, -73.997, 40.697], // Pier 5-6, One BBP, Quay Tower, The Landing
      [-74.002, 40.695, -73.997, 40.7045], // Piers 1-4 waterfront
      [-73.999, 40.689, -73.991, 40.697], // South Brooklyn Heights
      [-73.993, 40.689, -73.987, 40.697], // East Brooklyn Heights / Cadman
      [-73.999, 40.695, -73.990, 40.7055], // North Heights + Pier 1 + Fulton Ferry + Empire Stores
      [-73.9935, 40.695, -73.9835, 40.7055], // DUMBO (Water/Plymouth/Front/York/Jay/Bridge St)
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
      [-73.971, 40.706, -73.960, 40.7145], // South WB Waterfront (One Domino Sq, 420 Kent, Oosten, Schaefer Landing, Gretsch)
      [-73.970, 40.712, -73.959, 40.720],  // Domino Park & Central WB Waterfront
      [-73.968, 40.718, -73.955, 40.724],  // North WB Waterfront (Austin Nichols, Northside Piers, The Edge, Level, William Vale)
      [-73.961, 40.712, -73.951, 40.720],  // Central Williamsburg / Bedford-Union
      [-73.962, 40.706, -73.954, 40.714],  // South Williamsburg inland
    ],
  },
  {
    name: 'Fort Greene',
    outFile: 'buildings_fg.json',
    boxes: [
      [-73.9815, 40.6845, -73.9730, 40.6905], // BAM, Lafayette, Fulton, DeKalb West, One Hanson / 300 Ashland edge
      [-73.9735, 40.6845, -73.9665, 40.6905], // DeKalb Bistro Row, Greene Grape, Habana Outpost, Clermont/Vanderbilt
      [-73.9815, 40.6900, -73.9730, 40.6955], // Fort Greene Park, St. Edwards St, Myrtle Ave West, Walt Whitman Lib
      [-73.9735, 40.6900, -73.9665, 40.6955], // Washington Park, Willoughby Ave, Myrtle Ave East to Peck's
    ],
  },
];

// Exclude phantom h=0m lot footprint over Domino Square ice rink plaza
const EXCLUDED_BINS = new Set(['3426897']);

// Known Williamsburg waterfront landmark architectural overrides by exact NYC BIN
const LANDMARK_OVERRIDES = {
  '3398150': { style: 'glass_tower', roofShape: 'flat' },   // The Edge South (130m)
  '3397447': { style: 'glass_tower', roofShape: 'flat' },   // The Edge North (101m)
  '3391008': { style: 'glass_tower', roofShape: 'flat' },   // Northside Piers (100m)
  '3413765': { style: 'glass_tower', roofShape: 'flat' },   // Level (124m)
  '3062358': { style: 'concrete_loft', roofShape: 'flat' }, // Austin Nichols House (1914)
  '3059506': { style: 'concrete_loft', roofShape: 'flat' }, // The Gretsch Building (1916)
  '3062888': { style: 'concrete_loft', roofShape: 'flat' }, // 1914 warehouse near Kent & S 2nd
  '3418297': { style: 'glass_tower', roofShape: 'flat' },   // 420 Kent tower
  '3425676': { style: 'glass_tower', roofShape: 'flat' },   // 420 Kent tower
  '3396741': { style: 'loft_brick', roofShape: 'flat' },    // The Oosten (429 Kent)
  '3425680': { style: 'glass_tower', roofShape: 'flat' },   // 65m tower near Wythe & S 4th
  '3429925': { style: 'white_precast', roofShape: 'flat' }, // Williamsburg Wharf (480 Kent)
  '3387992': { style: 'loft_brick', roofShape: 'flat' },    // Schaefer Landing
  '3387990': { style: 'loft_brick', roofShape: 'flat' },    // Schaefer Landing
  '3387991': { style: 'loft_brick', roofShape: 'flat' },    // Schaefer Landing
  '3335796': { style: 'industrial', roofShape: 'flat' },    // Domino Sugar Refinery (custom 3D)
  '3425049': { style: 'white_precast', roofShape: 'flat' }, // One South First (custom 3D)
  '3425050': { style: 'white_precast', roofShape: 'flat' }, // One Domino Square (custom 3D)
  '3425051': { style: 'glass_tower', roofShape: 'flat' },   // 280 Kent (custom 3D)
  '3424711': { style: 'loft_brick', roofShape: 'flat' },    // 325 Kent (custom 3D)
};

// Slight edge expansions around Brooklyn Heights Promenade, BBP/DUMBO, Prospect Park West, McCarren Park, and Fort Greene Park
const TREE_EXTRA_BOXES = [
  [-74.000, 40.688, -73.998, 40.704], // Brooklyn Heights Promenade / BBP edge
  [-74.004, 40.691, -73.998, 40.704], // Brooklyn Bridge Park waterfront & uplands
  [-73.995, 40.703, -73.9835, 40.706], // DUMBO waterfront & Furman/Water/Plymouth
  [-73.971, 40.666, -73.964, 40.680], // Prospect Park West edge
  [-73.955, 40.717, -73.947, 40.725], // McCarren Park edge
  [-73.9785, 40.6890, -73.9725, 40.6940], // Fort Greene Park perimeter
];

function round5(n) {
  return Math.round(n * 100_000) / 100_000;
}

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

function classifyBuilding({ bin, rawHeightFeet, rawYear, lat, lng, pluto }) {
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
  const binStr = String(bin ?? '');
  const isWbWaterfront = lat >= 40.706 && lat <= 40.726 && Number.isFinite(lng) && lng <= -73.957;

  const isDumboLoft =
    lat >= 40.7010 &&
    lat <= 40.7060 &&
    Number.isFinite(lng) &&
    lng >= -73.9950 &&
    lng <= -73.9830 &&
    year > 0 &&
    year <= 1945 &&
    height >= 14 &&
    !/^(A|B)/.test(bldgclass);

  const override = LANDMARK_OVERRIDES[binStr];
  let style;
  let roofShape;

  if (override) {
    style = override.style;
    roofShape = override.roofShape;
    return { height, year, floors, style, roofShape, storefront };
  }

  if (/^(M|W|P|Q)/.test(bldgclass)) {
    style = 'civic';
  } else if (isWbWaterfront && year > 0 && year <= 1945 && height >= 16) {
    // Historic tall warehouses / daylight factories along Williamsburg waterfront
    style = bucket < 52 ? 'concrete_loft' : 'industrial';
  } else if (year > 0 && year <= 1945 && height >= 32) {
    // Never classify historic pre-1945 buildings as modern glass solely because of height
    style = lat >= 40.706 ? (bucket < 55 ? 'concrete_loft' : 'industrial') : 'prewar_apt';
  } else if (isWbWaterfront && (year >= 2000 || (year === 0 && height >= 20) || height >= 32)) {
    // Williamsburg waterfront contemporary towers & loft condos
    if (height >= 34) {
      style = bucket < 55 ? 'glass_tower' : bucket < 80 ? 'white_precast' : 'modern';
    } else if (height >= 13) {
      style = bucket < 45 ? 'loft_brick' : bucket < 75 ? 'modern' : 'white_precast';
    } else {
      style = bucket < 55 ? 'loft_brick' : 'modern';
    }
  } else if (year >= 1998 || height >= 32) {
    style = 'modern';
  } else if (
    /^(E|F)/.test(bldgclass) ||
    isDumboLoft ||
    (lat >= 40.706 && year <= 1965 && height >= 12 && !/^(A|B)/.test(bldgclass))
  ) {
    style = isWbWaterfront && bucket < 35 ? 'concrete_loft' : 'industrial';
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
      style = isWbWaterfront ? (bucket < 55 ? 'glass_tower' : 'white_precast') : 'modern';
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

  const isFlatModernOrIndustrial =
    style === 'modern' ||
    style === 'glass_tower' ||
    style === 'white_precast' ||
    style === 'loft_brick' ||
    style === 'industrial' ||
    style === 'concrete_loft';

  if (/^M1/.test(bldgclass)) {
    roofShape = 'spire';
  } else if (isFlatModernOrIndustrial) {
    roofShape = 'flat';
  } else if (
    (style === 'prewar_apt' || style === 'civic' || style === 'limestone' || style === 'brownstone') &&
    (year === 0 || year <= 1960) &&
    height >= 22 &&
    floors >= 6
  ) {
    roofShape = 'setback';
  } else if (style === 'clapboard' && height < 11.5) {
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
    url.searchParams.set(
      '$select',
      'the_geom,height_roof,ground_elevation,construction_year,name,bin,mappluto_bbl',
    );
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
  let elevCount = 0;
  let elevSum = 0;
  let elevMin = Infinity;
  let elevMax = -Infinity;
  for (const b of buildings) {
    styles[b.style] = (styles[b.style] || 0) + 1;
    roofs[b.roofShape] = (roofs[b.roofShape] || 0) + 1;
    if (b.storefront) storefronts++;
    if (typeof b.groundElev === 'number') {
      elevCount++;
      elevSum += b.groundElev;
      if (b.groundElev < elevMin) elevMin = b.groundElev;
      if (b.groundElev > elevMax) elevMax = b.groundElev;
    }
  }
  const groundElevStats =
    elevCount > 0
      ? {
          count: elevCount,
          min: +elevMin.toFixed(2),
          max: +elevMax.toFixed(2),
          avg: +(elevSum / elevCount).toFixed(2),
        }
      : { count: 0, min: null, max: null, avg: null };
  return { count: buildings.length, storefronts, groundElev: groundElevStats, styles, roofs };
}

function classifyTreeColor(spcCommon) {
  const s = String(spcCommon ?? '').toLowerCase();
  if (/ginkgo|honeylocust|honey locust|yellow/.test(s)) return 3; // golden honey autumn
  if (/maple|red oak|pin oak|sweetgum/.test(s)) return 4; // amber oak
  if (/london planetree|plane/.test(s)) return 1; // sunlit green
  if (/sophora|elm|callery|linden/.test(s)) return 2; // warm olive
  return 0; // deep Brooklyn green
}

async function fetchTreesBox(box) {
  const [minLng, minLat, maxLng, maxLat] = box;
  const where = `status='Alive' and latitude between ${minLat.toFixed(5)} and ${maxLat.toFixed(5)} and longitude between ${minLng.toFixed(5)} and ${maxLng.toFixed(5)}`;
  const limit = 2500;
  let offset = 0;
  const all = [];

  while (true) {
    const url = new URL(TREES_ENDPOINT);
    url.searchParams.set('$select', 'latitude,longitude,tree_dbh,spc_common');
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
    if (offset >= 10000) break;
  }

  return all;
}

async function bakeTrees() {
  console.log('\n=== Baking NYC Parks Street Trees ===');
  const groups = [
    ...NEIGHBORHOOD_BOXES.map((nb) => ({ name: nb.name, boxes: nb.boxes })),
    { name: 'Park/Promenade Edges', boxes: TREE_EXTRA_BOXES },
  ];

  // Deduplicate within ~5m (0.00005 deg grid cell), keeping largest DBH
  const cellMap = new Map();
  let rawCount = 0;
  let failedBoxes = 0;

  for (const group of groups) {
    let groupRaw = 0;
    for (const box of group.boxes) {
      try {
        const rows = await fetchTreesBox(box);
        rawCount += rows.length;
        groupRaw += rows.length;
        for (const row of rows) {
          const lat = Number(row.latitude);
          const lng = Number(row.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const dbhRaw = Number(row.tree_dbh);
          const dbh = Number.isFinite(dbhRaw) && dbhRaw > 0 ? dbhRaw : 10;
          const cellKey = `${Math.round(lat / 0.00005)},${Math.round(lng / 0.00005)}`;
          const prev = cellMap.get(cellKey);
          if (!prev || dbh > prev.dbh) {
            const scale = +Math.max(0.7, Math.min(1.65, 0.72 + Math.min(30, dbh) * 0.03)).toFixed(2);
            const colorIdx = classifyTreeColor(row.spc_common);
            cellMap.set(cellKey, {
              lng: round5(lng),
              lat: round5(lat),
              scale,
              colorIdx,
              dbh,
              group: group.name,
            });
          }
        }
      } catch (err) {
        failedBoxes++;
        console.warn(`  Tree fetch failed for ${group.name} box [${box.join(', ')}]:`, err.message);
      }
    }
    console.log(`  ${group.name}: fetched ${groupRaw} rows`);
  }

  const deduped = Array.from(cellMap.values());
  if (deduped.length === 0) {
    console.warn(`No street trees fetched (failedBoxes=${failedBoxes}); skipping write to ${TREES_OUT_FILE}.`);
    return { outFile: TREES_OUT_FILE, count: 0, rawCount, failedBoxes, skipped: true };
  }

  let selected = deduped;
  if (deduped.length > MAX_TREES) {
    // Keep proportional share per group, prioritizing largest DBH trees in each group
    const byGroup = new Map();
    for (const t of deduped) {
      if (!byGroup.has(t.group)) byGroup.set(t.group, []);
      byGroup.get(t.group).push(t);
    }
    const kept = [];
    const leftover = [];
    for (const arr of byGroup.values()) {
      arr.sort((a, b) => b.dbh - a.dbh);
      const quota = Math.floor((arr.length / deduped.length) * MAX_TREES);
      kept.push(...arr.slice(0, quota));
      leftover.push(...arr.slice(quota));
    }
    if (kept.length < MAX_TREES) {
      leftover.sort((a, b) => b.dbh - a.dbh);
      kept.push(...leftover.slice(0, MAX_TREES - kept.length));
    }
    selected = kept;
  }

  const trees = selected.map((t) => [t.lng, t.lat, t.scale, t.colorIdx]);
  const colorCounts = [0, 0, 0, 0, 0];
  const groupCounts = {};
  for (const t of selected) {
    colorCounts[t.colorIdx]++;
    groupCounts[t.group] = (groupCounts[t.group] || 0) + 1;
  }

  const outPath = path.join(OUT_DIR, TREES_OUT_FILE);
  const payload = JSON.stringify({ trees });
  await fs.writeFile(outPath, payload, 'utf8');
  const sizeBytes = Buffer.byteLength(payload, 'utf8');
  console.log(
    `Saved ${outPath} | raw=${rawCount} deduped=${deduped.length} written=${trees.length} size=${(sizeBytes / 1024).toFixed(1)}KB failedBoxes=${failedBoxes}`,
  );
  console.log('  Colors [0..4]:', JSON.stringify(colorCounts));
  console.log('  By group:     ', JSON.stringify(groupCounts));
  return {
    outFile: TREES_OUT_FILE,
    rawCount,
    dedupedCount: deduped.length,
    writtenCount: trees.length,
    sizeBytes,
    failedBoxes,
    colorCounts,
    groupCounts,
  };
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
      const numericBin = props.bin !== null && props.bin !== undefined && props.bin !== '' ? Number(props.bin) : NaN;
      if (Number.isFinite(numericBin) && (numericBin < 3000000 || numericBin >= 4000000)) {
        continue; // Skip non-Brooklyn features (e.g. Lower Manhattan Seaport inside NW box corner)
      }
      const baseId = props.bin ? String(props.bin) : `b-${nb.outFile}-${box[0]}-${box[1]}-${i}`;
      if (NON_SOLID_CANOPY_BINS.has(baseId)) continue;
      const bblKey = normalizeBbl(props.mappluto_bbl);
      const pluto = plutoAvailable && bblKey ? plutoMap.get(bblKey) : undefined;
      if (pluto) matchedPluto++;

      const polygons =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];

      for (let pIdx = 0; pIdx < polygons.length; pIdx++) {
        const id = polygons.length > 1 ? `${baseId}-${pIdx}` : baseId;
        if (EXCLUDED_BINS.has(id) || seenIds.has(id)) continue;

        const poly = polygons[pIdx];
        if (!poly || !poly[0] || poly[0].length < 4) continue;

        const rings = poly.map((ring) => ring.map((pt) => [round6(pt[0]), round6(pt[1])]));
        const sampleLng = rings[0][0][0];
        const sampleLat = rings[0][0][1];

        const classified = classifyBuilding({
          bin: id,
          rawHeightFeet: Number(props.height_roof),
          rawYear: props.construction_year,
          lng: sampleLng,
          lat: sampleLat,
          lng: sampleLng,
          pluto,
        });

        const rawElev = Number(props.ground_elevation);
        const groundElev =
          Number.isFinite(rawElev) && rawElev > 0
            ? Math.max(0, Math.min(66, +(rawElev * 0.3048).toFixed(2)))
            : undefined;

        seenIds.add(id);
        buildings.push({
          id,
          height: classified.height,
          ...(groundElev !== undefined ? { groundElev } : {}),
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
  console.log(
    `  Elev(m): count=${stats.groundElev.count}/${stats.count} min=${stats.groundElev.min} avg=${stats.groundElev.avg} max=${stats.groundElev.max}`,
  );
  console.log(`  Styles:`, JSON.stringify(stats.styles));
  console.log(`  Roofs: `, JSON.stringify(stats.roofs));
  return { name: nb.name, outFile: nb.outFile, plutoMatched: matchedPluto, ...stats };
}

async function main() {
  const treesOnly = process.argv.includes('--trees-only');
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const onlyName = onlyArg ? onlyArg.slice('--only='.length).trim().toLowerCase() : null;
  const targets = treesOnly
    ? []
    : onlyName
      ? NEIGHBORHOOD_BOXES.filter((nb) => nb.name.toLowerCase() === onlyName || nb.outFile.toLowerCase().includes(onlyName))
      : NEIGHBORHOOD_BOXES;

  await fs.mkdir(OUT_DIR, { recursive: true });
  const results = [];
  for (const nb of targets) {
    try {
      results.push(await bakeNeighborhood(nb));
    } catch (err) {
      console.warn(`Building bake failed for ${nb.name}, preserving existing ${nb.outFile}:`, err.message);
      results.push({ name: nb.name, outFile: nb.outFile, error: err.message });
    }
  }
  const treesResult = onlyName && !treesOnly ? { skipped: true, reason: `--only=${onlyName}` } : await bakeTrees();
  console.log('\n=== BAKE SUMMARY ===');
  console.log(JSON.stringify({ neighborhoods: results, trees: treesResult }, null, 2));
}

main().catch((err) => {
  console.error('Bake failed:', err);
  process.exit(1);
});
