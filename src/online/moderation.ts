import type { RoadNetwork } from '../net/network';
import type { Box } from './rollback';

/**
 * Automatic checks for the shared world. They don't punish anyone: what they catch goes into City Hall's
 * report queue (server/moderation.ts) for a person to look at, and a name they catch is refused.
 */

/**
 * Words no name may hold: slurs and hate slogans. Kept encoded so the source doesn't spell them out
 * (decode it to read or extend the list). `sub` are refused anywhere in a name, `word` only as a whole word
 * (they are short enough to turn up inside harmless words).
 */
const LIST = JSON.parse(atob('eyJzdWIiOlsibmlnZ2VyIiwibmlnZ2EiLCJmYWdnb3QiLCJoaXRsZXIiLCJzd2FzdGlrYSIsInNpZWdoZWlsIiwiaGVpbGhpdGxlciIsIndoaXRlcG93ZXIiLCIxNDg4Iiwia2lrZSIsIndldGJhY2siLCJ0cmFubnkiLCJyZXRhcmQiLCJnYXN0aGUiLCJyYXBpc3QiLCJra2siLCJuYXppIl0sIndvcmQiOlsiZmFnIiwiZmFncyIsInNwaWMiLCJzcGljcyIsImNoaW5rIiwiZ29vayIsImhlaWwiLCJjb29uIiwicmFwZSJdfQ==')) as { sub: string[]; word: string[] };

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'i' };
/** Lower case, look-alike digits and signs as the letters they stand for, runs of one letter as one. */
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[0134578@$!|]/g, (c) => LEET[c] ?? c).replace(/(.)\1+/g, '$1');

/** Does this text (a player's name, a road's name) hold a slur or a hate slogan? */
export function badName(text: string): boolean {
  const raw = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const p = plain(text), squeezed = p.replace(/[^a-z]/g, '');
  // (a word whose runs and digits don't survive `plain` is only matched as it is: the first list had "kkk" come out as "k", which refused every name with a k in it)
  if (LIST.sub.some((w) => raw.includes(w) || (/^[a-z]+$/.test(w) && plain(w).length > 2 && squeezed.includes(plain(w))))) return true;
  const words = p.split(/[^a-z]+/).filter(Boolean);
  return LIST.word.some((w) => words.includes(plain(w)));
}

/**
 * Does what one player built in this box look like a drawing rather than streets? A symbol or letters drawn
 * in roads are many short pieces with loose ends (a swastika has four), close together and laid quickly:
 * `pieces` of road they made since `since`, and how many of their ends lead nowhere.
 */
export function drawingSuspect(net: RoadNetwork, who: string, box: Box, since: number): { pieces: number; deadEnds: number; suspect: boolean } {
  let pieces = 0;
  const ends = new Set<number>();
  for (const s of net.segs.values()) {
    if (s.owner !== who || (s.made ?? 0) < since) continue;
    const m = net.pointAt(s, 0.5);
    if (m.x < box.x0 || m.x > box.x1 || m.y < box.y0 || m.y > box.y1) continue;
    pieces++;
    for (const n of [s.a, s.b]) if (net.segsAt(n).length === 1) ends.add(n);
  }
  return { pieces, deadEnds: ends.size, suspect: pieces >= 8 && ends.size >= 4 };
}
