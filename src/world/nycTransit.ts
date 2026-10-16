import type { V2 } from '../net/geometry';
import { at, BROADWAY_POINTS } from './manhattan';
import { fromLonLat, NYC_HALF } from './nyc';
import { openLine, stationSite } from './trams';
import { waterDepth } from './water';
import type { BusRoute, World } from './world';

/**
 * New York's subway, PATH and commuter railways on the New York map, laid out with the game's subway and
 * railway lines (see trams.ts): each line runs out to its far end and back again (its stations in order, then
 * back the other way: a line in the game is a loop, and this way the loop is the line both ways), with its
 * stations where the real ones are, near enough, in the line's MTA colour.
 *
 * In Manhattan a station is given by the grid (see manhattan.ts, `at`): the avenue it is under and the street
 * it is at; elsewhere by longitude and latitude. Every entrance stands beside the road, not in it (stationSite),
 * and where several lines stop at one place each has its own entrance, a few metres apart.
 *
 * Commuter railways run in tunnels where the real ones do (out of Grand Central to the Park Avenue viaduct,
 * from Penn Station under the rivers, under Atlantic Avenue): those legs are listed in the line's `under`, and
 * are not drawn above ground.
 */

/** A station: [v, n] on Manhattan's grid (`m: true`), or [lon, lat]. */
type St = { name: string; m?: [number, number]; ll?: [number, number] };
const M = (name: string, v: number, n: number): St => ({ name, m: [v, n] });
/** A station under Broadway at street n. */
const B = (name: string, n: number): St => ({ name, m: [broadwayV(n), n] });
const L = (name: string, lon: number, lat: number): St => ({ name, ll: [lon, lat] });

function broadwayV(n: number): number {
  const pts = BROADWAY_POINTS;
  for (let i = 0; i < pts.length - 1; i++) { const [va, na] = pts[i], [vb, nb] = pts[i + 1]; if (n >= na && n <= nb) return va + ((vb - va) * (n - na)) / (nb - na); }
  return pts[pts.length - 1][0];
}

export interface NycLine { name: string; color: string; rail?: boolean; stations: St[]; under?: [string, string][] }

