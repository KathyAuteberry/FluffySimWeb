// The page's first script. A built copy ships no game files, so it starts the simulator only once
// this browser holds what every fight shares, made from the visitor's own install, and asks for it until then.
import { initAssets, OWN_FILES_ONLY } from './assets';
import { registerAssetWorker } from './extract';
import { Library, type Trouble } from './library';
import { Getter, fightMenus, openLibrary } from './library-ui';
import { namedNotOffered, onMenu } from './offer';
import { params } from './resume';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const TROUBLE: Record<Trouble, string> = {
  insecure: 'This address uses plain http, where browsers don’t let a page keep files. Open the page over https, or as http://localhost on the computer that runs it.',
  unsupported: 'This browser can’t open a folder. Use a current Chrome, Edge, Firefox or Safari on a computer.',
  nolist: 'The list of files this page needs didn’t load. Reload the page; if that doesn’t help, the site is broken.',
};

async function start(): Promise<void> {
  if (OWN_FILES_ONLY) {
    const lib = await Library.open();
    if (typeof lib === 'string') { show(TROUBLE[lib]); return; }
    if (lib.look([]).make.length) await first(lib);
    await initAssets(await registerAssetWorker());
  }
  await import('./main');
}

function show(why: string): void {
  document.body.classList.add('needs-files');
  $('need-files').hidden = false;
  $('need-why').textContent = why;
}

// Until the chosen fight, and with it what all fights share, is here.
function first(lib: Library): Promise<void> {
  show(!lib.kept.size ? 'No game files have been read in this browser yet.'
    : ![...lib.kept.values()].some((k) => k.code !== lib.needs.code) ? 'The last extraction in this browser didn’t finish. It goes on where it stopped.'
    : 'This page has been updated, and some of the files in this browser have to be made again. The rest stay.');
  const named = params.get('scenario');
  if (named && !lib.needs.scenarios.some((s) => s.id === named && onMenu(s, true, null))) $('need-why').textContent += ` ${namedNotOffered(named)}`;
  $('need-intro').hidden = lib.kept.size > 0;
  $('need-pick').hidden = false;
  return new Promise((resolve) => {
    const duty = $<HTMLSelectElement>('need-duty'), fight = $<HTMLSelectElement>('need-fight');
    const done = (): void => {
      document.body.classList.remove('needs-files');
      $('need-files').hidden = true;
      resolve();
    };
    const getter = new Getter(lib, 'Extract and start', () => ({ ids: [fight.value], patched: false }), () => {
      params.set('scenario', fight.value);
      params.set('autostart', '');
      done();
    });
    fightMenus(lib, duty, fight, params.get('scenario'), () => getter.show());
    $('need-get').replaceWith(getter.box);
    $('need-more').addEventListener('click', () => void openLibrary(lib).then(() => { if (lib.look([]).make.length) getter.show(); else done(); }));
    getter.show();
  });
}

void start();
