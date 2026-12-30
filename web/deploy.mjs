// Builds the page, checks it and uploads it to Cloudflare, for everyone (docs/DEPLOY.md). `npm run build` refuses
// while a visitor couldn't get the source it was made from (ship.mjs).
import { spawnSync } from 'node:child_process';

const URL = 'https://play.fluffysim.net/', WRANGLER = 'wrangler@4.177.0';

function run(command, ...rest) {
  if (spawnSync(command, rest, { cwd: import.meta.dirname, stdio: 'inherit' }).status === 0) return;
  console.error(`\nStopped: ${command} ${rest.join(' ')} failed.`);
  process.exit(1);
}

run('npm', 'run', 'build');
run('node', '--test', 'ship.test.mjs');
run('npx', '--yes', WRANGLER, 'deploy');
console.log(`\nUploaded to ${URL} The very first time, the address can take some minutes to answer.`);
