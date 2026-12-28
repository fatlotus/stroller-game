import { VENUES } from './brooklynData';
import type { ErrandItem, ErrandListState, NeighborhoodId, Venue, VenueCategory } from './types';

export const JOG_WORKOUT_TARGET_SEC = 15;
export const JOG_WORKOUT_MIN_SPEED_MPS = 8;

export const ERRAND_CATEGORIES: ReadonlySet<VenueCategory> = new Set<VenueCategory>([
  'grocery',
  'post_office',
  'barber',
  'pharmacy',
  'cleaners',
  'gym',
]);

const LIST_TITLES = [
  'Morning Errands',
  'Saturday Hustle',
  'Afternoon Haul',
  'Power Parent Run',
  'Brooklyn Checklist',
  'Golden-Hour Dash',
];

const TASK_LABELS_BY_CATEGORY: Record<VenueCategory, string[]> = {
  grocery: [
    'Pick up groceries & oat milk',
    'Restock produce & sourdough',
    'Grab dinner groceries & fruit',
  ],
  post_office: [
    'Mail packages at Post Office',
    'Drop off returns & buy stamps',
    'Send priority cards & parcels',
  ],
  barber: [
    'Get a fresh haircut',
    'Sneak in a quick trim',
    'Grab a crisp barber line-up',
  ],
  pharmacy: [
    'Restock diapers & pick up Rx',
    'Grab wipes & baby drops',
    'Pick up pharmacy essentials',
  ],
  cleaners: [
    'Pick up dry cleaning',
    'Drop off coats at cleaners',
    'Grab pressed shirts & tailoring',
  ],
  gym: [
    'Squeeze in a workout',
    'Get a quick gym session in',
    'Fit in a neighborhood workout',
    'Break a sweat & work out',
  ],
  library: [
    'Return overdue library books',
    'Pick up board books & holds',
  ],
  cafe: [
    'Grab whole-bean espresso',
    'Pick up pastries for home',
  ],
  gallery: [
    'Swing by a quick culture stop',
    'Pick up a museum gift print',
  ],
  restaurant: [
    'Grab takeout dinner',
    'Pick up fresh pasta for tonight',
  ],
  playground: [
    'Burn toddler energy at the swings',
    'Hit the playground slides & sandbox',
    'Meet the parent group at the playground',
  ],
};

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function makeErrandItem(
  venue: Venue,
  listNumber: number,
  index: number,
): ErrandItem {
  const labels = TASK_LABELS_BY_CATEGORY[venue.category];
  const taskLabel = labels[(listNumber + index + Math.floor(Math.random() * labels.length)) % labels.length];
  const baseReward = ERRAND_CATEGORIES.has(venue.category) ? 350 : 300;
  const rewardPts = baseReward + Math.min(200, (listNumber - 1) * 50);

  return {
    id: `errand-${listNumber}-${index}-${venue.id}`,
    taskLabel,
    venueId: venue.id,
    venueName: venue.name,
    neighborhood: venue.neighborhood,
    category: venue.category,
    rewardPts,
    completed: false,
  };
}

/**
 * Generates a curated 4-errand To-Do List for the given neighborhood.
 * List #1 prioritizes iconic everyday errands (Groceries, Post Office, Workout/Gym, and Barber/Pharmacy/Cleaners).
 * Subsequent lists mix core errands with an occasional Brooklyn neighborhood bonus stop while avoiding
 * immediate repeats of previous venues where possible.
 */
export function generateErrandList(
  neighborhood: NeighborhoodId,
  listNumber: number,
  listsCleared: number,
  totalErrandsDone: number,
  recentVenueIds: ReadonlySet<string> = new Set(),
): ErrandListState {
  const hoodVenues = VENUES.filter((v) => v.neighborhood === neighborhood);
  const chosenVenues: Venue[] = [];
  const usedIds = new Set<string>();

  const pickByCategory = (cat: VenueCategory): Venue | null => {
    const matching = hoodVenues.filter((v) => v.category === cat && !usedIds.has(v.id));
    if (matching.length === 0) return null;
    const fresh = matching.filter((v) => !recentVenueIds.has(v.id));
    const pool = fresh.length > 0 ? fresh : matching;
    const picked = pickRandom(pool);
    usedIds.add(picked.id);
    return picked;
  };

  if (listNumber === 1) {
    // Signature opening checklist: Groceries, Post Office, Workout (Gym), and Barber/Pharmacy/Cleaners
    const fourthCore = pickRandom<VenueCategory>(['barber', 'pharmacy', 'cleaners']);
    const openingOrder: VenueCategory[] = ['grocery', 'post_office', 'gym', fourthCore];
    for (const cat of openingOrder) {
      const v = pickByCategory(cat);
      if (v) chosenVenues.push(v);
    }
  } else {
    // Always pick 3 distinct core errand categories + 1 either remaining core errand or neighborhood stop
    const coreCats = shuffle<VenueCategory>([
      'grocery',
      'post_office',
      'barber',
      'pharmacy',
      'cleaners',
      'gym',
    ]);
    for (let i = 0; i < 3; i++) {
      const v = pickByCategory(coreCats[i]);
      if (v) chosenVenues.push(v);
    }
    const bonusPool: VenueCategory[] =
      listNumber % 2 === 0
        ? [coreCats[3], 'playground', 'library', 'cafe']
        : [coreCats[3], coreCats[4], 'playground', 'restaurant', 'library'];
    for (const cat of shuffle(bonusPool)) {
      if (chosenVenues.length >= 4) break;
      const v = pickByCategory(cat);
      if (v) chosenVenues.push(v);
    }
  }

  // Fallback fill if any category was unexpectedly short
  if (chosenVenues.length < 4) {
    for (const v of shuffle(hoodVenues)) {
      if (chosenVenues.length >= 4) break;
      if (!usedIds.has(v.id)) {
        usedIds.add(v.id);
        chosenVenues.push(v);
      }
    }
  }

  const items = chosenVenues.map((v, idx) => makeErrandItem(v, listNumber, idx));
  const listTitle = LIST_TITLES[(listNumber - 1) % LIST_TITLES.length];
  const completionBonusPts = 1000 + Math.min(1000, (listNumber - 1) * 250);

  return {
    listNumber,
    listTitle,
    neighborhood,
    items,
    trackedItemId: items[0]?.id ?? null,
    completionBonusPts,
    completedCount: 0,
    totalCount: items.length,
    listsCleared,
    totalErrandsDone,
    nextListPending: false,
  };
}
