// Robot link: keeps an NT4 connection to 10.TE.AM.2, auto-reconnects, and feeds the pose + gamepads into the store.
import { decodeMulti, encode } from '../../node_modules/@msgpack/msgpack/dist.esm/index.mjs';
import { fieldObstacles, buildGrid, findRoute, pathHits, turnHits } from '../core/obstacles.js';
import { centerLine, keepOnHalf, overLine } from '../core/half.js';
import { robotSize } from '../core/robotsize.js';
import { BRIDGE, SIM_TOPIC, ALLIANCE_TOPIC, ALLIANCE_TOPIC_2027, effectiveAlliance, flipPose, requestText, swapOrigin } from '../core/bridge.js';
import { AUTO, parseAutoStatus, parseEvent } from '../core/autotest.js';
import { store, saveSettings, currentField } from './app.js';
import { resolveSpawn, spawnMessage } from '../core/spawn.js';
import { onTopicChange } from './settings.js';
import { teamToAddress } from '../core/address.js';
import { NT4Client, PoseWatcher, pickPoseTopic } from '../core/nt4.js';
import { driveCommand } from '../core/sticks.js';
import { parseDrive, driveModel } from '../core/drivemodel.js';
import { padStyleFromId } from '../core/keys.js';

let client = null, watcher = null, retry = null;
const autoListeners = [];
// Test tab: hear AutoStatus / Event / connection changes.
export function onAuto(cb) { autoListeners.push(cb); }
// Send to an auto test bench topic. Returns false when not connected.
export function sendAuto(topic, value) { return !!client && client.status === 'connected' && client.setValue(topic, value); }
// Newest robot pose straight from NetworkTables (also when the window isn't drawing), or null when stale.
export function latestPose() { return watcher && watcher.status === 'ok' ? swapped(watcher.latest) : null; }
// A pose between the robot's field coordinates and ours (WPILib 2027 robots measure from the center of the field).
const swapped = (p) => (p && store.robotCentered ? swapOrigin(p, currentField()) : p);
export function robotLink() { return !client || client.status !== 'connected' ? 'none' : client.fakeRobot ? 'practice' : store.bridgeSeen ? 'bridge' : 'nobridge'; }

// The address in use: from the app that started this one (until it is changed here), else Settings. '' = from the team number.
export function robotAddress() { return store.launchAddress || (store.settings.address || '').trim(); }
// BALTA Crucible is simulating this robot: it can put it at the start, also when the robot code has no BaltaTraceBridge.
export function inSim() { return !!client && client.hasTopic(SIM_TOPIC); }

function start() {
  stop();
  const host = robotAddress() || teamToAddress(store.settings.team);
  const url = `ws://${host.includes(':') ? host : `${host}:5810`}/nt/balta-trace`; // "localhost:5899" picks a port
  const c = new NT4Client(url, { WebSocketImpl: WebSocket, decodeMulti, encode });
  client = c;
  // Balta Trace bridge (robot code's BaltaTraceBridge, or the practice robot) and the robot's alliance
  c.publish(BRIDGE.target, 'double[]');
  c.publish(BRIDGE.request, 'string');
  c.subscribe(BRIDGE.status, (v) => { if (client === c) { store.bridgeStatus = String(v); store.bridgeSeen = true; } });
  c.subscribe(SIM_TOPIC, (v) => { if (client === c) store.simStatus = String(v); });
  c.subscribe(ALLIANCE_TOPIC, (v) => { if (client === c) store.robotIsRed = !!v; });
  c.subscribe(ALLIANCE_TOPIC_2027, (v) => { if (client === c) { store.robotIsRed = !!v; store.robotCentered = true; } });
  // auto test bench (Test tab)
  c.publish(AUTO.upload, 'string'); c.publish(AUTO.request, 'string'); c.publish(AUTO.heartbeat, 'double');
  c.subscribe(AUTO.status, (v) => { if (client === c) { const s = parseAutoStatus(v); if (s) { store.autoStatus = s; for (const cb of autoListeners) cb('status', s); } } });
  c.subscribe(AUTO.event, (v) => { if (client === c) { const e = parseEvent(v); if (e) for (const cb of autoListeners) cb('event', e); } }, { all: true });
  c.onStatus((s) => {
    if (client !== c) return; // a replaced client must not touch state or reconnect
    store.conn = s;
    if (s !== 'connected') { store.bridgeSeen = false; store.bridgeStatus = ''; store.robotIsRed = undefined; store.autoStatus = null; }
    else { store.robotCentered = false; if (watcher) watcher.latest = null; } // the next robot may be from another year
    for (const cb of autoListeners) cb('conn', s);
    if (s === 'disconnected' && !c.closed) { clearTimeout(retry); retry = setTimeout(() => { if (client === c && !c.closed) c.connect(); }, 1000); }
  });
  watcher = new PoseWatcher(c, store.settings.poseTopic);
  c.connect();
}

