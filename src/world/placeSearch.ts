/**
 * Finding a place by what someone types: accents and case don't matter, number words and ordinals read as digits, common
 * abbreviations stand for their words, initials find a name, and a typo or two is forgiven. Then the best kind of match first,
 * and the biggest place first within it. Used by the server's gazetteer of real places (server/realPlaces.ts, GET /api/places).
 *
 * Ported from tinyworlds (github.com/nihey/tinyworlds, tinyworlds-frontend/src/map/search.ts and search-rules.ts), under its
 * licence:
 *
 *   MIT License
 *
 *   Copyright (c) 2026 Nihey Takizawa
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
 *   files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
 *   modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 *   Software is furnished to do so, subject to the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 *   Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 *   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 *   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
 *   ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * Changed here. The rules are English only (place names, not a city's streets), with whole queries that stand for a name ("nyc");
 * letters NFD leaves whole (ß, æ, ø, ł...) are spelled out; a place may have a second name to be found by. And it is built for a
 * gazetteer of 100,000 places and more on a server, where scanning every place for every keystroke took 60 ms, and a second with
 * typos: the words of every name are kept once, in order, with the places each is in, so a query only looks at the places that
 * have a word it could match (by prefix, inside a word, or one typo away, looked up as the edits of the query word), and judges
 * those as tinyworlds does. It looks in three passes, each only if the one before hasn't filled the list with matches better than
 * the next could find: words the query's words start (every match of tier 4 and up is one of those), then words they are inside of,
 * then words a typo away. So what it finds is what tinyworlds would, in a few milliseconds. And a caller may lift some places' rank
 * within a tier (nearness: server/realPlaces.ts).
 */

/** How a language writes names, as far as the search needs to know. */
export interface SearchRules {
  /** What "&" is read as. */
  and: string;
  /** Words replaced by digits in names and queries alike: "fifth" → "5". */
  numberWords: Record<string, string>;
  /** Strips the ordinal ending from a number: "42nd" → "42". */
  ordinal: RegExp | null;
  /**
   * A query word also matches as any of these. An entry starting with "=" must be a whole word of the name ("=xv" finds
   * "XV" but not "Xavier"); the others may also start one.
   */
  abbreviations: Record<string, string[]>;
  /** Whole queries that stand for a name: also searched for as that. */
  phrases: Record<string, string>;
  /** Small words left out when a name is reduced to its initials. */
  initialsSkip: string[];
}

export const EN_RULES: SearchRules = {
  and: 'and',
  numberWords: { first: '1', second: '2', third: '3', fourth: '4', fifth: '5', sixth: '6', seventh: '7', eighth: '8', ninth: '9', tenth: '10', eleventh: '11', twelfth: '12' },
  ordinal: /^(\d+)(st|nd|rd|th)$/,
  abbreviations: {
    st: ['saint', 'street'], ste: ['sainte'], sta: ['santa'], sto: ['santo'], s: ['san', 'sao', 'south'], ft: ['fort'], mt: ['mount', 'mont'], pt: ['port', 'point'],
    n: ['north'], e: ['east'], w: ['west'], hts: ['heights'], spgs: ['springs'], twp: ['township'], is: ['island'], isl: ['island'], lk: ['lake'], cty: ['city'],
  },
  phrases: { nyc: 'new york', la: 'los angeles', sf: 'san francisco', dc: 'washington', uk: 'united kingdom', us: 'united states', usa: 'united states', uae: 'united arab emirates', drc: 'democratic republic of the congo', stp: 'saint petersburg', rio: 'rio de janeiro' },
  initialsSkip: ['of', 'the', 'and', 'at', 'for', 'in', 'on', 'de', 'la', 'le', 'du', 'des', 'di', 'da', 'do', 'del', 'van', 'von'],
};

/** Letters that NFD doesn't take apart, spelled the way they're typed without them. */
const SPELLED: Record<string, string> = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'ł': 'l', 'þ': 'th', 'ı': 'i', 'ħ': 'h', 'ŧ': 't', 'ŋ': 'ng', 'ĸ': 'k' };
const UNSPELLED = new RegExp(`[${Object.keys(SPELLED).join('')}]`, 'g');

