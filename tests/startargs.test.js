import { describe, it, expect } from 'vitest';
import { parseStartArgs, settingsToSave } from '../src/core/startargs.js';

describe('start options', () => {
  it('reads the project and the address', () =>
    expect(parseStartArgs(['/app', '--no-sandbox', '--project=Robot 2026', '--address=localhost'])).toEqual({ project: 'Robot 2026', address: 'localhost' }));
  it('is empty without options', () => expect(parseStartArgs(['/app', '.'])).toEqual({ project: null, address: null }));
  it('ignores an address that is not a host', () => {
    expect(parseStartArgs(['--address=http://x/y']).address).toBe(null);
    expect(parseStartArgs(['--address=']).address).toBe(null);
    expect(parseStartArgs(['--address=localhost:5899']).address).toBe('localhost:5899');
  });
});

describe('saving settings while started with an address', () => {
  it('keeps the saved address, so the next start finds the real robot again', () =>
    expect(settingsToSave({ team: 1, address: 'localhost' }, { address: 'localhost', saved: '' })).toEqual({ team: 1, address: '' }));
  it('saves an address the user typed', () =>
    expect(settingsToSave({ address: '10.2.13.2' }, { address: 'localhost', saved: '' })).toEqual({ address: '10.2.13.2' }));
  it('changes nothing without a start address', () =>
    expect(settingsToSave({ address: 'localhost' }, { address: null, saved: '' })).toEqual({ address: 'localhost' }));
});
