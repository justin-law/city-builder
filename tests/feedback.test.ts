import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEEDBACK, FeedbackBox, type FeedbackItem } from '../server/feedback';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-'));
const ann = { id: 'a1', name: 'Ann', guest: false };
/** A JPEG as far as the check goes: FF D8 FF ... FF D9. */
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7), Buffer.from([0xff, 0xd9])]).toString('base64');

describe('feedback box', () => {
  it('keeps what a player sent, with a screenshot, and reads it back after a restart', () => {
    const d = dir(), box = new FeedbackBox(d);
    const f = box.add(ann, { kind: 'idea', text: '  Bridges should  curve ', city: 'r3_c200', link: '/@40.1,-73.2,15z', where: { x: 12.345, y: -8, zoom: 3 }, fps: 58.7, ua: 'Test', shot: jpeg() }, ['ip:1.2.3.4']) as FeedbackItem;
    expect(typeof f).toBe('object');
    expect(f).toMatchObject({ kind: 'idea', text: 'Bridges should  curve', by: 'a1', name: 'Ann', city: 'r3_c200', link: '/@40.1,-73.2,15z', fps: 58.7, shot: true });
    expect(f.where).toEqual({ x: 12.35, y: -8, zoom: 3 });
    expect(box.picture(f.id)).toBeTruthy();
    const again = new FeedbackBox(d);
    expect(again.list().map((x) => x.id)).toEqual([f.id]);
    expect(again.open).toBe(1);
  });

  it('turns away empty text, a link that is not into the game, and something that is not a JPEG', () => {
    const box = new FeedbackBox(dir());
    expect(box.add(ann, { text: ' ' }, [])).toBe('Say a little about what happened.');
    expect(box.add(ann, { text: 'Broken', shot: Buffer.from('hello world, not a picture at all'.repeat(10)).toString('base64') }, [])).toBe('That screenshot could not be read.');
    const f = box.add(ann, { text: 'Broken', kind: 'weird', link: 'https://evil.example' }, []) as FeedbackItem;
    expect(f.kind).toBe('bug');
    expect(f.link).toBeUndefined();
  });

  it('leaves the screenshot out while the disk is nearly full', () => {
    const box = new FeedbackBox(dir());
    const f = box.add(ann, { text: 'Cars vanish', shot: jpeg() }, [], true) as FeedbackItem;
    expect(f.shot).toBeUndefined();
    expect(box.picture(f.id)).toBeNull();
  });

  it('limits a player, and an address, to so many in ten minutes and a day', () => {
    const box = new FeedbackBox(dir()), t0 = 1e12;
    for (let k = 0; k < FEEDBACK.perTenMin; k++) expect(typeof box.add(ann, { text: `bug ${k}` }, ['ip:1'], false, t0 + k)).toBe('object');
    expect(box.add(ann, { text: 'one more' }, ['ip:2'], false, t0 + 10)).toMatch(/few minutes/);
    // (another player from the same address)
    expect(box.add({ id: 'b2', name: 'Bo', guest: true }, { text: 'mine' }, ['ip:1'], false, t0 + 10)).toMatch(/few minutes/);
    // (later on: room again, until the day's share is gone)
    let t = t0 + 601_000, sent = FEEDBACK.perTenMin;
    for (; sent < FEEDBACK.perDay; t += 601_000) for (let k = 0; k < FEEDBACK.perTenMin && sent < FEEDBACK.perDay; k++, sent++) expect(typeof box.add(ann, { text: 'more' }, ['ip:3'], false, t + k)).toBe('object');
    expect(box.add(ann, { text: 'too many' }, ['ip:4'], false, t)).toMatch(/tomorrow/);
    expect(typeof box.add(ann, { text: 'next day' }, ['ip:4'], false, t0 + 86400_000 + 10 * 601_000)).toBe('object');
  });

  it('marks done, opens again and deletes, screenshot and all', () => {
    const box = new FeedbackBox(dir());
    const f = box.add(ann, { text: 'Crash on load', shot: jpeg() }, []) as FeedbackItem;
    expect(box.setDone(f.id, true, 'Fixed in the next build')?.done?.note).toBe('Fixed in the next build');
    expect(box.open).toBe(0);
    expect(box.setDone(f.id, false)?.done).toBeUndefined();
    expect(box.remove(f.id)).toBe(true);
    expect(box.picture(f.id)).toBeNull();
    expect(box.list()).toEqual([]);
    expect(box.remove('nope')).toBe(false);
  });
});