function stop() {
  clearTimeout(retry);
  const old = client;
  client = null; watcher = null;
  if (old) old.close();
  store.conn = 'disconnected'; store.poseStatus = 'stale';
}

export function readGamepads() {
  const pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
  store.padConnected = pads.length > 0;
  if (pads.length) store.padStyle = padStyleFromId(pads[0].id); // PS4/PS5 -> ✕○□△ names
  return pads;
}

export function init() {
  onTopicChange.push(start);
  start();
}
export function onTeamChange() { start(); }

export function tick() {
  if (watcher) {
    store.poseStatus = watcher.status;
    if (watcher.latest) store.pose = swapped(watcher.latest);
  }
  const pads = readGamepads();
  driveFake(pads);
}

// Spawn point of the open project (see core/spawn.js).
let spawnedClient = null;
export function currentSpawn() { return resolveSpawn(store.proj && store.proj.spawn, store.path); }

// Alliance the robot plays on: the project's choice, or the robot's IsRedAlliance on "auto".
export function alliance() { return effectiveAlliance((store.proj || store.settings).alliance || 'auto', store.robotIsRed); }

// The half of the field shown and used: 'blue' | 'red' (always the alliance's), or null for the whole field.
export function half() { return (store.proj || store.settings).fullField ? null : alliance(); }
// pick: 'blue' | 'red' | 'full'. Picking a half also picks that alliance; the whole field keeps the alliance.
export function setSide(pick) {
  const o = store.proj || store.settings;
  o.fullField = pick === 'full';
  if (pick !== 'full') o.alliance = pick;
}
// Something to tell the driver about the chosen half, or ''.
export function sideNote() {
  const side = half();
  if (!side || store.conn !== 'connected') return '';
  if (!store.fakeRobot && store.robotIsRed !== undefined && (store.robotIsRed ? 'red' : 'blue') !== side) return `The robot says it is on ${store.robotIsRed ? 'RED' : 'BLUE'}, but ${side.toUpperCase()} is selected`;
  if (store.poseStatus === 'ok' && store.pose && overLine(store.pose, currentField(), side, robotHalf())) return 'The robot is over the center line: not allowed in auto';
  return '';
}

// Where the robot should start. Paths are stored from the blue side, so on red the start of the
// open path is flipped the way PathPlannerLib flips it. Simulation start and custom points are
// real field positions and are used as they are.
export function startPose() {
  return keepOnHalf(rawStart(), currentField(), half(), robotHalf());
}
function rawStart() {
  const p = currentSpawn();
  const fromPath = store.proj && store.proj.spawn && store.proj.spawn.mode === 'path' && store.path;
  return fromPath && alliance() === 'red' ? flipPose(p, currentField()) : p;
}

// Ask the robot (BaltaTraceBridge) or the practice robot to 'reset' its pose to the start, 'goto' it, or 'cancel'.
// Returns null when sent, or a reason it wasn't.
let reqSeq = Date.now();
export function bridgeRequest(action, pose = null) {
  if (!client || client.status !== 'connected') return 'Not connected to a robot';
  if (!client.fakeRobot && !store.bridgeSeen && !(action === 'reset' && inSim())) return 'The robot code has no BaltaTraceBridge yet (see README: Start position)';
  const p = swapped(pose || startPose());
  if (action !== 'cancel') client.setValue(BRIDGE.target, [p.x, p.y, p.rotDeg]);
  client.setValue(BRIDGE.request, requestText(++reqSeq, action));
  return null;
}
// Put the practice robot on the spawn point. Returns false when no practice robot is connected.
// Route "Drive there" takes from the robot to the start (practice robot and preview), cached.
let gridCache = { key: '', grid: null }, routeCache = { key: '', route: null, at: 0 };
export function plannedRoute() {
  if (!store.pose || !store.proj) return null;
  const f = currentField(), r = robotHalf(), s = startPose(), side = store.fakeRobot ? half() : null; // a real robot plans from its navgrid.json
  const obs = [...obstacles(), ...centerLine(f, side)];
  const gk = `${side}|${f.id}|${store.proj.robotHeightCm || ''}|${r}`;
  if (gridCache.key !== gk) gridCache = { key: gk, grid: buildGrid(f, obs, { r }) };
  const p = store.pose, k = `${gk}|${p.x.toFixed(1)},${p.y.toFixed(1)}|${s.x},${s.y}`;
  const now = performance.now();
  if (routeCache.key !== k && now - routeCache.at > 250) routeCache = { key: k, route: findRoute(gridCache.grid, { x: p.x, y: p.y }, s), at: now };
  return routeCache.route;
}

