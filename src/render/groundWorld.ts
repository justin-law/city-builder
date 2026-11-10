import * as THREE from 'three';
import climateUrl from '../globe/ground-climate.png';
import seasonUrl from '../globe/ground-season.png';
import { autumnTurn, monthFor, type SeasonMode } from '../world/groundMap';
import cover2048 from '../globe/ground-cover-2048.png';
import cover4096 from '../globe/ground-cover-4096.png';
import { GROUND_WORLD_UNIFORMS } from './toon';

/**
 * The whole Earth's ground (scripts/bake-ground-globe.mts made it): what it is made of and its climate, as textures shared by the map (past the
 * window, and from far off) and the globe. Loaded once; 4096 px wide on a big screen, 2048 on a phone. The pictures are read as they are, with
 * no premultiplying by alpha (alpha is the share of ice, mostly 0, which would wipe out the rest) and no colour conversion.
 */
let loading: Promise<boolean> | null = null;

const texture = (b: ImageBitmap, repeat: boolean): THREE.Texture => {
  const t = new THREE.Texture(b as unknown as HTMLImageElement);
  t.colorSpace = THREE.NoColorSpace;
  t.flipY = false;
  t.premultiplyAlpha = false;
  t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
};

async function bitmap(url: string): Promise<ImageBitmap> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

let onSeason: (() => void) | undefined;
/** Told when the seasons have come (to draw again). */
export const whenSeasons = (f: () => void): void => { onSeason = f; };

/**
 * Which month the whole Earth shows (render/ground.ts says, from the server's SEASON setting): this month's place in the atlas for the north
 * and the south (12 months, 4 across and 3 down, January at the top left), and how far temperate woods have turned there.
 */
export function setWorldSeason(mode: SeasonMode, month: number): void {
  for (const [u, lat] of [[GROUND_WORLD_UNIFORMS.uSeasonN, 45], [GROUND_WORLD_UNIFORMS.uSeasonS, -45]] as const) {
    const m = monthFor(mode, month, lat);
    u.value.set((m % 4) / 4, Math.floor(m / 4) / 3, autumnTurn(m, lat));
  }
}
setWorldSeason('auto', new Date().getUTCMonth());

/** Load the whole Earth's ground, once; true when it is in GROUND_WORLD_UNIFORMS (false if it couldn't be had: the grass is as it was). */
export function loadGroundWorld(big = !matchMedia('(pointer: coarse)').matches): Promise<boolean> {
  loading ??= Promise.all([bitmap(big ? cover4096 : cover2048), bitmap(climateUrl)]).then(([cover, climate]) => {
    GROUND_WORLD_UNIFORMS.tGroundWorld.value = texture(cover, true);
    GROUND_WORLD_UNIFORMS.tGroundWorldClimate.value = texture(climate, true);
    GROUND_WORLD_UNIFORMS.uGroundWorldOn.value = 1;
    // (the seasons after, and without them the ground is as it is on average)
    void bitmap(seasonUrl).then((s) => {
      const t = texture(s, false);
      t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; // (12 months side by side: mipmaps would mix them at their edges)
      GROUND_WORLD_UNIFORMS.tGroundSeason.value = t;
      GROUND_WORLD_UNIFORMS.uSeasonOn.value = 1;
      onSeason?.();
    }).catch(() => {});
    return true;
  }).catch((e: unknown) => { console.warn('The Earth\'s ground could not be loaded:', e); return false; });
  return loading;
}