/** Lowercase, unaccented, punctuation-free; ordinals and number words become digits. */
export function normalize(text: string, rules: SearchRules = EN_RULES): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(UNSPELLED, (c) => SPELLED[c])
    .replace(/&/g, ` ${rules.and} `)
    .replace(/['\u2019.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => rules.numberWords[w] ?? (rules.ordinal ? w.replace(rules.ordinal, '$1') : w))
    .join(' ');
}

/** Edit distance (insert, delete, substitute, swap neighbours), abandoned once it passes `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

export const typosAllowed = (len: number): number => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

/** How well one query word matches one word: 3 starts it, 2 is inside it, 1 with a typo (if allowed), 0 not. */
function wordMatch(token: string, word: string, typos: boolean): 0 | 1 | 2 | 3 {
  if (word.startsWith(token)) return 3;
  if (token.length >= 2 && word.includes(token)) return 2;
  const max = typos ? typosAllowed(token.length) : 0;
  if (max > 0) {
    // (against the start of the word, so "brodway" finds "broadway" and "willamsb" finds "williamsburg")
    for (let len = token.length - 1; len <= token.length + 1; len++) {
      if (len < 1 || len > word.length) continue;
      if (editDistance(token, word.slice(0, len), max) <= max) return 1;
    }
  }
  return 0;
}

/**
 * Match quality, best first. Results are ordered by tier, then by the place's rank.
 *   6  the name is the query
 *   5  the name starts with the query
 *   4  every query word starts a word of the name
 *   3  every query word is found (inside a word, in the context line, or as initials)
 *   2  every query word is found allowing a typo
 */
export type MatchTier = 2 | 3 | 4 | 5 | 6;

/** The query as matched: normalized, and each of its words with what else it may stand for. */
interface Query { text: string; tokens: string[][] }

/** How one name (normalized, and its words) matches a query, with the place's context line's words: tinyworlds' rules. */
export function tierOf(name: string, words: readonly string[], context: readonly string[], q: Query, typos: boolean, initialsSkip: ReadonlySet<string>): MatchTier | 0 {
  if (name === q.text) return 6;
  if (name.startsWith(q.text)) return 5;

  let worst = 3; // (the weakest word match decides the tier)
  let inName = false;
  for (const alternates of q.tokens) {
    let best = 0;
    let bestInName = false;
    for (const alternate of alternates) {
      // ("=xv" is an alternate that only counts as a whole word)
      const whole = alternate.startsWith('=');
      const token = whole ? alternate.slice(1) : alternate;
      for (const word of words) {
        const m = whole ? (word === token ? 3 : 0) : wordMatch(token, word, typos);
        if (m > best || (m === best && m > 0 && !bestInName)) { best = m; bestInName = true; }
      }
      if (best < 3 && !whole) {
        // (the context line can settle a word, but never as well as the name does)
        for (const word of context) {
          const m = Math.min(wordMatch(token, word, typos), 2);
          if (m > best) { best = m; bestInName = false; }
        }
      }
    }
    if (best === 0) { worst = 0; break; }
    if (bestInName) inName = true;
    if (best < worst) worst = best;
  }
  if (worst > 0 && inName) return worst === 3 ? 4 : worst === 2 ? 3 : 2;

  // (initials: "slc" finds Salt Lake City)
  if (q.tokens.length === 1 && q.text.length >= 2 && q.text.length <= 6 && words.length > 1) {
    for (const i of initialsOf(words, initialsSkip)) if (i.startsWith(q.text)) return 3;
  }
  return 0;
}

/** A name's initials: all its words', and without the small ones ("moma" and "mma"). */
const initialsOf = (words: readonly string[], skip: ReadonlySet<string>): string[] => {
  const all = words.map((w) => w[0]).join(''), some = words.filter((w) => !skip.has(w)).map((w) => w[0]).join('');
  return some === all ? [all] : [all, some];
};

/** What the index is made from: a number of places, and each one's names, context line and rank (bigger first). */
export interface SearchSource {
  size: number;
  name(i: number): string;
  /** Another name to be found by, if it has one. */
  alt(i: number): string | undefined;
  context(i: number): string;
  rank(i: number): number;
}

export interface SearchHit { i: number; tier: MatchTier }

export interface SearchIndex {
  readonly size: number;
  /** The best matches, as places' numbers; `lift` raises a place's rank within its tier (nearness). */
  search(query: string, limit?: number, lift?: (i: number) => number): SearchHit[];
  /** The best-known places, for an empty search box. */
  suggest(limit?: number): number[];
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** Which words a query word is looked for in: those it starts; also those it is inside of; also those a typo away. */
type Pass = 'prefix' | 'inside' | 'typo';

/** Every string one edit from `t` (delete, swap neighbours, change, insert): what a word with a typo in it could start with. */
function oneEdit(t: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < t.length; i++) out.add(t.slice(0, i) + t.slice(i + 1));
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(0, i) + t[i + 1] + t[i] + t.slice(i + 2));
  for (let i = 0; i <= t.length; i++) for (const c of ALPHABET) {
    out.add(t.slice(0, i) + c + t.slice(i));
    if (i < t.length) out.add(t.slice(0, i) + c + t.slice(i + 1));
  }
  out.delete(t);
  return out;
}

