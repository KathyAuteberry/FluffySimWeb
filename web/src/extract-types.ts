// Shared by the page and its extraction worker. The service worker (public/asset-sw.js) names the
// same cache.
export const ASSET_CACHE = 'fluffysim-assets';

// A game file: the player's own File, or (development only) a URL served with range requests.
export interface GameFile { path: string; file?: File; url?: string; size?: number }
export interface ExtractRequest { files: GameFile[]; filter: string }
export type ExtractMessage =
  | { kind: 'log'; line: string }
  | { kind: 'progress'; stored: number }
  | { kind: 'done'; error: string; stored: number };

// Where an extraction records which extractor build wrote it (served like any extracted asset).
export const EXTRACT_STAMP = 'assets/extract-build.txt';

// The extractor's build: the fingerprint .NET gives its assembly, which changes with its code.
export async function extractorBuild(origin: string): Promise<string | null> {
  try {
    const js = await (await fetch(`${origin}extract/_framework/dotnet.js`, { cache: 'no-cache' })).text();
    return /FluffySim\.Web\.Extract\.([a-z0-9]+)\.wasm/.exec(js)?.[1] ?? null;
  } catch { return null; }
}
