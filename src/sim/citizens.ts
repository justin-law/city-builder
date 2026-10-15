/**
 * Named citizens. Every resident who drives is already a person in the
 * simulation, known by a stable key (`building:household:driver`); this gives
 * them a name, worked out from that key so it never changes and needs no
 * saving: one family name per household, a first name each. You can pick one
 * and follow them through their day.
 */
const FIRST = ['Ada', 'Ben', 'Carla', 'Dev', 'Elena', 'Femi', 'Grace', 'Hugo', 'Iris', 'Jonas', 'Kai', 'Lena', 'Marco', 'Nia', 'Omar', 'Priya', 'Quinn', 'Rosa', 'Sam', 'Tara', 'Uma', 'Victor', 'Wen', 'Yara', 'Zoe', 'Alex', 'Bea', 'Cyril', 'Dina', 'Eli', 'Fran', 'Gus', 'Hana', 'Ivan', 'June', 'Kofi', 'Lily', 'Milo', 'Noor', 'Otto', 'Pia', 'Raj', 'Sofia', 'Theo', 'Vera', 'Will', 'Ximena', 'Yusuf'];
const LAST = ['Abbott', 'Baker', 'Castillo', 'Dubois', 'Eriksen', 'Fischer', 'Garcia', 'Hughes', 'Ito', 'Jensen', 'Kowalski', 'Lindqvist', 'Moreau', 'Nakamura', 'Okafor', 'Patel', 'Quinlan', 'Rossi', 'Schmidt', 'Tanaka', 'Underwood', 'Varga', 'Walsh', 'Xu', 'Yilmaz', 'Zhang', 'Almeida', 'Brennan', 'Costa', 'Delgado', 'Evans', 'Farah', 'Gomez', 'Haddad', 'Ivanova', 'Kim', 'Larsen', 'Mensah', 'Novak', "O'Brien", 'Petrov', 'Reyes', 'Silva', 'Torres', 'Vasquez', 'Weber', 'Young', 'Zimmer'];

function hash(s: string): number {
  let h = 2166136261;
  for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** The name of the resident with this key (`building:household:driver`), or null for a vehicle that isn't a person. */
export function citizenName(key: string): string | null {
  const m = /^(\d+):(\d+):(\d+)$/.exec(key);
  if (!m) return null;
  return `${FIRST[hash(key) % FIRST.length]} ${LAST[hash(`${m[1]}:${m[2]}`) % LAST.length]}`;
}

/** The key of the first driver of household h in building b (the one a building's list of residents offers to follow). */
export const residentKey = (building: number, household: number, driver = 0) => `${building}:${household}:${driver}`;

/** About a's age, from the key (for colour). */
export const citizenAge = (key: string) => 19 + (hash(`age:${key}`) % 60);

/** What the page is told about the citizen being followed. */
export interface CitizenInfo {
  key: string;
  name: string;
  age: number;
  /** Vehicle index this tick (positions are in the 'cars' buffer at 4 × this). */
  index: number;
  /** In a car on the road (the camera follows the car), or somewhere (the camera goes to that building). */
  driving: boolean;
  doing: string;
  home: number;
  /** Building ids, or -1. */
  work: number;
  at: number;
  dest: number;
  /** Bus or tram line ridden or waited for (route id), or -1. */
  line: number;
  /** Trips made today, and how long the last one took (seconds). */
  trips: number;
  lastTrip: number;
}
