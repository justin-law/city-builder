import { describe, expect, it } from 'vitest';
import { Shard } from '../server/shardPool';

/** A world's thread, as far as Shard.prepare can tell: it says what was asked of it, in order, and answers or doesn't. */
function shardThat(answer: (what: string) => Promise<unknown>) {
  const asked: string[] = [], s = Object.create(Shard.prototype) as Shard;
  s.call = ((what: string) => { asked.push(what); return answer(what); }) as Shard['call'];
  return { s, asked };
}

describe('a piece of an edit', () => {
  it('passes the answer on, and takes nothing back', async () => {
    const { s, asked } = shardThat(async () => ({ ok: true, text: 'Built.' }));
    expect(await s.prepare({})).toEqual({ ok: true, text: 'Built.' });
    expect(asked).toEqual(['prepare']);
  });
  it('that the world refused takes nothing back either: nothing was done', async () => {
    const { s, asked } = shardThat(async () => ({ ok: false, text: 'No.' }));
    expect(await s.prepare({})).toEqual({ ok: false, text: 'No.' });
    expect(asked).toEqual(['prepare']);
  });
  it('that got no answer in time is taken back, since the world still gets to it', async () => {
    const { s, asked } = shardThat((what) => (what === 'prepare' ? Promise.reject(new Error('City nyc did not answer in time.')) : Promise.resolve(true)));
    expect(await s.prepare({})).toEqual({ ok: false, text: 'City nyc did not answer in time.' });
    expect(asked).toEqual(['prepare', 'abort']);
  });
  it('survives a world that has stopped altogether', async () => {
    const { s, asked } = shardThat(() => Promise.reject(new Error('City nyc has stopped.')));
    expect((await s.prepare({})).ok).toBe(false);
    expect(asked).toEqual(['prepare', 'abort']);
  });
});
