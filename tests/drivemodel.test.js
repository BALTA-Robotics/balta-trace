import { describe, it, expect } from 'vitest';
import { evalJava, parseDrive, ppMismatch, driveModel, stepDrive, restState, pathTimes } from '../src/core/drivemodel.js';

const tuner = `
  // .withKP(1)
  private static final Slot0Configs steerGains = new Slot0Configs()
      .withKP(100).withKI(0).withKD(0.5).withKS(0.1).withKV(2.49).withKA(0);
  private static final Slot0Configs driveGains = new Slot0Configs().withKP(0.1).withKI(0).withKD(0).withKS(0).withKV(0.124);
  private static final ClosedLoopOutputType kDriveClosedLoopOutput = ClosedLoopOutputType.Voltage;
  private static final Current kSlipCurrent = Amps.of(120);
  public static final LinearVelocity kSpeedAt12Volts = MetersPerSecond.of(4.39);
  private static final double kDriveGearRatio = 7.03125;
  private static final double kSteerGearRatio = 26.09;
  private static final Distance kWheelRadius = Inches.of(2);
  private static final Distance kFrontLeftXPos = Inches.of(11.415);
  private static final Distance kFrontLeftYPos = Inches.of(11.415);`;
const setup = `
  private double MaxSpeed = 1.0 * TunerConstants.kSpeedAt12Volts.in(MetersPerSecond);
  private double MaxAngularRate = RotationsPerSecond.of(0.75).in(RadiansPerSecond);
  drive = new SwerveRequest.FieldCentric().withDeadband(MaxSpeed * 0.1).withRotationalDeadband(MaxAngularRate * 0.1).withDriveRequestType(DriveRequestType.OpenLoopVoltage);
  drive.withVelocityX(controller.get(Axis.FORWARD) * MaxSpeed * scale).withRotationalRate(controller.get(Axis.ROTATION) * MaxAngularRate * scale)`;
const drivetrain = `new PPHolonomicDriveController(
   new PIDConstants(10, 0, 0), // p10
   new PIDConstants(7, 0, 0.2)), config`;
const pp = { robotMass: 74, robotMOI: 6.9, wheelCOF: 1.2, maxDriveSpeed: 5.45, driveGearing: 5.143, driveWheelRadius: 0.0508 };
const info = parseDrive({ tuner, setup, drivetrain, pp });
const drive = (m, cmd, T, s = restState(), h = 0) => { const out = []; for (let t = 0; t < T - 1e-9; t += 0.02) { s = stepDrive(s, h, cmd, 0.02, m); h += s.omega * 0.02; out.push(s); } return out; };
const speed = (s) => Math.hypot(s.vx, s.vy);

describe('reading the robot code', () => {
  it('calculates Java numbers', () => {
    expect(evalJava('1.5 * Math.PI')).toBeCloseTo(4.712, 3);
    expect(evalJava('(2 - 0.5) / 3d')).toBeCloseTo(0.5);
    expect(evalJava('Inches.of(2).in(Meters)')).toBeCloseTo(0.0508);
    expect(evalJava('Units.rotationsToRadians(0.5)')).toBeCloseTo(Math.PI);
    for (const x of ['foo()', 'speed', '2 +', '', '1 2', 'Bananas.of(2)']) expect(evalJava(x)).toBeNull();
  });
  it('finds speeds, PIDs and limits', () => {
    expect(info).toMatchObject({ speedAt12V: 4.39, maxSpeed: 4.39, closedLoop: false, slipAmps: 120, gearing: 7.03125, steerGains: { kP: 100, kD: 0.5 }, driveGains: { kP: 0.1, kV: 0.124 }, pathPid: { move: { kP: 10 }, turn: { kP: 7, kD: 0.2 } } });
    expect(info.maxRot).toBeCloseTo(4.712, 3); expect(info.deadband).toBeCloseTo(0.1); expect(info.moduleX).toBeCloseTo(0.29, 2);
  });
  it('sees a slow mode written into the stick line, and plain numbers', () => {
    expect(parseDrive({ tuner, setup: setup.replace('* MaxSpeed * scale', '* MaxSpeed * 0.5') }).maxSpeed).toBeCloseTo(2.195);
    expect(parseDrive({ setup: 'double MaxSpeed = 3; x.withVelocityX(-j.getLeftY() * MaxSpeed)' }).maxSpeed).toBe(3);
  });
  it('works without any code', () => { expect(parseDrive().found).toEqual([]); expect(driveModel(parseDrive()).maxSpeed).toBeGreaterThan(3); expect(driveModel({ maxSpeed: NaN, mass: -1, gearing: 'x' }).mass).toBe(60); });
  it('says when PathPlanner has other numbers', () => { expect(ppMismatch(info, pp).map((x) => x.name)).toEqual(['True max drive speed', 'Drive gearing']); expect(ppMismatch(info, null)).toEqual([]); });
});

