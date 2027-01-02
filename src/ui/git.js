// Project tab → GitHub: pick a repo (Balta Trace downloads it), update it, switch branch, send changes.
import { store, status, renderSide } from './app.js';
import { showOverlay, hideOverlay, esc } from './overlay.js';
import { saveProj, showProjectsHome } from './projects.js';
import { setPath } from './edit.js';

const call = async (op, ...args) => { const r = await window.balta.git(op, ...args); if (r.error) throw new Error(r.error); return r.value; };
const repoName = (url) => String(url || '').replace(/\.git$/, '').split(/[/:]/).slice(-2).join('/');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let state = null, stateDir = null, stateAt = 0, branches = [];
let busy = '', error = '', note = '';
const fetched = new Set(); // folders already compared with GitHub since the app started

// Look at the folder again. Nothing here changes files.
export async function refreshGit({ online = false } = {}) {
  const dir = store.project.dir;
  if (dir !== stateDir) { state = null; branches = []; error = ''; note = ''; }
  stateDir = dir; stateAt = Date.now();
  if (!dir) { paint(); return; }
  try {
    const s = await call('state', dir);
    const b = s ? await call('branches', s.root) : [];
    if (dir !== store.project.dir) return;
    state = s; branches = b;
    if (s && s.url && store.proj && await call('parse', s.url)) {
      const repo = { url: s.url, branch: s.branch, sub: s.sub };
      if (JSON.stringify(repo) !== JSON.stringify(store.proj.repo)) { store.proj.repo = repo; saveProj(); }
    }
    if (s && s.url && (online || !fetched.has(s.root))) {
      fetched.add(s.root);
      paint();
      try { await call('fetch', s.root, !online); if (dir === store.project.dir) state = await call('state', dir); } catch (e) { if (online) throw e; }
    }
  } catch (e) { error = e.message; }
  paint();
}

async function work(label, fn) {
  if (busy) return;
  busy = label; error = ''; note = ''; paint();
  try { note = (await fn()) || ''; } catch (e) { error = e.message; }
  busy = ''; paint();
}

// Runs something that may change files, then reloads the code and the path that is open in Edit.
async function withReload(fn) {
  const file = store.path && store.pathName && store.project.dir ? await window.balta.joinPath(store.project.dir, 'src', 'main', 'deploy', 'pathplanner', 'paths', `${store.pathName}.path`) : null;
  const before = file ? await window.balta.readText(file) : null;
  const same = (t) => { try { return JSON.stringify(JSON.parse(t)) === JSON.stringify(store.path); } catch { return false; } };
  const clean = before != null && same(before);
  const r = await fn();
  let extra = '';
  if (file) {
    const after = await window.balta.readText(file);
    if (after !== before) {
      if (clean && after != null) setPath(JSON.parse(after), store.pathName);
      else extra = ` "${store.pathName}" is open in Edit and its file changed: saving would write over the new one.`;
    }
  }
  const { loadRobot } = await import('./project.js');
  await loadRobot();
  await refreshGit();
  return { r, extra };
}

// ---- Project tab section ----
const hostEl = () => document.getElementById('gitbox');
function paint() { const h = hostEl(); if (h) draw(h); }
export function renderGit(host) {
  host.id = 'gitbox';
  draw(host);
  if (store.project.dir !== stateDir || Date.now() - stateAt > 2000) refreshGit();
}

