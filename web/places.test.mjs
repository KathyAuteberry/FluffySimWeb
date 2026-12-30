import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLACES, systemOf } from './src/places.ts';

test('the visitor’s own system comes first', () => {
  for (const [platform, system] of [['Win32', 'windows'], ['Windows', 'windows'], ['MacIntel', 'mac'], ['macOS', 'mac'], ['Linux x86_64', 'linux'], ['Linux', 'linux'], ['', 'windows']])
    assert.equal(systemOf(platform), system, platform);
});

test('every path is written the way its system writes it and ends at the folder to pick', () => {
  for (const [system, places] of Object.entries(PLACES)) for (const { path } of places) {
    assert.match(path, system === 'windows' ? /^C:\\[^/]+\\game$/ : /^~\/[^\\]+\/game$/);
  }
});
