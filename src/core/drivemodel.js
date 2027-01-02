// How the real swerve drives, read from the robot code, and a small simulation of it for the practice robot:
// motor voltage and current limits, wheel grip, steering PID, and PathPlanner's path PID.

const noComments = (s) => String(s || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const UNIT = { MetersPerSecond: 1, FeetPerSecond: 0.3048, InchesPerSecond: 0.0254, RadiansPerSecond: 1, RotationsPerSecond: 2 * Math.PI, DegreesPerSecond: Math.PI / 180, Meters: 1, Inches: 0.0254, Feet: 0.3048, Centimeters: 0.01, Millimeters: 0.001, Amps: 1, Volts: 1 };

// Numbers, + - * / ( ), Math.PI, units (Inches.of(2)) and names from `vars`. null when something in it isn't known.
export function evalJava(expr, vars = {}) {
  let bad = false;
  const s = String(expr)
    .replace(/Units\.(rotationsToRadians|degreesToRadians|feetToMeters|inchesToMeters)\s*\(/g, (_, f) => `${{ rotationsToRadians: 2 * Math.PI, degreesToRadians: Math.PI / 180, feetToMeters: 0.3048, inchesToMeters: 0.0254 }[f]}*(`)
    .replace(/\b(\w+)\.of\s*\(/g, (_, u) => { if (!(u in UNIT)) bad = true; return `${UNIT[u]}*(`; })
    .replace(/\.in\s*\(\s*\w+\s*\)/g, '')
    .replace(/Math\.PI/g, String(Math.PI))
    .replace(/\b(?:[A-Za-z_]\w*\.)*([A-Za-z_]\w*)\b/g, (_, n) => { if (vars[n] == null) { bad = true; return '0'; } return String(vars[n]); })
    .replace(/(\d)[dDfF]\b/g, '$1');
  if (bad) return null;
  const t = s.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[-+*/()]/gi) || [];
  if (t.join('') !== s.replace(/\s+/g, '')) return null;
  let i = 0;
  const atom = () => { const x = t[i++]; if (x === '-') return -atom(); if (x === '+') return atom(); if (x === '(') { const v = sum(); if (t[i++] !== ')') bad = true; return v; } return parseFloat(x); };
  const prod = () => { let v = atom(); while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * atom() : v / atom(); return v; };
  const sum = () => { let v = prod(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + prod() : v - prod(); return v; };
  const v = sum();
  return bad || i !== t.length || !Number.isFinite(v) ? null : v;
}

function constants(src, vars = {}) {
  const out = { ...vars }, defs = [...src.matchAll(/\b(?:double|LinearVelocity|AngularVelocity|Distance|Current|Voltage|var)\s+(\w+)\s*=\s*([^;]+);/g)];
  for (let pass = 0; pass < 3; pass++) for (const [, n, e] of defs) if (out[n] == null) { const v = evalJava(e, out); if (v != null) out[n] = v; }
  return out;
}
// the text inside the brackets of the first `name(`
function args(src, name) {
  const at = src.indexOf(`${name}(`); if (at < 0) return null;
  let d = 0;
  for (let i = at + name.length; i < src.length; i++) { if (src[i] === '(') d++; else if (src[i] === ')' && --d === 0) return src.slice(at + name.length + 1, i); }
  return null;
}
// "controller.get(FORWARD) * MaxSpeed * scale" → the known factors multiplied; the stick and anything only known while running count as 1
function stickScale(text, vars) {
  if (!text) return null;
  const parts = ['']; let d = 0;
  for (const c of text) { if (c === '(') d++; if (c === ')') d--; if (c === '*' && !d) parts.push(''); else parts[parts.length - 1] += c; }
  const known = parts.map((p) => evalJava(p.trim().replace(/^-/, ''), vars)).filter((v) => v != null);
  return known.length ? Math.abs(known.reduce((a, b) => a * b, 1)) : null;
}
function gains(src, name) {
  const m = src.match(new RegExp(String.raw`\b${name}\s*=\s*new\s+Slot0Configs\s*\(\s*\)([^;]*);`));
  if (!m) return null;
  const g = {}; for (const [, k, v] of m[1].matchAll(/\.withK([PIDSVA])\s*\(\s*([^)]*)\)/g)) g[`k${k}`] = evalJava(v) ?? 0;
  return { kP: 0, kI: 0, kD: 0, kS: 0, kV: 0, ...g };
}

// { found, ... } — found lists what really came from the code; the rest are ordinary values for an FRC swerve.
export function parseDrive({ tuner, setup, drivetrain, pp } = {}) {
  const t = noComments(tuner), s = noComments(setup), d = noComments(drivetrain), found = [];
  const c = constants(t);
  const out = {};
  const put = (k, v, ok = v != null && Number.isFinite(v) && v > 0) => { if (ok) { out[k] = v; found.push(k); } };
  put('speedAt12V', c.kSpeedAt12Volts ?? c.kSpeedAt12VoltsMps);
  const vars = constants(s, c);
  const top = stickScale(args(s, 'withVelocityX'), vars) ?? vars.MaxSpeed;
  put('maxSpeed', top); put('maxRot', stickScale(args(s, 'withRotationalRate'), vars) ?? vars.MaxAngularRate);
  const db = stickScale(args(s, 'withDeadband'), vars);
  if (db != null && top) put('deadband', db / top, db / top < 0.5);
  const req = (s.match(/DriveRequestType\.(\w+)/) || [])[1];
  if (req) { out.closedLoop = req === 'Velocity'; found.push('closedLoop'); }
  const dg = gains(t, 'driveGains'), sg = gains(t, 'steerGains');
  if (dg) { out.driveGains = dg; found.push('driveGains'); }
  if (sg) { out.steerGains = sg; found.push('steerGains'); }
  for (const [k, n] of [['drive', 'kDriveClosedLoopOutput'], ['steer', 'kSteerClosedLoopOutput']]) { const m = t.match(new RegExp(String.raw`${n}\s*=\s*ClosedLoopOutputType\.(\w+)`)); if (m) out[`${k}Output`] = m[1]; }
  put('slipAmps', c.kSlipCurrent); put('gearing', c.kDriveGearRatio); put('steerGearing', c.kSteerGearRatio); put('wheelRadius', c.kWheelRadius); put('friction', c.kDriveFrictionVoltage);
  const x = Math.abs(c.kFrontLeftXPos ?? NaN), y = Math.abs(c.kFrontLeftYPos ?? NaN);
  if (x > 0 && y > 0) { out.moduleX = x; out.moduleY = y; found.push('modules'); }
  const ctl = d.slice(Math.max(0, d.indexOf('PPHolonomicDriveController(')));
  const pids = [...ctl.matchAll(/new\s+PIDConstants\s*\(([^()]*)\)/g)].map((m) => m[1].split(',').map((v) => evalJava(v) ?? 0));
  if (d.includes('PPHolonomicDriveController(') && pids.length >= 2) {
    const g = ([kP = 0, a = 0, b = 0]) => ({ kP, kI: 0, kD: 0, ...(b !== undefined ? { kI: a, kD: b } : {}) });
    out.pathPid = { move: g(pids[0]), turn: g(pids[1]) }; found.push('pathPid');
  }
  if (pp) { put('mass', +pp.robotMass); put('moi', +pp.robotMOI); put('grip', +pp.wheelCOF); if (pp.driveMotorType) out.motor = String(pp.driveMotorType); }
  return { ...out, found };
}

// PathPlanner plans autos with its own settings.json: say so when it disagrees with TunerConstants.
export function ppMismatch(info, pp) {
  if (!info || !pp) return [];
  const out = [], off = (a, b) => a > 0 && b > 0 && Math.abs(a - b) / b > 0.05;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  if (off(+pp.maxDriveSpeed, info.speedAt12V)) out.push({ name: 'True max drive speed', pp: `${r3(+pp.maxDriveSpeed)} m/s`, code: `${r3(info.speedAt12V)} m/s` });
  if (off(+pp.driveGearing, info.gearing)) out.push({ name: 'Drive gearing', pp: `${r3(+pp.driveGearing)}`, code: `${r3(info.gearing)}` });
  if (off(+pp.driveWheelRadius, info.wheelRadius)) out.push({ name: 'Wheel radius', pp: `${r3(+pp.driveWheelRadius)} m`, code: `${r3(info.wheelRadius)} m` });
  return out;
}

const MOTORS = { krakenX60: [366, 7.09], krakenX60FOC: [483, 9.37], krakenX44: [275, 4.05], falcon500: [257, 4.69], falcon500FOC: [304, 5.84], vortex: [211, 3.6], NEO: [105, 2.6] }; // stall A, stall Nm
const num = (v, def, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : def);

// Complete, checked numbers for the simulation. realSpeed: measured top speed (m/s), when the user typed one.
export function driveModel(info = {}, realSpeed = null) {
  const i = info || {}, at12 = num(i.speedAt12V, 4.4, 0.5, 12), friction = num(i.friction, 0.25, 0, 2);
  const pid = (g, kP) => ({ kP: num(g && g.kP, kP, 0, 1000), kI: num(g && g.kI, 0, 0, 1000), kD: num(g && g.kD, 0, 0, 1000) });
  const real = num(realSpeed, null, 0.3, 12), [stallA, stallNm] = MOTORS[i.motor] || MOTORS.krakenX60;
  return {
    speedAt12V: at12, freeSpeed: real ? real * 12 / (12 - friction) : at12, friction,
    maxSpeed: num(i.maxSpeed, at12, 0.1, 12), maxRot: num(i.maxRot, 4.7, 0.1, 30), deadband: num(i.deadband, 0.1, 0, 0.5),
    closedLoop: !!i.closedLoop && i.driveOutput !== 'TorqueCurrentFOC', driveGains: { kP: num(i.driveGains && i.driveGains.kP, 0.1, 0, 100), kS: num(i.driveGains && i.driveGains.kS, 0, 0, 5), kV: num(i.driveGains && i.driveGains.kV, 0.124, 0, 5) },
    steerRate: steerRate(i), steerMax: 2 * Math.PI * 100 / num(i.steerGearing, 20, 3, 100),
    slipAmps: num(i.slipAmps, 120, 5, 800), gearing: num(i.gearing, 6.75, 2, 20), wheelRadius: num(i.wheelRadius, 0.0508, 0.01, 0.2),
    stallA, kt: stallNm / stallA, mass: num(i.mass, 60, 5, 100), moi: num(i.moi, 6, 0.1, 50), grip: num(i.grip, 1.2, 0.1, 3),
    moduleX: num(i.moduleX, 0.28, 0.05, 1), moduleY: num(i.moduleY, 0.28, 0.05, 1),
    movePid: pid(i.pathPid && i.pathPid.move, 5), turnPid: pid(i.pathPid && i.pathPid.turn, 5),
  };
}
// How fast a module closes its angle error (1/s): kP (volts per rotation) against the steer motor's back-EMF.
function steerRate(i) {
  const g = i.steerGains, gear = num(i.steerGearing, 20, 3, 100);
  if (!g || !(g.kP > 0) || (i.steerOutput && i.steerOutput !== 'Voltage')) return 25;
  return Math.min(60, g.kP / (12 / (100 / gear) + (g.kD || 0)));
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, m) => Math.max(-m, Math.min(m, v));
export const restState = () => ({ vx: 0, vy: 0, omega: 0, angles: [0, 0, 0, 0] });

// One time step. s: { vx, vy (field), omega, angles }, cmd: wanted field speeds. Returns the new state.
export function stepDrive(s, heading, cmd, dt, m) {
  const n = Math.max(1, Math.ceil(dt / 0.005)), h = dt / n;
  const mods = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => [a * m.moduleX, b * m.moduleY]);
  const r2 = mods.reduce((a, [x, y]) => a + x * x + y * y, 0), idle = !cmd.vx && !cmd.vy && !cmd.omega;
  let { vx, vy, omega } = s, angles = [...s.angles], hd = heading;
  const volts2v = 12 / m.freeSpeed, toRps = m.gearing / (2 * Math.PI * m.wheelRadius), R = 12 / m.stallA;
  for (let k = 0; k < n; k++) {
    const c = Math.cos(hd), sn = Math.sin(hd);
    const rx = vx * c + vy * sn, ry = -vx * sn + vy * c, cx = cmd.vx * c + cmd.vy * sn, cy = -cmd.vx * sn + cmd.vy * c;
    const want = mods.map(([x, y]) => [cx - cmd.omega * y, cy + cmd.omega * x]);
    const fast = Math.max(...want.map(([a, b]) => Math.hypot(a, b))), cut = fast > m.speedAt12V ? m.speedAt12V / fast : 1; // wheels can't go faster: everything slows together
    let sx = 0, sy = 0, sw = 0;
    mods.forEach(([x, y], i) => {
      let target = Math.hypot(...want[i]) * cut, err = 0;
      if (target > 1e-4) {
        err = wrap(Math.atan2(want[i][1], want[i][0]) - angles[i]);
        if (Math.abs(err) > Math.PI / 2) { err = wrap(err + Math.PI); target = -target; } // turn the wheel the short way
        angles[i] = wrap(angles[i] + clamp(err * (1 - Math.exp(-m.steerRate * h)), m.steerMax * h));
        target *= Math.cos(err);
      } else target = 0;
      const ca = Math.cos(angles[i]), sa = Math.sin(angles[i]);
      const v = (rx - omega * y) * ca + (ry + omega * x) * sa;
      let u = 12 * target / m.speedAt12V;
      if (m.closedLoop && target) u = m.driveGains.kS * Math.sign(target) + m.driveGains.kV * target * toRps + m.driveGains.kP * (target - v) * toRps;
      let net = clamp(u, 12) - v * volts2v;
      net = Math.abs(v) > 0.02 ? net - Math.sign(v) * m.friction : Math.sign(net) * Math.max(0, Math.abs(net) - m.friction);
      const force = Math.min(Math.abs(net) / R, m.slipAmps) * Math.sign(net) * m.kt * m.gearing / m.wheelRadius;
      const nv = v + clamp(force / (m.mass / 4), m.grip * 9.81) * h;
      const ax = nv * ca, ay = nv * sa;
      sx += ax / 4; sy += ay / 4; sw += (x * ay - y * ax) / r2;
    });
    // the tires can only push so hard, also sideways in a turn
    let dx = sx - rx, dy = sy - ry; const d = Math.hypot(dx, dy), lim = m.grip * 9.81 * h;
    if (d > lim) { dx *= lim / d; dy *= lim / d; }
    omega += clamp(sw - omega, m.grip * 9.81 * m.mass * Math.sqrt(r2 / 4) / m.moi * h);
    vx += dx * c - dy * sn; vy += dx * sn + dy * c; hd += omega * h;
    if (idle && Math.hypot(vx, vy) < 0.03) { vx = 0; vy = 0; }
    if (idle && Math.abs(omega) < 0.08) omega = 0;
  }
  return { vx, vy, omega, angles };
}

// When the robot should be at each point of a path, like PathPlannerLib's trajectory: speed and acceleration
// limits per point, slower in corners (grip) and while turning, starting and ending at v0 / v1. → seconds per point
export function pathTimes(pts, { headings = null, limits, v0 = 0, v1 = 0, grip = 1.2, top = Infinity }) {
  const n = pts.length, ds = [], v = new Array(n);
  for (let i = 1; i < n; i++) ds.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const turn = (i) => (headings ? Math.abs(wrap((headings[i + 1] - headings[i]) * Math.PI / 180)) : 0);
  for (let i = 0; i < n; i++) {
    v[i] = Math.min(limits[i].v, top);
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    if (a && c) { // radius of the circle through three points
      const la = ds[i - 1], lb = ds[i], lc = Math.hypot(c.x - a.x, c.y - a.y), area = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
      if (area > 1e-9 && la > 1e-6 && lb > 1e-6) v[i] = Math.min(v[i], Math.sqrt(grip * 9.81 * la * lb * lc / (4 * area)));
    }
    for (const j of [i - 1, i]) if (j >= 0 && j < n - 1 && turn(j) > 1e-6) v[i] = Math.min(v[i], Math.max(0.05, limits[i].w * ds[j] / turn(j)));
  }
  v[0] = Math.min(v[0], v0); v[n - 1] = Math.min(v[n - 1], v1);
  for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * limits[i].a * ds[i - 1]));
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * limits[i].a * ds[i]));
  const t = [0];
  for (let i = 1; i < n; i++) {
    const avg = (v[i - 1] + v[i]) / 2, move = ds[i - 1] < 1e-9 ? 0 : avg > 1e-6 ? ds[i - 1] / avg : 2 * Math.sqrt(ds[i - 1] / limits[i].a);
    t.push(t[i - 1] + Math.max(move, turn(i - 1) / limits[i].w));
  }
  return t;
}
