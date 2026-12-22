import maplibregl, { type GeoJSONSourceSpecification, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LNG,
  NEIGHBORHOOD_BY_ID,
} from '../../shared/brooklynData';
import type { NeighborhoodId } from '../../shared/types';
import { lngLatToLocal, type BuildingStore } from '../game/buildingStore';
import { TERRAIN_EXAGGERATION } from '../game/elevationField';
import type { Brooklyn3DLayer } from './brooklyn3DLayer';

export type CameraMode = 'third-person' | 'chase' | 'overhead';
export type LookAngle = 'forward' | 'down';
export type GroundMode = 'stylized' | 'satellite';

const STYLIZED_GROUND_LAYER_IDS = [
  'landuse-park',
  'park',
  'park-outline',
  'landcover-grass',
  'landcover-wood',
  'water',
  'waterway',
  'path-casing',
  'path-fill',
  'road-curb-shadow',
  'road-curb-edge',
  'road-asphalt-minor',
  'road-asphalt-main',
  'road-asphalt-highway',
  'road-marking-center',
  'road-marking-dashed',
  'domino-override-park-base',
  'domino-override-river-st-curb',
  'domino-override-river-st',
  'domino-override-lawns',
  'domino-override-courts',
  'domino-override-fountain',
  'domino-override-square',
  'domino-override-square-wood',
  'domino-override-rink-ice',
  'domino-override-esplanade',
] as const;

const LOOK_ANGLE_TARGETS: Record<
  LookAngle,
  { pitch: number; zoom: number; lookAheadM: number; pullbackPitch: number }
> = {
  forward: { pitch: 79, zoom: 21.1, lookAheadM: 12.5, pullbackPitch: 70 },
  down: { pitch: 56, zoom: 21.05, lookAheadM: 3.5, pullbackPitch: 46 },
};

function createDominoOverrideGeoJSON(): GeoJSONSourceSpecification['data'] {
  // Exact surveyed NYC bulkhead line: South (S 5th St) -> North (Grand St)
  const S: [number, number] = [-73.968849, 40.713213];
  const N: [number, number] = [-73.967364, 40.716484];
  const dx = (N[0] - S[0]) * METERS_PER_DEG_LNG;
  const dy = (N[1] - S[1]) * METERS_PER_DEG_LAT;
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len;
  const ty = dy / len;
  const ix = ty;
  const iy = -tx;

  const toLL = (s: number, u: number): [number, number] => [
    S[0] + (tx * s + ix * u) / METERS_PER_DEG_LNG,
    S[1] + (ty * s + iy * u) / METERS_PER_DEG_LAT,
  ];
  const rect = (s0: number, s1: number, u0: number, u1: number): [number, number][][] => [
    [toLL(s0, u0), toLL(s1, u0), toLL(s1, u1), toLL(s0, u1), toLL(s0, u0)],
  ];
  const oval = (sc: number, uc: number, rs: number, ru: number, segs = 28): [number, number][][] => {
    const ring: [number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ring.push(toLL(sc + Math.cos(a) * rs, uc + Math.sin(a) * ru));
    }
    return [ring];
  };

  return {
    type: 'FeatureCollection',
    features: [
      // Clean park concrete/plaza base masking messy OSM artifacts
      { type: 'Feature', properties: { kind: 'park-base' }, geometry: { type: 'Polygon', coordinates: rect(-4, 386, 0.4, 34.5) } },
      // River Street sidewalks & asphalt separating park from buildings & Domino Square
      { type: 'Feature', properties: { kind: 'river-curb' }, geometry: { type: 'Polygon', coordinates: rect(-4, 386, 32.0, 44.5) } },
      { type: 'Feature', properties: { kind: 'river-st' }, geometry: { type: 'Polygon', coordinates: rect(-4, 386, 33.6, 42.2) } },
      // Lush manicured lawns
      { type: 'Feature', properties: { kind: 'lawn-turf' }, geometry: { type: 'Polygon', coordinates: rect(72, 105, 8.0, 29.0) } },
      { type: 'Feature', properties: { kind: 'lawn' }, geometry: { type: 'Polygon', coordinates: rect(110, 134, 8.0, 29.0) } },
      { type: 'Feature', properties: { kind: 'lawn' }, geometry: { type: 'Polygon', coordinates: rect(196, 224, 8.0, 29.0) } },
      { type: 'Feature', properties: { kind: 'lawn' }, geometry: { type: 'Polygon', coordinates: rect(268, 315, 7.5, 25.5) } },
      { type: 'Feature', properties: { kind: 'lawn' }, geometry: { type: 'Polygon', coordinates: rect(356, 382, 8.0, 29.0) } },
      // Active recreation courts & playground pad
      { type: 'Feature', properties: { kind: 'sand' }, geometry: { type: 'Polygon', coordinates: rect(18, 42, 8.5, 23.5) } },
      { type: 'Feature', properties: { kind: 'bocce' }, geometry: { type: 'Polygon', coordinates: rect(46, 68, 9.0, 21.0) } },
      { type: 'Feature', properties: { kind: 'playground' }, geometry: { type: 'Polygon', coordinates: rect(226, 263, 9.5, 25.5) } },
      // Water Square fountain basin
      { type: 'Feature', properties: { kind: 'fountain' }, geometry: { type: 'Polygon', coordinates: rect(154, 178, 12.0, 19.0) } },
      // Domino Square stone plaza (South 3rd - 4th, River St - Kent Ave)
      { type: 'Feature', properties: { kind: 'square' }, geometry: { type: 'Polygon', coordinates: rect(57, 113, 44.5, 103.5) } },
      { type: 'Feature', properties: { kind: 'square-wood' }, geometry: { type: 'Polygon', coordinates: rect(62, 108, 86.0, 98.5) } },
      { type: 'Feature', properties: { kind: 'rink-ice' }, geometry: { type: 'Polygon', coordinates: oval(82, 70, 14.2, 11.6) } },
      // Waterfront Esplanade hugging exact bulkhead
      { type: 'Feature', properties: { kind: 'esplanade' }, geometry: { type: 'Polygon', coordinates: rect(-4, 386, 0.2, 6.8) } },
    ],
  };
}

