import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { Energy } from '../server/energy';
import { startFront } from '../server/front';
import { nearOf, RealPlaces, RealPlacesSearch, type RealPlace } from '../server/realPlaces';
import { createSearchIndex, editDistance, EN_RULES, normalize, tierOf, typosAllowed, type MatchTier } from '../src/world/placeSearch';

/** A place in these tests: its name, another, its context line and its rank. */
type Searchable = { n: string; alt?: string; b?: string; r: number };

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('normalizing what is typed and what places are called', () => {
  it('drops accents, case and punctuation, and spells out the letters that have no accent to drop', () => {
    expect(normalize('São Paulo')).toBe('sao paulo');
    expect(normalize('Łódź')).toBe('lodz');
    expect(normalize('Straße')).toBe('strasse');
    expect(normalize('Ærøskøbing')).toBe('aeroskobing');
    expect(normalize("Ta'izz")).toBe('taizz');
    expect(normalize('St. John’s')).toBe('st johns');
    expect(normalize('Saint-Denis')).toBe('saint denis');
    expect(normalize('Trinidad & Tobago')).toBe('trinidad and tobago');
  });

  it('reads ordinals and number words as digits', () => {
    expect(normalize('Fifth Avenue')).toBe('5 avenue');
    expect(normalize('42nd Street')).toBe('42 street');
    expect(normalize('1st')).toBe('1');
  });

  it('measures typos, a swap of neighbours counting once, and gives up past the most', () => {
    expect(editDistance('london', 'londn', 2)).toBe(1);
    expect(editDistance('paris', 'pairs', 2)).toBe(1);
    expect(editDistance('tokyo', 'tokio', 2)).toBe(1);
    expect(editDistance('abcdef', 'uvwxyz', 2)).toBe(3);
    expect(typosAllowed(3)).toBe(0);
    expect(typosAllowed(5)).toBe(1);
    expect(typosAllowed(9)).toBe(2);
  });
});

/** A small list searched by name: what the index is made from. */
const listOf = (places: Searchable[]) => createSearchIndex({ size: places.length, name: (i) => places[i].n, alt: (i) => places[i].alt, context: (i) => places[i].b ?? '', rank: (i) => places[i].r });
const names = (places: Searchable[], q: string, limit = 8) => listOf(places).search(q, limit).map((h) => places[h.i].n);

