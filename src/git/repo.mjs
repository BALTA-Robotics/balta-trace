// Git for the robot code: list the user's GitHub repos, download one, update it, and send changes.
// Runs the git that is installed on the computer, with the sign-in it already has.
// Nothing here throws work away: no force push, no reset, no stash. When git can't do it cleanly, it stops and says so.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// "owner/repo", https://host/owner/repo(.git) or git@host:owner/repo.git → { url, host, owner, repo }, else null.
export function parseRepoUrl(text) {
  const t = String(text || '').trim().replace(/\/+$/, '');
  const ok = (s) => /^[\w.-]+$/.test(s) && !/^[.-]/.test(s);
  let m = t.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (m) m = [null, 'github.com', m[1], m[2]];
  const ssh = !m && t.match(/^git@([\w.-]+):([\w.-]+)\/([\w.-]+)$/);
  if (!m) m = ssh || t.match(/^https:\/\/(?:[^/@\s]*@)?([\w.-]+)\/([\w.-]+)\/([\w.-]+?)(?:\/(?:tree|blob)\/.*)?$/);
  if (!m) return null;
  const host = m[1].toLowerCase(), owner = m[2], repo = m[3].replace(/\.git$/, '');
  if (!ok(host) || !ok(owner) || !ok(repo)) return null;
  return { url: ssh ? `git@${host}:${owner}/${repo}.git` : `https://${host}/${owner}/${repo}.git`, host, owner, repo };
}
// A remote address that is safe to show and to save (no user name or token in it).
export const cleanUrl = (u) => String(u || '').trim().replace(/^(https?:\/\/)[^/@]*@/, '$1');

// git on PATH, else the one GitHub Desktop brings along on Windows.
let gitPath = null;
export async function findGit() {
  if (gitPath) return gitPath;
  const list = ['git'];
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) if (base) list.push(path.join(base, 'Git', 'cmd', 'git.exe'));
    const desk = path.join(process.env.LOCALAPPDATA || '', 'GitHubDesktop');
    try { for (const d of fs.readdirSync(desk).filter((n) => n.startsWith('app-')).sort().reverse()) list.push(path.join(desk, d, 'resources', 'app', 'git', 'cmd', 'git.exe')); } catch { /* not installed */ }
  }
  for (const g of list) {
    try { await exec(g, ['--version'], {}); gitPath = g; return g; } catch { /* next */ }
  }
  throw new Error('Git is not installed. Install it from git-scm.com, then restart Balta Trace.');
}

export function gitEnv(env = process.env, quiet = false) {
  const e = { ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_HTTP_LOW_SPEED_LIMIT: '500', GIT_HTTP_LOW_SPEED_TIME: '30' };
  if (quiet) e.GCM_INTERACTIVE = 'never';
  // the AppImage puts its own libraries first; the system's git must not load them
  if (e.APPDIR && e.LD_LIBRARY_PATH) {
    e.LD_LIBRARY_PATH = e.LD_LIBRARY_PATH.split(':').filter((p) => p && !p.startsWith(e.APPDIR)).join(':');
    if (!e.LD_LIBRARY_PATH) delete e.LD_LIBRARY_PATH;
  }
  return e;
}

function exec(bin, args, { cwd, input, quiet, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, env: gitEnv(process.env, quiet), windowsHide: true });
    const out = []; let err = '';
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => {
      const s = d.toString(); err = (err + s).slice(-20000);
      const m = onProgress && [...s.matchAll(/(Receiving objects|Resolving deltas|Updating files):\s+(\d+)%/g)].pop();
      if (m) onProgress(m[1], +m[2]);
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) return resolve(Buffer.concat(out).toString('utf8'));
      const e = new Error(explain(err || Buffer.concat(out).toString('utf8'))); e.stderr = err; e.code = code; reject(e);
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input || '');
  });
}

