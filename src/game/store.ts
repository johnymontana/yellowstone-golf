/** localStorage that may be missing, full or forbidden (private windows, sandboxed frames). */
const KEY = 'grand-loop/';
const memory = new Map<string, string>();
/** Keys that are in memory only. For all others the device is right: another tab may have changed them. */
const stray = new Set<string>();

export function read(key: string): string | null {
  if (stray.has(key)) return memory.get(key) ?? null;
  try {
    return localStorage.getItem(KEY + key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function write(key: string, value: string | null): void {
  stray.delete(key);
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  try {
    if (value === null) localStorage.removeItem(KEY + key);
    else localStorage.setItem(KEY + key, value);
  } catch {
    // Kept in memory for this visit, and in the history entry, which outlives a reload.
    if (value !== null) stray.add(key);
    carry();
  }
}

/** All keys there are, without the prefix. */
export function keys(): string[] {
  const all = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith(KEY)) all.add(k.slice(KEY.length));
    }
    for (const k of stray) all.add(k);
  } catch {
    // Only what this visit wrote.
    for (const k of memory.keys()) all.add(k);
  }
  return [...all];
}

/**
 * Everything written in this visit, for a host that swaps in a new version of the page. Not `boot`: it says that this
 * page is running, and the next one would read it as a crash.
 */
export const kept = (): Record<string, string> =>
  Object.fromEntries([...memory].filter(([k]) => k !== 'boot'));

let carrying = false;
function carry(): void {
  try {
    // A step back leads to an entry with an older copy.
    if (!carrying) globalThis.addEventListener?.('popstate', carry);
    carrying = true;
    history.replaceState({ ...(history.state as object | null), kept: kept() }, '');
  } catch {
    // Too much, too often or not allowed.
  }
}
/** What a visit without storage had written before the page was loaded again. */
export function carried(): unknown {
  try {
    return (history.state as { kept?: unknown } | null)?.kept;
  } catch {
    return undefined;
  }
}

export function restore(data: unknown): void {
  if (!data || typeof data !== 'object') return;
  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== 'string' || k === 'boot') continue;
    memory.set(k, v);
    if (read(k) === null) stray.add(k);
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const s = read(key);
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
