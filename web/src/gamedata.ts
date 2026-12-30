// Client-side reads of the same sheets the sim uses, for what only the HUD needs (status icons,
// descriptions). Icons come from public/assets/icons when tools/extract has produced them.
import { assetUrl } from './assets';
import { language } from './i18n';
import { statusAbout, statusName } from './names';
import { clean, plain } from './plain';

interface StatusInfo { name: string; description: string; icon: number; visible: boolean; maxStacks: number; }

const statuses = new Map<number, StatusInfo>();
let iconsAvailable = false;

export async function loadGameData(): Promise<void> {
  const text = await (await fetch(`${import.meta.env.BASE_URL}assets/sheets/Status.csv`)).text();
  const rows = parseCsv(text);
  const header = rows.find((r) => r.includes('Name') && r.includes('Icon')) ?? rows[0];
  const col = (name: string) => header.indexOf(name);
  const iName = col('Name'), iDesc = col('Description'), iIcon = col('Icon'), iStack = col('MaxStacks'), iHide = col('IsPermanent');
  for (const row of rows.slice(rows.indexOf(header) + 1)) {
    const id = Number(row[0]);
    if (!Number.isFinite(id)) continue;
    statuses.set(id, {
      name: clean(row[iName] ?? ''), description: plain(row[iDesc] ?? ''), icon: Number(row[iIcon] ?? 0),
      maxStacks: Number(row[iStack] ?? 0), visible: !!row[iName],
    });
    void iHide;
  }
  try {
    const probe = await fetch(`${import.meta.env.BASE_URL}assets/icons/manifest.json`);
    iconsAvailable = probe.ok && (probe.headers.get('content-type') ?? '').includes('json');
    if (iconsAvailable) await Promise.all([loadMarkers(), loadActions()]);
  } catch { iconsAvailable = false; }
}

let markers: Record<string, { icon: number }> = {};

export async function loadMarkers(): Promise<void> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}assets/icons/markers.json`);
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) markers = await r.json();
  } catch { /* no icons extracted */ }
}

// FluffySim's Sign is the Marker sheet row minus one.
export function markerIconUrl(sign: number): string | null {
  const icon = markers[String(sign + 1)]?.icon;
  return icon ? iconUrl(icon) : null;
}

// The hotbar's actions and their icons (tools/Extract Icons.cs).
let actions: Record<string, number> = {};
async function loadActions(): Promise<void> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}assets/icons/actions.json`);
    if (r.ok) actions = await r.json();
  } catch { /* extracted before there was a hotbar */ }
}

export function actionIconUrl(id: number): string | null { return actions[id] ? iconUrl(actions[id]) : null; }

export function statusInfo(id: number): StatusInfo | undefined {
  const info = statuses.get(id);
  if (!info || language() === 'en') return info;
  return { ...info, name: statusName(id, info.name), description: clean(statusAbout(id) ?? '') || info.description };
}

export function iconUrl(icon: number): string | null {
  if (!iconsAvailable || icon <= 0) return null;
  return assetUrl(`${import.meta.env.BASE_URL}assets/icons/${icon.toString().padStart(6, '0')}.png`);
}

// Stacking statuses use consecutive icons, one per stack count.
export function statusIconUrl(id: number, param: number): string | null {
  const info = statuses.get(id);
  if (!info) return null;
  const stack = info.maxStacks > 0 && param > 0 ? Math.min(param, info.maxStacks) - 1 : 0;
  return iconUrl(info.icon + stack);
}

// xivapi/ffxiv-datamining CSV: a header row of column names, then data rows keyed by row id.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
