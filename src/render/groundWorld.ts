import * as THREE from 'three';
import climateUrl from '../globe/ground-climate.png';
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

/** Load the whole Earth's ground, once; true when it is in GROUND_WORLD_UNIFORMS (false if it couldn't be had: the grass is as it was). */
export function loadGroundWorld(big = !matchMedia('(pointer: coarse)').matches): Promise<boolean> {
  loading ??= Promise.all([bitmap(big ? cover4096 : cover2048), bitmap(climateUrl)]).then(([cover, climate]) => {
    GROUND_WORLD_UNIFORMS.tGroundWorld.value = texture(cover, true);
    GROUND_WORLD_UNIFORMS.tGroundWorldClimate.value = texture(climate, true);
    GROUND_WORLD_UNIFORMS.uGroundWorldOn.value = 1;
    return true;
  }).catch((e: unknown) => { console.warn('The Earth\'s ground could not be loaded:', e); return false; });
  return loading;
}