// Half the robot's longer side (with bumpers), for walls and routes.
// Typed in Project → Robot, else PathPlanner's settings.json, else 90 x 90 cm.
export function robotDims() { return robotSize(store.proj, store.robot && store.robot.ppSettings); }
export function robotHalf() { return robotDims().half; }
// Walls and robot size for keeping paths off walls (pathfit's clear option). Paths are stored from the
// blue side, so when a half is chosen the center line is always blue's here.
export function clearance() {
  const f = currentField(), obs = [...obstacles(), ...centerLine(f, half() && 'blue')], r = robotHalf();
  return { field: f, obstacles: obs, r, hits: (p) => pathHits(p, f, obs, r), turnHits: (p) => turnHits(p, f, obs, r) };
}
// Walls, HUB, TRENCH sides and TOWER on the shown field (2026 only), for this robot's height.
// Without the center line: these also go into the robot's navgrid.json, which teleop uses too.
export function obstacles() { return fieldObstacles(currentField(), { robotHeightCm: store.proj && store.proj.robotHeightCm }); }
function world() {
  const f = currentField();
  return { field: { id: f.id, w: f.w, h: f.h }, robotHeightCm: (store.proj && store.proj.robotHeightCm) || null, robotHalf: robotHalf(), red: alliance() === 'red', side: half(), drive: { info: driveInfo(), realSpeed: (store.proj && store.proj.realSpeed) || null } };
}
// How the robot drives: read from its code, with the measured top speed from Project → Driving when there is one.
let driveCache = { robot: null, info: null };
export function driveInfo() {
  const r = store.robot;
  if (driveCache.robot !== r || !driveCache.info) driveCache = { robot: r, info: parseDrive(r ? { tuner: r.tunerSrc, setup: r.containerSrc, drivetrain: r.drivetrainSrc, pp: r.ppSettings } : {}) };
  return driveCache.info;
}
export const driving = () => driveModel(driveInfo(), store.proj && store.proj.realSpeed);
let sentWorld = '';

export function sendSpawn() {
  if (!client || !client.fakeRobot || client.status !== 'connected') return false;
  const w = world();
  client.sendText('bt-spawn', { ...spawnMessage(startPose(), currentField()), ...w });
  sentWorld = JSON.stringify(w);
  spawnedClient = client;
  return true;
}

// The practice (fake) robot drives like a swerve robot from the project's drive sticks.
let lastDrive = 0;
function driveFake(pads) {
  store.fakeRobot = !!(client && client.fakeRobot);
  if (!store.fakeRobot || !store.proj) return;
  if (spawnedClient !== client) sendSpawn(); // a freshly connected practice robot starts at the spawn point
  else if (store.pose && half() !== JSON.parse(sentWorld).side && half() && overLine(store.pose, currentField(), half(), robotHalf())) sendSpawn(); // now on the other half: start over there
  else { const w = JSON.stringify(world()); if (w !== sentWorld) { client.sendText('bt-world', JSON.parse(w)); sentWorld = w; } } // field or robot height changed
  const now = performance.now();
  if (now - lastDrive < 30) return;
  lastDrive = now;
  const axes = [];
  for (const p of pads) axes[p.index] = [...p.axes];
  const m = driving();
  const c = driveCommand(axes, store.proj.sticks, { maxSpeed: m.maxSpeed, maxRot: m.maxRot, deadband: m.deadband });
  store.driveCmd = c;
  if (c.vx || c.vy || c.omega || store.wasDriving) client.sendText('bt-drive', c);
  store.wasDriving = !!(c.vx || c.vy || c.omega);
}

// Search the robot for a pose topic; returns the topic it switched to, or null.
export async function findPoseTopic() {
  if (!client || client.status !== 'connected') return null;
  const topic = pickPoseTopic(await client.listTopics('/'));
  if (topic) { store.settings.poseTopic = topic; saveSettings(); for (const fn of onTopicChange) fn(); }
  return topic;
}