export function createSearchIndex(src: SearchSource, rules: SearchRules = EN_RULES): SearchIndex {
  const N = src.size, initialsSkip = new Set(rules.initialsSkip);
  // Each place's names, normalized; its context line's words, kept once for every place with that line.
  const names: string[] = new Array(N), alts = new Map<number, string>(), ctxOf = new Uint32Array(N), ctxWords: string[][] = [], ctxIds = new Map<string, number>();
  // Every word, and the places it is a word of the name of, and the context lines it is a word of.
  const nameHas = new Map<string, number[]>(), ctxHas = new Map<string, number[]>(), ctxMembers: number[][] = [];
  const initials: [string, number][] = [];
  const addWords = (words: string[], i: number) => {
    for (const w of new Set(words)) (nameHas.get(w) ?? nameHas.set(w, []).get(w)!).push(i);
    if (words.length > 1) for (const s of initialsOf(words, initialsSkip)) initials.push([s, i]);
  };
  for (let i = 0; i < N; i++) {
    names[i] = normalize(src.name(i), rules);
    addWords(names[i].split(' ').filter(Boolean), i);
    const a = src.alt(i);
    if (a) { const n = normalize(a, rules); if (n && n !== names[i]) { alts.set(i, n); addWords(n.split(' ').filter(Boolean), i); } }
    const b = src.context(i);
    let c = ctxIds.get(b);
    if (c === undefined) {
      ctxIds.set(b, (c = ctxWords.length));
      ctxWords.push(b ? normalize(b, rules).split(' ').filter(Boolean) : []);
      ctxMembers.push([]);
      for (const w of new Set(ctxWords[c])) (ctxHas.get(w) ?? ctxHas.set(w, []).get(w)!).push(c);
    }
    ctxOf[i] = c;
    ctxMembers[c].push(i);
  }
  // (sorted, so the words a prefix starts are one run of them; the lists as typed arrays, which hold a hundred thousand places in little)
  const dict = [...new Set([...nameHas.keys(), ...ctxHas.keys()])].sort();
  const pack = (m: Map<string, number[]>) => dict.map((w) => (m.has(w) ? Uint32Array.from(m.get(w)!) : null));
  const placesOf = pack(nameHas), ctxsOf = pack(ctxHas), members = ctxMembers.map((m) => Uint32Array.from(m));
  nameHas.clear(); ctxHas.clear();
  initials.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const initialText = initials.map((x) => x[0]), initialPlace = Uint32Array.from(initials.map((x) => x[1]));
  initials.length = 0;
  const byRank = Array.from({ length: N }, (_, i) => i).sort((a, b) => src.rank(b) - src.rank(a) || src.name(a).localeCompare(src.name(b)));

  /** The first of a sorted list at or after `s`. */
  const lowerBound = (list: readonly string[], s: string) => { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m] < s) lo = m + 1; else hi = m; } return lo; };
  /** Each word of the dictionary that starts with `p`, by its number. */
  function* startingWith(p: string): Generator<number> { for (let k = lowerBound(dict, p); k < dict.length && dict[k].startsWith(p); k++) yield k; }

  /**
   * The places a query word could match in, as tinyworlds' rules allow it, by number, into `into`: by the words it starts, or also
   * those it is inside of, or also those a typo away.
   */
  function placesFor(alternates: string[], pass: Pass, into: Set<number>): void {
    const words = new Set<number>();
    for (const alternate of alternates) {
      if (alternate.startsWith('=')) { const k = lowerBound(dict, alternate.slice(1)); if (dict[k] === alternate.slice(1)) words.add(k); continue; }
      for (const k of startingWith(alternate)) words.add(k);
      if (pass !== 'prefix' && alternate.length >= 2) for (let k = 0; k < dict.length; k++) if (dict[k].includes(alternate)) words.add(k);
      const max = pass === 'typo' ? typosAllowed(alternate.length) : 0;
      if (max === 1) for (const v of oneEdit(alternate)) for (const k of startingWith(v)) words.add(k);
      else if (max === 2) {
        // (two edits are too many to list: every word that could be near enough is measured instead)
        for (let k = 0; k < dict.length; k++) { const w = dict[k]; if ((w[0] === alternate[0] || w[1] === alternate[1]) && wordMatch(alternate, w, true)) words.add(k); }
      }
    }
    for (const k of words) {
      const own = placesOf[k];
      if (own) for (const i of own) into.add(i);
      const ctx = ctxsOf[k];
      if (ctx) for (const c of ctx) for (const i of members[c]) into.add(i);
    }
  }

  /** The places that could match every word of the query (or its initials). */
  function candidates(q: Query, pass: Pass): Set<number> {
    let out: Set<number> | null = null;
    for (const alternates of q.tokens) {
      const these = new Set<number>();
      placesFor(alternates, pass, these);
      if (out) { const prev: Set<number> = out; out = new Set([...these].filter((i) => prev.has(i))); } else out = these;
      if (!out.size) break;
    }
    out ??= new Set();
    if (q.tokens.length === 1 && q.text.length >= 2 && q.text.length <= 6) for (let k = lowerBound(initialText, q.text); k < initialText.length && initialText[k].startsWith(q.text); k++) out.add(initialPlace[k]);
    return out;
  }

  /** A place's best tier over its names. */
  function tierOfPlace(i: number, q: Query, typos: boolean): MatchTier | 0 {
    const context = ctxWords[ctxOf[i]];
    let best = tierOf(names[i], names[i].split(' ').filter(Boolean), context, q, typos, initialsSkip);
    const a = alts.get(i);
    if (a !== undefined && best < 6) { const t = tierOf(a, a.split(' ').filter(Boolean), context, q, typos, initialsSkip); if (t > best) best = t; }
    return best;
  }

  const queryOf = (text: string): Query => ({ text, tokens: text.split(' ').map((t) => [t, ...(rules.abbreviations[t] ?? [])]) });

  return {
    size: N,
    search(rawQuery, limit = 8, lift) {
      const text = normalize(rawQuery, rules);
      if (!text) return [];
      const queries = [queryOf(text)];
      if (rules.phrases[text]) queries.unshift(queryOf(normalize(rules.phrases[text], rules)));
      const best = new Map<number, MatchTier>();
      const run = (pass: Pass) => {
        for (const q of queries) for (const i of candidates(q, pass)) {
          const tier = tierOfPlace(i, q, pass === 'typo');
          if (tier > (best.get(i) ?? 0)) best.set(i, tier as MatchTier);
        }
      };
      // (a match inside a word is tier 3 at best and a typo tier 2, so each pass only adds below a list the ones before have filled)
      run('prefix');
      if ([...best.values()].filter((t) => t >= 4).length < limit) run('inside');
      if (best.size < limit) run('typo');
      const hits = [...best].map(([i, tier]) => ({ i, tier, r: src.rank(i) + (lift ? lift(i) : 0) }));
      hits.sort((a, b) => b.tier - a.tier || b.r - a.r || src.name(a.i).length - src.name(b.i).length || src.name(a.i).localeCompare(src.name(b.i)));
      return hits.slice(0, limit).map(({ i, tier }) => ({ i, tier }));
    },
    suggest(limit = 6) {
      return byRank.slice(0, limit);
    },
  };
}