describe('driving', () => {
  const m = driveModel(info);
  it('speeds up over time instead of at once, never harder than the tires grip', () => {
    const v = drive(m, { vx: 4.39, vy: 0, omega: 0 }, 2).map(speed);
    expect(v[0]).toBeLessThan(0.3); expect(v[9]).toBeLessThan(3); expect(v.at(-1)).toBeGreaterThan(4.2); expect(v.at(-1)).toBeLessThanOrEqual(4.39);
    for (let i = 1; i < v.length; i++) expect((v[i] - v[i - 1]) / 0.02).toBeLessThan(1.2 * 9.81 + 0.01);
  });
  it('rolls to a full stop', () => {
    const s = drive(m, { vx: 4.39, vy: 0, omega: 0 }, 1.5).at(-1), b = drive(m, { vx: 0, vy: 0, omega: 0 }, 1.5, s);
    expect(speed(b[5])).toBeGreaterThan(2); expect(b.at(-1)).toMatchObject({ vx: 0, vy: 0, omega: 0 });
  });
  it('is slower while it also spins', () => { const s = drive(m, { vx: 4.39, vy: 0, omega: 4.71 }, 2).at(-1); expect(speed(s)).toBeLessThan(3.5); expect(s.omega).toBeGreaterThan(2.5); });
  it('tops out at the measured speed', () => {
    const r = driveModel(info, 3.5);
    expect(speed(drive(r, { vx: 4.39, vy: 0, omega: 0 }, 3).at(-1))).toBeCloseTo(3.5, 1);
  });
  it('drives sideways on the field at any heading', () => { const s = drive(m, { vx: 0, vy: 2, omega: 0 }, 2, restState(), 1).at(-1); expect(s.vx).toBeCloseTo(0, 1); expect(s.vy).toBeGreaterThan(1.8); });
  it('stays stable with closed loop gains', () => { const c = driveModel({ ...info, closedLoop: true }); const s = drive(c, { vx: 2, vy: 0, omega: 0 }, 2).at(-1); expect(speed(s)).toBeCloseTo(2, 0); });
});

describe('path timing', () => {
  const line = Array.from({ length: 61 }, (_, i) => ({ x: i / 10, y: 0 })), lim = (v, a, w = 9) => line.map(() => ({ v, a, w }));
  it('speeds up, cruises and slows down', () => { expect(pathTimes(line, { limits: lim(3, 3) }).at(-1)).toBeCloseTo(3, 1); });
  it('takes longer through a slow zone and with a turn', () => {
    const slow = lim(3, 3).map((l, i) => (i > 20 && i < 40 ? { ...l, v: 1 } : l));
    expect(pathTimes(line, { limits: slow }).at(-1)).toBeGreaterThan(3.9);
    expect(pathTimes(line, { limits: lim(3, 3, 0.5), headings: line.map((_, i) => i * 3) }).at(-1)).toBeGreaterThan(6);
  });
  it('turns on the spot when there is no distance', () => { const p = [{ x: 1, y: 1 }, { x: 1, y: 1 }]; expect(pathTimes(p, { limits: lim(3, 3, Math.PI), headings: [0, 90] }).at(-1)).toBeCloseTo(0.5); });
});
