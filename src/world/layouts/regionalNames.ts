import type { Building, BuildingKind } from '../buildings';
import type { RegionKey } from '../regions';

/**
 * The names on signs, as each region would have them (the real-places audit, 23 November: "Paradigm Pointe", "Synergy Park" and "Shale"
 * stood over shops and offices from Tokyo to Lagos). Made up, as the game's American names are, in the local languages' manner, and in
 * the Latin alphabet (the signs' typeface has no other). By the building's own name, so a building keeps its sign on every screen.
 *
 * shop: shops and storefronts; work: offices, practices, warehouses and factories; fuel, food, mart: the chains (gas stations, drive-ins,
 * supercentres).
 */
interface Names { shop: string[]; work: string[]; fuel: string[]; food: string[]; mart: string[] }
const NAMES: Partial<Record<RegionKey, Names>> = {
  latinAmerica: {
    shop: ['Abarrotes La Esperanza', 'Panadería San José', 'Farmacia del Pueblo', 'Ferretería El Clavo', 'Papelería Lupita', 'Café Colonial', 'Mercadito Doña Rosa', 'Óptica Central'],
    work: ['Grupo Andino', 'Torre Pacífico', 'Corporativo Azteca', 'Distribuidora del Sur', 'Industrias Cóndor', 'Consultores Asociados', 'Logística Atlántico', 'Plaza Empresarial'],
    fuel: ['PETROSOL', 'GASOLINERA ANDES', 'COMBUSTIBLES DEL VALLE'], food: ['POLLO REAL', 'TACO LOCO', 'BURGUER BRAVA'], mart: ['SUPERMERCADO EL SOL', 'HIPER BODEGA', 'MEGA AHORRO'],
  },
  mediterranean: {
    shop: ['Bar Centrale', 'Farmacia San Marco', 'Panificio Rossi', 'Kafeneio Agora', 'Ferretería La Plaza', 'Gelateria Luna', 'Tabacchi', 'Pastelería Sol'],
    work: ['Edificio Mediterráneo', 'Gruppo Adriatico', 'Torre del Mar', 'Logistica Tirrenica', 'Industrias Levante', 'Studio Associato', 'Oficinas Puerto', 'Hellas Trading'],
    fuel: ['CARBURANTI SOLE', 'GASOLINERA LEVANTE', 'PETROLA'], food: ['PANINO VELOCE', 'BOCATA EXPRESS', 'GYROS STOP'], mart: ['IPERMERCATO CENTRO', 'HIPER MAR', 'SUPERMARKET AIGAIO'],
  },
  westernEurope: {
    shop: ['Boulangerie Martin', 'Pharmacie du Centre', 'Le Petit Café', 'Tabac-Presse', 'Fromagerie Dubois', 'Librairie des Arts', 'Fleurs & Co', 'Brasserie du Coin'],
    work: ['Tour Horizon', 'Groupe Lumière', 'Espace Affaires', 'Logistique Rhône', 'Ateliers Moreau', 'Cabinet Lefèvre', 'Entrepôts de Loire', 'Centre Europa'],
    fuel: ['STATION AZUR', 'CARBURANTS DU NORD', 'ROUTE OIL'], food: ['CROQ EXPRESS', 'LE GRILL', 'FRITES EXPRESS'], mart: ['HYPER MARCHÉ CENTRAL', 'MAXI PRIX', 'GRAND MARCHÉ'],
  },
  centralEurope: {
    shop: ['Bäckerei Schmidt', 'Apotheke am Markt', 'Café Zentral', 'Bakkerij De Molen', 'Blumen Huber', 'Buchhandlung Lange', 'Slagerij Jansen', 'Eiscafé Venezia'],
    work: ['Handelshaus Nord', 'Bürozentrum West', 'Stadtwerke', 'Logistik Rhein', 'Maschinenbau Weber', 'Kantoor Delta', 'Lagerhaus Hafen', 'Technopark'],
    fuel: ['TANKSTELLE BLAU', 'ROTOIL', 'BENZINA NORD'], food: ['IMBISS 24', 'SNACKBAR FRITUUR', 'BURGERHAUS'], mart: ['GROSSMARKT', 'HYPERMARKT WEST', 'SUPER DISCOUNT'],
  },
  nordic: {
    shop: ['Bageri Solen', 'Apotek Hjärtat', 'Kafé Norden', 'Blomster Lund', 'Bokhandel', 'Konditori', 'Kiosk Hörnan', 'Fisk & Skaldjur'],
    work: ['Kontorshuset', 'Norrland Logistik', 'Fjord Teknik', 'Huset AB', 'Lager Syd', 'Verkstad Nord', 'Næringsbygg', 'Kvarteret'],
    fuel: ['NORDOLJE', 'BENSIN SYD', 'FJORD FUEL'], food: ['GRILLEN', 'HAMBURGERBAR', 'PØLSEKIOSK'], mart: ['STORMARKNAD', 'MAXI MATEN', 'BYGGVARUHUS'],
  },
  britishIsles: {
    shop: ['The Corner Shop', 'Chemist', 'Bakers & Sons', 'Newsagent', 'The Tea Room', 'Bookmakers', 'Fish & Chips', 'Off Licence'],
    work: ['Kingsway House', 'Albion Trading', 'Riverside Business Park', 'Thames Logistics', 'Northern Works', 'Victoria Chambers', 'Harbour Stores', 'Clarke & Partners'],
    fuel: ['ALBION FUELS', 'SERVICE STATION', 'ROADSTOP'], food: ['CHIPPY', 'BURGER BAR', 'KEBAB HOUSE'], mart: ['SUPERSTORE', 'VALUE WAREHOUSE', 'HYPERSTORE'],
  },
  easternEurope: {
    shop: ['Apteka', 'Piekarnia', 'Potraviny', 'Kavárna', 'Sklep Spożywczy', 'Cukiernia', 'Kwiaciarnia', 'Trafika'],
    work: ['Biurowiec Centrum', 'Hotel Central', 'Stroj Kombinat', 'Logistika Vostok', 'Fabryka Metal', 'Business Centre Dunaj', 'Sklad', 'Tech Park Polska'],
    fuel: ['BENZYNA', 'PETROL VOSTOK', 'TANK OIL'], food: ['BAR MLECZNY', 'GRILL EXPRESS', 'KEBAB'], mart: ['HIPERMARKET', 'MEGA MARKET', 'VELKOOBCHOD'],
  },
  mena: {
    shop: ['Al Noor Bakery', 'Souk Al Madina', 'Pharmacie Ibn Sina', 'Café Al Bahr', 'Dar Al Salam Sweets', 'Al Waha Grocery', 'Maktaba', 'Hammam'],
    work: ['Al Rashid Tower', 'Gulf Trading', 'Dar Al Handasa', 'Sahara Logistics', 'Al Fajr Industries', 'Nile Business Centre', 'Atlas Holding', 'Bayt Al Tijara'],
    fuel: ['AL WAHA FUEL', 'NAFT', 'PETRO SAHARA'], food: ['SHAWARMA KING', 'FALAFEL HOUSE', 'BURGER AL SHAMS'], mart: ['HYPER AL MADINA', 'MARCHÉ AL BARAKA', 'SOUQ MEGA'],
  },
  southAsia: {
    shop: ['Sharma General Stores', 'Lakshmi Textiles', 'New Delhi Sweets', 'Medical Hall', 'Gupta Electronics', 'Chai Point', 'Krishna Jewellers', 'Bengal Bakery'],
    work: ['Ganga Tower', 'Shree Industries', 'Indus Trading Co.', 'Mehta & Sons', 'Lotus Business Park', 'Deccan Logistics', 'Shakti Steel', 'Rajdhani Exports'],
    fuel: ['GANGA FUELS', 'PETROL PUMP', 'INDUS OIL'], food: ['DOSA EXPRESS', 'TIKKA HOUSE', 'BURGER JUNCTION'], mart: ['BAZAAR MART', 'MEGA BAZAAR', 'BACHAT BAZAAR'],
  },
  china: {
    shop: ['Huaxin Market', 'Laojia Noodles', 'Jinhai Pharmacy', 'Fu Man Bakery', 'Xinhua Books', 'Tianli Tea', 'Ming Electronics', 'Hongfu Hotpot'],
    work: ['Huaxin Plaza', 'Jinhai Trading', 'Dragon Logistics', 'Changjiang Industrial', 'Tianyuan Tower', 'Zhongxin Building', 'Hengda Electronics', 'Golden Bay Centre'],
    fuel: ['HUALONG PETRO', 'ZHONGYOU', 'SINO FUEL'], food: ['DUMPLING KING', 'FRIED CHICKEN WANG', 'NOODLE EXPRESS'], mart: ['HUALIAN MART', 'MEGA CITY MARKET', 'XINGHE MART'],
  },
  japanKorea: {
    shop: ['Sakura Bakery', 'Midori Pharmacy', 'Ramen Hanabi', 'Hana Florist', 'Kissaten Kumo', 'Daily Mart', 'Seoul Chicken', 'Yamada Books'],
    work: ['Daiichi Building', 'Shinsei Shoji', 'Taiyo Logistics', 'Hanil Tower', 'Kogyo Works', 'Asahi Plaza', 'Nishi Office', 'Mirae Center'],
    fuel: ['HINODE OIL', 'SUN PETRO', 'KOREA FUEL'], food: ['GYUDON YA', 'CHICKEN HOF', 'BURGER TEI'], mart: ['HYPER HIKARI', 'MEGA YASU', 'E-SUPER'],
  },
  southeastAsia: {
    shop: ['Kedai Maju Jaya', 'Toko Sinar', 'Ran Khao Man Gai', 'Farmasi Sejahtera', 'Kopitiam Ah Seng', 'Bánh Mì Hạnh', 'Sari-Sari Store', 'Kedai Runcit'],
    work: ['Plaza Sentosa', 'Menara Jaya', 'Siam Trading', 'Saigon Logistics', 'Kilang Perdana', 'Wisma Bersatu', 'Golden Lotus Tower', 'Nusantara Industri'],
    fuel: ['PETRO JAYA', 'SIAM FUEL', 'NUSA OIL'], food: ['AYAM GORENG', 'AYAM JAYA', 'MEE EXPRESS'], mart: ['HYPER JAYA', 'MART RAYA', 'PASAR RAYA'],
  },
  subSaharan: {
    shop: ['Mama Ngozi Store', 'Unity Supermarket', 'Jambo Pharmacy', 'Kwame Electronics', 'Sunrise Bakery', 'Blessed Hair Salon', 'Mobile Money', 'Mama Africa Fabrics'],
    work: ['Jambo Plaza', 'Kilimanjaro House', 'Savanna Logistics', 'Lagos Trading Co.', 'Ubuntu Holdings', 'Sahel Industries', 'Victoria Towers', 'Ashanti Works'],
    fuel: ['SAVANNA FUEL', 'AFRI PETROL', 'SAHEL FUEL'], food: ['CHICKEN PALACE', 'SUYA SPOT', 'BURGER HUT'], mart: ['UNITY HYPER', 'MEGA KAYA', 'MEGA SAVE'],
  },
  oceania: {
    shop: ['Corner Deli', 'Pharmacy', 'Bakehouse', 'Milk Bar', 'Fish & Chips', 'Newsagency', 'Op Shop', 'Coffee Roasters'],
    work: ['Harbour House', 'Southern Cross Centre', 'Outback Logistics', 'Pacific Industries', 'Tasman Trading', 'Kauri Office Park', 'Coral Works', 'Bayside Business Park'],
    fuel: ['SOUTHERN FUEL', 'ROO PETROL', 'KIWI GAS'], food: ['PIE SHOP', 'BURGER JOINT', 'CHICKEN SHACK'], mart: ['BIG BARN', 'MEGA WAREHOUSE', 'BULK BUY'],
  },
};
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const SHOP_KINDS = new Set<BuildingKind>(['shops', 'storefront', 'strip']);
const WORK_KINDS = new Set<BuildingKind>(['office', 'smalloffice', 'tower', 'warehouse', 'factory', 'datacenter']);

/** A building's sign renamed as its region would have it (nothing outside the regions with names: North America keeps its own). */
export function regionalSign(b: Building, region: RegionKey | undefined): void {
  const n = region && NAMES[region];
  if (!n || !b.sign) return;
  const list = b.kind === 'gas' ? n.fuel : b.kind === 'burger' ? n.food : b.kind === 'megamart' ? n.mart : SHOP_KINDS.has(b.kind) ? n.shop : WORK_KINDS.has(b.kind) ? n.work : null;
  if (!list) return;
  // (chains by their own brand, so the same chain has the same local name across a city; the rest by their own name and place)
  const key = b.kind === 'gas' || b.kind === 'burger' || b.kind === 'megamart' ? b.sign.text : `${b.sign.text}|${Math.round(b.ox)}|${Math.round(b.oy)}`;
  b.sign = { ...b.sign, text: list[hash(key) % list.length] };
}
