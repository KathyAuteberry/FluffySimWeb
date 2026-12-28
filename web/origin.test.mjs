// Which commit a build records, and when a public one may link to it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { published, state } from './origin.mjs';
import { unavailable } from './ship.mjs';

const box = mkdtempSync(join(tmpdir(), 'origin-')), here = join(box, 'here'), there = join(box, 'there');
after(() => rmSync(box, { recursive: true, force: true }));
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
const commit = (text) => { writeFileSync(join(here, 'a'), text); git(here, 'add', 'a'); git(here, 'commit', '-m', text); return state(here).commit; };
execFileSync('git', ['init', '-q', '--bare', there]);
execFileSync('git', ['init', '-q', here]);

test('a checkout with changes of its own says so', () => {
  commit('one');
  assert.equal(state(here).dirty, false);
  writeFileSync(join(here, 'new'), 'x');
  assert.equal(state(here).dirty, true);
  rmSync(join(here, 'new'));
});

test('a commit counts as published once the other repository holds it', () => {
  const first = state(here).commit;
  git(here, 'push', '-q', there, 'HEAD:refs/heads/master');
  const second = commit('two');
  assert.equal(published(here, there, first), true);
  assert.equal(published(here, there, second), false);
  assert.equal(published(here, join(box, 'nowhere'), first), false);
});

test('a public build names what is in the way', () => {
  const ok = { name: 'FluffySim', dir: here, url: there, record: { commit: state(here).commit, dirty: false } };
  assert.match(unavailable([{ ...ok, record: null }]), /no record/);
  assert.match(unavailable([{ ...ok, record: { ...ok.record, dirty: true } }]), /uncommitted/);
  assert.match(unavailable([ok]), /is not on/);
  git(here, 'push', '-q', there, 'HEAD:refs/heads/master');
  assert.equal(unavailable([ok]), '');
});