/** The lines. Names and colours as on the MTA's map; PATH's and the railroads' in theirs. (Worked out when asked for: the grid's frame is set up first.) */
export function nycLines(): NycLine[] {
  // Shared stations (one name, one place; each line that stops there gets its own entrance).
  const UNION_SQ_456 = M('14 St-Union Sq', 300, 14), GC = M('Grand Central-42 St', 450, 42), LEX59 = M('59 St', 450, 59), LEX86 = M('86 St', 450, 86), LEX125 = M('125 St', 450, 125);
  const BKLYN_BRIDGE = L('Brooklyn Bridge-City Hall', -74.004, 40.713), ATLANTIC = L('Atlantic Av-Barclays Ctr', -73.9776, 40.6843), BOROUGH_HALL = L('Borough Hall', -73.9902, 40.6928);
  const FULTON = L('Fulton St', -74.0079, 40.7102), CHAMBERS_123 = L('Chambers St', -74.0093, 40.7155), FRANKLIN_AV = L('Franklin Av', -73.958, 40.6705), NEVINS = L('Nevins St', -73.9805, 40.6883);
  const TIMES_SQ = M('Times Sq-42 St', -590, 42), PENN_123 = M('34 St-Penn Station', -590, 34), FOURTEENTH_7 = M('14 St', -590, 14), CHURCH_AV = L('Church Av', -73.9795, 40.6441);
  const W4 = L('W 4 St-Washington Sq', -74.0003, 40.7322), CANAL_ACE = L('Canal St', -74.0052, 40.7208), JAY = L('Jay St-MetroTech', -73.9874, 40.6923), HOYT_SCH = L('Hoyt-Schermerhorn Sts', -73.9851, 40.6884);
  const BWAY_JCT = L('Broadway Junction', -73.9052, 40.6788), FORTY_SECOND_8 = M('42 St-Port Authority', -850, 42), PENN_ACE = M('34 St-Penn Station', -850, 34), FOURTEENTH_8 = M('14 St', -850, 14);
  const COLUMBUS_CIRCLE = M('59 St-Columbus Circle', -850, 59), HERALD = M('34 St-Herald Sq', -300, 34), BRYANT = M('42 St-Bryant Pk', -300, 42), ROCKEFELLER = M('47-50 Sts-Rockefeller Ctr', -300, 48);
  const BWAY_LAF = L('Broadway-Lafayette St', -73.9963, 40.7253), YANKEE = L('161 St-Yankee Stadium', -73.9258, 40.8278), COURT_SQ = L('Court Sq', -73.9452, 40.7471), QUEENS_PLAZA = L('Queens Plaza', -73.9373, 40.7489);
  const ROOSEVELT = L('Jackson Hts-Roosevelt Av', -73.8913, 40.7466), FOREST_HILLS = L('Forest Hills-71 Av', -73.8449, 40.7215), KEW = L('Kew Gardens-Union Tpke', -73.8308, 40.7141), BRIARWOOD = L('Briarwood', -73.8199, 40.7092);
  const SUTPHIN_ARCHER = L('Sutphin Blvd-Archer Av-JFK', -73.8079, 40.7005), JAMAICA_CTR = L('Jamaica Center', -73.8013, 40.7022), QBORO_PLAZA = L('Queensboro Plaza', -73.9402, 40.7509);
  const LEX63 = M('Lexington Av/63 St', 450, 63), SEVENTH_57 = M('57 St-7 Av', -590, 57), UNION_SQ_NQ = M('14 St-Union Sq', 205, 14), CANAL_NQ = L('Canal St', -74.0011, 40.7195), DEKALB = L('DeKalb Av', -73.9817, 40.6905);
  const THIRTY_SIXTH = L('36 St', -73.9978, 40.6552), CONEY = L('Coney Island-Stillwell Av', -73.9814, 40.5774), W8 = L('W 8 St-NY Aquarium', -73.9759, 40.5761), SEVENTH_53 = M('7 Av', -590, 53);
  const WTC = L('World Trade Center', -74.0115, 40.7116), SIXTH_14 = M('14 St', -300, 14), TWENTY_THIRD_6 = M('23 St', -300, 23), CHRISTOPHER = L('Christopher St', -74.0071, 40.733), GROVE = L('Grove St', -74.0431, 40.7193), JSQ = L('Journal Square', -74.063, 40.7329), NEWARK = L('Newark Penn Station', -74.1645, 40.7346);
  const PENN = M('Penn Station', -700, 32.5), GC_MNR = M('Grand Central Terminal', 300, 44), HARLEM_125 = M('Harlem-125 St', 300, 125.4), WOODSIDE = L('Woodside', -73.9036, 40.7457), JAMAICA = L('Jamaica', -73.8081, 40.6996);

    return [
  {
    name: '1 Broadway-Seventh Av Local', color: '#EE352E', stations: [
      L('South Ferry', -74.013, 40.702), L('Rector St', -74.0137, 40.7072), L('WTC Cortlandt', -74.0122, 40.7111), CHAMBERS_123, L('Franklin St', -74.0068, 40.7192), L('Canal St', -74.0061, 40.7224),
      L('Houston St', -74.0053, 40.7283), CHRISTOPHER, FOURTEENTH_7, M('18 St', -590, 18), M('23 St', -590, 23), M('28 St', -590, 28), PENN_123, TIMES_SQ, M('50 St', -590, 50), COLUMBUS_CIRCLE,
      B('66 St-Lincoln Center', 66), B('72 St', 72), B('79 St', 79), B('86 St', 86), B('96 St', 96), B('103 St', 103), B('110 St', 110), B('116 St-Columbia University', 116), B('125 St', 125), B('137 St-City College', 137),
      B('145 St', 145), B('157 St', 157), B('168 St', 168), B('181 St', 181), B('191 St', 191), B('Dyckman St', 200), B('207 St', 207), B('215 St', 215), B('Marble Hill-225 St', 222),
      L('231 St', -73.905, 40.8789), L('238 St', -73.9006, 40.8846), L('Van Cortlandt Park-242 St', -73.8986, 40.8893),
    ],
  },
  {
    name: '2 Seventh Av Express', color: '#EE352E', stations: [
      L('Flatbush Av-Brooklyn College', -73.9475, 40.6328), L('Newkirk Av', -73.9481, 40.6399), L('Beverly Rd', -73.9489, 40.6451), L('Church Av', -73.9496, 40.6508), L('Winthrop St', -73.9502, 40.6566), L('Sterling St', -73.9508, 40.6627),
      L('President St', -73.9505, 40.6679), FRANKLIN_AV, L('Eastern Pkwy-Brooklyn Museum', -73.9643, 40.672), L('Grand Army Plaza', -73.971, 40.6752), L('Bergen St', -73.975, 40.6809), ATLANTIC, NEVINS, BOROUGH_HALL,
      L('Clark St', -73.9933, 40.6975), L('Wall St', -74.0091, 40.7068), FULTON, L('Park Pl', -74.0088, 40.7131), CHAMBERS_123, FOURTEENTH_7, PENN_123, TIMES_SQ, B('72 St', 72), B('96 St', 96),
      M('Central Park North-110 St', -300, 110), M('116 St', -300, 116), M('125 St', -300, 125), M('135 St', -300, 135), L('149 St-Grand Concourse', -73.9271, 40.8184), L('3 Av-149 St', -73.9172, 40.8162),
      L('Jackson Av', -73.9078, 40.8164), L('Prospect Av', -73.9015, 40.8195), L('Intervale Av', -73.8962, 40.8222), L('Simpson St', -73.893, 40.824), L('Freeman St', -73.8919, 40.8299), L('174 St', -73.8876, 40.8374),
      L('West Farms Sq-E Tremont Av', -73.88, 40.8403), L('E 180 St', -73.8735, 40.8418), L('Bronx Park East', -73.8686, 40.8489), L('Pelham Pkwy', -73.8676, 40.8572), L('Allerton Av', -73.8672, 40.8653),
      L('Burke Av', -73.8671, 40.871), L('Gun Hill Rd', -73.8667, 40.8778), L('225 St', -73.8604, 40.8881), L('233 St', -73.8576, 40.8932), L('Wakefield-241 St', -73.8508, 40.903),
    ],
  },
  {
    name: '3 Seventh Av Express', color: '#EE352E', stations: [
      L('New Lots Av', -73.8845, 40.6663), L('Van Siclen Av', -73.8899, 40.6654), L('Pennsylvania Av', -73.8948, 40.6648), L('Junius St', -73.9024, 40.6634), L('Rockaway Av', -73.9081, 40.6627),
      L('Saratoga Av', -73.9163, 40.6614), L('Sutter Av-Rutland Rd', -73.9223, 40.6646), L('Crown Hts-Utica Av', -73.9311, 40.6689), L('Kingston Av', -73.9422, 40.6694), L('Nostrand Av', -73.9504, 40.6699),
      FRANKLIN_AV, ATLANTIC, BOROUGH_HALL, L('Wall St', -74.0091, 40.7068), FULTON, CHAMBERS_123, FOURTEENTH_7, PENN_123, TIMES_SQ, B('72 St', 72), B('96 St', 96), M('Central Park North-110 St', -300, 110),
      M('125 St', -300, 125), M('135 St', -300, 135), M('Harlem-148 St', -300, 147),
    ],
  },
  {
    name: '4 Lexington Av Express', color: '#00933C', stations: [
      L('Crown Hts-Utica Av', -73.9311, 40.6689), FRANKLIN_AV, ATLANTIC, NEVINS, BOROUGH_HALL, L('Bowling Green', -74.0141, 40.7046), L('Wall St', -74.0116, 40.7074), FULTON, BKLYN_BRIDGE, UNION_SQ_456,
      GC, LEX59, LEX86, LEX125, L('138 St-Grand Concourse', -73.9299, 40.8132), L('149 St-Grand Concourse', -73.9271, 40.8184), YANKEE, L('167 St', -73.9218, 40.8357), L('170 St', -73.9178, 40.8401),
      L('Mt Eden Av', -73.9147, 40.8445), L('176 St', -73.9116, 40.8485), L('Burnside Av', -73.9076, 40.8533), L('183 St', -73.9035, 40.8586), L('Fordham Rd', -73.901, 40.8622), L('Kingsbridge Rd', -73.8973, 40.8678),
      L('Bedford Park Blvd-Lehman College', -73.8901, 40.8732), L('Mosholu Pkwy', -73.8845, 40.8796), L('Woodlawn', -73.8786, 40.8862),
    ],
  },
  {
    name: '5 Lexington Av Express', color: '#00933C', stations: [
      L('Flatbush Av-Brooklyn College', -73.9475, 40.6328), L('Church Av', -73.9496, 40.6508), FRANKLIN_AV, ATLANTIC, NEVINS, BOROUGH_HALL, L('Bowling Green', -74.0141, 40.7046), FULTON, BKLYN_BRIDGE,
      UNION_SQ_456, GC, LEX59, LEX86, LEX125, L('3 Av-138 St', -73.9262, 40.8105), L('149 St-Grand Concourse', -73.9271, 40.8184), L('E 180 St', -73.8735, 40.8418), L('Morris Park', -73.8607, 40.8545),
      L('Pelham Pkwy', -73.8556, 40.8589), L('Gun Hill Rd', -73.8462, 40.8695), L('Baychester Av', -73.8380, 40.8784), L('Eastchester-Dyre Av', -73.8308, 40.8884),
    ],
  },
  {
    name: '6 Lexington Av Local', color: '#00933C', stations: [
      BKLYN_BRIDGE, L('Canal St', -74.0005, 40.7187), L('Spring St', -73.9973, 40.7222), L('Bleecker St', -73.9946, 40.7259), L('Astor Pl', -73.9911, 40.73), UNION_SQ_456, M('23 St', 300, 23), M('28 St', 300, 28),
      M('33 St', 300, 33), GC, M('51 St', 450, 51), LEX59, M('68 St-Hunter College', 450, 68), M('77 St', 450, 77), LEX86, M('96 St', 450, 96), M('103 St', 450, 103), M('110 St', 450, 110), M('116 St', 450, 116), LEX125,
      L('3 Av-138 St', -73.9262, 40.8105), L('Brook Av', -73.9192, 40.8077), L('Cypress Av', -73.9139, 40.8054), L('E 143 St-St Mary\'s St', -73.9076, 40.8088), L('E 149 St', -73.904, 40.8125), L('Longwood Av', -73.8965, 40.816),
      L('Hunts Point Av', -73.8909, 40.8207), L('Whitlock Av', -73.8862, 40.827), L('Elder Av', -73.8791, 40.8285), L('Morrison Av-Soundview', -73.874, 40.8295), L('St Lawrence Av', -73.8676, 40.8315),
      L('Parkchester', -73.8608, 40.8334), L('Castle Hill Av', -73.851, 40.8342), L('Zerega Av', -73.847, 40.8365), L('Westchester Sq-E Tremont Av', -73.8429, 40.8394), L('Middletown Rd', -73.8362, 40.8436),
      L('Buhre Av', -73.8326, 40.8468), L('Pelham Bay Park', -73.8281, 40.8526),
    ],
  },
  {
    name: '7 Flushing Local', color: '#B933AD', stations: [
      M('34 St-Hudson Yards', -1650, 34), M('Times Sq-42 St', -700, 41.6), M('5 Av', -150, 41.6), M('Grand Central-42 St', 450, 41.6), L('Vernon Blvd-Jackson Av', -73.9536, 40.7425), L('Hunters Point Av', -73.9489, 40.7421),
      COURT_SQ, QBORO_PLAZA, L('33 St-Rawson St', -73.9301, 40.7448), L('40 St-Lowery St', -73.924, 40.7436), L('46 St-Bliss St', -73.9184, 40.7432), L('52 St', -73.9126, 40.7442), L('61 St-Woodside', -73.903, 40.7456),
      L('69 St', -73.8963, 40.7466), ROOSEVELT, L('82 St-Jackson Hts', -73.8832, 40.7476), L('90 St-Elmhurst Av', -73.8763, 40.7484), L('Junction Blvd', -73.8692, 40.7492), L('103 St-Corona Plaza', -73.8627, 40.7499),
      L('111 St', -73.8552, 40.7517), L('Mets-Willets Point', -73.8456, 40.7546), L('Flushing-Main St', -73.83, 40.7596),
    ],
  },
  {
    name: 'A Eighth Av Express', color: '#0039A6', stations: [
      B('Inwood-207 St', 207), B('Dyckman St', 200), M('190 St', -2050, 190), M('181 St', -2050, 181), M('175 St', -2050, 175), B('168 St', 168), M('145 St', -1000, 145), M('125 St', -1050, 125), COLUMBUS_CIRCLE,
      FORTY_SECOND_8, PENN_ACE, FOURTEENTH_8, W4, CANAL_ACE, L('Chambers St', -74.0089, 40.7142), FULTON, L('High St', -73.9905, 40.6993), JAY, HOYT_SCH, L('Lafayette Av', -73.9739, 40.6862),
      L('Clinton-Washington Avs', -73.9659, 40.6838), L('Franklin Av', -73.9562, 40.6813), L('Nostrand Av', -73.9504, 40.6804), L('Utica Av', -73.9308, 40.6793), BWAY_JCT, L('Euclid Av', -73.8722, 40.6754),
      L('Grant Av', -73.865, 40.6772), L('80 St', -73.8585, 40.6795), L('88 St', -73.8519, 40.6795), L('Rockaway Blvd', -73.8436, 40.6801), L('Aqueduct Racetrack', -73.8357, 40.6721), L('Howard Beach-JFK Airport', -73.8303, 40.6604),
      L('Broad Channel', -73.8161, 40.6088), L('Beach 67 St', -73.7963, 40.5909), L('Beach 44 St', -73.7761, 40.593), L('Beach 25 St', -73.7612, 40.6), L('Far Rockaway-Mott Av', -73.7553, 40.6034),
    ],
  },
  {
    name: 'C Eighth Av Local', color: '#0039A6', stations: [
      B('168 St', 168), M('163 St-Amsterdam Av', -1350, 163), M('155 St', -1000, 155), M('145 St', -1000, 145), M('135 St', -1000, 135), M('125 St', -1050, 125), M('116 St', -850, 116), M('Cathedral Pkwy-110 St', -850, 110),
      M('103 St', -850, 103), M('96 St', -850, 96), M('86 St', -850, 86), M('81 St-Museum of Natural History', -850, 81), M('72 St', -850, 72), COLUMBUS_CIRCLE, M('50 St', -850, 50), FORTY_SECOND_8, PENN_ACE,
      M('23 St', -850, 23), FOURTEENTH_8, W4, L('Spring St', -74.004, 40.7262), CANAL_ACE, L('Chambers St', -74.0089, 40.7142), FULTON, L('High St', -73.9905, 40.6993), JAY, HOYT_SCH, L('Lafayette Av', -73.9739, 40.6862),
      L('Clinton-Washington Avs', -73.9659, 40.6838), L('Franklin Av', -73.9562, 40.6813), L('Nostrand Av', -73.9504, 40.6804), L('Kingston-Throop Avs', -73.9406, 40.6799), L('Utica Av', -73.9308, 40.6793),
      L('Ralph Av', -73.9209, 40.6787), L('Rockaway Av', -73.9117, 40.6783), BWAY_JCT, L('Liberty Av', -73.8964, 40.6745), L('Van Siclen Av', -73.8903, 40.6727), L('Shepherd Av', -73.8807, 40.6741), L('Euclid Av', -73.8722, 40.6754),
    ],
  },
  {
    name: 'E Eighth Av Local', color: '#0039A6', stations: [
      WTC, CANAL_ACE, L('Spring St', -74.004, 40.7262), W4, FOURTEENTH_8, M('23 St', -850, 23), PENN_ACE, FORTY_SECOND_8, M('50 St', -850, 50), SEVENTH_53, M('5 Av/53 St', 0, 53), M('Lexington Av/53 St', 450, 53),
      COURT_SQ, QUEENS_PLAZA, L('36 St', -73.929, 40.752), L('Steinway St', -73.9206, 40.7567), L('46 St', -73.9134, 40.7563), L('Northern Blvd', -73.9061, 40.7529), L('65 St', -73.8987, 40.7497), ROOSEVELT,
      L('Elmhurst Av', -73.8823, 40.7424), L('Grand Av-Newtown', -73.877, 40.7371), L('Woodhaven Blvd', -73.8697, 40.7331), L('63 Dr-Rego Park', -73.8616, 40.7299), L('67 Av', -73.853, 40.7262), FOREST_HILLS,
      L('75 Av', -73.837, 40.7181), KEW, BRIARWOOD, SUTPHIN_ARCHER, JAMAICA_CTR,
    ],
  },
  {
    name: 'B Sixth Av Express', color: '#FF6319', stations: [
      L('Brighton Beach', -73.9614, 40.5776), L('Sheepshead Bay', -73.9542, 40.5865), L('Kings Hwy', -73.9575, 40.6087), L('Newkirk Plaza', -73.9625, 40.635), L('Church Av', -73.9627, 40.6505),
      L('Prospect Park', -73.962, 40.6615), L('7 Av', -73.9724, 40.6771), ATLANTIC, DEKALB, L('Grand St', -73.9937, 40.7182), BWAY_LAF, W4, HERALD, BRYANT, ROCKEFELLER, SEVENTH_53, COLUMBUS_CIRCLE,
      M('72 St', -850, 72), M('81 St-Museum of Natural History', -850, 81), M('86 St', -850, 86), M('96 St', -850, 96), M('103 St', -850, 103), M('Cathedral Pkwy-110 St', -850, 110), M('116 St', -850, 116),
      M('125 St', -1050, 125), M('135 St', -1000, 135), M('145 St', -1000, 145),
    ],
  },
  {
    name: 'D Sixth Av Express', color: '#FF6319', stations: [
      CONEY, L('Bay 50 St', -73.9835, 40.5887), L('25 Av', -73.9867, 40.5977), L('Bay Pkwy', -73.9927, 40.6018), L('20 Av', -73.9989, 40.6046), L('18 Av', -74.0012, 40.6075), L('79 St', -74.0004, 40.6136),
      L('71 St', -73.9988, 40.6193), L('62 St', -73.9965, 40.6264), L('55 St', -73.9955, 40.6314), THIRTY_SIXTH, ATLANTIC, L('Grand St', -73.9937, 40.7182), BWAY_LAF, W4, HERALD, BRYANT, ROCKEFELLER, SEVENTH_53,
      COLUMBUS_CIRCLE, M('125 St', -1050, 125), M('145 St', -1000, 145), M('155 St', -850, 155), YANKEE, L('167 St', -73.9184, 40.8339), L('170 St', -73.9134, 40.8392), L('174-175 Sts', -73.9101, 40.846),
      L('Tremont Av', -73.9052, 40.8501), L('182-183 Sts', -73.9002, 40.8564), L('Fordham Rd', -73.8971, 40.8613), L('Kingsbridge Rd', -73.8913, 40.8667), L('Bedford Park Blvd', -73.8873, 40.873), L('Norwood-205 St', -73.8784, 40.8749),
    ],
  },
  {
    name: 'F Sixth Av Local', color: '#FF6319', stations: [
      CONEY, W8, L('Neptune Av', -73.9745, 40.581), L('Avenue X', -73.9741, 40.5893), L('Kings Hwy', -73.9763, 40.6031), L('18 Av', -73.9768, 40.6292), L('Ditmas Av', -73.9782, 40.6361), CHURCH_AV,
      L('Fort Hamilton Pkwy', -73.9757, 40.6506), L('15 St-Prospect Park', -73.9796, 40.6603), L('7 Av', -73.9802, 40.6662), L('4 Av-9 St', -73.9899, 40.6703), L('Smith-9 Sts', -73.9958, 40.6738), L('Carroll St', -73.9951, 40.6803),
      L('Bergen St', -73.9907, 40.6862), JAY, L('York St', -73.9867, 40.7014), L('East Broadway', -73.9902, 40.7139), L('Delancey St-Essex St', -73.9877, 40.7183), L('2 Av', -73.9898, 40.7234), BWAY_LAF, W4, SIXTH_14,
      TWENTY_THIRD_6, HERALD, BRYANT, ROCKEFELLER, M('57 St', -300, 57), LEX63, L('Roosevelt Island', -73.9515, 40.7592), L('21 St-Queensbridge', -73.9425, 40.754), ROOSEVELT, FOREST_HILLS, KEW, BRIARWOOD,
      L('Sutphin Blvd', -73.8106, 40.7054), L('Parsons Blvd', -73.803, 40.7076), L('169 St', -73.7933, 40.7105), L('Jamaica-179 St', -73.7834, 40.7126),
    ],
  },
  {
    name: 'N Broadway Express', color: '#FCCC0A', stations: [
      L('Astoria-Ditmars Blvd', -73.9122, 40.7751), L('Astoria Blvd', -73.9179, 40.7701), L('30 Av', -73.9214, 40.7666), L('Broadway', -73.9255, 40.7615), L('36 Av', -73.9295, 40.7565), L('39 Av-Dutch Kills', -73.9325, 40.7529),
      QBORO_PLAZA, M('Lexington Av/59 St', 450, 59.6), M('5 Av/59 St', 0, 59.6), SEVENTH_57, M('49 St', -590, 49), B('Times Sq-42 St', 42), HERALD, B('28 St', 28), B('23 St', 23), UNION_SQ_NQ,
      L('8 St-NYU', -73.9927, 40.7305), L('Prince St', -73.9978, 40.7244), CANAL_NQ, L('City Hall', -74.0067, 40.7134), L('Cortlandt St', -74.011, 40.7105), L('Rector St', -74.013, 40.7075), L('Whitehall St-South Ferry', -74.013, 40.7032),
      L('Court St', -73.9919, 40.6941), JAY, DEKALB, ATLANTIC, L('Union St', -73.9831, 40.6773), L('9 St', -73.9886, 40.6707), L('Prospect Av', -73.9929, 40.6655), L('25 St', -73.9985, 40.6604), THIRTY_SIXTH,
      L('45 St', -74.0102, 40.6489), L('53 St', -74.0144, 40.6452), L('59 St', -74.0174, 40.6414), L('Bay Ridge Av', -74.023, 40.635), L('77 St', -74.0255, 40.6295), L('86 St', -74.0283, 40.6226), L('Bay Ridge-95 St', -74.0308, 40.6166),
    ],
  },
  {
    name: 'Q Second Av / Broadway Express', color: '#FCCC0A', stations: [
      M('96 St', 830, 96), M('86 St', 830, 86), M('72 St', 830, 72), LEX63, SEVENTH_57, B('Times Sq-42 St', 42), HERALD, UNION_SQ_NQ, CANAL_NQ, DEKALB, ATLANTIC, L('7 Av', -73.9724, 40.6771),
      L('Prospect Park', -73.962, 40.6615), L('Parkside Av', -73.9614, 40.6551), L('Church Av', -73.9627, 40.6505), L('Beverley Rd', -73.964, 40.644), L('Cortelyou Rd', -73.9637, 40.6409), L('Newkirk Plaza', -73.9625, 40.635),
      L('Avenue H', -73.9617, 40.6293), L('Avenue J', -73.961, 40.625), L('Avenue M', -73.9592, 40.6176), L('Kings Hwy', -73.9575, 40.6087), L('Avenue U', -73.9558, 40.5993), L('Neck Rd', -73.955, 40.5953),
      L('Sheepshead Bay', -73.9542, 40.5865), L('Brighton Beach', -73.9614, 40.5776), L('Ocean Pkwy', -73.9682, 40.5762), W8, CONEY,
    ],
  },
  {
    name: 'L 14 St-Canarsie Local', color: '#A7A9AC', stations: [
      FOURTEENTH_8, SIXTH_14, M('14 St-Union Sq', 300, 14.4), M('3 Av', 620, 14), M('1 Av', 1040, 14), L('Bedford Av', -73.9571, 40.7171), L('Lorimer St', -73.9503, 40.714), L('Graham Av', -73.944, 40.7146),
      L('Grand St', -73.9403, 40.7119), L('Montrose Av', -73.9401, 40.7074), L('Morgan Av', -73.9332, 40.7062), L('Jefferson St', -73.9227, 40.7066), L('DeKalb Av', -73.9182, 40.7037), L('Myrtle-Wyckoff Avs', -73.9123, 40.6994),
      L('Halsey St', -73.9045, 40.6955), L('Wilson Av', -73.9041, 40.6889), L('Bushwick Av-Aberdeen St', -73.9054, 40.6827), BWAY_JCT, L('Atlantic Av', -73.9031, 40.6758), L('Sutter Av', -73.9017, 40.6693),
      L('Livonia Av', -73.9005, 40.664), L('New Lots Av', -73.8991, 40.6589), L('E 105 St', -73.8994, 40.6503), L('Canarsie-Rockaway Pkwy', -73.9021, 40.6467),
    ],
  },
  {
    name: 'J Nassau St Local', color: '#996633', stations: [
      L('Broad St', -74.0111, 40.7065), FULTON, L('Chambers St', -74.0037, 40.7133), L('Canal St', -73.999, 40.7181), L('Bowery', -73.994, 40.7202), L('Delancey St-Essex St', -73.9877, 40.7183), L('Marcy Av', -73.9578, 40.7084),
      L('Hewes St', -73.9534, 40.7069), L('Lorimer St', -73.9472, 40.7036), L('Flushing Av', -73.9413, 40.7004), L('Myrtle Av', -73.9354, 40.697), L('Kosciuszko St', -73.9286, 40.6931), L('Gates Av', -73.9222, 40.6894),
      L('Halsey St', -73.9165, 40.6865), L('Chauncey St', -73.9104, 40.6829), BWAY_JCT, L('Alabama Av', -73.899, 40.6766), L('Van Siclen Av', -73.8916, 40.6781), L('Cleveland St', -73.885, 40.6798), L('Norwood Av', -73.88, 40.6818),
      L('Crescent St', -73.8733, 40.6832), L('Cypress Hills', -73.8731, 40.6895), L('75 St-Elderts Ln', -73.867, 40.6916), L('85 St-Forest Pkwy', -73.8603, 40.6924), L('Woodhaven Blvd', -73.8516, 40.6937), L('104 St', -73.8443, 40.6954),
      L('111 St', -73.8364, 40.6971), L('121 St', -73.8285, 40.7003), SUTPHIN_ARCHER, JAMAICA_CTR,
    ],
  },
  {
    name: 'G Brooklyn-Queens Crosstown', color: '#6CBE45', stations: [
      COURT_SQ, L('21 St', -73.9496, 40.7444), L('Greenpoint Av', -73.9541, 40.7313), L('Nassau Av', -73.951, 40.7246), L('Metropolitan Av', -73.9513, 40.7128), L('Broadway', -73.95, 40.7061), L('Flushing Av', -73.9503, 40.7003),
      L('Myrtle-Willoughby Avs', -73.9493, 40.6946), L('Bedford-Nostrand Avs', -73.9534, 40.6894), L('Classon Av', -73.96, 40.6889), L('Clinton-Washington Avs', -73.967, 40.6883), L('Fulton St', -73.975, 40.687), HOYT_SCH,
      L('Bergen St', -73.9907, 40.6862), L('Carroll St', -73.9951, 40.6803), L('Smith-9 Sts', -73.9958, 40.6738), L('4 Av-9 St', -73.9899, 40.6703), L('7 Av', -73.9802, 40.6662), L('15 St-Prospect Park', -73.9796, 40.6603),
      L('Fort Hamilton Pkwy', -73.9757, 40.6506), CHURCH_AV,
    ],
  },
  { name: 'S 42 St Shuttle', color: '#808183', stations: [M('Times Sq-42 St', -560, 42.4), M('Grand Central-42 St', 420, 42.4)] },
  {
    name: 'PATH Newark-World Trade Center', color: '#D93A30', stations: [
      WTC, L('Exchange Place', -74.0329, 40.7163), GROVE, JSQ, L('Harrison', -74.1561, 40.7394), NEWARK,
    ],
  },
  {
    name: 'PATH Journal Square-33 St', color: '#FF9900', stations: [
      JSQ, GROVE, L('Newport', -74.034, 40.7268), CHRISTOPHER, L('9 St', -73.999, 40.7342), SIXTH_14, TWENTY_THIRD_6, M('33 St', -300, 33),
    ],
  },
  // Commuter rail: above ground, in tunnels where it really is.
  {
    name: 'Metro-North Harlem Line', color: '#0039A6', rail: true, under: [['Grand Central Terminal', 'Harlem-125 St']], stations: [
      GC_MNR, HARLEM_125, L('Melrose', -73.9152, 40.8255), L('Tremont', -73.8962, 40.8473), L('Fordham', -73.8897, 40.8615), L('Botanical Garden', -73.8813, 40.8664), L('Williams Bridge', -73.8713, 40.8784),
      L('Woodlawn', -73.8673, 40.8952), L('Wakefield', -73.8558, 40.9029), L('Mount Vernon West', -73.8535, 40.9122),
    ],
  },
  {
    name: 'Metro-North Hudson Line', color: '#009B3A', rail: true, under: [['Grand Central Terminal', 'Harlem-125 St']], stations: [
      GC_MNR, HARLEM_125, L('Yankees-E 153 St', -73.9255, 40.8254), L('Morris Heights', -73.9225, 40.8541), L('University Heights', -73.9187, 40.8622), L('Marble Hill', -73.9122, 40.8749),
      L('Spuyten Duyvil', -73.9214, 40.8784), L('Riverdale', -73.9126, 40.9036), L('Ludlow', -73.9024, 40.9244),
    ],
  },
  {
    name: 'Metro-North New Haven Line', color: '#EE0034', rail: true, under: [['Grand Central Terminal', 'Harlem-125 St']], stations: [
      GC_MNR, HARLEM_125, L('Fordham', -73.8897, 40.8615), L('Mount Vernon East', -73.8302, 40.9124), L('Pelham', -73.8088, 40.9104), L('New Rochelle', -73.7826, 40.9113), L('Larchmont', -73.759, 40.922),
    ],
  },
  {
    name: 'LIRR Main Line', color: '#4D5357', rail: true, under: [['Penn Station', 'Woodside']], stations: [
      PENN, WOODSIDE, L('Forest Hills', -73.8449, 40.7196), L('Kew Gardens', -73.831, 40.7095), JAMAICA, L('Hollis', -73.7672, 40.7102), L('Queens Village', -73.736, 40.7178), L('Bellerose', -73.7171, 40.7225),
      L('Floral Park', -73.7064, 40.7246), L('New Hyde Park', -73.688, 40.7309),
    ],
  },
  {
    name: 'LIRR Port Washington Branch', color: '#00985F', rail: true, under: [['Penn Station', 'Woodside']], stations: [
      PENN, WOODSIDE, L('Mets-Willets Point', -73.8435, 40.7546), L('Flushing-Main Street', -73.8306, 40.7577), L('Murray Hill', -73.8124, 40.7629), L('Auburndale', -73.7898, 40.7612), L('Bayside', -73.7724, 40.7632),
      L('Douglaston', -73.7428, 40.7688), L('Great Neck', -73.7313, 40.7871), L('Manhasset', -73.6997, 40.7967),
    ],
  },
  {
    name: 'LIRR Atlantic Branch', color: '#FFCC00', rail: true, under: [['Atlantic Terminal', 'Nostrand Avenue']], stations: [
      L('Atlantic Terminal', -73.9772, 40.6842), L('Nostrand Avenue', -73.9474, 40.6784), L('East New York', -73.9024, 40.6758), JAMAICA,
    ],
  },
  {
    name: 'NJ Transit Northeast Corridor', color: '#F7941D', rail: true, under: [['Penn Station', 'Secaucus Junction']], stations: [
      PENN, L('Secaucus Junction', -74.0757, 40.7612), NEWARK, L('Newark Airport', -74.1904, 40.7044), L('North Elizabeth', -74.2085, 40.6807), L('Elizabeth', -74.2155, 40.6672), L('Linden', -74.2471, 40.629),
    ],
  },
  {
    name: 'Staten Island Railway', color: '#0F4C8B', rail: true, stations: [
      L('St. George', -74.0734, 40.6437), L('Tompkinsville', -74.0767, 40.6366), L('Stapleton', -74.0752, 40.6276), L('Clifton', -74.0715, 40.6212), L('Grasmere', -74.084, 40.6038), L('Old Town', -74.0898, 40.5966),
      L('Dongan Hills', -74.096, 40.5884), L('Jefferson Av', -74.1034, 40.5835), L('Grant City', -74.1111, 40.5785), L('New Dorp', -74.1173, 40.5734), L('Oakwood Heights', -74.126, 40.5651), L('Bay Terrace', -74.136, 40.5563),
      L('Great Kills', -74.1517, 40.5513), L('Eltingville', -74.1643, 40.5441), L('Annadale', -74.1784, 40.5405), L('Huguenot', -74.1916, 40.5334), L("Prince's Bay", -74.2004, 40.5254), L('Pleasant Plains', -74.2172, 40.5226),
      L('Richmond Valley', -74.2295, 40.5196), L('Arthur Kill', -74.2422, 40.5161), L('Tottenville', -74.2499, 40.5124),
    ],
  },
];
}