function createBrooklynStyle(): StyleSpecification {
  return {
    version: 8,
    name: 'Brooklyn 3D Street-Level Stylized',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sky: {
      'sky-color': '#5f8bb8',
      'sky-horizon-blend': 0.52,
      'horizon-color': '#efc68a',
      'horizon-fog-blend': 0.72,
      'fog-color': '#d7b792',
      'fog-ground-blend': 0.85,
    },
    sources: {
      'esri-satellite': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
      },
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution: '&copy; OpenFreeMap &copy; OpenStreetMap &copy; NYC DoITT',
      },
      'domino-park-override': {
        type: 'geojson',
        data: createDominoOverrideGeoJSON(),
      },
      'brooklyn-dem': {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        // Match openmaptiles maxzoom (14) so overscaled vector tiles never trigger
        // MapLibre's "elevation maxzoom > source.maxzoom" warning.
        maxzoom: 14,
        encoding: 'terrarium',
        attribution: 'Terrain &copy; AWS Open Data',
      },
    },
    terrain: {
      source: 'brooklyn-dem',
      exaggeration: TERRAIN_EXAGGERATION,
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': '#cbc3b6',
        },
      },
      {
        id: 'satellite-base',
        type: 'raster',
        source: 'esri-satellite',
        layout: {
          visibility: 'none',
        },
        paint: {
          'raster-saturation': 0.16,
          'raster-contrast': 0.14,
          'raster-brightness-min': 0.06,
          'raster-brightness-max': 0.96,
        },
      },
      {
        id: 'landuse-park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: [
          'match',
          ['get', 'class'],
          ['park', 'cemetery', 'pitch', 'playground', 'grass', 'garden'],
          true,
          false,
        ],
        paint: {
          'fill-color': '#6a8e58',
        },
      },
      {
        id: 'park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: {
          'fill-color': '#5e854d',
        },
      },
      {
        id: 'park-outline',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: {
          'line-color': '#9b9384',
          'line-width': 1.2,
          'line-opacity': 0.75,
        },
      },
      {
        id: 'landcover-grass',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'grass'],
        paint: {
          'fill-color': '#779b60',
        },
      },
      {
        id: 'landcover-wood',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: {
          'fill-color': '#4d6d3f',
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: {
          'fill-color': '#3d667e',
        },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        paint: {
          'line-color': '#355a70',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            1.2,
            22,
            64,
          ],
        },
      },
      {
        id: 'path-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['match', ['get', 'class'], ['path', 'footway', 'pedestrian'], true, false],
        ],
        layout: {
          'line-cap': 'butt',
          'line-join': 'miter',
        },
        paint: {
          'line-color': '#b2a898',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            0.9,
            22,
            155,
          ],
        },
      },
      {
        id: 'path-fill',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['match', ['get', 'class'], ['path', 'footway', 'pedestrian'], true, false],
        ],
        layout: {
          'line-cap': 'butt',
          'line-join': 'miter',
        },
        paint: {
          'line-color': '#dfd6c7',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            0.65,
            22,
            120,
          ],
        },
      },
      {
        id: 'road-curb-shadow',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'],
            true,
            false,
          ],
        ],
        layout: {
          'line-cap': 'butt',
          'line-join': 'miter',
        },
        paint: {
          'line-color': '#8f877b',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            [
              'match',
              ['get', 'class'],
              ['motorway', 'trunk'],
              4.55,
              ['primary', 'secondary', 'tertiary'],
              3.0,
              'service',
              1.2,
              1.68,
            ],
            22,
            [
              'match',
              ['get', 'class'],
              ['motorway', 'trunk'],
              1090,
              ['primary', 'secondary', 'tertiary'],
              688,
              'service',
              276,
              374,
            ],
          ],
        },
      },
      {
        id: 'road-curb-edge',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'],
            true,
            false,
          ],
        ],
        layout: {
          'line-cap': 'butt',
          'line-join': 'miter',
        },
        paint: {
          'line-color': '#e2dbcf',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            [
              'match',
              ['get', 'class'],
              ['motorway', 'trunk'],
              4.35,
              ['primary', 'secondary', 'tertiary'],
              2.8,
              'service',
              1.05,
              1.5,
            ],
            22,
            [
              'match',
              ['get', 'class'],
              ['motorway', 'trunk'],
              1058,
              ['primary', 'secondary', 'tertiary'],
              658,
              'service',
              252,
              348,
            ],
          ],
        },
      },
      {
        id: 'road-asphalt-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['match', ['get', 'class'], ['minor', 'service'], true, false],
        ],
        layout: {
          'line-cap': 'butt',
          'line-join': 'miter',
        },
        paint: {
          'line-color': '#373533',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            ['match', ['get', 'class'], 'service', 0.88, 1.25],
            22,
            ['match', ['get', 'class'], 'service', 220, 310],
          ],
        },
      },
      {
        id: 'road-asphalt-main',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary'], true, false],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#2e2c2a',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            2.45,
            22,
            620,
          ],
        },
      },
      {
        id: 'road-asphalt-highway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['match', ['get', 'class'], ['motorway', 'trunk'], true, false],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#252423',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            14,
            4.0,
            22,
            1020,
          ],
        },
      },
      {
        id: 'road-marking-center',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 15,
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary'], true, false],
        ],
        paint: {
          'line-color': '#d6a13e',
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            15,
            0.5,
            22,
            14,
          ],
          'line-opacity': 0.88,
        },
      },
      {
        id: 'road-marking-dashed',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 15,
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          ['==', ['get', 'class'], 'minor'],
        ],
        paint: {
          'line-color': '#c9c4ba',
          'line-dasharray': [2, 3],
          'line-width': [
            'interpolate',
            ['exponential', 2],
            ['zoom'],
            15,
            0.4,
            22,
            11,
          ],
          'line-opacity': 0.72,
        },
      },
      {
        id: 'domino-override-park-base',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'park-base'],
        paint: {
          'fill-color': '#cfc8bc',
        },
      },
      {
        id: 'domino-override-river-st-curb',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'river-curb'],
        paint: {
          'fill-color': '#e2dbcf',
        },
      },
      {
        id: 'domino-override-river-st',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'river-st'],
        paint: {
          'fill-color': '#353331',
        },
      },
      {
        id: 'domino-override-lawns',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['match', ['get', 'kind'], ['lawn', 'lawn-turf'], true, false],
        paint: {
          'fill-color': [
            'match',
            ['get', 'kind'],
            'lawn-turf',
            '#5d9444',
            '#688f4e',
          ],
        },
      },
      {
        id: 'domino-override-courts',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['match', ['get', 'kind'], ['sand', 'bocce', 'playground'], true, false],
        paint: {
          'fill-color': [
            'match',
            ['get', 'kind'],
            'sand',
            '#dbc08e',
            'bocce',
            '#c9b89c',
            '#c49a73',
          ],
        },
      },
      {
        id: 'domino-override-fountain',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'fountain'],
        paint: {
          'fill-color': '#374852',
        },
      },
      {
        id: 'domino-override-square',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'square'],
        paint: {
          'fill-color': '#42403e',
        },
      },
      {
        id: 'domino-override-square-wood',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'square-wood'],
        paint: {
          'fill-color': '#9c724c',
        },
      },
      {
        id: 'domino-override-rink-ice',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'rink-ice'],
        paint: {
          'fill-color': '#dceef8',
        },
      },
      {
        id: 'domino-override-esplanade',
        type: 'fill',
        source: 'domino-park-override',
        filter: ['==', ['get', 'kind'], 'esplanade'],
        paint: {
          'fill-color': '#dfd8cc',
        },
      },
      {
        id: 'road-subtle-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: {
          visibility: 'none',
        },
        filter: [
          'all',
          ['!=', ['get', 'brunnel'], 'bridge'],
          [
            'match',
            ['get', 'class'],
            ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'],
            true,
            false,
          ],
        ],
        paint: {
          'line-color': 'rgba(28, 25, 22, 0.28)',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            14,
            1.5,
            17,
            6,
            19,
            16,
          ],
        },
      },
      {
        id: 'road-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 15,
        layout: {
          'symbol-placement': 'line-center',
          'symbol-avoid-edges': true,
          'text-padding': 16,
          'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-rotation-alignment': 'map',
          'text-pitch-alignment': 'viewport',
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            15,
            10,
            18,
            12.5,
            20,
            14,
          ],
          'text-letter-spacing': 0.06,
        },
        paint: {
          'text-color': '#f8f2e6',
          'text-halo-color': 'rgba(14, 11, 9, 0.88)',
          'text-halo-width': 2.0,
        },
      },
    ],
    light: {
      anchor: 'viewport',
      color: '#ffdfad',
      intensity: 0.45,
      position: [1.35, 210, 35],
    },
  };
}

