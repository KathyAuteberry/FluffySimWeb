// The page's first script. A built copy ships no game files, so it starts the simulator only once
// this browser holds a complete extraction from the visitor's own install, and asks for one until then.
import { initAssets, OWN_FILES_ONLY } from './assets';
import { extractButton, extractionState, registerAssetWorker, type ExtractionState } from './extract';

const $ = (id: string) => document.getElementById(id)!;

const WHY: Record<Exclude<ExtractionState, "ready">, string> = {
  none: "No game files have been read in this browser yet.",
  unfinished: "The last extraction in this browser didn't finish. Please run it again.",
  old: "The files in this browser were made by an older version of this page. Please extract them again.",
  insecure: "This address uses plain http, where browsers don't let a page keep files. Open the page over https, or as http://localhost on the computer that runs it.",
  unsupported: "This browser can't open a folder. Use a current Chrome, Edge, Firefox or Safari on a computer.",
};

async function start(): Promise<void> {
  if (OWN_FILES_ONLY) {
    const state = await extractionState();
    if (state !== "ready") { ask(state); return; }
    await initAssets(await registerAssetWorker());
  }
  await import('./main');
}

function ask(state: Exclude<ExtractionState, "ready">): void {
  document.body.classList.add("needs-files");
  $("need-files").hidden = false;
  $("need-why").textContent = WHY[state];
  const button = $("need-extract") as HTMLButtonElement;
  button.disabled = state === "insecure" || state === "unsupported";
  extractButton(button, $("need-status"), () => { location.reload(); });
}

void start();