/** Where a station is, before it is set beside the road. */
const placeOf = (s: St): V2 => (s.m ? at(s.m[0], s.m[1] + 0.35) : fromLonLat(s.ll![0], s.ll![1]));

/**
 * Open New York's lines in `w`: each station set beside the road (on land, a few metres from any other line's
 * entrance at the same place), the lines run out and back. A station on land `keep` refuses (a player's) is left
 * out; a railway whose track would cross such land goes underground instead (a subway line). Returns the lines.
 */
export function buildNycTransit(w: World, keep: (p: V2) => boolean = () => true): BusRoute[] {
  const placed: V2[] = [], out: BusRoute[] = [];
  const inMap = (p: V2) => Math.abs(p.x) < NYC_HALF - 60 && Math.abs(p.y) < NYC_HALF - 60;
  for (const line of nycLines()) {
    const stops: V2[] = [], names: string[] = [];
    for (const s of line.stations) {
      let p = placeOf(s);
      if (!inMap(p)) continue;
      p = landNear(p);
      // (each line its own entrance where several stop at one place)
      for (let k = 1; k < 8 && placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 22); k++) p = { x: p.x + (k % 2 ? 1 : -1) * 26 * k * 0.6, y: p.y + (k % 2 ? 1 : -1) * 15 * k * 0.6 };
      // (where the corner has no room, a few steps along: a station that finds none is left out)
      let q: V2 | null = null;
      for (let k = 0; k < 9 && !q; k++) q = stationSite(w.net, { x: p.x + Math.cos(k * 0.7) * 18 * Math.min(k, 1) * k, y: p.y + Math.sin(k * 0.7) * 18 * Math.min(k, 1) * k });
      if (!q || !keep(q) || waterDepth(q.x, q.y) > -4) continue;
      stops.push(q); names.push(s.name);
    }
    if (stops.length < 2) continue;
    placed.push(...stops);
    // Out to the far end and back.
    const loop = [...stops, ...stops.slice(1, -1).reverse()], loopNames = [...names, ...names.slice(1, -1).reverse()];
    const under = new Set((line.under ?? []).map(([a, b]) => [a, b].sort().join('|')));
    const legs: number[] = [];
    loopNames.forEach((n, k) => { if (under.has([n, loopNames[(k + 1) % loopNames.length]].sort().join('|'))) legs.push(k); });
    let rail = !!line.rail;
    if (rail) for (let k = 0; k < loop.length && rail; k++) {
      if (legs.includes(k)) continue;
      const a = loop[k], b = loop[(k + 1) % loop.length], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 40);
      for (let j = 0; j <= n && rail; j++) if (!keep({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n })) rail = false;
    }
    const r = w.addRoute(loop, openLine(loop, rail ? 'rail' : 'metro').vehicles, false, true, rail);
    r.name = line.name;
    r.color = line.color;
    if (rail && legs.length) r.under = legs;
    out.push(r);
  }
  return out;
}

/** p, or the nearest dry ground to it within 400 m (a station given a little off the shore). */
function landNear(p: V2): V2 {
  if (waterDepth(p.x, p.y) < -6) return p;
  for (let r = 20; r <= 400; r += 20) for (let a = 0; a < 16; a++) {
    const q = { x: p.x + Math.cos((a * Math.PI) / 8) * r, y: p.y + Math.sin((a * Math.PI) / 8) * r };
    if (waterDepth(q.x, q.y) < -6) return q;
  }
  return p;
}
