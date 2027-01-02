// How another program (the team's desktop app, a shortcut, a script) tells Balta Trace what to open:
//   Balta-Trace --robot-dir=/path/to/robot-code --address=localhost
//   Balta-Trace --project=<Balta Trace project name> --address=localhost
// CommonJS because the Electron main process needs it before its first await.
const fs = require('node:fs');
const path = require('node:path');

// A host name or IP address, with an optional port: "localhost", "localhost:5899", "10.102.13.2"
const ADDRESS = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i;

// { robotDir?, project?, address? } from a command line, or null when none is there. A relative folder is relative to cwd.
function parseLaunchArgs(argv, cwd) {
  const out = {};
  for (const a of argv) {
    if (a.startsWith('--robot-dir=')) { const dir = a.slice(12).trim(); if (dir) out.robotDir = path.resolve(cwd, dir); }
    else if (a.startsWith('--project=')) { const name = a.slice(10).trim(); if (name) out.project = name; }
    else if (a.startsWith('--address=')) { const host = a.slice(10).trim(); if (ADDRESS.test(host)) out.address = host; }
  }
  return Object.keys(out).length ? out : null;
}

// The same from a second start of the app, which Electron hands over as plain data.
function cleanLaunchRequest(data) {
  const d = data || {}, out = {};
  if (typeof d.robotDir === 'string' && path.isAbsolute(d.robotDir)) out.robotDir = d.robotDir;
  if (typeof d.project === 'string' && d.project) out.project = d.project;
  if (typeof d.address === 'string' && ADDRESS.test(d.address)) out.address = d.address;
  return Object.keys(out).length ? out : null;
}

const SKIP = new Set(['build', 'bin', 'src', 'node_modules', 'vendordeps']);
const isProject = (dir) => ['build.gradle', 'build.gradle.kts'].some((f) => fs.existsSync(path.join(dir, f)));

// The robot project in a folder: the folder itself, or the only one right inside it (a repo often keeps it one level down).
// Returns { dir } or { error }.
function robotProjectIn(dir) {
  let inside;
  try { inside = fs.readdirSync(dir, { withFileTypes: true }); } catch { return { error: `Robot folder not found: ${dir}` }; }
  if (isProject(dir)) return { dir };
  const hits = inside.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && isProject(path.join(dir, e.name)));
  if (hits.length === 1) return { dir: path.join(dir, hits[0].name) };
  return { error: hits.length ? `There is more than one robot project in ${dir}: open one of them` : `No robot project (build.gradle) in ${dir}` };
}

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
// Names of the Balta Trace projects ([{ name, data }]) that use this robot folder.
function projectsFor(dir, projects) {
  const want = real(dir);
  return projects.filter((p) => p.data && p.data.robotDir && real(p.data.robotDir) === want).map((p) => p.name);
}

module.exports = { parseLaunchArgs, cleanLaunchRequest, robotProjectIn, projectsFor };
