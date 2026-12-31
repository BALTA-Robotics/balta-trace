import { describe, it, expect } from 'vitest';
import { centerLine, overLine, keepOnHalf, LINE_HALF_WIDTH } from '../src/core/half.js';
import { makeView, fieldToCanvas, canvasToField, canvasAngle } from '../src/core/geometry.js';
import { getField } from '../src/core/fields.js';
import { fieldObstacles, moveWithCollisions, pathHits, turnHits, buildGrid, findRoute } from '../src/core/obstacles.js';
import { recordingToPath, refitPath } from '../src/core/pathfit.js';

const F = getField('2026-rebuilt'), F25 = getField('2025-reefscape');
const clear = (f, side, r = 0.45) => {
  const obstacles = [...fieldObstacles(f), ...centerLine(f, side)];
  return { field: f, obstacles, r, hits: (p) => pathHits(p, f, obstacles, r), turnHits: (p) => turnHits(p, f, obstacles, r) };
};

describe('half field view', () => {
  for (const side of ['blue', 'red']) for (const vertical of [false, true]) {
    it(`${side} ${vertical ? 'vertical' : 'horizontal'}: the half fills the view and points round-trip`, () => {
      const v = makeView(900, 700, 28, F.w, F.h, vertical, side);
      const [a, b] = side === 'blue' ? [0, F.w / 2] : [F.w / 2, F.w];
      for (const x of [a, b]) for (const y of [0, F.h]) {
        const c = fieldToCanvas({ x, y }, v);
        expect(c.px).toBeGreaterThanOrEqual(27.99); expect(c.px).toBeLessThanOrEqual(872.01);
        expect(c.py).toBeGreaterThanOrEqual(27.99); expect(c.py).toBeLessThanOrEqual(672.01);
      }
      expect(v.scale).toBeGreaterThan(makeView(900, 700, 28, F.w, F.h, vertical).scale);
      for (const w of [v, { ...v, flip: true }]) {
        const q = canvasToField(fieldToCanvas({ x: 3.2, y: 5.1 }, w), w);
        expect(q.x).toBeCloseTo(3.2); expect(q.y).toBeCloseTo(5.1);
      }
    });
  }
  it('flip shows a blue-side point where red has it, turned 180 degrees', () => {
    const v = makeView(900, 700, 28, F.w, F.h, false, 'red');
    const a = fieldToCanvas({ x: 2, y: 1 }, { ...v, flip: true }), b = fieldToCanvas({ x: F.w - 2, y: F.h - 1 }, v);
    expect(a.px).toBeCloseTo(b.px); expect(a.py).toBeCloseTo(b.py);
    expect(Math.cos(canvasAngle(0, { ...v, flip: true }))).toBeCloseTo(-1);
  });
});

describe('center line', () => {
  it('whole field has no line', () => { expect(centerLine(F, null)).toEqual([]); });
  for (const side of ['blue', 'red']) it(`${side}: a turned robot stops with its corners behind the line`, () => {
    const obs = [...fieldObstacles(F), ...centerLine(F, side)], dir = side === 'blue' ? 1 : -1;
    let p = { x: F.w / 2 - dir * 2, y: 4, heading: Math.PI / 4 };
    for (let i = 0; i < 200; i++) p = moveWithCollisions(p, { ...p, x: p.x + dir * 0.05 }, obs, 0.45, F);
    const corner = p.x + dir * 0.45 * Math.SQRT2;
    expect(dir * (F.w / 2 - corner)).toBeGreaterThanOrEqual(LINE_HALF_WIDTH - 1e-6);
    expect(dir * (F.w / 2 - corner)).toBeLessThan(LINE_HALF_WIDTH + 0.01);
    // turning on the spot there can't swing it over either
    const q = moveWithCollisions({ ...p, heading: 0, x: F.w / 2 - dir * (0.45 + LINE_HALF_WIDTH + 0.01) }, { x: F.w / 2 - dir * (0.45 + LINE_HALF_WIDTH + 0.01), y: 4, heading: 0.5 }, obs, 0.45, F);
    expect(overLine({ x: q.x, rotDeg: (q.heading * 180) / Math.PI }, F, side, 0.45)).toBe(false);
  });
  for (const f of [F, F25]) it(`${f.id}: a recording over the line becomes a path behind it, keeping its headings`, () => {
    const mid = f.w / 2, samples = [];
    for (let i = 0; i <= 100; i++) { const t = i / 100; samples.push({ t: i * 20, x: mid - 1.8 + Math.sin(t * Math.PI) * 2.6, y: 3 + t * 2, rotDeg: 30 }); }
    const free = recordingToPath({ samples, events: [] });
    const c = clear(f, 'blue');
    expect(c.hits(free).some((h) => h.kind === 'center-line')).toBe(true);
    for (const p of [recordingToPath({ samples, events: [] }, { clear: c }), refitPath(free, c)]) {
      expect(c.hits(p)).toEqual([]); expect(c.turnHits(p)).toEqual([]);
      for (const t of p.rotationTargets) expect(t.rotationDegrees).toBeCloseTo(30, 0);
    }
  });
  it('routes to a start on the half stay behind the line', () => {
    const obs = [...fieldObstacles(F), ...centerLine(F, 'blue')];
    const rt = findRoute(buildGrid(F, obs, { r: 0.45 }), { x: 7, y: 1 }, { x: 7, y: 7 });
    expect(rt).toBeTruthy(); for (const p of rt) expect(p.x + 0.45).toBeLessThan(F.w / 2);
  });
});

describe('keepOnHalf', () => {
  it('turns a start from the other half over, and leaves one on this half', () => {
    expect(keepOnHalf({ x: 2, y: 1, rotDeg: 0 }, F, 'red', 0.45)).toMatchObject({ x: F.w - 2, y: F.h - 1, rotDeg: 180 });
    expect(keepOnHalf({ x: 2, y: 1, rotDeg: 0 }, F, 'blue', 0.45)).toEqual({ x: 2, y: 1, rotDeg: 0 });
    expect(keepOnHalf({ x: 12, y: 1, rotDeg: 0 }, F, null, 0.45)).toEqual({ x: 12, y: 1, rotDeg: 0 });
  });
  it('moves one touching the line back behind it', () => {
    for (const side of ['blue', 'red']) for (const x of [F.w / 2 - 0.1, F.w / 2, F.w / 2 + 0.1]) expect(overLine(keepOnHalf({ x, y: 4, rotDeg: 45 }, F, side, 0.45), F, side, 0.45)).toBe(false);
  });
});