export class BrooklynMap {
  public readonly map: maplibregl.Map;
  public show3DBuildings = true;
  public cameraMode: CameraMode = 'third-person';
  public lookAngle: LookAngle = 'forward';
  public groundMode: GroundMode = 'stylized';
  private flying = false;
  private activeFlyEndHandler: (() => void) | null = null;
  private pendingOnArrive: (() => void) | null = null;
  private currentBearing = -20;
  private currentPitch = LOOK_ANGLE_TARGETS.forward.pitch;
  private currentZoom = LOOK_ANGLE_TARGETS.forward.zoom;
  private currentLookAheadM = LOOK_ANGLE_TARGETS.forward.lookAheadM;
  private cameraPullback = 0;
  private cameraOccluded = false;
  private modalPaused = false;
  private cachedCanvasH = 0;
  private pendingSatelliteCancel: (() => void) | null = null;
  private layer3D: Brooklyn3DLayer | null = null;
  private lastJumpLng = NaN;
  private lastJumpLat = NaN;
  private lastJumpBearing = NaN;
  private lastJumpPitch = NaN;
  private lastJumpZoom = NaN;
  private lastJumpElev = NaN;
  private currentCamElev = NaN;
  private lastRayKey = '';
  private lastRayHitDist = 24;

  constructor(
    container: HTMLElement,
    initialNeighborhood: NeighborhoodId,
    layer3D: Brooklyn3DLayer,
    initialView?: { lng: number; lat: number; bearing?: number },
  ) {
    const hood = NEIGHBORHOOD_BY_ID[initialNeighborhood];
    const target = LOOK_ANGLE_TARGETS[this.lookAngle];
    const startLng = initialView?.lng ?? hood.lng;
    const startLat = initialView?.lat ?? hood.lat;
    const startBearing = initialView?.bearing ?? hood.bearing;
    this.currentBearing = startBearing;
    this.currentPitch = target.pitch;
    this.currentZoom = target.zoom;
    this.currentLookAheadM = target.lookAheadM;
    this.layer3D = layer3D;
    this.cachedCanvasH = container.clientHeight || window.innerHeight || 720;

    this.map = new maplibregl.Map({
      container,
      style: createBrooklynStyle(),
      center: [startLng, startLat],
      zoom: target.zoom,
      pitch: target.pitch,
      bearing: startBearing,
      maxPitch: 85,
      minZoom: 12.5,
      maxZoom: 23.0,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.25),
      fadeDuration: 0,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true, powerPreference: 'high-performance' },
      attributionControl: { compact: true },
      dragPan: false,
      dragRotate: false,
      doubleClickZoom: false,
      touchPitch: false,
      touchZoomRotate: false,
      scrollZoom: true,
      keyboard: false,
    });

    this.map.on('resize', () => {
      this.cachedCanvasH = this.map.getCanvas().clientHeight || window.innerHeight || 720;
    });

    this.map.on('style.load', () => {
      this.applyGroundModeVisibility();
      if (this.layer3D && !this.map.getLayer(this.layer3D.id)) {
        const beforeId = this.map.getLayer('road-labels') ? 'road-labels' : undefined;
        this.map.addLayer(this.layer3D, beforeId);
      }
    });
  }

  private resetJumpCache(): void {
    this.lastJumpLng = NaN;
    this.lastJumpLat = NaN;
    this.lastJumpBearing = NaN;
    this.lastJumpPitch = NaN;
    this.lastJumpZoom = NaN;
    this.lastJumpElev = NaN;
  }

  public isFlying(): boolean {
    return this.flying;
  }

  public isCameraOccluded(): boolean {
    return this.cameraOccluded;
  }

  public setModalPaused(paused: boolean): void {
    this.modalPaused = paused;
    if (!paused) {
      this.map.triggerRepaint();
    }
  }

  public project(lng: number, lat: number): { x: number; y: number } {
    const pt = this.map.project([lng, lat]);
    return { x: pt.x, y: pt.y };
  }

  public getBearing(): number {
    return this.map.getBearing();
  }

  private getCameraDistanceM(lat: number, zoom: number): number {
    const canvasH = this.cachedCanvasH || window.innerHeight || 720;
    const fovDeg =
      typeof this.map.getVerticalFieldOfView === 'function'
        ? this.map.getVerticalFieldOfView()
        : 36.86989764584402;
    const halfFovRad = ((Number.isFinite(fovDeg) && fovDeg > 1 ? fovDeg : 36.86989764584402) * Math.PI) / 360;
    const cameraToCenterPx = (0.5 / Math.tan(halfFovRad)) * canvasH;
    const metersPerPx =
      (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * Math.pow(2, zoom));
    return cameraToCenterPx * metersPerPx;
  }

  public getCameraLocalPos(groundY = 0): { x: number; y: number; z: number } {
    const center = this.map.getCenter();
    const cLocal = lngLatToLocal(center.lng, center.lat);
    const zoom = this.map.getZoom();
    const pitchRad = (this.map.getPitch() * Math.PI) / 180;
    const bearingRad = (this.map.getBearing() * Math.PI) / 180;
    const distM = this.getCameraDistanceM(center.lat, zoom);
    const rawCenterElev =
      typeof this.map.getCenterElevation === 'function' ? this.map.getCenterElevation() : 0;
    const baseElev = Number.isFinite(this.currentCamElev)
      ? this.currentCamElev
      : Number.isFinite(rawCenterElev) && rawCenterElev > 0
        ? rawCenterElev
        : groundY;
    const horizDistM = Math.sin(pitchRad) * distM;
    return {
      x: cLocal.x - Math.sin(bearingRad) * horizDistM,
      y: baseElev + Math.max(1.5, Math.cos(pitchRad) * distM),
      z: cLocal.z + Math.cos(bearingRad) * horizDistM,
    };
  }

  public followPlayer(
    lng: number,
    lat: number,
    headingRad: number,
    dt: number,
    buildingStore?: BuildingStore,
    groundY?: number,
  ): void {
    if (this.flying) return;

    if (groundY !== undefined && Number.isFinite(groundY)) {
      if (Number.isNaN(this.currentCamElev)) {
        this.currentCamElev = groundY;
      } else {
        const elevDiff = groundY - this.currentCamElev;
        this.currentCamElev =
          Math.abs(elevDiff) < 0.02
            ? groundY
            : this.currentCamElev + elevDiff * Math.min(1, dt * 6.5);
      }
    }
    const camElev = Number.isFinite(this.currentCamElev) ? this.currentCamElev : undefined;

    if (this.cameraMode === 'third-person') {
      const targetBearing = (headingRad * 180) / Math.PI;
      const diff = ((targetBearing - this.currentBearing + 540) % 360) - 180;
      if (Math.abs(diff) < 0.01) {
        this.currentBearing = targetBearing;
      } else {
        this.currentBearing += diff * Math.min(1, dt * 3.8);
      }

      // Spring-arm raycast behind the camera bearing so buildings don't block the player view
      const rayMax = 24;
      let targetPullback = 0;
      let hitDist = rayMax;
      if (buildingStore) {
        const rayKey = `3p:${Math.round(lng * 1e5)}:${Math.round(lat * 1e5)}:${Math.round(this.currentBearing * 4)}:${buildingStore.revision}`;
        if (rayKey === this.lastRayKey) {
          hitDist = this.lastRayHitDist;
        } else {
          const bearingRad = (this.currentBearing * Math.PI) / 180;
          const dirX = -Math.sin(bearingRad);
          const dirZ = Math.cos(bearingRad);
          hitDist = buildingStore.raycastBack(lng, lat, dirX, dirZ, rayMax);
          this.lastRayKey = rayKey;
          this.lastRayHitDist = hitDist;
        }
        if (hitDist < 17) {
          targetPullback = Math.max(0, Math.min(1, (17 - hitDist) / 13));
        }
      }
      const pullbackRate = targetPullback > this.cameraPullback ? 7.5 : 3.2;
      if (Math.abs(targetPullback - this.cameraPullback) < 1e-4) {
        this.cameraPullback = targetPullback;
      } else {
        this.cameraPullback += (targetPullback - this.cameraPullback) * Math.min(1, dt * pullbackRate);
      }

      const angleTarget = LOOK_ANGLE_TARGETS[this.lookAngle];
      const targetZoom = angleTarget.zoom + this.cameraPullback * (22.0 - angleTarget.zoom);
      const targetPitch =
        angleTarget.pitch + this.cameraPullback * (angleTarget.pullbackPitch - angleTarget.pitch);
      const targetLookAhead =
        angleTarget.lookAheadM * (1 - this.cameraPullback * 0.25);

      const camSmooth = Math.min(1, dt * 5.0);
      this.currentPitch =
        Math.abs(targetPitch - this.currentPitch) < 0.01
          ? targetPitch
          : this.currentPitch + (targetPitch - this.currentPitch) * camSmooth;
      this.currentZoom =
        Math.abs(targetZoom - this.currentZoom) < 1e-4
          ? targetZoom
          : this.currentZoom + (targetZoom - this.currentZoom) * camSmooth;
      this.currentLookAheadM =
        Math.abs(targetLookAhead - this.currentLookAheadM) < 0.01
          ? targetLookAhead
          : this.currentLookAheadM + (targetLookAhead - this.currentLookAheadM) * camSmooth;

      if (buildingStore) {
        const pitchRad = (this.currentPitch * Math.PI) / 180;
        const camBackDist = Math.max(
          4,
          this.getCameraDistanceM(lat, this.currentZoom) * Math.sin(pitchRad) -
            this.currentLookAheadM,
        );
        this.cameraOccluded = hitDist < Math.min(rayMax - 0.5, camBackDist + 3);
      } else {
        this.cameraOccluded = false;
      }

      const camLng = lng + (Math.sin(headingRad) * this.currentLookAheadM) / METERS_PER_DEG_LNG;
      const camLat = lat + (Math.cos(headingRad) * this.currentLookAheadM) / METERS_PER_DEG_LAT;

      const changed =
        Number.isNaN(this.lastJumpLng) ||
        Math.abs(camLng - this.lastJumpLng) > 1e-7 ||
        Math.abs(camLat - this.lastJumpLat) > 1e-7 ||
        Math.abs(this.currentBearing - this.lastJumpBearing) > 0.02 ||
        Math.abs(this.currentPitch - this.lastJumpPitch) > 0.02 ||
        Math.abs(this.currentZoom - this.lastJumpZoom) > 0.0005 ||
        (camElev !== undefined && (Number.isNaN(this.lastJumpElev) || Math.abs(camElev - this.lastJumpElev) > 0.04));

      if (changed) {
        this.lastJumpLng = camLng;
        this.lastJumpLat = camLat;
        this.lastJumpBearing = this.currentBearing;
        this.lastJumpPitch = this.currentPitch;
        this.lastJumpZoom = this.currentZoom;
        if (camElev !== undefined) this.lastJumpElev = camElev;
        this.map.jumpTo({
          center: [camLng, camLat],
          elevation: camElev,
          bearing: this.currentBearing,
          pitch: this.currentPitch,
          zoom: this.currentZoom,
        });
      } else if (!this.modalPaused) {
        this.map.triggerRepaint();
      }
    } else if (this.cameraMode === 'chase') {
      const targetBearing = (headingRad * 180) / Math.PI;
      const diff = ((targetBearing - this.currentBearing + 540) % 360) - 180;
      this.currentBearing =
        Math.abs(diff) < 0.01 ? targetBearing : this.currentBearing + diff * Math.min(1, dt * 2.8);

      // Spring-arm raycast behind the chase camera so tall buildings don't block the player
      const rayMax = 36;
      let targetPullback = 0;
      let hitDist = rayMax;
      if (buildingStore) {
        const rayKey = `ch:${Math.round(lng * 1e5)}:${Math.round(lat * 1e5)}:${Math.round(this.currentBearing * 4)}:${buildingStore.revision}`;
        if (rayKey === this.lastRayKey) {
          hitDist = this.lastRayHitDist;
        } else {
          const bearingRad = (this.currentBearing * Math.PI) / 180;
          const dirX = -Math.sin(bearingRad);
          const dirZ = Math.cos(bearingRad);
          hitDist = buildingStore.raycastBack(lng, lat, dirX, dirZ, rayMax);
          this.lastRayKey = rayKey;
          this.lastRayHitDist = hitDist;
        }
        if (hitDist < 28) {
          targetPullback = Math.max(0, Math.min(1, (28 - hitDist) / 22));
        }
      }
      const pullbackRate = targetPullback > this.cameraPullback ? 7.5 : 3.2;
      if (Math.abs(targetPullback - this.cameraPullback) < 1e-4) {
        this.cameraPullback = targetPullback;
      } else {
        this.cameraPullback += (targetPullback - this.cameraPullback) * Math.min(1, dt * pullbackRate);
      }

      const targetPitch = 58 + this.cameraPullback * (38 - 58);
      const targetZoom = 18.0 + this.cameraPullback * (19.2 - 18.0);
      const targetLookAhead = 7 * (1 - this.cameraPullback * 0.4);

      const smooth = Math.min(1, dt * 4);
      this.currentPitch =
        Math.abs(targetPitch - this.currentPitch) < 0.01
          ? targetPitch
          : this.currentPitch + (targetPitch - this.currentPitch) * smooth;
      this.currentZoom =
        Math.abs(targetZoom - this.currentZoom) < 1e-4
          ? targetZoom
          : this.currentZoom + (targetZoom - this.currentZoom) * smooth;
      this.currentLookAheadM =
        Math.abs(targetLookAhead - this.currentLookAheadM) < 0.01
          ? targetLookAhead
          : this.currentLookAheadM + (targetLookAhead - this.currentLookAheadM) * smooth;

      if (buildingStore) {
        const pitchRad = (this.currentPitch * Math.PI) / 180;
        const camBackDist = Math.max(
          4,
          this.getCameraDistanceM(lat, this.currentZoom) * Math.sin(pitchRad) -
            this.currentLookAheadM,
        );
        const occludeRange = Math.min(
          rayMax - 0.5,
          Math.min(camBackDist, 26 * Math.tan(pitchRad)) + 3,
        );
        this.cameraOccluded = hitDist < occludeRange;
      } else {
        this.cameraOccluded = false;
      }

      const camLng = lng + (Math.sin(headingRad) * this.currentLookAheadM) / METERS_PER_DEG_LNG;
      const camLat = lat + (Math.cos(headingRad) * this.currentLookAheadM) / METERS_PER_DEG_LAT;

      const changed =
        Number.isNaN(this.lastJumpLng) ||
        Math.abs(camLng - this.lastJumpLng) > 1e-7 ||
        Math.abs(camLat - this.lastJumpLat) > 1e-7 ||
        Math.abs(this.currentBearing - this.lastJumpBearing) > 0.02 ||
        Math.abs(this.currentPitch - this.lastJumpPitch) > 0.02 ||
        Math.abs(this.currentZoom - this.lastJumpZoom) > 0.0005 ||
        (camElev !== undefined && (Number.isNaN(this.lastJumpElev) || Math.abs(camElev - this.lastJumpElev) > 0.04));

      if (changed) {
        this.lastJumpLng = camLng;
        this.lastJumpLat = camLat;
        this.lastJumpBearing = this.currentBearing;
        this.lastJumpPitch = this.currentPitch;
        this.lastJumpZoom = this.currentZoom;
        if (camElev !== undefined) this.lastJumpElev = camElev;
        this.map.jumpTo({
          center: [camLng, camLat],
          elevation: camElev,
          bearing: this.currentBearing,
          pitch: this.currentPitch,
          zoom: this.currentZoom,
        });
      } else if (!this.modalPaused) {
        this.map.triggerRepaint();
      }
    } else {
      this.cameraOccluded = false;
      const bearing = this.map.getBearing();
      const pitch = this.map.getPitch();
      const zoom = this.map.getZoom();

      const changed =
        Number.isNaN(this.lastJumpLng) ||
        Math.abs(lng - this.lastJumpLng) > 1e-7 ||
        Math.abs(lat - this.lastJumpLat) > 1e-7 ||
        Math.abs(bearing - this.lastJumpBearing) > 0.02 ||
        Math.abs(pitch - this.lastJumpPitch) > 0.02 ||
        Math.abs(zoom - this.lastJumpZoom) > 0.0005 ||
        (camElev !== undefined && (Number.isNaN(this.lastJumpElev) || Math.abs(camElev - this.lastJumpElev) > 0.04));

      if (changed) {
        this.lastJumpLng = lng;
        this.lastJumpLat = lat;
        this.lastJumpBearing = bearing;
        this.lastJumpPitch = pitch;
        this.lastJumpZoom = zoom;
        if (camElev !== undefined) this.lastJumpElev = camElev;
        this.map.jumpTo({
          center: [lng, lat],
          elevation: camElev,
        });
      } else if (!this.modalPaused) {
        this.map.triggerRepaint();
      }
    }
  }

  public flyToNeighborhood(
    id: NeighborhoodId,
    targetLng?: number,
    targetLat?: number,
    onArrive?: () => void,
    bearingDeg?: number,
  ): void {
    const hood = NEIGHBORHOOD_BY_ID[id];
    const angleTarget = LOOK_ANGLE_TARGETS[this.lookAngle];
    const bearing = bearingDeg ?? hood.bearing;

    if (this.activeFlyEndHandler) {
      this.map.off('moveend', this.activeFlyEndHandler);
      this.activeFlyEndHandler = null;
    }
    this.map.stop();

    this.flying = true;
    this.resetJumpCache();
    this.currentBearing = bearing;
    this.cameraPullback = 0;
    this.cameraOccluded = false;

    const targetZoom =
      this.cameraMode === 'third-person'
        ? angleTarget.zoom
        : this.cameraMode === 'chase'
          ? 18.0
          : 16.9;
    const targetPitch =
      this.cameraMode === 'third-person'
        ? angleTarget.pitch
        : this.cameraMode === 'chase'
          ? 58
          : 0;
    const targetLookAheadM =
      this.cameraMode === 'third-person'
        ? angleTarget.lookAheadM
        : this.cameraMode === 'chase'
          ? 7
          : 0;

    this.currentPitch = targetPitch;
    this.currentZoom = targetZoom;
    this.currentLookAheadM = targetLookAheadM;

    const baseLng = targetLng ?? hood.lng;
    const baseLat = targetLat ?? hood.lat;
    const headingRad = (bearing * Math.PI) / 180;
    const flyCenterLng =
      baseLng + (Math.sin(headingRad) * targetLookAheadM) / METERS_PER_DEG_LNG;
    const flyCenterLat =
      baseLat + (Math.cos(headingRad) * targetLookAheadM) / METERS_PER_DEG_LAT;

    this.pendingOnArrive = onArrive ?? null;
    const handleEnd = () => {
      if (this.activeFlyEndHandler !== handleEnd) return;
      this.activeFlyEndHandler = null;
      this.flying = false;
      this.resetJumpCache();
      this.map.off('moveend', handleEnd);
      const cb = this.pendingOnArrive;
      this.pendingOnArrive = null;
      cb?.();
    };
    this.activeFlyEndHandler = handleEnd;
    this.map.on('moveend', handleEnd);

    this.map.flyTo({
      center: [flyCenterLng, flyCenterLat],
      zoom: targetZoom,
      pitch: targetPitch,
      bearing,
      speed: 1.5,
      curve: 1.4,
      essential: true,
    });
  }

  public retargetFly(
    id: NeighborhoodId,
    targetLng: number,
    targetLat: number,
    bearingDeg?: number,
  ): void {
    if (!this.flying) return;
    const savedArrive = this.pendingOnArrive ?? undefined;
    this.pendingOnArrive = null;
    this.flyToNeighborhood(id, targetLng, targetLat, savedArrive, bearingDeg);
  }

  private cancelPendingSatelliteTransition(): void {
    if (this.pendingSatelliteCancel) {
      this.pendingSatelliteCancel();
      this.pendingSatelliteCancel = null;
    }
  }

  private setStylizedLayersVisible(visible: boolean): void {
    if (this.map.getLayer('background')) {
      this.map.setPaintProperty(
        'background',
        'background-color',
        visible ? '#cbc3b6' : '#231f1b',
      );
    }
    for (const id of STYLIZED_GROUND_LAYER_IDS) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
      }
    }
    if (this.map.getLayer('road-subtle-casing')) {
      this.map.setLayoutProperty(
        'road-subtle-casing',
        'visibility',
        visible ? 'none' : 'visible',
      );
    }
  }

  private applyGroundModeVisibility(): void {
    this.cancelPendingSatelliteTransition();
    const isSatellite = this.groundMode === 'satellite';
    if (!isSatellite) {
      if (this.map.getLayer('satellite-base')) {
        this.map.setLayoutProperty('satellite-base', 'visibility', 'none');
      }
      this.setStylizedLayersVisible(true);
      return;
    }

    // Make satellite tiles visible immediately so Esri imagery starts loading,
    // while keeping stylized ground visible until tiles are ready (no blank flash).
    if (this.map.getLayer('satellite-base')) {
      this.map.setLayoutProperty('satellite-base', 'visibility', 'visible');
    }

    if (this.map.getSource('esri-satellite') && this.map.isSourceLoaded('esri-satellite')) {
      this.setStylizedLayersVisible(false);
      return;
    }

    const finishSatelliteSwap = () => {
      this.cancelPendingSatelliteTransition();
      if (this.groundMode !== 'satellite') return;
      this.setStylizedLayersVisible(false);
      this.map.triggerRepaint();
    };

    const onSourceData = (e: maplibregl.MapSourceDataEvent) => {
      if (e.sourceId !== 'esri-satellite') return;
      if (this.map.isSourceLoaded('esri-satellite')) {
        finishSatelliteSwap();
      }
    };

    const onIdle = () => {
      if (this.map.isSourceLoaded('esri-satellite')) {
        finishSatelliteSwap();
      }
    };

    const fallbackTimer = window.setTimeout(finishSatelliteSwap, 1500);
    this.map.on('sourcedata', onSourceData);
    this.map.on('idle', onIdle);
    this.pendingSatelliteCancel = () => {
      window.clearTimeout(fallbackTimer);
      this.map.off('sourcedata', onSourceData);
      this.map.off('idle', onIdle);
    };
  }

  public toggleGroundStyle(): GroundMode {
    this.groundMode = this.groundMode === 'stylized' ? 'satellite' : 'stylized';
    this.applyGroundModeVisibility();
    this.map.triggerRepaint();
    return this.groundMode;
  }

  public toggleLookAngle(): LookAngle {
    this.lookAngle = this.lookAngle === 'forward' ? 'down' : 'forward';
    this.cameraPullback = 0;
    this.resetJumpCache();
    return this.lookAngle;
  }

  public toggle3DBuildings(): boolean {
    this.show3DBuildings = !this.show3DBuildings;
    this.layer3D?.setBuildingsVisible(this.show3DBuildings);
    return this.show3DBuildings;
  }

  public cycleCameraMode(): CameraMode {
    this.resetJumpCache();
    if (this.activeFlyEndHandler) {
      this.map.off('moveend', this.activeFlyEndHandler);
      this.activeFlyEndHandler = null;
    }
    this.pendingOnArrive = null;
    this.map.stop();

    // Sync tracked camera state from live MapLibre transform so mode changes never jolt
    this.currentPitch = this.map.getPitch();
    this.currentZoom = this.map.getZoom();
    this.currentBearing = this.map.getBearing();
    this.cameraPullback = 0;

    if (this.cameraMode === 'third-person') {
      this.cameraMode = 'chase';
      this.flying = false;
    } else if (this.cameraMode === 'chase') {
      this.cameraMode = 'overhead';
      this.cameraOccluded = false;
      this.currentLookAheadM = 0;
      this.flying = true;
      const handleEnd = () => {
        if (this.activeFlyEndHandler !== handleEnd) return;
        this.activeFlyEndHandler = null;
        this.flying = false;
        this.resetJumpCache();
        this.map.off('moveend', handleEnd);
      };
      this.activeFlyEndHandler = handleEnd;
      this.map.on('moveend', handleEnd);
      this.map.easeTo({ pitch: 0, zoom: 16.9, bearing: 0, duration: 480 });
    } else {
      this.cameraMode = 'third-person';
      this.cameraOccluded = false;
      this.currentLookAheadM = 0;
      this.flying = false;
    }
    return this.cameraMode;
  }

  public resize(): void {
    this.map.resize();
    this.cachedCanvasH = this.map.getCanvas().clientHeight || window.innerHeight || 720;
  }

  public getCameraSnapshot(playerLng: number, playerLat: number): {
    camDxM: number;
    camDzM: number;
    bearing: number;
    pitch: number;
    zoom: number;
    cameraMode: CameraMode;
    lookAngle: LookAngle;
    groundMode: GroundMode;
    show3D: boolean;
    occluded: boolean;
  } {
    const center = this.map.getCenter();
    const camDxM = (center.lng - playerLng) * METERS_PER_DEG_LNG;
    const camDzM = -(center.lat - playerLat) * METERS_PER_DEG_LAT;
    return {
      camDxM,
      camDzM,
      bearing: this.map.getBearing(),
      pitch: this.map.getPitch(),
      zoom: this.map.getZoom(),
      cameraMode: this.cameraMode,
      lookAngle: this.lookAngle,
      groundMode: this.groundMode,
      show3D: this.show3DBuildings,
      occluded: this.cameraOccluded,
    };
  }

  public applyReplayState(params: {
    playerLng: number;
    playerLat: number;
    camDxM: number;
    camDzM: number;
    bearing: number;
    pitch: number;
    zoom: number;
    groundY: number;
    cameraMode: CameraMode;
    lookAngle: LookAngle;
    groundMode: GroundMode;
    show3D: boolean;
    occluded: boolean;
    freeInspect: boolean;
  }): void {
    if (this.activeFlyEndHandler) {
      this.map.off('moveend', this.activeFlyEndHandler);
      this.activeFlyEndHandler = null;
    }
    this.flying = false;
    this.cameraMode = params.cameraMode;
    this.lookAngle = params.lookAngle;
    this.cameraOccluded = params.occluded;
    this.currentCamElev = params.groundY;

    if (this.show3DBuildings !== params.show3D) {
      this.show3DBuildings = params.show3D;
      this.layer3D?.setBuildingsVisible(params.show3D);
    }
    if (this.groundMode !== params.groundMode) {
      this.groundMode = params.groundMode;
      this.applyGroundModeVisibility();
    }

    if (params.freeInspect) {
      this.map.triggerRepaint();
      return;
    }

    const camLng = params.playerLng + params.camDxM / METERS_PER_DEG_LNG;
    const camLat = params.playerLat - params.camDzM / METERS_PER_DEG_LAT;
    this.currentBearing = params.bearing;
    this.currentPitch = params.pitch;
    this.currentZoom = params.zoom;

    const changed =
      Number.isNaN(this.lastJumpLng) ||
      Math.abs(camLng - this.lastJumpLng) > 1e-7 ||
      Math.abs(camLat - this.lastJumpLat) > 1e-7 ||
      Math.abs(params.bearing - this.lastJumpBearing) > 0.02 ||
      Math.abs(params.pitch - this.lastJumpPitch) > 0.02 ||
      Math.abs(params.zoom - this.lastJumpZoom) > 0.0005 ||
      Number.isNaN(this.lastJumpElev) ||
      Math.abs(params.groundY - this.lastJumpElev) > 0.04;

    if (changed) {
      this.lastJumpLng = camLng;
      this.lastJumpLat = camLat;
      this.lastJumpBearing = params.bearing;
      this.lastJumpPitch = params.pitch;
      this.lastJumpZoom = params.zoom;
      this.lastJumpElev = params.groundY;
      this.map.jumpTo({
        center: [camLng, camLat],
        elevation: params.groundY,
        bearing: params.bearing,
        pitch: params.pitch,
        zoom: params.zoom,
      });
    } else {
      this.map.triggerRepaint();
    }
  }

  public setReplayFreeInspect(free: boolean): void {
    if (free) {
      this.map.dragPan.enable();
      this.map.dragRotate.enable();
      this.map.touchZoomRotate.enable();
      this.map.doubleClickZoom.enable();
    } else {
      this.map.dragPan.disable();
      this.map.dragRotate.disable();
      this.map.touchZoomRotate.disable();
      this.map.doubleClickZoom.disable();
      this.resetJumpCache();
    }
  }
}
