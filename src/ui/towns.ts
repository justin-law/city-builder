/**
 * The colours towns are drawn in on the "by town" map views. A group number is
 * a town's place in the list the views were given, plus one; group 0 is nobody's
 * (downtown, the shared roads).
 */
export const NOBODY = '#8b97a6';
const PALETTE = ['#e4572e', '#2e86de', '#f2a30f', '#8e5bd0', '#17a589', '#e84a9b', '#7d9c1f', '#c2703a', '#3bb3d9', '#b0413e'];
export const townColor = (group: number): string => (group <= 0 ? NOBODY : PALETTE[(group - 1) % PALETTE.length]);

/** The map views, in the order V steps through them. The "by town" ones need land to be held in plots. */
export type MapView = 'none' | 'traffic' | 'trafficBy' | 'transit' | 'pollution' | 'pollutionBy' | 'ground' | 'noise' | 'parking' | 'zones' | 'density' | 'desire' | 'income' | 'services' | 'leisure' | 'reach' | 'utilities' | 'builders' | 'places';
/** (`shared`: only in the shared world, where everything is marked with who made it) */
export const MAP_VIEWS: { id: MapView; name: string; blurb: string; plots?: boolean; shared?: boolean }[] = [
  { id: 'none', name: 'Off', blurb: 'The city as it is.' },
  { id: 'traffic', name: 'Traffic', blurb: 'Green flows, red crawls.' },
  { id: 'transit', name: 'Transit', blurb: 'Every bus, tram and subway line and its stops, in the line\'s colour.' },
  { id: 'trafficBy', name: 'Whose traffic', blurb: 'Each road in the colour of the town most of its cars come from.', plots: true },
  { id: 'pollution', name: 'Pollution', blurb: 'Where the air is bad, and how bad.' },
  { id: 'pollutionBy', name: 'Whose smog', blurb: 'Bad air in the colour of the town it mostly comes from.', plots: true },
  { id: 'ground', name: 'Ground', blurb: 'Where the soil is polluted: homes are worth less, and crops fail.' },
  { id: 'noise', name: 'Noise', blurb: 'Where it is loud: highways, busy stroads, industry and turbines.' },
  { id: 'parking', name: 'Parking', blurb: 'Where drivers arrive to a full car park, and have to circle or give up and go home.' },
  { id: 'zones', name: 'Zones', blurb: 'What each stretch of frontage is zoned for.' },
  { id: 'density', name: 'Density', blurb: 'How built up each hectare is: homes and jobs, pale where sparse, deep where packed.' },
  { id: 'desire', name: 'Desirability', blurb: 'What a new home would score on each patch: green is sought after, red is poor.' },
  { id: 'income', name: 'Income', blurb: 'Where each income band lives: orange low, pale middle, blue high. I toggles it.' },
  { id: 'services', name: 'Services', blurb: 'Where police, fire and a hospital are in reach, and where they are not.' },
  { id: 'leisure', name: 'Leisure', blurb: 'Where parks, sport and entertainment are in reach.' },
  { id: 'reach', name: 'Service reach', blurb: 'One service at a time (schools, a hospital, parks...): where its buildings are, the homes they reach, and the deserts they miss.' },
  { id: 'builders', name: 'Player builds', blurb: 'Everything in the colour of the player who built it: yours in blue.', shared: true },
  { id: 'places', name: 'Places', blurb: 'Every named town\'s land, each in its own colour, and where one stops and the next begins.', shared: true },
  { id: 'utilities', name: 'Utilities', blurb: 'Power, water and waste: supply against demand, and where the plants are.', plots: true },
];
