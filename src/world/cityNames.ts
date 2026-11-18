/**
 * Made-up town names for the name shuffler (the 🎲 beside a place's or a city's name): a root and an ending
 * ("Oakford", "Stonehaven"), now and then a two-word form ("Port Elmwood", "Cedar Falls", "Mount Ashby").
 * Plausible and generic on purpose; a short list of famous real cities the parts could spell is never given.
 */

const ROOTS = [
  'Oak', 'River', 'Stone', 'Maple', 'Ash', 'Clear', 'North', 'Fair', 'Silver', 'Elm', 'Pine', 'Cedar', 'Brook', 'Willow',
  'Red', 'Green', 'Lake', 'Hill', 'Birch', 'Alder', 'Hazel', 'Rose', 'Fox', 'Wolf', 'Hawk', 'Crane', 'Mill', 'Kings',
  'Queens', 'East', 'West', 'South', 'Glen', 'Marsh', 'Moss', 'Fern', 'Thorn', 'Holly', 'Iron', 'Copper', 'Gold', 'Amber',
  'Bright', 'Still', 'Deep', 'High', 'Long', 'Broad', 'Wind', 'Rain', 'Frost', 'Sun', 'Bay', 'Cliff', 'Shore', 'Sand',
  'Clay', 'Chalk', 'Flint', 'Heather', 'Linden', 'Juniper', 'Aspen', 'Larch', 'Rowan', 'Briar', 'Wheat', 'Barley', 'Apple',
  'Cherry', 'Plum', 'Mead', 'Bell', 'Swan', 'Raven', 'Otter', 'Beaver', 'Elk', 'Deer', 'Hart', 'Wren', 'Lark',
];

const ENDINGS = [
  'ton', 'ville', 'field', 'ford', 'burg', 'wood', 'port', 'dale', 'haven', 'bridge', 'crest', 'view', 'mouth', 'brook',
  'ridge', 'stead', 'wick', 'by', 'mere', 'moor', 'gate', 'well', 'worth', 'bury', 'combe', 'hurst', 'leigh', 'side',
  'vale', 'mont', 'holm', 'hollow', 'shire', 'water', 'land', 'ham', 'thorpe', 'cliff', 'bank', 'march',
];

/** Two-word forms: `{}` is the one-word name. */
const FORMS = [
  'Port {}', 'New {}', '{} Falls', '{} Springs', '{} Heights', 'Lake {}', 'Mount {}', '{} Junction', '{} Park', '{} Harbor',
  'Fort {}', '{} Crossing', 'East {}', 'West {}', '{} Hills', 'Upper {}', 'Little {}', '{} Grove', '{} Bend', '{} Landing',
];

/** Famous real places the parts could spell, never offered (lower case). */
const FAMOUS = new Set([
  'springfield', 'portland', 'bridgeport', 'greenville', 'fairfield', 'oakland', 'riverside', 'clearwater', 'stoneham',
  'ashford', 'redwood', 'greenwich', 'kingston', 'hollywood', 'bayside', 'oakville', 'richmond', 'southampton', 'northampton',
  'westminster', 'eastbourne', 'westport', 'newport', 'brookline', 'greenwood', 'lakewood', 'pinewood', 'silverton',
  'brighton', 'kingsport', 'ironton', 'new haven', 'new port', 'new ham', 'mount vernon', 'lake placid', 'palm springs',
  'colorado springs', 'niagara falls', 'sioux falls', 'fort worth', 'fort lauderdale', 'new york', 'new orleans',
  'new jersey', 'new london', 'port royal', 'sandhurst', 'goldcoast', 'sunland', 'mapleton', 'elmwood', 'westwood',
  'eastwood', 'northwood', 'southport', 'ashland', 'oakham', 'redditch', 'holmfirth', 'deerfield', 'glendale', 'wheaton',
  'shoreditch', 'baytown', 'stonehenge', 'swansea', 'cherbourg', 'applegate', 'marshfield', 'kingsbridge', 'wolfsburg',
  'hamburg', 'sunderland', 'cliffside', 'longview', 'highland', 'woodbridge', 'stamford', 'stanford', 'bradford', 'oxford',
  'redmond', 'raleigh', 'hartford', 'wrenham', 'bellevue', 'belleville', 'swanton', 'beaverton', 'foxborough',
]);

const MAX = 24; // (well inside the 32 letters a place's name may have)

function pick<T>(a: readonly T[], rng: () => number): T {
  return a[Math.min(a.length - 1, Math.floor(rng() * a.length))];
}

/** A root and an ending, without a doubled letter at the join being three ("Hilll") or the ending echoing the root. */
function oneWord(rng: () => number): string {
  for (;;) {
    const r = pick(ROOTS, rng), e = pick(ENDINGS, rng);
    if (r.toLowerCase().endsWith(e) || e.startsWith(r.toLowerCase())) continue;
    // (Hill + leigh: "Hilleigh" reads better than "Hillleigh")
    const word = r.at(-1) === e[0] && r.at(-2) === e[0] ? r + e.slice(1) : r + e;
    return word;
  }
}

/**
 * A made-up town name. `rng` returns numbers in [0, 1) (Math.random by default); `not` is a name not to give back,
 * usually the one in the field now (compared ignoring case and spaces at the ends).
 */
export function randomCityName(rng: () => number = Math.random, not?: string): string {
  const avoid = not?.trim().toLowerCase();
  let last = '';
  for (let tries = 0; tries < 50; tries++) {
    const base = oneWord(rng);
    const name = rng() < 0.3 ? pick(FORMS, rng).replace('{}', base) : base;
    last = name;
    const low = name.toLowerCase();
    if (name.length > MAX || FAMOUS.has(low) || FAMOUS.has(base.toLowerCase()) || low === avoid) continue;
    return name;
  }
  return last.toLowerCase() === avoid ? `${last} Park` : last; // (an rng that keeps giving the same answer)
}

/** A seeded rng for tests and repeatable picks (mulberry32). */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
