import * as THREE from 'three';
import { ASSET_CACHE } from './extract-types';

// Assets extracted in this browser sit in Cache Storage. The service worker serves them as
// /assets/…; where a browser won't run one, the page reads the cache itself: fetch and three.js
// image loads are redirected, and assetUrl() turns plain URLs (icons, music) into object URLs.
// A built copy never asks the server for game files: it has none.
export const OWN_FILES_ONLY = import.meta.env.PROD;

let fallback: Cache | null = null;
const objectUrls = new Map<string, string>();
const pending = new Set<string>();

const NOTHING = 'data:,';

const isAsset = (url: string) => new URL(url, location.href).pathname.startsWith(`${import.meta.env.BASE_URL}assets/`);
const key = (url: string) => new URL(url, location.href).pathname;

export async function initAssets(controlled: boolean): Promise<void> {
  if (controlled || fallback || !('caches' in self)) return;
  const cache = await caches.open(ASSET_CACHE);
  if (!OWN_FILES_ONLY && !(await cache.keys()).length) return;
  fallback = cache;
  const fetchNetwork = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (isAsset(url)) { const hit = await cache.match(key(url)); if (hit) return hit; if (OWN_FILES_ONLY) return new Response(null, { status: 404 }); }
    return fetchNetwork(input, init);
  };
  const load = THREE.ImageLoader.prototype.load;
  THREE.ImageLoader.prototype.load = function (url, onLoad, onProgress, onError) {
    if (!isAsset(url)) return load.call(this, url, onLoad, onProgress, onError);
    void objectUrl(url).then((u) => load.call(this, u ?? (OWN_FILES_ONLY ? NOTHING : url), onLoad, onProgress, onError));
    return document.createElementNS('http://www.w3.org/1999/xhtml', 'img') as HTMLImageElement;
  };
}

// A URL that works whether or not the asset is only in the cache. Until an object URL is ready it
// returns the plain URL and starts making one, so callers that redraw pick it up next time.
export function assetUrl(url: string): string {
  if (!fallback) return url;
  const ready = objectUrls.get(key(url));
  if (ready) return ready;
  void objectUrl(url);
  return OWN_FILES_ONLY ? NOTHING : url;
}

export async function objectUrl(url: string): Promise<string | null> {
  if (!fallback) return url;
  const k = key(url);
  if (objectUrls.has(k)) return objectUrls.get(k)!;
  if (pending.has(k)) { await new Promise((r) => setTimeout(r, 50)); return objectUrl(url); }
  pending.add(k);
  const hit = await fallback.match(k);
  pending.delete(k);
  if (!hit) return null;
  const u = URL.createObjectURL(await hit.blob());
  objectUrls.set(k, u);
  return u;
}
