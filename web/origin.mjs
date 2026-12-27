// Which commit of a checkout went into a build, and whether others can get it.
//   node web/origin.mjs <checkout> [out.json]
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Git is only ever asked: it writes nothing into the checkout.
const run = (command, args, options) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
const git = (dir, args, options) => run('git', ['--no-optional-locks', '-C', dir, ...args], options);
// A jj workspace has no .git of its own, and git would answer for whatever repository is around it.
const isGit = (dir) => existsSync(join(dir, '.git'));

export function state(dir) {
  if (isGit(dir)) return { commit: git(dir, ['rev-parse', 'HEAD']), dirty: git(dir, ['status', '--porcelain']) !== '' };
  const [empty, commit, ...parents] = run('jj', ['--no-pager', '-R', dir, 'log', '--no-graph', '-r', '@', '-T',
    'separate(" ", if(empty, "yes", "no"), parents.map(|c| c.commit_id()))']).split(' ');
  return { commit, dirty: empty !== 'yes' || parents.length > 0 };
}

// True when a branch or tag of the repository at `url`, asked without any login, holds the commit.
export function published(dir, url, commit) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  let tips;
  try { tips = run('git', ['ls-remote', url], { env }); } catch { return false; }
  const at = isGit(dir) ? ['-C', dir] : ['--git-dir', run('jj', ['--no-pager', '--ignore-working-copy', '-R', dir, 'git', 'root'])];
  return tips.split('\n').filter(Boolean).some((line) => {
    try { run('git', [...at, 'merge-base', '--is-ancestor', commit, line.split('\t')[0]]); return true; } catch { return false; }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [dir, out] = process.argv.slice(2);
  const record = JSON.stringify({ ...state(dir), dir: resolve(dir) }) + '\n';
  if (out) writeFileSync(out, record); else process.stdout.write(record);
}
