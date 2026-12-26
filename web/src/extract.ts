import { OWN_FILES_ONLY } from './assets';

// Assets extracted in the browser live in Cache Storage; a service worker serves them as /assets/….
// Whether the service worker now serves the page's asset requests.
export async function registerAssetWorker(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}asset-sw.js${OWN_FILES_ONLY ? '?own' : ''}`);
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) => { navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }); setTimeout(resolve, 2000); });
    return !!navigator.serviceWorker.controller;
  } catch (e) { console.warn('asset service worker unavailable', e); return false; }
}
