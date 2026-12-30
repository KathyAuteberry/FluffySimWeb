// The page's first script. A built copy ships no game files, so it starts the simulator only once
// this browser holds what every fight shares, made from the visitor's own install, and asks for it until then.
import { initAssets, OWN_FILES_ONLY } from './assets';
import { registerAssetWorker } from './extract';
import { language, languageMenu, live, onLanguage, t, translatePage } from './i18n';
import { Library, type Trouble } from './library';
import { Getter, fightMenus, openLibrary } from './library-ui';
import { namedNotOffered, onMenu } from './offer';
import { fightNamed } from './links';
import { loadNames } from './names';
import { params } from './resume';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const TROUBLE: Record<Trouble, string> = {
  insecure: 'This address uses plain http, where browsers don’t let a page keep files. Open the page over https, or as http://localhost on the computer that runs it.',
  unsupported: 'This browser can’t open a folder. Use a current Chrome, Edge, Firefox or Safari on a computer.',
  nolist: 'The list of files this page needs didn’t load. Reload the page; if that doesn’t help, the site is broken.',
};

async function start(): Promise<void> {
  translatePage(document.body);
  for (const id of ['language', 'need-language']) languageMenu($<HTMLSelectElement>(id));
  let spoken = language();
  onLanguage(() => { if (language() !== spoken) { spoken = language(); void loadNames(); } });
  if (OWN_FILES_ONLY) {
    const lib = await Library.open();
    if (typeof lib === 'string') { show(() => t(TROUBLE[lib])); return; }
    if (lib.look([]).make.length) await first(lib);
    await initAssets(await registerAssetWorker());
  }
  await loadNames();
  await import('./main');
}

function show(why: () => string): void {
  document.body.classList.add('needs-files');
  $('need-files').hidden = false;
  live(() => { $('need-why').textContent = why(); });
}

// Until the chosen fight, and with it what all fights share, is here.
function first(lib: Library): Promise<void> {
  const meant = fightNamed(params, lib.needs.scenarios.filter((s) => onMenu(s, true, null)));
  if (meant) params.set('scenario', meant);
  const named = params.get('scenario'), missing = !!named && !lib.needs.scenarios.some((s) => s.id === named && onMenu(s, true, null));
  const why = !lib.kept.size ? 'No game files have been read in this browser yet.'
    : ![...lib.kept.values()].some((k) => k.code !== lib.needs.code) ? 'The last extraction in this browser didn’t finish. It goes on where it stopped.'
    : 'This page has been updated, and some of the files in this browser have to be made again. The rest stay.';
  show(() => t(why) + (missing ? ` ${namedNotOffered(named!)}` : ''));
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
    const menus = fightMenus(lib, duty, fight, params.get('scenario'), () => getter.show());
    onLanguage(() => { if ($('need-files').hidden) return; menus(); if (!lib.running) getter.retell(); });
    $('need-get').replaceWith(getter.box);
    $('need-more').addEventListener('click', () => void openLibrary(lib).then(() => { if (lib.look([]).make.length) getter.show(); else done(); }));
    getter.show();
  });
}

void start();
