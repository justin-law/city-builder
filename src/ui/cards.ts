import { APPROVAL, APPROVAL_WEIGHTS, fmt, net as ledgerNet, RATES, type Ledger, type Mood } from '../world/economy';
import { MONEY } from '../world/plots';
import { flowNet } from '../world/treasury';
import type { Money } from '../online/protocol';
import type { World } from '../world/world';

/** The approval card: each part's score, the figures behind it, and what would raise it (`online`: the region's, sent by the server). */
export function approvalHtml(m: Mood, online: boolean): string {
  const W = APPROVAL_WEIGHTS, pct = (v: number) => Math.round(v * 100);
  // What each part takes off a perfect score: the biggest of these is the thing to fix first.
  const sur = m.parts.surroundings ?? 60;
  const lost = { commuters: W.commuters * (100 - m.parts.commuters), neighbourhoods: W.neighbourhoods * (100 - m.parts.neighbourhoods), business: W.business * (100 - m.parts.business), surroundings: W.surroundings * (100 - sur) };
  const worst = (Object.keys(lost) as (keyof typeof lost)[]).reduce((a, b) => (lost[b] > lost[a] ? b : a));
  const part = (k: keyof typeof lost, name: string, why: string, fix: string) => {
    const v = Math.round(k === 'surroundings' ? sur : m.parts[k]);
    return `<div class="part ${v < 40 ? 'bad' : v < 65 ? 'mid' : ''}">
      <div class="top"><span><b>${name}</b>${k === worst && lost[k] >= 5 ? '<span class="drag">Biggest drag</span>' : ''}</span><small><b>${v}</b> of 100</small></div>
      <div class="meter"><i style="width:${v}%"></i></div>
      <p class="hint">${why} Counts for ${pct(W[k])}% of approval.</p>${v < 80 ? `<p class="fix">${fix}</p>` : ''}</div>`;
  };
  const hw = Math.round(APPROVAL.highwayWeight * m.nearHighway), grief = Math.round(m.grief);
  const speed = `Moving traffic averages <b>${Math.round(m.speedKmh)} km/h</b>. ${APPROVAL.fastKmh} km/h or more is full marks; ${APPROVAL.slowKmh} or less scores nothing.`;
  const homes = `<b>${pct(m.nearHighway)}%</b> of homes are within ${APPROVAL.highwayNear} m of a highway or ramp${hw ? ` (−${hw} points)` : ''}.${grief ? ` Homes demolished lately cost another <b>${grief}</b>; that fades by itself over a few days.` : ' No hard feelings over demolished homes.'}`;
  const one = (n: number, a: string, b: string) => (n === 1 ? a : b);
  // Surroundings: the average home's desirability, and its biggest pluses and minuses (points on that home's score).
  const DP: Record<string, string> = { pollution: 'smog', ground: 'dirty ground', noise: 'noise', traffic: 'traffic outside', commute: 'the commute', amenities: 'shops and schools', services: 'police, fire and health', leisure: 'parks and leisure', utilities: 'power, water and sewage' };
  const hp = m.homes?.parts as Record<string, number> | undefined;
  const minus = hp ? Object.entries(DP).filter(([k]) => (hp[k] ?? 0) <= -1).sort((a, b) => hp[a[0]] - hp[b[0]]).slice(0, 3).map(([k, n]) => `${n} <b>−${Math.abs(Math.round(hp[k]))}</b>`) : [];
  const plus = hp ? Object.entries(DP).filter(([k]) => (hp[k] ?? 0) >= 1).sort((a, b) => hp[b[0]] - hp[a[0]]).slice(0, 3).map(([k, n]) => `${n} <b>+${Math.round(hp[k])}</b>`) : [];
  const surroundings = m.homes
    ? `The average home scores <b>${Math.round(m.homes.desire)}</b> for desirability (as in the Desirability view).${minus.length ? ` Costing it most: ${minus.join(', ')}.` : ''}${plus.length ? ` Helping: ${plus.join(', ')}.` : ''}`
    : 'How desirable the average home is: clean air, quiet, and parks, shops and services nearby. Scored every game hour.';
  const shops = m.shops
    ? `Of ${m.shops} businesses with customer parking, <b>${m.shopsEmpty}</b> ${one(m.shopsEmpty, 'has nobody in it', 'have nobody in them')} and <b>${m.shopsFull}</b> ${one(m.shopsFull, 'has a full car park', 'have full car parks')} (counted between 9 am and 9 pm).`
    : 'Counted between 9 am and 9 pm: how many businesses have customers, and room for more.';
  return `<h3>Approval</h3>
    <div class="row"><span class="big${m.approval < 35 ? ' low' : ''}">${Math.round(m.approval)}%</span><span class="hint" style="max-width:68%;text-align:right">${online ? 'One figure for the whole region, shared by every mayor.' : 'How content your residents are.'} It follows the four scores below.</span></div>
    ${part('commuters', 'Commuters', speed, 'Open <b>Views</b> and pick Traffic to find the red roads. Give them another lane or a second way round, put lights or a roundabout on junctions where cars queue, join highways to the streets with ramps, and run a bus along the busiest roads.')}
    ${part('neighbourhoods', 'Neighbourhoods', homes, `Keep highways and ramps ${APPROVAL.highwayNear} m or more from housing: route them past homes, not through them, and do not zone homes beside one. Bulldozing a home with people in it costs most; build round them.`)}
    ${part('surroundings', 'Surroundings', surroundings, 'Open <b>Views</b> and look at Desirability, Pollution and Noise. Keep smoke and heavy traffic away from homes (and upwind of them), and put parks, shops, schools and services within reach of every neighbourhood.')}
    ${part('business', 'Business', shops, m.shopsFull > m.shopsEmpty
      ? 'Customers cannot park. Zone more commercial land to spread them out, and run a bus route past the busy shops so fewer arrive by car.'
      : 'Shops are short of customers. Zone homes within a short drive, and make sure each shop is on a road that connects to them.')}
    <p class="hint" style="margin-top:8px">Why it matters: the ${online ? 'region' : 'city'} grows up to 30% faster at high approval, and at a third of the pace when it is very low.${online ? '' : ` Below ${RATES.vetoApproval}% the council blocks new highways.`}</p>`;
}

