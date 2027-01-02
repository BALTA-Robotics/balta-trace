import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { githubIdentity, parseRepoUrl, cleanUrl, parseStatus, explain, gitEnv, repoState, findRobotDirs, cloneRepo, pull, commitPush, listBranches, switchBranch } from '../src/git/repo.mjs';

let tmp, remote, a, b;
const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const who = (d) => { g(d, 'config', 'user.name', 'T'); g(d, 'config', 'user.email', 't@example.com'); g(d, 'config', 'core.autocrlf', 'false'); };
const P = 'Robot/src/main/deploy/pathplanner/paths/a b.path';

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-git-'));
  fs.writeFileSync(path.join(tmp, 'gitconfig'), '[user]\n\tuseConfigOnly = true\n');
  process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig'); process.env.GIT_CONFIG_NOSYSTEM = '1';
  remote = path.join(tmp, 'remote.git'); a = path.join(tmp, 'a'); b = path.join(tmp, 'x', 'b');
  g(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  g(tmp, 'clone', '-q', remote, a); who(a);
  g(a, 'switch', '-qc', 'main');
  put(a, 'Robot/build.gradle', 'x'); put(a, 'Robot/Robot.java', '1\n2\n3\n4\n5\n6\n7\n'); put(a, 'notes.txt', 'n');
  g(a, 'add', '-A'); g(a, 'commit', '-qm', 'first'); g(a, 'push', '-q', '-u', 'origin', 'main');
  await cloneRepo(remote, b); who(b);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const pushFromA = (f, text) => { g(a, 'pull', '-q'); put(a, f, text); g(a, 'add', '-A'); g(a, 'commit', '-qm', `a: ${f}`); g(a, 'push', '-q'); };

describe('repo addresses', () => {
  it('accepts owner/repo, https and ssh, and refuses the rest', () => {
    expect(parseRepoUrl('FiNelSa/OffSeasonCode').url).toBe('https://github.com/FiNelSa/OffSeasonCode.git');
    expect(parseRepoUrl('https://github.com/a/b/tree/main/src').url).toBe('https://github.com/a/b.git');
    expect(parseRepoUrl('https://tok@github.com/a/b.git/').url).toBe('https://github.com/a/b.git');
    expect(parseRepoUrl('git@github.com:a/b.git')).toMatchObject({ url: 'git@github.com:a/b.git', repo: 'b' });
    for (const bad of ['', 'x', '--upload-pack=x/y', 'ext::sh -c x', 'file:///etc', 'https://github.com/a', '../x', 'a/..', 'http://github.com/a/b']) expect(parseRepoUrl(bad)).toBeNull();
  });
  it('never shows a token', () => {
    expect(cleanUrl('https://u:secret@github.com/a/b.git')).toBe('https://github.com/a/b.git');
    expect(explain("fatal: unable to do 'https://u:secret@github.com/a/b'")).not.toContain('secret');
  });
});

it('reads git status', () => {
  expect(parseStatus(' M a b.txt\0?? n\0 D d\0UU c\0')).toEqual([{ path: 'a b.txt', kind: 'changed' }, { path: 'n', kind: 'new' }, { path: 'd', kind: 'deleted' }, { path: 'c', kind: 'conflict' }]);
});
it('keeps AppImage libraries away from git', () => {
  expect(gitEnv({ APPDIR: '/tmp/.mount_x', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib:/opt/l' }).LD_LIBRARY_PATH).toBe('/opt/l');
  expect(gitEnv({ APPDIR: '/tmp/.mount_x', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib:' })).not.toHaveProperty('LD_LIBRARY_PATH');
});

describe('download', () => {
  it('clones, finds the robot project and reuses the copy the second time', async () => {
    expect(findRobotDirs(b)).toEqual(['Robot']);
    expect(await repoState(path.join(b, 'Robot'))).toMatchObject({ sub: 'Robot', branch: 'main', ahead: 0, behind: 0, files: [], onGitHub: true });
    put(b, 'notes.txt', 'mine');
    expect(await cloneRepo(remote, b)).toEqual({ existed: true });
    expect(read(b, 'notes.txt')).toBe('mine');
  });
  it('never writes over another folder', async () => {
    put(tmp, 'full/file', 'x');
    await expect(cloneRepo(remote, path.join(tmp, 'full'))).rejects.toThrow(/already something else/);
  });
  it('says when a folder is not a repo', async () => { expect(await repoState(tmp)).toBeNull(); expect(await repoState(path.join(tmp, 'nope'))).toBeNull(); });
});

describe('update', () => {
  it('gets new commits and keeps other local edits', async () => {
    pushFromA('Robot/Robot.java', 'new\n'); put(b, 'notes.txt', 'mine');
    expect(await pull(b)).toEqual({ updated: 1 });
    expect(read(b, 'Robot/Robot.java')).toBe('new\n'); expect(read(b, 'notes.txt')).toBe('mine');
    expect(await pull(b)).toEqual({ updated: 0 });
  });
  it('stops when the same file was edited here', async () => {
    pushFromA('notes.txt', 'theirs'); put(b, 'notes.txt', 'mine');
    await expect(pull(b)).rejects.toThrow(/notes\.txt/);
    expect(read(b, 'notes.txt')).toBe('mine');
  });
  it('undoes a merge that conflicts and keeps local edits', async () => {
    put(b, 'notes.txt', 'mine'); g(b, 'commit', '-qam', 'mine'); put(b, 'Robot/Robot.java', 'edit');
    const head = g(b, 'rev-parse', 'HEAD');
    pushFromA('notes.txt', 'theirs');
    await expect(pull(b)).rejects.toThrow(/same lines[\s\S]*notes\.txt/);
    expect(g(b, 'rev-parse', 'HEAD')).toBe(head);
    expect(read(b, 'notes.txt')).toBe('mine'); expect(read(b, 'Robot/Robot.java')).toBe('edit');
  });
});

describe('send', () => {
  it('sends only the chosen files', async () => {
    put(b, P, '{}'); put(b, 'notes.txt', 'mine'); put(b, 'Robot/Robot.java', 'staged'); g(b, 'add', 'Robot/Robot.java');
    expect(await commitPush(b, [P], 'path')).toEqual({ pushed: 1, branch: 'main' });
    expect(g(remote, 'show', '--name-only', '--format=%s', 'main').split('\n').filter(Boolean)).toEqual(['path', P]);
    expect((await repoState(b)).files.map((f) => f.path).sort()).toEqual(['Robot/Robot.java', 'notes.txt']);
  });
  it('sends deleted files', async () => {
    fs.rmSync(path.join(b, 'notes.txt'));
    await commitPush(b, ['notes.txt'], 'rm');
    expect(g(remote, 'ls-tree', '-r', '--name-only', 'main')).not.toContain('notes.txt');
  });
  it('takes newer work from GitHub first, also in the same file', async () => {
    pushFromA('Robot/Robot.java', 'top\n2\n3\n4\n5\n6\n7\n');
    put(b, 'Robot/Robot.java', '1\n2\n3\n4\n5\n6\nend\n');
    await commitPush(b, ['Robot/Robot.java'], 'end');
    expect(g(remote, 'show', 'main:Robot/Robot.java')).toBe('top\n2\n3\n4\n5\n6\nend');
  });
  it('keeps the commit here when it conflicts, and GitHub is untouched', async () => {
    pushFromA('notes.txt', 'theirs'); put(b, 'notes.txt', 'mine');
    await expect(commitPush(b, ['notes.txt'], 'm')).rejects.toThrow(/not sent/);
    expect(read(b, 'notes.txt')).toBe('mine'); expect(g(remote, 'show', 'main:notes.txt')).toBe('theirs');
  });
  it('puts a new local branch on GitHub', async () => {
    g(b, 'switch', '-qc', 'fix/x'); put(b, P, '{}');
    expect((await repoState(b)).onGitHub).toBe(false);
    expect((await commitPush(b, [P], 'p')).branch).toBe('fix/x');
    expect((await repoState(b))).toMatchObject({ onGitHub: true, ahead: 0 });
  });
  it('uses the GitHub account when git has no name, without changing settings', async () => {
    g(b, 'config', '--unset', 'user.name'); g(b, 'config', '--unset', 'user.email'); put(b, P, '{}');
    await expect(commitPush(b, [P], 'p', { identity: async () => null })).rejects.toThrow(/know your name/);
    await commitPush(b, [P], 'p', { identity: async () => ({ name: 'Ada', email: '1+ada@users.noreply.github.com' }) });
    expect(g(remote, 'log', '-1', '--format=%an <%ae>', 'main')).toBe('Ada <1+ada@users.noreply.github.com>');
    expect(() => g(b, 'config', 'user.name')).toThrow();
    const fetchImpl = async () => ({ json: async () => ({ login: 'ada', id: 1, name: null }) });
    expect(await githubIdentity({ fetchImpl, token: 't' })).toEqual({ name: 'ada', email: '1+ada@users.noreply.github.com' });
  });
  it('needs a message and an up to date list', async () => {
    put(b, 'notes.txt', 'm');
    await expect(commitPush(b, ['notes.txt'], ' ')).rejects.toThrow(/Write what/);
    await expect(commitPush(b, ['other'], 'm')).rejects.toThrow(/list again/);
  });
});

it('switches to a branch that is only on GitHub', async () => {
  g(a, 'switch', '-qc', 'team'); put(a, 'notes.txt', 'team'); g(a, 'commit', '-qam', 't'); g(a, 'push', '-q', '-u', 'origin', 'team');
  await pull(b);
  expect((await listBranches(b)).sort()).toEqual(['main', 'team']);
  await switchBranch(b, 'team');
  expect(read(b, 'notes.txt')).toBe('team');
  await expect(switchBranch(b, '--orphan')).rejects.toThrow(/No branch/);
});
