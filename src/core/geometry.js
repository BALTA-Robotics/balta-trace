// Field <-> canvas coordinate transforms. Field: meters, origin bottom-left (blue wall), y up.
export const FIELD_W = 16.541;
export const FIELD_H = 8.069;

// vertical: the field turned 90 degrees, blue wall at the bottom (x grows up, y grows left).
// side 'blue' | 'red': only that half of the field fills the view (points on the other half land outside it).
// A view with flip: true draws blue-side path coordinates where a red robot drives them (rotated 180 degrees).
export function makeView(width, height, pad = 20, fieldW = FIELD_W, fieldH = FIELD_H, vertical = false, side = null) {
  const x0 = side === 'red' ? fieldW / 2 : 0, x1 = side === 'blue' ? fieldW / 2 : fieldW, len = x1 - x0;
  const cw = vertical ? fieldH : len, ch = vertical ? len : fieldH; // shown size on screen, in meters
  const scale = Math.min((width - 2 * pad) / cw, (height - 2 * pad) / ch);
  const ox = (width - cw * scale) / 2 - (vertical ? 0 : x0 * scale);
  const oy = (height - ch * scale) / 2 - (vertical ? (fieldW - x1) * scale : 0);
  return { width, height, pad, fieldW, fieldH, scale, ox, oy, vertical: !!vertical, side: side || null, x0, x1 };
}

export function fieldToCanvas({ x, y }, v) {
  if (v.flip) { x = v.fieldW - x; y = v.fieldH - y; }
  if (v.vertical) return { px: v.ox + (v.fieldH - y) * v.scale, py: v.oy + (v.fieldW - x) * v.scale };
  return { px: v.ox + x * v.scale, py: v.oy + (v.fieldH - y) * v.scale };
}

export function canvasToField({ px, py }, v) {
  const p = v.vertical ? { x: v.fieldW - (py - v.oy) / v.scale, y: v.fieldH - (px - v.ox) / v.scale }
    : { x: (px - v.ox) / v.scale, y: v.fieldH - (py - v.oy) / v.scale };
  return v.flip ? { x: v.fieldW - p.x, y: v.fieldH - p.y } : p;
}

// Canvas rotation (radians, for ctx.rotate) of a field heading in degrees.
export function canvasAngle(rotDeg, v) {
  return -((rotDeg || 0) * Math.PI) / 180 - (v && v.vertical ? Math.PI / 2 : 0) + (v && v.flip ? Math.PI : 0);
}