/** The budget card: online, this player's treasury per real hour; alone, the city's books for today and yesterday. */
export function ledgerHtml(world: World, money: Money | null): string {
  const e = world.economy;
  if (money) {
    const f = money.hour, net = flowNet(f);
    const line = (label: string, v: number, minus = false) => (v > 0.5 ? `<tr><td>${label}</td><td class="n${minus ? ' minus' : ''}">${minus ? '−' : ''}$${fmt(v)}</td></tr>` : '');
    return `<h3>Your treasury</h3>
      <table><tr><td></td><td class="n"><b>Per hour</b></td></tr>
      ${line('Property tax', f.property)}${line('Sales tax', f.sales)}${line('Bus fares', f.fares)}
      ${line('Road upkeep', f.upkeep, true)}${line('Utilities', f.utilities, true)}${line('Transit service', f.transit, true)}
      <tr class="sum"><td>Net</td><td class="n${net < 0 ? ' minus' : ''}">${net < 0 ? '−' : ''}$${fmt(Math.abs(net))}</td></tr></table>
      <p class="hint" style="margin-top:8px">Per hour of real time, from the land you hold: taxes from the buildings on it, upkeep for the roads on it (shared roads are free). Your town keeps earning for ${MONEY.idleSeconds / 60} minutes after you leave, then waits for you.</p>`;
  }
  const row = (label: string, k: keyof Ledger, minus = false) => `<tr><td>${label}</td><td class="n${minus ? ' minus' : ''}">${minus ? '−' : ''}$${fmt(e.today[k] ?? 0)}</td><td class="n${minus ? ' minus' : ''}">${e.yesterday ? `${minus ? '−' : ''}$${fmt(e.yesterday[k] ?? 0)}` : '–'}</td></tr>`;
  const upkeep = e.upkeepPerDay(world.net);
  return `<h3>City budget</h3>
    <table><tr><td></td><td class="n"><b>Today</b></td><td class="n"><b>Yesterday</b></td></tr>
    ${row('Property tax', 'property')}${world.career ? row('Highway tolls', 'tolls') : ''}${world.routes.length ? row('Bus fares', 'fares') : ''}${row('Sales tax', 'sales')}${row('Fuel tax', 'fuel')}${row('Corporate deals', 'deals')}${e.today.trade || e.yesterday?.trade ? row('Freight duty', 'trade') : ''}
    ${row('Road upkeep', 'upkeep', true)}${world.routes.length ? row('Transit service', 'transit', true) : ''}${row('Construction', 'construction', true)}${row('Buyouts', 'buyouts', true)}
    <tr class="sum"><td>Net</td><td class="n">$${fmt(ledgerNet(e.today))}</td><td class="n">${e.yesterday ? `$${fmt(ledgerNet(e.yesterday))}` : '–'}</td></tr></table>
    <p class="hint" style="margin-top:8px">Upkeep runs $${fmt(upkeep)} a day for every lane you've ever built. Approval: commuters ${Math.round(e.parts.commuters)}, neighbourhoods ${Math.round(e.parts.neighbourhoods)}, business ${Math.round(e.parts.business)}, surroundings ${Math.round(e.parts.surroundings)}.</p>`;
}
