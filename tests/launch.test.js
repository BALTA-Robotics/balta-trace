import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import launch from '../src/core/launch.cjs';
import { NT4Client } from '../src/core/nt4.js';

const { parseLaunchArgs, cleanLaunchRequest, robotProjectIn, projectsFor } = launch;
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bt-launch-')));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const project = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'build.gradle'), ''); return d; };

describe('starting from another app', () => {
  it('reads the folder and the address', () => {
    expect(parseLaunchArgs(['app', '--no-sandbox'], tmp)).toBeNull();
    expect(parseLaunchArgs(['app', `--robot-dir=${path.join(tmp, 'my robot')}`, '--address=localhost'], '/')).toEqual({ robotDir: path.join(tmp, 'my robot'), address: 'localhost' });
    expect(parseLaunchArgs(['app', '--robot-dir=code', '--address=10.102.13.2:5899'], tmp)).toEqual({ robotDir: path.join(tmp, 'code'), address: '10.102.13.2:5899' });
  });
  it('reads a project name', () => {
    expect(parseLaunchArgs(['app', '--project=Robot 2026', '--address=localhost'], tmp)).toEqual({ project: 'Robot 2026', address: 'localhost' });
    expect(parseLaunchArgs(['app', '--project='], tmp)).toBeNull();
    expect(cleanLaunchRequest({ project: 'Robot 2026' })).toEqual({ project: 'Robot 2026' });
  });
  it('drops an address that is not a host', () => {
    for (const a of ['', 'http://x', 'a/b', 'a b', 'x:99999999', '-x']) expect(parseLaunchArgs([`--address=${a}`], tmp)).toBeNull();
    expect(cleanLaunchRequest({ address: 'x/../y', robotDir: 'relative' })).toBeNull();
    expect(cleanLaunchRequest({ address: 'localhost', robotDir: tmp, x: 1 })).toEqual({ address: 'localhost', robotDir: tmp });
    expect(cleanLaunchRequest(undefined)).toBeNull();
  });
  it('finds the robot project in the folder, one level down when it is the only one', () => {
    const inner = project('repo', 'Robot');
    expect(robotProjectIn(inner)).toEqual({ dir: inner });
    expect(robotProjectIn(path.join(tmp, 'repo'))).toEqual({ dir: inner });
    project('two', 'A'); project('two', 'B'); fs.mkdirSync(path.join(tmp, 'none'));
    expect(robotProjectIn(path.join(tmp, 'two')).error).toMatch(/more than one/);
    expect(robotProjectIn(path.join(tmp, 'none')).error).toMatch(/No robot project/);
    expect(robotProjectIn(path.join(tmp, 'gone')).error).toMatch(/not found/);
  });
  it('finds the projects that use a folder, however the path is written', () => {
    const dir = project('code');
    const all = [{ name: 'A', data: { robotDir: `${dir}${path.sep}` } }, { name: 'B', data: { robotDir: tmp } }, { name: 'C', data: { robotDir: null } }, { name: 'D', data: { robotDir: path.join(tmp, 'x', '..', 'code') } }];
    expect(projectsFor(dir, all)).toEqual(['A', 'D']);
  });
});

describe('NT4Client.hasTopic', () => {
  it('is true only while somebody publishes the topic', () => {
    let ws;
    class WS { constructor() { ws = this; } send() {} close() {} }
    const c = new NT4Client('ws://x', { WebSocketImpl: WS, decodeMulti: () => [], encode: (x) => x });
    c.connect(); ws.onopen();
    expect(c.hasTopic('/BaltaTrace/Sim')).toBe(false);
    ws.onmessage({ data: JSON.stringify([{ method: 'announce', params: { id: 7, name: '/BaltaTrace/Sim', type: 'string' } }]) });
    expect(c.hasTopic('/BaltaTrace/Sim')).toBe(true);
    ws.onmessage({ data: JSON.stringify([{ method: 'unannounce', params: { id: 7, name: '/BaltaTrace/Sim' } }]) });
    expect(c.hasTopic('/BaltaTrace/Sim')).toBe(false);
  });
});
