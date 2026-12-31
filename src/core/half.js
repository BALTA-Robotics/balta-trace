// Showing and using only one alliance's half of the field, and the CENTER LINE an auto stays behind.
// Game Manual 2026 (TU22) G403: in AUTO a ROBOT may not completely cross the CENTER LINE. Balta Trace is
// stricter on purpose: no part of the robot (with bumpers) may go over the line at all.
import { flipPose } from './bridge.js';

export const LINE_HALF_WIDTH = 0.0254; // the line is 2 in tape; the robot stays behind its near edge

// The other half of the field as a wall. side: 'blue' | 'red' | null (whole field: no wall).
export function centerLine(field, side) {
  if (side !== 'blue' && side !== 'red') return [];
  const mid = field.w / 2, y = { y0: -5, y1: field.h + 5 };
  return [side === 'blue' ? { kind: 'center-line', side: '', x0: mid - LINE_HALF_WIDTH, x1: field.w + 5, ...y }
    : { kind: 'center-line', side: '', x0: -5, x1: mid + LINE_HALF_WIDTH, ...y }];
}

const reach = (rotDeg, r) => { const h = ((rotDeg || 0) * Math.PI) / 180; return r * (Math.abs(Math.cos(h)) + Math.abs(Math.sin(h))); };

// Is any part of the robot (half-size r, turned) over the line?
export function overLine(p, field, side, r) {
  const [o] = centerLine(field, side);
  if (!o) return false;
  const e = reach(p.rotDeg, r) - 1e-6;
  return side === 'blue' ? p.x + e > o.x0 : p.x - e < o.x1;
}

// A start position on the chosen half: one on the other half is turned over to this one (like
// PathPlannerLib flips), one touching the line is moved back behind it.
export function keepOnHalf(p, field, side, r) {
  const [o] = centerLine(field, side);
  if (!o) return p;
  const other = side === 'blue' ? p.x > field.w / 2 : p.x < field.w / 2;
  const q = other ? flipPose(p, field) : { ...p };
  if (!overLine(q, field, side, r)) return q;
  const e = reach(q.rotDeg, r) + 0.01;
  return { ...q, x: side === 'blue' ? o.x0 - e : o.x1 + e };
}
