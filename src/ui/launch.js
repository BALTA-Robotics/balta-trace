// Started by another program with a robot folder or project, and/or an address (see core/launch.cjs and README: Starting it from another app).
import { store, status } from './app.js';
import { onTopicChange } from './settings.js';
import { isRecording } from './record.js';
import { isRunning } from './test.js';
import { openProj, bootProjects } from './projects.js';

let waiting = null; // the folder part, until the tutorial of a first start is done

// Collects what is waiting in the main process. The address counts at once, for this run only; the folder when openLaunched() is called.
export async function takeLaunch() {
  const r = await window.balta.takeLaunch();
  if (!r) return false;
  if (r.address && r.address !== store.launchAddress) { store.launchAddress = r.address; for (const fn of onTopicChange) fn(); }
  if (r.projects || r.error) waiting = r;
  return true;
}

// Opens the project that uses the folder, or the setup of a new one. Returns false when there was nothing to open.
export async function openLaunched() {
  const r = waiting;
  waiting = null;
  if (!r) return false;
  if (r.error) { if (!store.proj) await bootProjects(); status(r.error, true); return true; }
  const cur = store.proj && store.proj.name;
  if (cur && r.projects.includes(cur)) return true;
  if (isRecording() || isRunning()) { status('Another app asked for a different project: stop the recording or the auto first, then open it again', true); return true; }
  if (r.projects.length) {
    let last = null;
    try { last = localStorage.getItem('bt.currentProject'); } catch { /* ignore */ }
    return openProj(r.projects.includes(last) ? last : r.projects[0]);
  }
  const { openWizard } = await import('./wizard.js');
  openWizard(1, { isNew: true, draft: { dir: r.robotDir, name: r.robotDir.split(/[\\/]/).filter(Boolean).pop() } });
  return true;
}
