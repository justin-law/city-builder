import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoLayer, STORE, type PhotoDeps } from '../src/ui/photoLayer';
import type { PhotoMeta } from '../src/online/photos';

/** Just enough of the browser for the layer to stand up: it has no DOM here, and its pins are not what is tested. */
const element = (): HTMLElement => ({
  className: '', innerHTML: '', dataset: {}, style: {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => true },
  setAttribute() {}, addEventListener() {}, append() {}, querySelector: () => null, remove() {},
}) as unknown as HTMLElement;

const photo = { id: 'p1', by: 'ann', name: 'Ann', at: 1, x: 0, y: 0, w: 100, h: 100, cam: { x: 0, y: 0, zoom: 100, yaw: 0, pitch: 1 } } as PhotoMeta;

describe('the Photos layer, on or off', () => {
  let saved: Map<string, string>;
  let changed: number;

  const layer = (search = '') => {
    vi.stubGlobal('location', { search });
    return new PhotoLayer(element(), {
      changed: () => { changed++; },
      me: () => 'bob',
      closePanels() {},
      send() {},
    } as unknown as PhotoDeps);
  };

  beforeEach(() => {
    saved = new Map();
    changed = 0;
    vi.stubGlobal('document', { createElement: element, getElementById: () => null });
    vi.stubGlobal('window', { addEventListener() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => { saved.set(k, v); },
    });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('starts off for a new player', () => {
    expect(layer().on).toBe(false);
  });

  it('starts off for a player the old key left on', () => {
    saved.set('oml-photos', 'on');
    expect(layer().on).toBe(false);
  });

  it("remembers the player's own choice", () => {
    const a = layer();
    a.set(true);
    expect(layer().on).toBe(true);
    a.set(false);
    expect(layer().on).toBe(false);
  });

  it('opening a link to a photo turns it on for that visit only', () => {
    const a = layer('?photo=p1');
    a.update({ all: [photo] });
    expect(a.on).toBe(true);
    expect(changed).toBe(1);
    expect(saved.has(STORE)).toBe(false);
    expect(layer().on).toBe(false);
  });

  it('posting a photo turns it on for that visit only', () => {
    vi.stubGlobal('FileReader', class {
      result = 'data:image/jpeg;base64,AAAA';
      onload: () => void = () => {};
      readAsDataURL() { this.onload(); }
    });
    const a = layer();
    (a as unknown as { draft: unknown }).draft = { blob: new Blob(), url: 'blob:x', w: 100, h: 100, cam: photo.cam };
    (a as unknown as { post(): void }).post();
    expect(a.on).toBe(true);
    expect(saved.has(STORE)).toBe(false);
    expect(layer().on).toBe(false);
  });
});