// git's message → one a person can act on
export function explain(text) {
  const t = cleanText(text);
  if (/could not read Username|Authentication failed|terminal prompts disabled|Permission denied \(publickey|Invalid username or token/i.test(t)) return 'GitHub sign-in needed. Sign in once with GitHub CLI ("gh auth login") or Git Credential Manager, then try again.';
  if (/Repository not found|returned error: 404/i.test(t)) return 'Repo not found, or your GitHub account has no access to it.';
  if (/returned error: 403|Write access to repository not granted|Permission to .* denied/i.test(t)) return 'Your GitHub account may not write to this repo.';
  if (/protected branch|GH006|GH013/i.test(t)) return 'This branch is protected on GitHub: nobody can push to it directly.';
  if (/Could not resolve host|unable to access|Connection (timed out|refused|reset)|Operation too slow/i.test(t)) return 'No connection to GitHub. On the robot Wi-Fi there is usually no internet.';
  if (/would be overwritten/i.test(t)) return `You changed files here that also changed on GitHub, so nothing was touched:\n${[...t.matchAll(/^\t(.+)$/gm)].map((m) => m[1]).join('\n')}`;
  if (/Please tell me who you are|unable to auto-detect email/i.test(t)) return 'Git doesn\'t know your name yet. Run once in a terminal: git config --global user.name "Your Name" and git config --global user.email "you@example.com"';
  return t.split('\n').filter((l) => /^(fatal|error|!|remote: error)/.test(l.trim())).join('\n') || t.trim().split('\n').slice(-3).join('\n') || 'git failed';
}
const cleanText = (t) => String(t || '').replace(/(https?:\/\/)[^/@\s]*@/g, '$1');

export async function git(cwd, args, opts = {}) {
  return exec(await findGit(), ['-c', 'core.longpaths=true', '-c', 'core.quotepath=off', ...args], { cwd, ...opts });
}
const tryGit = (cwd, args, opts) => git(cwd, args, opts).then((s) => s.trim(), () => null);

// "XY path\0XY path\0" (git status --porcelain=v1 -z --no-renames)
export function parseStatus(z) {
  return z.split('\0').filter(Boolean).map((l) => {
    const xy = l.slice(0, 2);
    return { path: l.slice(3), kind: /U|AA|DD/.test(xy) ? 'conflict' : xy === '??' || xy[0] === 'A' ? 'new' : xy.includes('D') ? 'deleted' : 'changed' };
  });
}

// What the project's folder is, seen by git. null: not in a git repo.
export async function repoState(dir) {
  const root = dir && fs.existsSync(dir) ? await tryGit(dir, ['rev-parse', '--show-toplevel']) : null;
  if (!root) return null;
  const branch = await tryGit(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const upstream = await tryGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  const remote = (branch && await tryGit(root, ['config', `branch.${branch}.remote`])) || 'origin';
  const url = await tryGit(root, ['remote', 'get-url', remote]);
  // a branch without an upstream is compared with the branch of the same name on GitHub, if there is one
  const target = upstream || (branch && await tryGit(root, ['rev-parse', '--verify', '-q', `refs/remotes/${remote}/${branch}`]) ? upstream || `${remote}/${branch}` : null);
  let ahead = 0, behind = 0;
  if (target) [ahead, behind] = ((await tryGit(root, ['rev-list', '--left-right', '--count', `HEAD...${target}`])) || '0 0').split(/\s+/).map(Number);
  const files = parseStatus(await git(root, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '-uall', '--no-renames']));
  const sub = path.relative(fs.realpathSync(root), fs.realpathSync(dir)).split(path.sep).join('/');
  const last = await tryGit(root, ['log', '-1', '--format=%h%x00%an%x00%cI%x00%s']);
  const [hash, author, date, subject] = (last || '').split('\0');
  return { root, sub, branch, remote, target, onGitHub: !!target, url: url ? cleanUrl(url) : null, ahead, behind, files, last: last ? { hash, author, date, subject } : null };
}

export const fetchRepo = (root, opts) => git(root, ['fetch', '--prune', '--quiet'], opts);

// Folders with a build.gradle (the repo itself, or up to 3 levels down).
export function findRobotDirs(root) {
  const out = [];
  const walk = (d, depth) => {
    let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (es.some((e) => e.isFile() && /^build\.gradle(\.kts)?$/.test(e.name))) out.push(path.relative(root, d).split(path.sep).join('/'));
    if (depth < 3) for (const e of es) if (e.isDirectory() && !e.name.startsWith('.') && !['build', 'bin', 'src', 'node_modules', 'vendordeps'].includes(e.name)) walk(path.join(d, e.name), depth + 1);
  };
  walk(root, 0);
  return out;
}

// Download a repo into dest. A copy of the same repo that is already there is used as it is.
export async function cloneRepo(url, dest, { branch, onProgress } = {}) {
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    const st = await repoState(dest);
    const same = (a, b) => cleanUrl(a).replace(/\.git$/, '').toLowerCase() === cleanUrl(b).replace(/\.git$/, '').toLowerCase();
    if (!st || path.relative(fs.realpathSync(st.root), fs.realpathSync(dest)) !== '' || !st.url || !same(st.url, url)) throw new Error(`There is already something else in ${dest}`);
    await fetchRepo(dest);
    if (branch && st.branch !== branch) await switchBranch(dest, branch);
    return { existed: true };
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await git(path.dirname(dest), ['clone', '--progress', ...(branch ? ['--branch', branch] : []), '--', url, dest], { onProgress });
  return { existed: false };
}

// Get what is new on GitHub. Own commits are kept (merge); a conflict is undone and reported.
export async function pull(root, { identity = githubIdentity } = {}) {
  await fetchRepo(root);
  const st = await repoState(root);
  if (!st.branch) throw new Error('No branch is checked out. Pick a branch first.');
  if (st.files.some((f) => f.kind === 'conflict')) throw new Error('There is an unfinished merge in this folder. Finish it in GitHub Desktop or VS Code first.');
  if (!st.behind) return { updated: 0 };
  if (!st.ahead) await git(root, ['merge', '--ff-only', '--quiet', st.target]);
  else {
    try { await git(root, [...await asUser(root, identity), 'merge', '--no-edit', '--quiet', st.target]); } catch (err) {
      const clash = ((await tryGit(root, ['diff', '--name-only', '--diff-filter=U'])) || '').split('\n').filter(Boolean);
      if (await tryGit(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) await git(root, ['merge', '--abort']);
      if (!clash.length) throw err;
      throw new Error(`The same lines changed here and on GitHub, so nothing was merged. Merge these in GitHub Desktop or VS Code:\n${clash.join('\n')}`);
    }
  }
  return { updated: st.behind };
}

// Commit only the chosen files, then push. Without files it only pushes commits that are waiting.
export async function commitPush(root, files, message, { identity = githubIdentity } = {}) {
  let st = await repoState(root);
  if (!st.branch) throw new Error('No branch is checked out. Pick a branch first.');
  if (!st.url) throw new Error('This folder has no address on GitHub.');
  if (st.files.some((f) => f.kind === 'conflict')) throw new Error('There is an unfinished merge in this folder. Finish it in GitHub Desktop or VS Code first.');
  const known = new Set(st.files.map((f) => f.path));
  const list = (files || []).filter((f) => known.has(f));
  if ((files || []).length !== list.length) throw new Error('The changed files are not the same any more. Look at the list again.');
  const msg = String(message || '').trim();
  if (list.length) {
    if (!msg) throw new Error('Write what you changed.');
    await pull(root, { identity }).catch(() => {}); // newest first, so no merge commit is needed; if it can't, the merge below reports why
    const spec = list.map((f) => `:(literal)${f}`);
    await git(root, ['add', '-A', '--', ...spec]);
    await git(root, [...await asUser(root, identity), 'commit', '--quiet', '-m', msg, '--', ...spec]);
  }
  try {
    await pull(root, { identity });
    st = await repoState(root);
    if (!st.ahead && st.onGitHub) return { pushed: 0, branch: st.branch };
    const to = st.target ? st.target.slice(st.remote.length + 1) : st.branch;
    await git(root, ['push', '--quiet', '-u', st.remote, `HEAD:refs/heads/${to}`]);
    return { pushed: st.ahead || 1, branch: to };
  } catch (err) {
    if (list.length) err.message = `Saved as a commit on this computer, but not sent to GitHub.\n${err.message}`;
    throw err;
  }
}

export async function listBranches(root) {
  const out = await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
  const names = out.split('\n').map((r) => r.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\/[^/]+\//, '')).filter((n) => n && n !== 'HEAD');
  return [...new Set(names)];
}
export async function switchBranch(root, branch) {
  if (!(await listBranches(root)).includes(branch)) throw new Error(`No branch called ${branch}`);
  await git(root, ['switch', '--quiet', branch]);
}

async function githubToken() {
  const cred = await git(undefined, ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n' }).catch(() => '');
  return (cred.match(/^password=(.+)$/m) || [])[1] || null;
}
const api = (url, token, fetchImpl) => fetchImpl(`https://api.github.com${url}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'balta-trace' }, signal: AbortSignal.timeout(20000) });

// Who a commit is from when git has no name set up: the signed-in GitHub account with its private noreply address.
export async function githubIdentity({ fetchImpl = fetch, token } = {}) {
  const t = token || await githubToken();
  if (!t) return null;
  try {
    const u = await (await api('/user', t, fetchImpl)).json();
    return u.login && u.id ? { name: u.name || u.login, email: `${u.id}+${u.login}@users.noreply.github.com` } : null;
  } catch { return null; }
}
// Options for one git command; the computer's git settings are not changed.
async function asUser(root, identity) {
  if (await tryGit(root, ['config', 'user.name']) && await tryGit(root, ['config', 'user.email'])) return [];
  const id = await identity();
  return id ? ['-c', `user.name=${id.name}`, '-c', `user.email=${id.email}`] : [];
}

// The user's own, team and organization repos, newest push first. The sign-in comes from git's credential helper
// and is only ever sent to api.github.com.
export async function listRepos({ fetchImpl = fetch } = {}) {
  const token = await githubToken();
  if (!token) return { signedIn: false, repos: [] };
  const repos = [];
  for (let page = 1; page <= 5; page++) {
    let r;
    try {
      r = await api(`/user/repos?per_page=100&sort=pushed&page=${page}`, token, fetchImpl);
    } catch { throw new Error('No connection to GitHub. On the robot Wi-Fi there is usually no internet.'); }
    if (r.status === 401) return { signedIn: false, repos: [] };
    if (!r.ok) throw new Error(`GitHub answered with an error (${r.status})`);
    const list = await r.json();
    for (const x of list) repos.push({ name: x.full_name, url: x.clone_url, private: x.private, pushed: x.pushed_at, language: x.language, canPush: !!(x.permissions && x.permissions.push) });
    if (list.length < 100) break;
  }
  return { signedIn: true, repos };
}
