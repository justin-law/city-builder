import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Photos } from '../server/photos';
import { cleanCamera, PHOTOS } from '../src/online/photos';

/** Something shaped like a JPEG: FF D8 FF ... FF D9. */
const jpeg = (n = 1000) => { const b = Buffer.alloc(n, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[n - 2] = 0xff; b[n - 1] = 0xd9; return b.toString('base64'); };
const cam = { x: 120.4, y: -40, zoom: 300, yaw: 0.5, pitch: 0.8 };
const store = () => new Photos(fs.mkdtempSync(path.join(os.tmpdir(), 'photos-')));
const ann = { id: 'ann', name: 'Ann', guest: false };

describe('photos', () => {
  it('keeps a photo, its picture and where the camera was, and reads them back after a restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photos-'));
    const p = new Photos(dir);
    const r = p.add(ann, { jpg: jpeg(), cam, caption: '  First   street ', w: 1280, h: 720 });
    if (typeof r === 'string') throw new Error(r);
    expect(r.photo).toMatchObject({ by: 'ann', name: 'Ann', x: 120, y: -40, caption: 'First street', w: 1280, h: 720 });
    expect(p.picture(r.photo.id)).not.toBeNull();
    const again = new Photos(dir);
    expect(again.all().map((x) => x.id)).toEqual([r.photo.id]);
  });

  it('pins a Street View photo where the eye stood', () => {
    const r = store().add(ann, { jpg: jpeg(), cam: { ...cam, street: { x: 10, y: 20, h: 1, pitch: 0 } } });
    if (typeof r === 'string') throw new Error(r);
    expect([r.photo.x, r.photo.y]).toEqual([10, 20]);
  });

  it('refuses what is not a JPEG, has no camera, or is too big', () => {
    const p = store();
    expect(p.add(ann, { jpg: Buffer.from('<svg></svg>').toString('base64'), cam })).toMatch(/not a picture/);
    expect(p.add(ann, { jpg: jpeg(), cam: { x: 'a' } })).toMatch(/no place/);
    expect(p.add(ann, { jpg: jpeg(PHOTOS.maxBytes + 10), cam })).toMatch(/too big|not a picture/);
    expect(p.all()).toHaveLength(0);
  });

  it('refuses a hateful caption', () => {
    expect(store().add(ann, { jpg: jpeg(), cam, caption: 'heil hitler' })).toMatch(/not allowed/);
  });

  it('limits photos a day, fewer for a guest', () => {
    const p = store(), guest = { id: 'g', name: 'Guest 1', guest: true };
    for (let k = 0; k < PHOTOS.perDayGuest; k++) expect(typeof p.add(guest, { jpg: jpeg(), cam })).toBe('object');
    expect(p.add(guest, { jpg: jpeg(), cam })).toMatch(/today/);
    expect(typeof p.add(guest, { jpg: jpeg(), cam }, Date.now() + 86400_001)).toBe('object');
  });

  it("only takes down a player's own photo; City Hall takes any", () => {
    const p = store(), r = p.add(ann, { jpg: jpeg(), cam });
    if (typeof r === 'string') throw new Error(r);
    expect(p.remove(r.photo.id, 'bob')).toBe(false);
    expect(p.remove(r.photo.id, 'ann')).toBe(true);
    expect(p.picture(r.photo.id)).toBeNull();
    const s = p.add(ann, { jpg: jpeg(), cam });
    if (typeof s === 'string') throw new Error(s);
    expect(p.remove(s.photo.id)).toBe(true);
  });

  it("drops a player's oldest beyond their share", () => {
    const p = store();
    let t = Date.now(), first = '';
    for (let k = 0; k <= PHOTOS.keepPerPlayer; k++) {
      t += 86400_001; // (a day apart: past the daily limit)
      const r = p.add(ann, { jpg: jpeg(), cam }, t);
      if (typeof r === 'string') throw new Error(r);
      if (!k) first = r.photo.id;
      if (k === PHOTOS.keepPerPlayer) expect(r.dropped).toEqual([first]);
    }
    expect(p.all()).toHaveLength(PHOTOS.keepPerPlayer);
  });

  it('cleans a camera sent by a browser', () => {
    expect(cleanCamera({ x: 1.6, y: 2, zoom: 300, yaw: 0.123456, pitch: 0.5, street: { x: 'no' } })).toEqual({ x: 2, y: 2, zoom: 300, yaw: 0.1235, pitch: 0.5 });
    expect(cleanCamera(null)).toBeNull();
    expect(cleanCamera({ x: 1, y: 2, zoom: 0, yaw: 0, pitch: 0 })).toBeNull();
  });
});
