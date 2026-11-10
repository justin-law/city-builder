import { describe, expect, it } from 'vitest';
import { bearing, compass, crossAngle, readoutLines, turnAngle } from '../src/input/roadReadout';

const N = { x: 0, y: 1 }, E = { x: 1, y: 0 }, S = { x: 0, y: -1 }, W = { x: -1, y: 0 };

describe('the road readout', () => {
  it('measures bearings clockwise from north', () => {
    expect(bearing(N)).toBeCloseTo(0, 9);
    expect(bearing(E)).toBeCloseTo(90, 9);
    expect(bearing(S)).toBeCloseTo(180, 9);
    expect(bearing(W)).toBeCloseTo(270, 9);
    expect(bearing({ x: 1, y: 1 })).toBeCloseTo(45, 9);
    expect(bearing({ x: -1, y: 1 })).toBeCloseTo(315, 9);
  });

  it('writes a bearing as three digits and a compass point', () => {
    expect(compass(0)).toBe('000° N');
    expect(compass(42)).toBe('042° NE');
    expect(compass(90)).toBe('090° E');
    expect(compass(200)).toBe('200° S');
    expect(compass(337)).toBe('337° NW');
    expect(compass(359.6)).toBe('000° N');
  });

  it('folds crossings to 0-90 and turns to 0-180', () => {
    expect(crossAngle(N, E)).toBeCloseTo(90, 9);
    expect(crossAngle(N, S)).toBeCloseTo(0, 9);
    expect(crossAngle(N, { x: 1, y: -1 })).toBeCloseTo(45, 9);
    expect(turnAngle(N, S)).toBeCloseTo(180, 9);
    expect(turnAngle(N, { x: 1, y: 1 })).toBeCloseTo(45, 9);
    expect(turnAngle(N, { x: 0, y: 0 })).toBe(0);
  });

  it('gives a straight road its length and heading, and nothing more when it meets no road', () => {
    expect(readoutLines(120.4, E, E, { x: 120, y: 0 }, null, null)).toEqual(['120 m · 090° E']);
  });

  it('gives a bend its arc length and the headings it leaves and ends on', () => {
    expect(readoutLines(157, N, E, { x: 100, y: 100 }, null, null)).toEqual(['157 m along the bend · 000° N → 090° E']);
  });

  it('gives the angle to the roads it starts and ends on', () => {
    const lines = readoutLines(80, E, E, { x: 80, y: 0 }, { dir: S, name: 'street' }, { dir: { x: 1, y: 1 }, name: 'avenue' });
    expect(lines[1]).toBe('starts ∠ 90° to the street · ends ∠ 45° to the avenue');
  });

  it('counts the turn from an open road end it carries on', () => {
    // a street ending heading east, carried on north-east, then straight on
    expect(readoutLines(50, { x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }, { dir: E, name: 'street', carries: true }, null)[1]).toBe('turns 45° off the street');
    expect(readoutLines(50, E, E, E, { dir: E, name: 'street', carries: true }, null)[1]).toBe('straight on from the street');
    // arriving at a road's open end that points west (out of it), heading east: straight into it
    expect(readoutLines(50, E, E, E, null, { dir: W, name: 'avenue', carries: true })[1]).toBe('straight on into the avenue');
    expect(readoutLines(50, N, N, N, null, { dir: W, name: 'avenue', carries: true })[1]).toBe('turns 90° into the avenue');
  });
});