describe('searching places', () => {
  const towns: Searchable[] = [
    { n: 'London', b: 'England, United Kingdom', r: 6.9 },
    { n: 'London', b: 'Ontario, Canada', r: 5.6 },
    { n: 'Londonderry', b: 'Northern Ireland, United Kingdom', r: 4.9 },
    { n: 'Londrina', b: 'Paraná, Brazil', r: 5.8 },
    { n: 'East London', b: 'Eastern Cape, South Africa', r: 5.4 },
    { n: 'New York', b: 'United States', r: 6.9 },
    { n: 'New York Mills', b: 'Minnesota, United States', r: 3.1 },
    { n: 'Saint Petersburg', b: 'Russia', r: 6.7 },
    { n: 'Salt Lake City', b: 'Utah, United States', r: 5.3 },
    { n: 'München', alt: 'Munich', b: 'Bavaria, Germany', r: 6.2 },
    { n: 'Tokyo', b: 'Japan', r: 7.1 },
    { n: 'Kingston upon Hull', b: 'England, United Kingdom', r: 5.4 },
    { n: 'Philadelphia', b: 'Pennsylvania, United States', r: 6.2 },
  ];

  it('puts the name itself first, then names it starts, then names whose words it starts, then the rest, the biggest first in each', () => {
    expect(names(towns, 'london')).toEqual(['London', 'London', 'Londonderry', 'East London']);
    expect(names(towns, 'lond')).toEqual(['London', 'Londrina', 'London', 'Londonderry', 'East London']);
    const hits = listOf(towns).search('london');
    expect(hits.map((h) => h.tier)).toEqual([6, 6, 5, 4]);
  });

  it('finds a word of the place\'s context only with one of its name', () => {
    // ("london england": London's own context says England; Ontario's doesn't)
    expect(names(towns, 'london england')).toEqual(['London']);
    expect(names(towns, 'england')).toEqual([]);
  });

  it('forgives a typo, below every exact match', () => {
    // (all a typo away, so by size alone)
    expect(names(towns, 'londn')).toEqual(['London', 'Londrina', 'London', 'East London', 'Londonderry']);
    expect(listOf(towns).search('londn')[0].tier).toBe(2);
    expect(names(towns, 'philadelpia')).toEqual(['Philadelphia']);
    expect(names(towns, 'tokio')).toEqual(['Tokyo']);
  });

  it('finds a place by its other name, its initials, an abbreviation and a whole query that stands for a name', () => {
    expect(names(towns, 'munich')).toEqual(['München']);
    expect(names(towns, 'slc')).toEqual(['Salt Lake City']);
    expect(names(towns, 'kuh')).toEqual(['Kingston upon Hull']); // (without "upon": all its words' are "kuh", the rest "kh")
    expect(names(towns, 'st petersburg')).toEqual(['Saint Petersburg']);
    expect(names(towns, 'nyc')[0]).toBe('New York');
  });

  it('lifts what the caller says within a tier, never above a better one', () => {
    const idx = listOf(towns), ontario = (i: number) => (towns[i].b?.includes('Ontario') ? 2 : 0);
    expect(idx.search('london', 8, ontario).map((h) => towns[h.i].b)).toEqual(['Ontario, Canada', 'England, United Kingdom', 'Northern Ireland, United Kingdom', 'Eastern Cape, South Africa']);
    expect(idx.search('londo', 2, (i) => (towns[i].n === 'East London' ? 10 : 0)).map((h) => towns[h.i].n)).toEqual(['London', 'London']);
  });

  it('answers nothing for nothing, and suggests the biggest', () => {
    expect(names(towns, '  ')).toEqual([]);
    expect(names(towns, '!!')).toEqual([]);
    expect(listOf(towns).suggest(2).map((i) => towns[i].n)).toEqual(['Tokyo', 'London']);
  });

  /**
   * The index only judges the places that have a word a query could match; tinyworlds judged every place. Over a list of made-up
   * names and many queries, the two must find the same (the brute force here is tinyworlds' loop, with this port's rules).
   */
  it('finds what judging every place would', () => {
    const syll = ['lon', 'don', 'par', 'is', 'new', 'york', 'san', 'ta', 'ma', 'ri', 'ber', 'lin', 'mos', 'cow', 'ki', 'ev', 'st', 'port', 'land', 'ville', 'burg', 'ton'];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const word = () => Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => syll[Math.floor(rnd() * syll.length)]).join('');
    const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
    const list: Searchable[] = Array.from({ length: 600 }, () => ({
      n: Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => cap(word())).join(rnd() < 0.2 ? ' of ' : ' '),
      ...(rnd() < 0.1 ? { alt: cap(word()) } : {}),
      b: rnd() < 0.7 ? `${cap(word())}, ${cap(word())}` : '',
      r: Math.round(rnd() * 70) / 10,
    }));
    const idx = listOf(list), skip = new Set(EN_RULES.initialsSkip);
    const brute = (raw: string, limit: number) => {
      const text = normalize(raw);
      const queries = [text, ...(EN_RULES.phrases[text] ? [normalize(EN_RULES.phrases[text])] : [])].map((t) => ({ text: t, tokens: t.split(' ').map((x) => [x, ...(EN_RULES.abbreviations[x] ?? [])]) }));
      const judge = (typos: boolean) => list.map((p) => {
        let best: MatchTier | 0 = 0;
        for (const n of [p.n, ...(p.alt ? [p.alt] : [])]) for (const q of queries) {
          const nn = normalize(n), t = tierOf(nn, nn.split(' ').filter(Boolean), normalize(p.b ?? '').split(' ').filter(Boolean), q, typos, skip);
          if (t > best) best = t;
        }
        return best;
      });
      const exact = judge(false);
      let tiers = exact;
      if (exact.filter(Boolean).length < limit) { const typo = judge(true); tiers = exact.map((t, i) => t || typo[i]); }
      return tiers.map((tier, i) => ({ i, tier })).filter((h) => h.tier)
        .sort((a, b) => b.tier - a.tier || list[b.i].r - list[a.i].r || list[a.i].n.length - list[b.i].n.length || list[a.i].n.localeCompare(list[b.i].n))
        .slice(0, limit).map((h) => `${h.i}:${h.tier}`);
    };
    const queries = ['lon', 'london', 'lond', 'londn', 'par', 'paris', 'new york', 'yor', 'nw', 'san ta', 'st', 'st land', 'ville', 'vile', 'portland', 'portlnd', 'brug', 'burgton', 'mos cow', 'mosow', 'ki ev', 'kv', 'ndp', 'xyz', 'tonvile', 'is', 'riber', 'berlin', 'berlni', 'of', 'nyc', 'ta ma'];
    for (const q of queries) for (const limit of [3, 8]) expect(idx.search(q, limit).map((h) => `${h.i}:${h.tier}`), `${q} (${limit})`).toEqual(brute(q, limit));
  });
});

