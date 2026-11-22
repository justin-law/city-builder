# Building variety by zone and region: before and after

Made with `node --import tsx scripts/variety-count.mts <out.md> 200` (20 November 2026), on main before the change and after it. Screenshots: `scripts/capture/variety-shots.mts`.

## Before
200 buildings of each model a zone grows, per region (half downtown, half in the outskirts). Styles: regional styles picked ('-' = the kind's one global layout). Shapes: distinct massings, colour and height left out. Looks: shape, height and colours. Shapes and looks are effective numbers (exp of the entropy: 4.0 = four equally common). Thin is **bold** (zones: under 3 shapes; models: under 2).

| Region | Houses (R1) | Townhouses (R2) | Apartments (R3) | Apartment towers (R4) | Corner shops (C1) | Shops and malls (C2) | Offices (O) | Downtown (C3) | Office towers (C4) | Industry (I) |
|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | 3/6.2/96.6 | 6/15.7/329.9 | 3/14.7/305.0 | **1/3.0/169.6** | 2/17.9/133.5 | 4/38.5/320.4 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| usNortheast | 6/8.8/221.1 | 14/18.0/361.5 | 5/9.7/211.7 | **1/3.0/169.6** | 4/17.9/125.1 | 5/38.2/315.6 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| latinAmerica | 3/5.9/82.9 | 6/11.8/461.2 | 3/5.0/152.2 | **1/3.0/169.6** | 2/17.6/119.5 | 4/38.0/316.3 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| mediterranean | 6/8.4/77.8 | 6/8.9/319.0 | 3/4.7/145.6 | **1/3.0/169.6** | 2/20.2/129.6 | 4/38.5/315.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| westernEurope | 3/11.6/155.5 | 6/8.9/276.4 | 3/4.7/134.5 | **1/3.0/169.6** | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| centralEurope | 3/10.9/152.3 | 6/10.9/366.2 | 3/5.6/209.7 | **1/3.0/169.6** | 2/19.5/115.1 | 4/37.8/307.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| nordic | 3/5.6/153.4 | 6/12.7/471.0 | 3/8.2/256.2 | **1/3.0/169.6** | 2/19.5/121.3 | 4/37.8/313.0 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| britishIsles | 3/4.6/85.6 | 6/8.9/269.8 | 3/4.7/97.8 | **1/3.0/169.6** | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| easternEurope | 3/11.7/164.9 | 6/8.9/525.9 | 3/4.7/147.1 | **1/3.0/169.6** | 2/20.2/132.0 | 4/38.5/318.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| mena | **3/3.0/17.8** | 6/11.5/299.5 | 3/4.9/144.8 | **1/3.0/169.6** | 2/17.7/101.2 | 4/38.1/303.8 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| southAsia | 3/4.3/55.4 | 6/11.8/409.3 | 3/4.9/188.5 | **1/3.0/169.6** | 2/17.7/109.9 | 4/37.9/312.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| china | 3/5.3/41.6 | 6/11.1/112.3 | 3/4.7/124.0 | **1/3.0/169.6** | 2/17.5/84.2 | 4/37.8/288.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| japanKorea | 3/8.5/92.0 | 6/7.2/224.7 | 3/3.7/88.8 | **1/3.0/169.6** | 2/17.4/110.4 | 4/38.0/303.0 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| southeastAsia | 6/4.2/124.4 | 6/10.0/286.5 | 3/5.4/160.2 | **1/3.0/169.6** | 2/19.7/123.7 | 4/38.1/313.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| subSaharan | 3/5.8/141.2 | 6/11.1/464.8 | 3/4.7/145.9 | **1/3.0/169.6** | 2/17.6/109.2 | 4/38.1/312.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| oceania | 6/6.0/108.7 | 6/8.9/497.6 | 3/4.7/129.1 | **1/3.0/169.6** | 2/17.9/105.0 | 4/38.5/308.9 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| sunBelt | 9/13.6/195.7 | 11/20.3/564.4 | 5/14.9/368.0 | **1/3.0/169.6** | 4/20.8/140.2 | 8/41.3/331.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |

Each cell: regional styles / shapes / looks.

### Homes, per model (shapes / looks)

| Region | house:small | house | house:large | rowhouse | walkup:small | walkup | walkup:large | apartments:small | apartments | apartments:large | apartments:tall |
|---|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | **1.9** / 30.0 (suburban) | 2.4 / 35.5 (suburban) | **1.9** / 31.3 (suburban) | **2.0** / 116.0 (terrace) | 3.7 / 32.5 (walkup) | 3.6 / 48.8 (walkup) | **2.0** / 69.5 (walkup) | 3.0 / 33.4 (period) | 31.6 / 160.3 (period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| usNortheast | 2.2 / 72.3 (neHouse,suburban) | 3.2 / 77.1 (neHouse,suburban) | 3.6 / 71.9 (neHouse,suburban) | 3.1 / 153.1 (brownstone,terrace,neRow) | 3.7 / 29.4 (brickWalkup,walkup) | 3.4 / 46.4 (brickWalkup,walkup) | **2.0** / 71.7 (brickWalkup,walkup) | 3.0 / 33.4 (period) | 9.1 / 52.0 (neCourt,period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| latinAmerica | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | **1.1** / 168.9 (latinRow) | 3.1 / 50.0 (latinWalkup) | 3.1 / 50.0 (latinWalkup) | 2.5 / 86.7 (latinWalkup) | 3.0 / 33.4 (period) | **1.0** / 16.0 (latinBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| mediterranean | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | **1.0** / 134.4 (medRow) | **1.9** / 25.3 (medWalkup) | **1.9** / 25.3 (medWalkup) | **2.0** / 45.2 (medWalkup) | 3.0 / 33.4 (period) | **1.0** / 26.8 (medBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| westernEurope | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | **1.0** / 75.4 (westernRow) | **1.9** / 47.8 (westernWalkup) | **1.9** / 47.8 (westernWalkup) | **2.0** / 65.5 (westernWalkup) | 3.0 / 33.4 (period) | **1.0** / 14.6 (haussmann) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| centralEurope | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | **1.0** / 88.5 (dutchRow) | 3.5 / 74.9 (germanWalkup) | 3.5 / 74.9 (germanWalkup) | 3.4 / 83.5 (germanWalkup) | 3.0 / 33.4 (period) | **1.0** / 43.4 (germanBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| nordic | **1.9** / 51.1 (nordicHouse) | **1.9** / 51.1 (nordicHouse) | **1.9** / 51.1 (nordicHouse) | **1.0** / 114.5 (nordicRow) | 5.4 / 109.9 (nordicWalkup) | 5.4 / 109.9 (nordicWalkup) | 5.5 / 132.7 (nordicWalkup) | 3.0 / 33.4 (period) | **2.0** / 49.8 (nordicBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| britishIsles | **1.5** / 28.5 (britishSemi) | **1.5** / 28.5 (britishSemi) | **1.5** / 28.5 (britishSemi) | **1.0** / 55.8 (britishRow) | **1.9** / 47.2 (britishWalkup) | **1.9** / 47.2 (britishWalkup) | **2.0** / 61.4 (britishWalkup) | 3.0 / 33.4 (period) | **1.0** / 6.0 (mansionBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| easternEurope | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | **1.0** / 147.4 (easternRow) | **1.9** / 87.3 (easternWalkup) | **1.9** / 87.3 (easternWalkup) | **2.0** / 127.8 (easternWalkup) | 3.0 / 33.4 (period) | **1.0** / 9.8 (panelBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| mena | **1.0** / 5.9 (courtyardHouse) | **1.0** / 5.9 (courtyardHouse) | **1.0** / 5.9 (courtyardHouse) | **1.1** / 101.9 (menaRow) | 2.8 / 32.2 (menaWalkup) | 2.8 / 32.2 (menaWalkup) | 2.3 / 71.2 (menaWalkup) | 3.0 / 33.4 (period) | **1.0** / 16.7 (menaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| southAsia | **1.4** / 18.5 (southAsiaHouse) | **1.4** / 18.5 (southAsiaHouse) | **1.4** / 18.5 (southAsiaHouse) | **1.1** / 142.5 (southAsiaRow) | 3.2 / 51.2 (southAsiaWalkup) | 3.2 / 51.2 (southAsiaWalkup) | 2.3 / 112.8 (southAsiaWalkup) | 3.0 / 33.4 (period) | **1.0** / 23.3 (southAsiaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| china | **1.8** / 13.9 (chinaHouse) | **1.8** / 13.9 (chinaHouse) | **1.8** / 13.9 (chinaHouse) | **1.0** / 16.0 (chinaRow) | 3.7 / 26.4 (chinaWalkup) | 3.7 / 26.4 (chinaWalkup) | **2.0** / 34.8 (chinaWalkup) | 3.0 / 33.4 (period) | **1.0** / 21.5 (chinaTowers) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| japanKorea | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | **1.0** / 114.5 (japanRow) | **1.0** / 11.7 (japanWalkup) | **1.0** / 11.7 (japanWalkup) | **1.0** / 19.4 (japanWalkup) | 3.0 / 33.4 (period) | **1.0** / 14.2 (apartmentSlab) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| southeastAsia | **1.4** / 41.5 (linkHouse,stiltHouse) | **1.4** / 41.5 (linkHouse,stiltHouse) | **1.4** / 41.5 (linkHouse,stiltHouse) | **1.0** / 102.3 (shophouse) | 2.7 / 33.8 (tubeHouse) | 2.7 / 31.4 (tubeHouse) | 3.1 / 63.3 (tubeHouse) | 3.0 / 33.4 (period) | **1.0** / 25.5 (seaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| subSaharan | **1.9** / 45.7 (africaHouse) | **1.9** / 47.8 (africaHouse) | **1.9** / 47.8 (africaHouse) | **1.0** / 159.6 (africaRow) | 3.6 / 47.8 (africaWalkup) | 3.6 / 47.8 (africaWalkup) | **2.0** / 55.0 (africaWalkup) | 3.0 / 33.4 (period) | **1.0** / 22.2 (africaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| oceania | **2.0** / 36.2 (queenslander,redBungalow) | **2.0** / 36.2 (queenslander,redBungalow) | **2.0** / 36.2 (queenslander,redBungalow) | **1.0** / 167.7 (ozRow) | **1.9** / 53.3 (ozWalkup) | **1.9** / 53.3 (ozWalkup) | **2.0** / 61.1 (ozWalkup) | 3.0 / 33.4 (period) | **1.0** / 13.8 (ozBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| sunBelt | 4.3 / 64.0 (ranch,suburban,pueblo) | 5.0 / 68.2 (ranch,suburban,pueblo) | 4.4 / 63.6 (ranch,suburban,pueblo) | 2.7 / 166.1 (sunRow,terrace) | 5.1 / 87.1 (sunWalkup,walkup) | 4.9 / 96.3 (sunWalkup,walkup) | 3.9 / 139.8 (sunWalkup,walkup) | 3.0 / 33.4 (period) | 16.6 / 139.9 (gardenCourt,period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |

## After
200 buildings of each model a zone grows, per region (half downtown, half in the outskirts). Styles: regional styles picked ('-' = the kind's one global layout). Shapes: distinct massings, colour and height left out. Looks: shape, height and colours. Shapes and looks are effective numbers (exp of the entropy: 4.0 = four equally common). Thin is **bold** (zones: under 3 shapes; models: under 2).

| Region | Houses (R1) | Townhouses (R2) | Apartments (R3) | Apartment towers (R4) | Corner shops (C1) | Shops and malls (C2) | Offices (O) | Downtown (C3) | Office towers (C4) | Industry (I) |
|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | 3/6.2/96.6 | 6/15.7/329.9 | 3/14.7/305.0 | **1/3.0/169.6** | 2/17.9/133.5 | 4/38.5/320.4 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| usNortheast | 6/8.8/221.1 | 14/18.0/361.5 | 5/9.7/211.7 | **1/3.0/169.6** | 4/17.9/125.1 | 5/38.2/315.6 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| latinAmerica | 3/5.9/82.9 | 6/20.7/535.5 | 3/9.3/233.3 | **1/3.0/169.6** | 2/17.6/119.5 | 4/38.0/316.3 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| mediterranean | 6/8.4/77.8 | 6/11.9/366.4 | 3/5.6/202.3 | **1/3.0/169.6** | 2/20.2/129.6 | 4/38.5/315.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| westernEurope | 3/11.6/155.5 | 6/12.8/348.8 | 3/6.6/207.0 | **1/3.0/169.6** | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| centralEurope | 3/10.9/152.3 | 6/10.9/352.0 | 3/8.0/271.9 | **1/3.0/169.6** | 2/19.5/115.1 | 4/37.8/307.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| nordic | 3/5.6/153.4 | 6/17.6/522.4 | 3/9.4/284.6 | **1/3.0/169.6** | 2/19.5/121.3 | 4/37.8/313.0 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| britishIsles | 3/4.6/85.6 | 6/12.2/375.3 | 3/6.2/147.6 | **1/3.0/169.6** | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| easternEurope | 3/11.7/164.9 | 6/12.8/595.5 | 3/6.5/210.2 | **1/3.0/169.6** | 2/20.2/132.0 | 4/38.5/318.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| mena | 3/5.6/33.0 | 6/20.8/388.4 | 3/8.6/223.0 | **1/3.0/169.6** | 2/17.7/101.2 | 4/38.1/303.8 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| southAsia | 3/9.9/122.7 | 6/21.3/494.6 | 3/8.5/277.3 | **1/3.0/169.6** | 2/17.7/109.9 | 4/37.9/312.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| china | 3/8.5/86.0 | 6/13.3/126.2 | 3/8.2/193.4 | **1/3.0/169.6** | 2/17.5/84.2 | 4/37.8/288.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| japanKorea | 3/8.5/92.0 | 6/12.1/305.7 | 3/7.8/182.1 | **1/3.0/169.6** | 2/17.4/110.4 | 4/38.0/303.0 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| southeastAsia | 6/7.7/105.1 | 7/17.9/474.4 | 7/20.2/372.3 | 1/4.0/180.3 | 2/19.7/123.7 | 4/38.1/313.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| subSaharan | 3/5.8/141.2 | 6/17.4/543.1 | 3/8.6/230.2 | **1/3.0/169.6** | 2/17.6/109.2 | 4/38.1/312.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| oceania | 6/6.0/108.7 | 6/12.2/546.5 | 3/6.4/183.6 | **1/3.0/169.6** | 2/17.9/105.0 | 4/38.5/308.9 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| sunBelt | 9/13.6/195.7 | 11/20.3/564.4 | 5/14.9/368.0 | **1/3.0/169.6** | 4/20.8/140.2 | 8/41.3/331.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |

Each cell: regional styles / shapes / looks.

### Homes, per model (shapes / looks)

| Region | house:small | house | house:large | rowhouse | walkup:small | walkup | walkup:large | apartments:small | apartments | apartments:large | apartments:tall |
|---|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | **1.9** / 30.0 (suburban) | 2.4 / 35.5 (suburban) | **1.9** / 31.3 (suburban) | **2.0** / 116.0 (terrace) | 3.7 / 32.5 (walkup) | 3.6 / 48.8 (walkup) | **2.0** / 69.5 (walkup) | 3.0 / 33.4 (period) | 31.6 / 160.3 (period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| usNortheast | 2.2 / 72.3 (neHouse,suburban) | 3.2 / 77.1 (neHouse,suburban) | 3.6 / 71.9 (neHouse,suburban) | 3.1 / 153.1 (brownstone,terrace,neRow) | 3.7 / 29.4 (brickWalkup,walkup) | 3.4 / 46.4 (brickWalkup,walkup) | **2.0** / 71.7 (brickWalkup,walkup) | 3.0 / 33.4 (period) | 9.1 / 52.0 (neCourt,period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| latinAmerica | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | 2.6 / 181.8 (latinRow) | 5.4 / 74.7 (latinWalkup) | 5.4 / 74.7 (latinWalkup) | 5.6 / 124.8 (latinWalkup) | 3.0 / 26.3 (period) | 2.9 / 39.9 (latinBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| mediterranean | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | **1.8** / 152.5 (medRow) | **2.0** / 32.8 (medWalkup) | **2.0** / 32.8 (medWalkup) | **1.9** / 53.4 (medWalkup) | 3.0 / 26.3 (period) | **1.8** / 60.9 (medBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| westernEurope | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | **2.0** / 101.8 (westernRow) | **2.0** / 62.2 (westernWalkup) | **2.0** / 62.2 (westernWalkup) | **1.9** / 76.1 (westernWalkup) | 3.0 / 26.3 (period) | 3.0 / 45.8 (haussmann) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| centralEurope | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | **1.0** / 88.5 (dutchRow) | 3.5 / 74.9 (germanWalkup) | 3.5 / 74.9 (germanWalkup) | 3.4 / 83.5 (germanWalkup) | 3.0 / 26.3 (period) | 3.0 / 94.5 (germanBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| nordic | **1.9** / 51.1 (nordicHouse) | **1.9** / 51.1 (nordicHouse) | **1.9** / 51.1 (nordicHouse) | **2.0** / 139.6 (nordicRow) | 5.4 / 109.9 (nordicWalkup) | 5.4 / 109.9 (nordicWalkup) | 5.5 / 132.7 (nordicWalkup) | 3.0 / 26.3 (period) | 2.9 / 68.2 (nordicBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| britishIsles | **1.5** / 28.5 (britishSemi) | **1.5** / 28.5 (britishSemi) | **1.5** / 28.5 (britishSemi) | **1.8** / 93.2 (britishRow) | **2.0** / 65.9 (britishWalkup) | **2.0** / 65.9 (britishWalkup) | **1.6** / 74.5 (britishWalkup) | 3.0 / 26.3 (period) | 3.0 / 17.0 (mansionBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| easternEurope | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | **2.0** / 164.1 (easternRow) | **2.0** / 108.0 (easternWalkup) | **2.0** / 108.0 (easternWalkup) | **1.8** / 134.0 (easternWalkup) | 3.0 / 26.3 (period) | 2.9 / 27.2 (panelBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| mena | **1.9** / 11.0 (courtyardHouse) | **1.9** / 11.0 (courtyardHouse) | **1.9** / 11.0 (courtyardHouse) | 2.8 / 137.0 (menaRow) | 5.1 / 51.9 (menaWalkup) | 5.1 / 51.9 (menaWalkup) | 4.4 / 98.4 (menaWalkup) | 3.0 / 26.3 (period) | 2.9 / 44.3 (menaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| southAsia | 3.3 / 40.9 (southAsiaHouse) | 3.3 / 40.9 (southAsiaHouse) | 3.3 / 40.9 (southAsiaHouse) | 2.7 / 164.3 (southAsiaRow) | 5.7 / 74.8 (southAsiaWalkup) | 5.7 / 74.8 (southAsiaWalkup) | 4.3 / 140.2 (southAsiaWalkup) | 3.0 / 26.3 (period) | 2.9 / 59.7 (southAsiaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| china | 2.8 / 28.7 (chinaHouse) | 2.8 / 28.7 (chinaHouse) | 2.8 / 28.7 (chinaHouse) | **1.0** / 16.0 (chinaRow) | 6.4 / 42.1 (chinaWalkup) | 6.4 / 42.1 (chinaWalkup) | 3.6 / 53.6 (chinaWalkup) | 3.0 / 26.3 (period) | 3.0 / 53.0 (chinaTowers) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| japanKorea | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | **1.8** / 135.4 (japanRow) | **1.9** / 22.4 (japanWalkup) | **1.9** / 22.4 (japanWalkup) | 2.4 / 41.6 (japanWalkup) | 3.0 / 26.3 (period) | 3.8 / 57.0 (apartmentSlab) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| southeastAsia | 2.6 / 35.0 (linkHouse,stiltHouse) | 2.6 / 35.0 (linkHouse,stiltHouse) | 2.6 / 35.0 (linkHouse,stiltHouse) | **1.9** / 135.6 (shophouse) | 5.1 / 61.4 (tubeHouse) | 5.1 / 52.4 (tubeHouse) | 8.0 / 109.0 (tubeHouse) | 4.2 / 84.0 (seaShopFlats,seaCorridor) | 9.7 / 139.2 (seaShopFlats,seaBlock,seaCondo,seaCorridor) | 3.9 / 126.0 (seaCondo,seaCorridor) | 4.0 / 180.3 (seaTower) |
| subSaharan | **1.9** / 45.7 (africaHouse) | **1.9** / 47.8 (africaHouse) | **1.9** / 47.8 (africaHouse) | **1.7** / 174.0 (africaRow) | 6.4 / 71.6 (africaWalkup) | 6.4 / 71.6 (africaWalkup) | 4.6 / 87.8 (africaWalkup) | 3.0 / 26.3 (period) | 2.8 / 54.6 (africaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| oceania | **2.0** / 36.2 (queenslander,redBungalow) | **2.0** / 36.2 (queenslander,redBungalow) | **2.0** / 36.2 (queenslander,redBungalow) | **1.8** / 176.1 (ozRow) | **2.0** / 69.9 (ozWalkup) | **2.0** / 69.9 (ozWalkup) | **1.8** / 69.9 (ozWalkup) | 3.0 / 26.3 (period) | 2.8 / 34.8 (ozBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| sunBelt | 4.3 / 64.0 (ranch,suburban,pueblo) | 5.0 / 68.2 (ranch,suburban,pueblo) | 4.4 / 63.6 (ranch,suburban,pueblo) | 2.7 / 166.1 (sunRow,terrace) | 5.1 / 87.1 (sunWalkup,walkup) | 4.9 / 96.3 (sunWalkup,walkup) | 3.9 / 139.8 (sunWalkup,walkup) | 3.0 / 33.4 (period) | 16.6 / 139.9 (gardenCourt,period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |

# Second pass, 22 November 2026: shared models and every size

Before (main fa7cb37) and after. A zone may share models with others and across regions; no zone x region is thin (under 3 shapes) after.

## Before (fa7cb37)
200 buildings of each model a zone grows, per region (half downtown, half in the outskirts). Styles: regional styles picked ('-' = the kind's one global layout). Shapes: distinct massings, colour and height left out. Looks: shape, height and colours. Shapes and looks are effective numbers (exp of the entropy: 4.0 = four equally common). Thin is **bold** (zones: under 3 shapes; models: under 2).

| Region | Houses (R1) | Townhouses (R2) | Apartments (R3) | Apartment towers (R4) | Corner shops (C1) | Shops and malls (C2) | Offices (O) | Downtown (C3) | Office towers (C4) | Industry (I) |
|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | 3/6.2/96.6 | 6/15.7/329.9 | 3/14.7/305.0 | **1/3.0/169.6** | 2/17.9/133.5 | 4/38.5/320.4 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| usNortheast | 6/8.8/221.1 | 14/18.0/361.5 | 5/9.7/211.7 | **1/3.0/169.6** | 4/17.9/125.1 | 5/38.2/315.6 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| latinAmerica | 3/5.9/82.9 | 6/20.7/535.5 | 3/9.3/233.3 | **1/3.0/169.6** | 2/17.6/119.5 | 4/38.0/316.3 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| mediterranean | 6/8.4/77.8 | 6/11.9/366.4 | 3/5.6/202.3 | **1/3.0/169.6** | 2/20.2/129.6 | 4/38.5/315.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| westernEurope | 3/11.6/155.5 | 6/12.8/348.8 | 3/6.6/207.0 | **1/3.0/169.6** | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| centralEurope | 3/10.9/152.3 | 6/15.0/423.5 | 3/8.0/271.9 | **1/3.0/169.6** | 2/19.5/115.1 | 4/37.8/307.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| nordic | 3/5.6/153.4 | 6/17.6/522.4 | 3/9.4/284.6 | **1/3.0/169.6** | 2/19.5/121.3 | 4/37.8/313.0 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| britishIsles | 3/4.6/85.6 | 6/12.4/365.2 | 3/6.2/147.6 | **1/3.0/169.6** | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| easternEurope | 3/11.7/164.9 | 6/12.8/595.5 | 3/6.5/210.2 | **1/3.0/169.6** | 2/20.2/132.0 | 4/38.5/318.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| mena | 3/5.6/33.0 | 6/20.2/380.2 | 3/8.2/216.6 | **1/3.0/169.6** | 2/17.7/101.2 | 4/38.1/303.8 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| southAsia | 3/9.9/122.7 | 6/20.6/480.8 | 3/8.2/272.9 | **1/3.0/169.6** | 2/17.7/109.9 | 4/37.9/312.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| china | 3/8.5/86.0 | 6/12.7/117.1 | 3/7.9/176.4 | **1/3.0/169.6** | 2/17.5/84.2 | 4/37.8/288.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| japanKorea | 3/8.5/92.0 | 6/12.1/305.7 | 3/7.8/182.1 | **1/3.0/169.6** | 2/17.4/110.4 | 4/38.0/303.0 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| southeastAsia | 6/7.7/105.1 | 7/17.9/474.4 | 7/20.2/372.3 | 1/4.0/180.3 | 2/19.7/123.7 | 4/38.1/313.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| subSaharan | 3/5.8/141.2 | 6/17.4/543.1 | 3/8.6/230.2 | **1/3.0/169.6** | 2/17.6/109.2 | 4/38.1/312.2 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| oceania | 6/6.0/108.7 | 6/12.2/546.5 | 3/6.4/183.6 | **1/3.0/169.6** | 2/17.9/105.0 | 4/38.5/308.9 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |
| sunBelt | 9/13.6/195.7 | 11/20.3/564.4 | 5/14.9/368.0 | **1/3.0/169.6** | 4/20.8/140.2 | 8/41.3/331.1 | 0/25.1/161.6 | 0/19.3/127.6 | **0/3.0/135.3** | 0/6.9/47.6 |

Each cell: regional styles / shapes / looks.

### Homes, per model (shapes / looks)

| Region | house:small | house | house:large | rowhouse | walkup:small | walkup | walkup:large | apartments:small | apartments | apartments:large | apartments:tall |
|---|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | **1.9** / 30.0 (suburban) | 2.4 / 35.5 (suburban) | **1.9** / 31.3 (suburban) | **2.0** / 116.0 (terrace) | 3.7 / 32.5 (walkup) | 3.6 / 48.8 (walkup) | **2.0** / 69.5 (walkup) | 3.0 / 33.4 (period) | 31.6 / 160.3 (period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| usNortheast | 2.2 / 72.3 (neHouse,suburban) | 3.2 / 77.1 (neHouse,suburban) | 3.6 / 71.9 (neHouse,suburban) | 3.1 / 153.1 (brownstone,terrace,neRow) | 3.7 / 29.4 (brickWalkup,walkup) | 3.4 / 46.4 (brickWalkup,walkup) | **2.0** / 71.7 (brickWalkup,walkup) | 3.0 / 33.4 (period) | 9.1 / 52.0 (neCourt,period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| latinAmerica | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | 2.6 / 181.8 (latinRow) | 5.4 / 74.7 (latinWalkup) | 5.4 / 74.7 (latinWalkup) | 5.6 / 124.8 (latinWalkup) | 3.0 / 26.3 (period) | 2.9 / 39.9 (latinBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| mediterranean | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | **1.8** / 152.5 (medRow) | **2.0** / 32.8 (medWalkup) | **2.0** / 32.8 (medWalkup) | **1.9** / 53.4 (medWalkup) | 3.0 / 26.3 (period) | **1.8** / 60.9 (medBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| westernEurope | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | **2.0** / 101.8 (westernRow) | **2.0** / 62.2 (westernWalkup) | **2.0** / 62.2 (westernWalkup) | **1.9** / 76.1 (westernWalkup) | 3.0 / 26.3 (period) | 3.0 / 45.8 (haussmann) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| centralEurope | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | **1.9** / 122.1 (dutchRow) | 3.5 / 74.9 (germanWalkup) | 3.5 / 74.9 (germanWalkup) | 3.4 / 83.5 (germanWalkup) | 3.0 / 26.3 (period) | 3.0 / 94.5 (germanBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| nordic | **1.9** / 51.1 (nordicHouse) | **1.9** / 51.1 (nordicHouse) | **1.9** / 51.1 (nordicHouse) | **2.0** / 139.6 (nordicRow) | 5.4 / 109.9 (nordicWalkup) | 5.4 / 109.9 (nordicWalkup) | 5.5 / 132.7 (nordicWalkup) | 3.0 / 26.3 (period) | 2.9 / 68.2 (nordicBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| britishIsles | **1.5** / 28.5 (britishSemi) | **1.5** / 28.5 (britishSemi) | **1.5** / 28.5 (britishSemi) | **1.9** / 88.9 (britishRow) | **2.0** / 65.9 (britishWalkup) | **2.0** / 65.9 (britishWalkup) | **1.6** / 74.5 (britishWalkup) | 3.0 / 26.3 (period) | 3.0 / 17.0 (mansionBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| easternEurope | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | **2.0** / 164.1 (easternRow) | **2.0** / 108.0 (easternWalkup) | **2.0** / 108.0 (easternWalkup) | **1.8** / 134.0 (easternWalkup) | 3.0 / 26.3 (period) | 2.9 / 27.2 (panelBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| mena | **1.9** / 11.0 (courtyardHouse) | **1.9** / 11.0 (courtyardHouse) | **1.9** / 11.0 (courtyardHouse) | 2.8 / 137.0 (menaRow) | 4.7 / 48.7 (menaWalkup) | 4.7 / 48.7 (menaWalkup) | 3.9 / 90.1 (menaWalkup) | 3.0 / 26.3 (period) | 2.9 / 44.3 (menaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| southAsia | 3.3 / 40.9 (southAsiaHouse) | 3.3 / 40.9 (southAsiaHouse) | 3.3 / 40.9 (southAsiaHouse) | 2.7 / 164.3 (southAsiaRow) | 5.2 / 68.7 (southAsiaWalkup) | 5.2 / 68.7 (southAsiaWalkup) | 3.9 / 133.6 (southAsiaWalkup) | 3.0 / 26.3 (period) | 2.9 / 59.7 (southAsiaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| china | 2.8 / 28.7 (chinaHouse) | 2.8 / 28.7 (chinaHouse) | 2.8 / 28.7 (chinaHouse) | **1.0** / 16.0 (chinaRow) | 5.4 / 33.7 (chinaWalkup) | 5.4 / 33.7 (chinaWalkup) | 3.2 / 46.1 (chinaWalkup) | 3.0 / 26.3 (period) | 3.0 / 46.7 (chinaTowers) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| japanKorea | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | **1.8** / 135.4 (japanRow) | **1.9** / 22.4 (japanWalkup) | **1.9** / 22.4 (japanWalkup) | 2.4 / 41.6 (japanWalkup) | 3.0 / 26.3 (period) | 3.8 / 57.0 (apartmentSlab) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| southeastAsia | 2.6 / 35.0 (linkHouse,stiltHouse) | 2.6 / 35.0 (linkHouse,stiltHouse) | 2.6 / 35.0 (linkHouse,stiltHouse) | **1.9** / 135.6 (shophouse) | 5.1 / 61.4 (tubeHouse) | 5.1 / 52.4 (tubeHouse) | 8.0 / 109.0 (tubeHouse) | 4.2 / 84.0 (seaShopFlats,seaCorridor) | 9.7 / 139.2 (seaShopFlats,seaBlock,seaCondo,seaCorridor) | 3.9 / 126.0 (seaCondo,seaCorridor) | 4.0 / 180.3 (seaTower) |
| subSaharan | **1.9** / 45.7 (africaHouse) | **1.9** / 47.8 (africaHouse) | **1.9** / 47.8 (africaHouse) | **1.7** / 174.0 (africaRow) | 6.4 / 71.6 (africaWalkup) | 6.4 / 71.6 (africaWalkup) | 4.6 / 87.8 (africaWalkup) | 3.0 / 26.3 (period) | 2.8 / 54.6 (africaBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| oceania | **2.0** / 36.2 (queenslander,redBungalow) | **2.0** / 36.2 (queenslander,redBungalow) | **2.0** / 36.2 (queenslander,redBungalow) | **1.8** / 176.1 (ozRow) | **2.0** / 69.9 (ozWalkup) | **2.0** / 69.9 (ozWalkup) | **1.8** / 69.9 (ozWalkup) | 3.0 / 26.3 (period) | 2.8 / 34.8 (ozBlock) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |
| sunBelt | 4.3 / 64.0 (ranch,suburban,pueblo) | 5.0 / 68.2 (ranch,suburban,pueblo) | 4.4 / 63.6 (ranch,suburban,pueblo) | 2.7 / 166.1 (sunRow,terrace) | 5.1 / 87.1 (sunWalkup,walkup) | 4.9 / 96.3 (sunWalkup,walkup) | 3.9 / 139.8 (sunWalkup,walkup) | 3.0 / 33.4 (period) | 16.6 / 139.9 (gardenCourt,period) | **1.9** / 94.3 (period) | 3.0 / 169.6 (period) |

## After
200 buildings of each model a zone grows, per region (half downtown, half in the outskirts). Styles: regional styles picked ('-' = the kind's one global layout). Shapes: distinct massings, colour and height left out. Looks: shape, height and colours. Shapes and looks are effective numbers (exp of the entropy: 4.0 = four equally common). Thin is **bold** (zones: under 3 shapes; models: under 2).

| Region | Houses (R1) | Townhouses (R2) | Apartments (R3) | Apartment towers (R4) | Corner shops (C1) | Shops and malls (C2) | Offices (O) | Downtown (C3) | Office towers (C4) | Industry (I) |
|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | 3/6.2/96.6 | 6/15.7/329.9 | 4/16.1/336.1 | 1/3.6/179.8 | 2/17.9/133.5 | 4/38.5/320.4 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| usNortheast | 6/8.8/221.1 | 14/18.0/361.5 | 6/10.6/233.3 | 1/3.6/179.8 | 4/17.9/125.1 | 5/38.2/315.6 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| latinAmerica | 3/5.9/82.9 | 7/22.8/585.7 | 6/16.1/335.3 | 2/4.0/182.3 | 2/17.6/119.5 | 4/38.0/316.3 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| mediterranean | 6/8.4/77.8 | 7/13.1/434.6 | 4/10.2/239.7 | 2/4.0/182.3 | 2/20.2/129.6 | 4/38.5/315.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| westernEurope | 3/11.6/155.5 | 7/14.4/399.9 | 4/8.9/220.5 | 2/4.0/182.3 | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| centralEurope | 3/10.9/152.3 | 7/16.7/496.9 | 4/10.7/290.5 | 2/4.0/182.3 | 2/19.5/115.1 | 4/37.8/307.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| nordic | 3/7.6/145.3 | 7/19.7/620.3 | 4/12.6/325.5 | 2/4.0/182.3 | 2/19.5/121.3 | 4/37.8/313.0 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| britishIsles | 3/7.3/125.3 | 7/13.8/393.4 | 4/8.3/144.8 | 2/4.0/182.3 | 2/19.5/113.3 | 4/37.8/306.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| easternEurope | 3/11.7/164.9 | 7/13.2/617.2 | 4/8.6/203.1 | 2/4.0/182.3 | 2/20.2/132.0 | 4/38.5/318.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| mena | 3/5.6/33.0 | 7/22.1/412.7 | 6/14.3/302.9 | 2/4.0/182.3 | 2/17.7/101.2 | 4/38.1/303.8 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| southAsia | 3/9.9/122.7 | 8/23.8/566.3 | 8/17.5/401.1 | 2/4.0/182.3 | 2/17.7/109.9 | 4/37.9/312.1 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| china | 3/8.5/86.0 | 10/23.9/253.6 | 8/16.3/260.3 | 2/4.0/182.3 | 2/17.5/84.2 | 4/37.8/288.1 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| japanKorea | 3/8.5/92.0 | 6/12.1/305.7 | 4/10.5/188.9 | 2/4.0/182.3 | 2/17.4/110.4 | 4/38.0/303.0 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| southeastAsia | 6/7.7/105.1 | 9/20.3/488.7 | 9/23.8/396.3 | 2/3.9/186.6 | 2/19.7/123.7 | 4/38.1/313.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| subSaharan | 3/8.4/138.5 | 7/19.3/612.4 | 6/14.3/297.2 | 2/4.0/182.3 | 2/17.6/109.2 | 4/38.1/312.2 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| oceania | 9/5.9/165.8 | 7/12.6/594.6 | 6/11.0/257.5 | 2/4.0/182.3 | 2/17.9/105.0 | 4/38.5/308.9 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |
| sunBelt | 9/13.6/195.7 | 11/20.3/564.4 | 6/16.4/405.5 | 1/3.6/179.8 | 4/20.8/140.2 | 8/41.3/331.1 | 0/25.8/168.9 | 0/20.8/143.7 | 0/3.7/179.8 | 0/6.9/47.6 |

Each cell: regional styles / shapes / looks.

### Homes, per model (shapes / looks)

| Region | house:small | house | house:large | rowhouse | walkup:small | walkup | walkup:large | apartments:small | apartments | apartments:large | apartments:tall |
|---|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | **1.9** / 30.0 (suburban) | 2.4 / 35.5 (suburban) | **1.9** / 31.3 (suburban) | **2.0** / 116.0 (terrace) | 3.7 / 32.5 (walkup) | 3.6 / 48.8 (walkup) | **2.0** / 69.5 (walkup) | 3.0 / 33.4 (period) | 31.6 / 160.3 (period) | 2.5 / 126.2 (seaCondo,period) | 3.6 / 179.8 (period) |
| usNortheast | 2.2 / 72.3 (neHouse,suburban) | 3.2 / 77.1 (neHouse,suburban) | 3.6 / 71.9 (neHouse,suburban) | 3.1 / 153.1 (brownstone,terrace,neRow) | 3.7 / 29.4 (brickWalkup,walkup) | 3.4 / 46.4 (brickWalkup,walkup) | **2.0** / 71.7 (brickWalkup,walkup) | 3.0 / 33.4 (period) | 9.1 / 52.0 (neCourt,period) | 2.5 / 126.2 (seaCondo,period) | 3.6 / 179.8 (period) |
| latinAmerica | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | **2.0** / 27.6 (latinHouse) | 2.6 / 181.8 (latinRow) | 5.4 / 74.7 (latinWalkup) | 5.4 / 74.7 (latinWalkup) | 5.6 / 124.8 (latinWalkup) | 5.4 / 45.1 (latinBlock,modernFlats) | 5.7 / 90.2 (latinBlock,seaCondo) | 4.9 / 124.1 (latinBlock,seaCondo,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| mediterranean | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | 2.8 / 25.9 (medHouse,whiteCube) | **1.8** / 152.5 (medRow) | **2.0** / 32.8 (medWalkup) | **2.0** / 32.8 (medWalkup) | **1.9** / 53.4 (medWalkup) | 5.4 / 73.4 (medBlock,modernFlats) | 4.0 / 81.0 (medBlock) | 5.3 / 117.9 (medBlock,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| westernEurope | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | 3.9 / 51.8 (westernHouse) | **2.0** / 101.8 (westernRow) | **2.0** / 62.2 (westernWalkup) | **2.0** / 62.2 (westernWalkup) | **1.9** / 76.1 (westernWalkup) | 5.9 / 59.8 (haussmann,modernFlats) | 3.0 / 45.8 (haussmann) | 4.6 / 113.9 (haussmann,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| centralEurope | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | 3.6 / 50.8 (germanHouse) | **1.9** / 122.1 (dutchRow) | 3.5 / 74.9 (germanWalkup) | 3.5 / 74.9 (germanWalkup) | 3.4 / 83.5 (germanWalkup) | 5.8 / 68.7 (germanBlock,modernFlats) | 3.0 / 94.5 (germanBlock) | 4.5 / 115.0 (germanBlock,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| nordic | 2.5 / 48.4 (nordicHouse) | 2.5 / 48.4 (nordicHouse) | 2.5 / 48.4 (nordicHouse) | **2.0** / 139.6 (nordicRow) | 5.4 / 109.9 (nordicWalkup) | 5.4 / 109.9 (nordicWalkup) | 5.5 / 132.7 (nordicWalkup) | 5.9 / 73.8 (nordicBlock,modernFlats) | 2.9 / 68.2 (nordicBlock) | 4.6 / 141.1 (nordicBlock,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| britishIsles | 2.4 / 41.8 (britishSemi) | 2.4 / 41.8 (britishSemi) | 2.4 / 41.8 (britishSemi) | **1.9** / 88.9 (britishRow) | **2.0** / 65.9 (britishWalkup) | **2.0** / 65.9 (britishWalkup) | **1.6** / 74.5 (britishWalkup) | 5.8 / 41.1 (mansionBlock,modernFlats) | 3.0 / 17.0 (mansionBlock) | 4.5 / 89.0 (mansionBlock,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| easternEurope | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | 3.9 / 55.0 (easternHouse) | **2.0** / 164.1 (easternRow) | **2.0** / 108.0 (easternWalkup) | **2.0** / 108.0 (easternWalkup) | **1.8** / 134.0 (easternWalkup) | 3.7 / 32.6 (panelBlock,modernFlats) | 2.9 / 27.2 (panelBlock) | 4.5 / 85.1 (panelBlock,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| mena | **1.9** / 11.0 (courtyardHouse) | **1.9** / 11.0 (courtyardHouse) | **1.9** / 11.0 (courtyardHouse) | 2.8 / 137.0 (menaRow) | 4.7 / 48.7 (menaWalkup) | 4.7 / 48.7 (menaWalkup) | 3.9 / 90.1 (menaWalkup) | 5.2 / 43.1 (menaBlock,modernFlats) | 5.7 / 94.6 (menaBlock,seaCondo) | 4.9 / 120.7 (menaBlock,seaCondo,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| southAsia | 3.3 / 40.9 (southAsiaHouse) | 3.3 / 40.9 (southAsiaHouse) | 3.3 / 40.9 (southAsiaHouse) | 2.7 / 164.3 (southAsiaRow) | 5.2 / 68.7 (southAsiaWalkup) | 5.2 / 68.7 (southAsiaWalkup) | 3.9 / 133.6 (southAsiaWalkup) | 7.0 / 70.3 (southAsiaBlock,seaCorridor,modernFlats) | 8.7 / 134.4 (southAsiaBlock,seaCondo,seaCorridor) | 5.9 / 133.2 (southAsiaBlock,seaCondo,seaCorridor,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| china | 2.8 / 28.7 (chinaHouse) | 2.8 / 28.7 (chinaHouse) | 2.8 / 28.7 (chinaHouse) | 3.3 / 68.6 (chinaRow,chinaTileRow) | 5.4 / 33.7 (chinaWalkup) | 5.4 / 33.7 (chinaWalkup) | 3.2 / 46.1 (chinaWalkup) | 4.8 / 47.8 (seaCorridor,modernFlats) | 8.5 / 108.5 (chinaTowers,seaCondo,seaCorridor) | 5.7 / 130.4 (chinaTowers,seaCondo,seaCorridor,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| japanKorea | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | 2.8 / 30.7 (japanHouse) | **1.8** / 135.4 (japanRow) | **1.9** / 22.4 (japanWalkup) | **1.9** / 22.4 (japanWalkup) | 2.4 / 41.6 (japanWalkup) | 3.0 / 26.3 (modernFlats) | 3.8 / 57.0 (apartmentSlab) | 4.6 / 105.3 (apartmentSlab,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| southeastAsia | 2.6 / 35.0 (linkHouse,stiltHouse) | 2.6 / 35.0 (linkHouse,stiltHouse) | 2.6 / 35.0 (linkHouse,stiltHouse) | **1.9** / 135.6 (shophouse) | 5.1 / 61.4 (tubeHouse) | 5.1 / 52.4 (tubeHouse) | 8.0 / 109.0 (tubeHouse) | 9.0 / 100.2 (seaShopFlats,seaBlock,seaCorridor,modernFlats) | 10.8 / 143.5 (seaShopFlats,seaBlock,seaCondo,seaCorridor) | 5.8 / 147.4 (seaCondo,seaBlock,seaCorridor,modernFlats) | 3.9 / 186.6 (seaTower,modernFlats) |
| subSaharan | 2.9 / 46.1 (africaHouse) | 2.8 / 46.2 (africaHouse) | 2.8 / 46.2 (africaHouse) | **1.7** / 174.0 (africaRow) | 6.4 / 71.6 (africaWalkup) | 6.4 / 71.6 (africaWalkup) | 4.6 / 87.8 (africaWalkup) | 5.4 / 54.2 (africaBlock,modernFlats) | 5.0 / 88.7 (africaBlock,seaCondo) | 4.8 / 124.9 (africaBlock,seaCondo,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| oceania | 2.0 / 55.7 (queenslander,ranch,redBungalow) | **2.0** / 55.0 (queenslander,ranch,redBungalow) | **2.0** / 55.0 (queenslander,ranch,redBungalow) | **1.8** / 176.1 (ozRow) | **2.0** / 69.9 (ozWalkup) | **2.0** / 69.9 (ozWalkup) | **1.8** / 69.9 (ozWalkup) | 3.7 / 43.7 (ozBlock,modernFlats) | 5.4 / 71.9 (ozBlock,seaCondo) | 4.9 / 125.8 (ozBlock,seaCondo,modernFlats) | 4.0 / 182.3 (seaTower,modernFlats) |
| sunBelt | 4.3 / 64.0 (ranch,suburban,pueblo) | 5.0 / 68.2 (ranch,suburban,pueblo) | 4.4 / 63.6 (ranch,suburban,pueblo) | 2.7 / 166.1 (sunRow,terrace) | 5.1 / 87.1 (sunWalkup,walkup) | 4.9 / 96.3 (sunWalkup,walkup) | 3.9 / 139.8 (sunWalkup,walkup) | 3.0 / 33.4 (period) | 16.6 / 139.9 (gardenCourt,period) | 2.5 / 126.2 (seaCondo,period) | 3.6 / 179.8 (period) |

# Third pass, 22 November 2026: shops and jobs in every region

Before (main d8363dc) and after. Each region outside North America builds the shared shop rows, practices, offices, towers, warehouses and factories made over as it builds them, and a hawker centre, souk or pencil offices where they belong.

## Before (d8363dc): shops and jobs

| Region | storefront | shops | burger | gas | strip | megamart | smalloffice | office | tower | warehouse | factory |
|---|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | 2.9 / 329.0 (mainStreet) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| usNortheast | 2.7 / 235.2 (neFront,mainStreet) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| latinAmerica | 2.6 / 214.0 (latinFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| mediterranean | 4.5 / 276.4 (medFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| westernEurope | 3.6 / 140.2 (westernFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| centralEurope | 3.6 / 155.4 (dutchFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| nordic | 3.6 / 205.6 (nordicFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| britishIsles | 3.6 / 140.2 (britishFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| easternEurope | 4.5 / 308.4 (easternFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| mena | 2.7 / 95.8 (menaFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| southAsia | 2.6 / 151.2 (southAsiaFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| china | 2.5 / 38.7 (chinaFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| japanKorea | 2.5 / 120.5 (japanFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| southeastAsia | 3.9 / 223.0 (seaFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| subSaharan | 2.6 / 152.6 (africaFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| oceania | 2.9 / 121.7 (ozFront) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| sunBelt | 5.5 / 392.4 (sunFront,mainStreet) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 8.8 / 415.1 (sunStrip,stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |

## After: shops and jobs

| Region | storefront | shops | burger | gas | strip | megamart | smalloffice | office | tower | warehouse | factory |
|---|---|---|---|---|---|---|---|---|---|---|---|
| northAmerica | 2.9 / 329.0 (mainStreet) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| usNortheast | 2.7 / 235.2 (neFront,mainStreet) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
| latinAmerica | 2.6 / 214.0 (latinFront) | 5.0 / 203.8 (latinAmericaShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 3.1 / 110.7 (latinAmericaPractice) | 3.3 / 19.7 (latinAmericaOffice) | 15.0 / 416.4 (latinAmericaTower) | 2.8 / 37.9 (latinAmericaShed) | 3.0 / 34.7 (latinAmericaWorks) |
| mediterranean | 4.5 / 276.4 (medFront) | 9.6 / 280.1 (mediterraneanShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 6.0 / 160.7 (mediterraneanPractice) | 3.3 / 19.7 (mediterraneanOffice) | 15.0 / 416.4 (mediterraneanTower) | 2.8 / 21.3 (mediterraneanShed) | 3.0 / 17.7 (mediterraneanWorks) |
| westernEurope | 3.6 / 140.2 (westernFront) | 8.1 / 162.3 (westernEuropeShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 6.0 / 108.7 (westernEuropePractice) | 3.3 / 19.7 (westernEuropeOffice) | 15.0 / 416.4 (westernEuropeTower) | 3.2 / 18.3 (westernEuropeShed) | 3.0 / 17.7 (westernEuropeWorks) |
| centralEurope | 3.6 / 155.4 (dutchFront) | 8.0 / 178.5 (centralEuropeShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 6.0 / 124.9 (centralEuropePractice) | 3.3 / 19.7 (centralEuropeOffice) | 15.0 / 416.4 (centralEuropeTower) | 3.2 / 18.3 (centralEuropeShed) | 3.0 / 17.7 (centralEuropeWorks) |
| nordic | 3.6 / 205.6 (nordicFront) | 8.0 / 213.6 (nordicShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 6.0 / 140.6 (nordicPractice) | 3.3 / 19.7 (nordicOffice) | 15.0 / 416.4 (nordicTower) | 2.8 / 28.0 (nordicShed) | 3.0 / 23.4 (nordicWorks) |
| britishIsles | 3.6 / 140.2 (britishFront) | 8.0 / 161.4 (britishIslesShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 6.0 / 108.7 (britishIslesPractice) | 3.3 / 19.7 (britishIslesOffice) | 15.0 / 416.4 (britishIslesTower) | 2.8 / 21.3 (britishIslesShed) | 3.0 / 17.7 (britishIslesWorks) |
| easternEurope | 4.5 / 308.4 (easternFront) | 10.9 / 298.8 (easternEuropeShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 6.2 / 173.0 (easternEuropePractice) | 3.3 / 19.7 (easternEuropeOffice) | 15.0 / 416.4 (easternEuropeTower) | 2.8 / 21.3 (easternEuropeShed) | 3.0 / 17.7 (easternEuropeWorks) |
| mena | 2.7 / 95.8 (menaFront) | 4.5 / 66.4 (menaShops,souk) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 3.1 / 76.0 (menaPractice) | 3.3 / 31.6 (menaOffice) | 15.1 / 420.3 (menaTower) | 3.2 / 18.3 (menaShed) | 3.0 / 17.7 (menaWorks) |
| southAsia | 2.6 / 151.2 (southAsiaFront) | 4.8 / 116.0 (southAsiaShops,souk,hawkerCentre) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 3.0 / 93.4 (southAsiaPractice) | 3.3 / 22.9 (southAsiaOffice) | 15.0 / 440.2 (southAsiaTower) | 2.8 / 29.0 (southAsiaShed) | 3.0 / 26.4 (southAsiaWorks) |
| china | 2.5 / 38.7 (chinaFront) | 4.3 / 61.7 (chinaShops,hawkerCentre) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 3.6 / 88.2 (chinaPractice,pencilOffices) | 3.3 / 16.3 (chinaOffice) | 15.1 / 389.5 (chinaTower) | 2.8 / 29.0 (chinaShed) | 3.0 / 26.4 (chinaWorks) |
| japanKorea | 2.5 / 120.5 (japanFront) | 5.9 / 122.2 (japanKoreaShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.8 / 133.6 (japanKoreaPractice,pencilOffices) | 3.3 / 19.7 (japanKoreaOffice) | 15.1 / 417.9 (japanKoreaTower) | 2.8 / 29.0 (japanKoreaShed) | 3.0 / 26.4 (japanKoreaWorks) |
| southeastAsia | 3.9 / 223.0 (seaFront) | 8.8 / 90.4 (southeastAsiaShops,hawkerCentre) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 8.2 / 182.8 (southeastAsiaPractice,pencilOffices) | 3.3 / 19.7 (southeastAsiaOffice) | 15.1 / 417.9 (southeastAsiaTower) | 2.8 / 29.0 (southeastAsiaShed) | 3.0 / 26.4 (southeastAsiaWorks) |
| subSaharan | 2.6 / 152.6 (africaFront) | 5.0 / 168.5 (subSaharanShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 3.1 / 86.4 (subSaharanPractice) | 3.3 / 19.7 (subSaharanOffice) | 15.0 / 416.4 (subSaharanTower) | 2.8 / 29.0 (subSaharanShed) | 3.0 / 26.4 (subSaharanWorks) |
| oceania | 2.9 / 121.7 (ozFront) | 5.9 / 148.8 (oceaniaShops) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 9.0 / 362.7 (stripMall) | 1.8 / 4.0 (-) | 4.5 / 71.5 (oceaniaPractice) | 3.3 / 19.7 (oceaniaOffice) | 15.0 / 416.4 (oceaniaTower) | 2.8 / 21.3 (oceaniaShed) | 3.0 / 17.7 (oceaniaWorks) |
| sunBelt | 5.5 / 392.4 (sunFront,mainStreet) | 5.9 / 142.6 (-) | 5.4 / 9.4 (-) | 1.9 / 6.4 (-) | 8.8 / 415.1 (sunStrip,stripMall) | 1.8 / 4.0 (-) | 4.5 / 55.2 (-) | 3.3 / 10.9 (-) | 15.0 / 456.8 (-) | 1.7 / 10.0 (-) | 3.0 / 35.5 (-) |
