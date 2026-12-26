// The address's parameters, and over them what the page asked of itself before it reloaded: to start the fight
// whose files it has just replaced.
const KEY = 'fsw.resume';
const own = new URLSearchParams(location.search);
try {
  for (const [k, v] of Object.entries(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, string>)) own.set(k, v);
  sessionStorage.removeItem(KEY);
} catch { /* no storage */ }

export const params = own;
export function resumeWith(values: Record<string, string>): void {
  sessionStorage.setItem(KEY, JSON.stringify(values));
  location.reload();
}