/** A gazetteer's text as build-places.mts writes it. */
const GAZETTEER = [
  '# test',
  'country\tGeorgia\tსაქართველო\t\t43.5\t42.2\t3700000',
  'region\tGeorgia\t\tUnited States\t-83.4\t32.7\t10700000',
  'region\tSão Paulo\t\tBrazil\t-48.4\t-22.1\t45538936',
  'town\tSão Paulo\t\tBrazil\t-46.6334\t-23.5507\t11451999',
  'town\tSpringfield\t\tIllinois, United States\t-89.65\t39.8\t114000',
  'town\tSpringfield\t\tMassachusetts, United States\t-72.59\t42.1\t155000',
  'hood\tSpringfield Gardens\t\tNew York, New York, United States\t-73.76\t40.66\t25000',
  'town\tTokyo\t東京都\tJapan\t139.7639\t35.6769\t13613660',
  'bogus\tNowhere\t\t\t0\t0\t1',
].join('\n');

describe('the gazetteer of real places', () => {
  const p = new RealPlaces(GAZETTEER);

  it('reads every place it knows the kind of', () => {
    expect(p.size).toBe(8);
    // (its people only rank it and say how far out to show it: they are never sent)
    expect(p.place(7)).toEqual({ kind: 'town', name: 'Tokyo', other: '東京都', context: 'Japan', lat: 35.6769, lon: 139.7639, reach: 20000 });
    expect(p.find('georgia', null).map((x) => x.reach)).toEqual([75000, 40000]);
    expect(p.find('springfield', null).every((x) => !('people' in x))).toBe(true);
  });

  it('puts a country before a region of its name, and a city before the region named after it', () => {
    expect(p.find('georgia', null).map((x) => x.kind)).toEqual(['country', 'region']);
    expect(p.find('sao paulo', null).map((x) => x.kind)).toEqual(['town', 'region']);
  });

  it('puts the nearer of two the same ahead, and a town before a neighbourhood', () => {
    expect(p.find('springfield', null).map((x) => x.context)).toEqual(['Massachusetts, United States', 'Illinois, United States', 'New York, New York, United States']);
    expect(p.find('springfield', { lat: 39.78, lon: -89.6 })[0].context).toBe('Illinois, United States');
  });

  it('answers nothing for a letter, and reads "near" only when it is a place', () => {
    expect(p.find('s', null)).toEqual([]);
    expect(nearOf('40.7,-74')).toEqual({ lat: 40.7, lon: -74 });
    expect(nearOf('91,0')).toBeNull();
    expect(nearOf('x')).toBeNull();
    expect(nearOf(null)).toBeNull();
  });

  it('is searched in a thread of its own', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
    dirs.push(d);
    const file = path.join(d, 'places.tsv.gz');
    fs.writeFileSync(file, zlib.gzipSync(GAZETTEER));
    const s = new RealPlacesSearch(file);
    try {
      expect((await s.find('toky', null)).map((x) => x.name)).toEqual(['Tokyo']);
      expect(await s.find('x', null)).toEqual([]);
    } finally { s.stop(); }
    const none = new RealPlacesSearch(path.join(d, 'missing.tsv.gz'));
    try { await expect(none.find('tokyo', null)).rejects.toThrow(/no list of places/); } finally { none.stop(); }
  }, 30000);
});

describe('GET /api/places', () => {
  it('finds real places from the gazetteer the server ships with, the nearer of near ties first, and limits how often', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'places-front-'));
    dirs.push(d);
    process.env.WORLD_MAP = 'region';
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000 });
    delete process.env.WORLD_MAP;
    try {
      const get = (q: string) => fetch(`http://127.0.0.1:${f.port}/api/places?${q}`);
      const london = (await (await get('q=lond')).json()) as RealPlace[];
      expect(london[0]).toMatchObject({ kind: 'town', name: 'London', context: 'England, United Kingdom' });
      // (no real place's population leaves the server: nobody lives there in the game)
      expect(london.some((x) => 'people' in x)).toBe(false);
      // (nearness only settles what is close to a tie: the Springfields, not London, Ontario against London)
      expect(((await (await get('q=london&near=42.98,-81.25')).json()) as RealPlace[])[0].context).toBe('England, United Kingdom');
      expect(((await (await get('q=springfield&near=39.8,-89.65')).json()) as RealPlace[])[0].context).toBe('Illinois, United States');
      expect(((await (await get('q=springfield&near=42.1,-72.59')).json()) as RealPlace[])[0].context).toBe('Massachusetts, United States');
      expect((await get('q=x')).status).toBe(200);
      const codes: number[] = [];
      for (let k = 0; k < 125; k++) codes.push((await get('q=x')).status);
      expect(codes).toContain(429);
    } finally { await f.shutdown(); }
  }, 60000);
});