function draw(host) {
  const pr = store.proj, s = state;
  const msgs = `${busy ? `<p class="sub">⏳ ${esc(busy)}</p>` : ''}${note ? `<div class="okmsg">${esc(note)}</div>` : ''}${error ? `<div class="msg giterr">${esc(error)}</div>` : ''}`;
  const dis = busy ? 'disabled' : '';
  const pick = `<button class="btn" id="gPick" ${dis}>${s && s.url ? 'Other repo…' : 'Choose a repo…'}</button>`;
  if (!store.project.dir && pr.repo) {
    host.innerHTML = `<p class="sub">The robot code of <b>${esc(repoName(pr.repo.url))}</b> is not on this computer.</p>
      <div class="row"><button class="btn primary" id="gGet" ${dis}>⬇ Download it</button>${pick}</div>${msgs}`;
  } else if (!s || !s.url) {
    host.innerHTML = `<p class="sub">${s ? 'This folder has no address on GitHub.' : 'Choose a repo from your GitHub: Balta Trace downloads it and reads the robot code from it.'}</p><div class="row">${pick}</div>${msgs}`;
  } else {
    const st = [];
    if (s.behind) st.push(`⬇ ${plural(s.behind, 'new commit')} on GitHub`);
    if (s.ahead) st.push(`⬆ ${plural(s.ahead, 'commit')} not sent yet`);
    if (s.branch && !s.onGitHub) st.push('⬆ this branch is only on this computer');
    if (s.files.length) st.push(`✎ ${plural(s.files.length, 'changed file')}`);
    host.innerHTML = `
      <div class="kv"><span>Repo</span><b>${esc(repoName(s.url))}</b></div>
      <div class="kv"><span>Branch</span><select class="btnsel" id="gBranch" ${dis}>${s.branch ? '' : '<option value="">none</option>'}${branches.map((b) => `<option ${b === s.branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
      ${s.last ? `<p class="sub" title="${esc(s.last.hash)}">${esc(s.last.subject)} — ${esc(s.last.author)}, ${esc(new Date(s.last.date).toLocaleDateString())}</p>` : ''}
      <p class="sub">${st.length ? st.map(esc).join('<br>') : '✓ Same as GitHub (when last checked)'}</p>
      <div class="row"><button class="btn ${s.behind ? 'primary' : ''}" id="gPull" ${dis}>⟳ Update</button>
        <button class="btn" id="gSend" ${dis || (s.files.length || s.ahead || !s.onGitHub ? '' : 'disabled')}>⬆ Send…</button>${pick}</div>${msgs}`;
  }
  const on = (id, ev, fn) => host.querySelector(id)?.addEventListener(ev, fn);
  on('#gPick', 'click', () => openRepoPicker({ onPick: useRepo, onBack: () => { hideOverlay(); renderSide(); } }));
  on('#gGet', 'click', () => work('Downloading…', async () => {
    const got = await call('clone', pr.repo.url, pr.repo.branch || null);
    const sub = got.dirs.includes(pr.repo.sub) ? pr.repo.sub : got.dirs[0] || '';
    await useRepo({ dir: sub ? await window.balta.joinPath(got.root, sub) : got.root });
  }));
  on('#gPull', 'click', () => work('Getting the newest version…', async () => {
    const { r, extra } = await withReload(() => call('pull', s.root));
    return (r.updated ? `Updated: ${plural(r.updated, 'new commit')}.` : 'Already up to date.') + extra;
  }));
  on('#gBranch', 'change', (e) => { const b = e.target.value; work(`Switching to ${b}…`, async () => {
    try { return `Now on ${b}.${(await withReload(() => call('switch', s.root, b))).extra}`; } catch (err) { await refreshGit(); throw err; }
  }); });
  on('#gSend', 'click', openSend);
}

async function useRepo({ dir }) {
  store.proj.robotDir = dir;
  saveProj();
  hideOverlay();
  const { loadRobot } = await import('./project.js');
  await loadRobot();
  await refreshGit();
  status(`Robot code: ${dir}`);
}

// ---- send: choose files, write a message, commit + push ----
async function openSend() {
  await refreshGit();
  const s = state;
  if (!s) return;
  const to = s.target ? s.target.slice(s.remote.length + 1) : s.branch;
  const isPath = (f) => /deploy\/pathplanner\//.test(f);
  const files = [...s.files].sort((x, y) => isPath(y.path) - isPath(x.path) || x.path.localeCompare(y.path));
  const box = showOverlay(`
    <div class="ovhead"><img src="assets/logo.svg" alt=""><div><h1>Send to GitHub</h1><p>${esc(repoName(s.url))} · branch ${esc(to)}${s.onGitHub ? '' : ' (new on GitHub)'}</p></div></div>
    <div class="wbody">
      ${files.length ? `<p class="sub">Only the ticked files are sent. Paths are ticked for you; look at the others before ticking them.</p>
      <div class="row"><button class="btn" id="sAll">All</button><button class="btn" id="sNone">None</button></div>
      <div class="gitfiles">${files.map((f, i) => `<label><input type="checkbox" data-i="${i}" ${isPath(f.path) ? 'checked' : ''}><span class="gk ${f.kind}">${f.kind}</span><span>${esc(f.path)}</span></label>`).join('')}</div>
      <div class="field wide"><label>What did you change?</label><input class="input" id="sMsg" maxlength="200" placeholder="e.g. New left side auto"></div>` : ''}
      ${s.ahead ? `<p class="sub">${plural(s.ahead, 'earlier commit')} on this computer will be sent too.</p>` : ''}
      ${s.behind ? `<p class="sub">${plural(s.behind, 'new commit')} on GitHub will be added here first.</p>` : ''}
      <div class="msg giterr" id="sErr"></div></div>
    <div class="ovfoot"><button class="btn" id="sBack">Cancel</button><span class="spacer"></span><button class="btn primary" id="sGo"></button></div>`, { wide: true });
  const checks = [...box.querySelectorAll('[data-i]')];
  const chosen = () => checks.filter((c) => c.checked).map((c) => files[+c.dataset.i].path);
  const go = box.querySelector('#sGo');
  const label = () => { const n = chosen().length; go.textContent = n ? `⬆ Send ${plural(n, 'file')} to ${to}` : `⬆ Send to ${to}`; go.disabled = !n && !s.ahead && s.onGitHub; };
  label();
  checks.forEach((c) => c.addEventListener('change', label));
  const setAll = (v) => { checks.forEach((c) => { c.checked = v; }); label(); };
  box.querySelector('#sAll')?.addEventListener('click', () => setAll(true));
  box.querySelector('#sNone')?.addEventListener('click', () => setAll(false));
  box.querySelector('#sBack').addEventListener('click', () => { hideOverlay(); renderSide(); });
  go.addEventListener('click', async () => {
    const list = chosen(), msg = box.querySelector('#sMsg')?.value || '', err = box.querySelector('#sErr');
    if (list.length && !msg.trim()) { err.textContent = 'Write what you changed.'; return; }
    err.textContent = ''; go.disabled = true; go.textContent = 'Sending…';
    busy = 'Sending…';
    let failed = '';
    try {
      const { r, extra } = await withReload(() => call('send', s.root, list, msg));
      note = (r.pushed ? `Sent to ${repoName(s.url)}, branch ${r.branch}.` : 'Nothing new to send.') + extra; error = '';
    } catch (e) { failed = e.message; }
    busy = '';
    if (failed) { error = failed; note = ''; await refreshGit(); }
    hideOverlay(); renderSide();
  });
}

// ---- repo picker ----
// onPick({ dir, name }) gets the robot project inside the downloaded repo.
export async function openRepoPicker({ onPick, onBack }) {
  const box = showOverlay(`
    <div class="ovhead"><img src="assets/logo.svg" alt=""><div><h1>Robot code from GitHub</h1><p>Pick a repo. Balta Trace downloads it to this computer.</p></div></div>
    <div class="wbody"><input class="input" id="rFind" placeholder="Search, or paste an address: github.com/team/repo">
      <div id="rList" class="repolist"><p class="sub">⏳ Loading your repos…</p></div><div class="msg giterr" id="rErr"></div></div>
    <div class="ovfoot"><button class="btn" id="rBack">Back</button><span class="spacer"></span><span class="sub" id="rRoot"></span></div>`, { wide: true });
  const find = box.querySelector('#rFind'), list = box.querySelector('#rList'), err = box.querySelector('#rErr');
  let repos = [], hint = '', loading = true, downloading = false;
  box.querySelector('#rBack').addEventListener('click', () => { if (!downloading) onBack(); });
  const show = async () => {
    const q = find.value.trim(), asked = q;
    const addr = /[/:]/.test(q) ? await call('parse', q.replace(/^(www\.)?github\.com\//, 'https://github.com/')) : null;
    if (downloading || asked !== find.value.trim()) return;
    const hits = repos.filter((r) => r.name.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
    const extra = addr && !hits.some((r) => r.url.toLowerCase() === addr.url.toLowerCase()) ? [{ name: `${addr.owner}/${addr.repo}`, url: addr.url, typed: true }] : [];
    const all = [...extra, ...hits];
    list.innerHTML = (all.map((r, i) => `<button class="repo" data-r="${i}"><b>${esc(r.name)}</b><span>${r.typed ? 'Download from this address' : `${r.private ? '🔒 ' : ''}${esc(r.language || '')}${r.canPush ? '' : ' · read only'} · ${esc(new Date(r.pushed).toLocaleDateString())}`}</span></button>`).join(''))
      || (loading ? '<p class="sub">⏳ Loading your repos…</p>' : `<p class="sub">${esc(hint || 'No repo with that name.')}</p>`);
    list.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => get(all[+b.dataset.r])));
  };
  const get = async (r) => {
    downloading = true; err.textContent = ''; find.disabled = true;
    list.innerHTML = `<p>⬇ Downloading <b>${esc(r.name)}</b>… <span id="rProg"></span></p>`;
    window.balta.onGitProgress((what, pct) => { const p = list.querySelector('#rProg'); if (p) p.textContent = `${what} ${pct}%`; });
    try {
      const got = await call('clone', r.url, null);
      const use = async (sub) => onPick({ dir: sub ? await window.balta.joinPath(got.root, sub) : got.root, name: r.name.split('/')[1] });
      if (got.dirs.length > 1) {
        list.innerHTML = `<p>There is more than one robot project in this repo. Which one?</p>${got.dirs.map((d, i) => `<button class="repo" data-d="${i}"><b>${esc(d || r.name)}</b><span>${d ? 'folder' : 'the repo itself'}</span></button>`).join('')}`;
        list.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => use(got.dirs[+b.dataset.d])));
        downloading = false;
      } else { await use(got.dirs[0] || ''); if (!got.dirs.length) status('No robot project (build.gradle) in this branch. Try another branch.', true); }
    } catch (e) { downloading = false; find.disabled = false; err.textContent = e.message; show(); }
  };
  find.addEventListener('input', show);
  find.focus();
  call('root').then((p) => { box.querySelector('#rRoot').textContent = `Saved in ${p}`; });
  try {
    const r = await call('repos');
    repos = r.repos;
    if (!r.signedIn) hint = 'You are not signed in to GitHub on this computer. Paste the address of a public repo above, or sign in once with GitHub CLI ("gh auth login") or Git Credential Manager.';
  } catch (e) { hint = ' '; err.textContent = e.message; }
  loading = false;
  show();
}

// Projects screen → new project straight from a repo.
export function projectFromRepo() {
  openRepoPicker({
    onBack: showProjectsHome,
    onPick: async ({ dir, name }) => { const { openWizard } = await import('./wizard.js'); openWizard(1, { isNew: true, draft: { dir, name } }); },
  });
}
