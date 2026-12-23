/** localStorage that may be missing, full or forbidden (private windows, sandboxed frames). */
const KEY = 'grand-loop/';
const memory = new Map<string, string>();

export function read(key: string): string | null {
  try {
    return localStorage.getItem(KEY + key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function write(key: string, value: string | null): void {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  try {
    if (value === null) localStorage.removeItem(KEY + key);
    else localStorage.setItem(KEY + key, value);
  } catch {
    // Kept in memory for this visit, and in the history entry, which outlives a reload.
    carry();
  }
}

/** All keys there are, without the prefix. */
export function keys(): string[] {
  const all = new Set(memory.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith(KEY)) all.add(k.slice(KEY.length));
    }
  } catch {
    // Only what this visit wrote.
  }
  return [...all];
}

/** Everything written in this visit, for a host that swaps in a new version of the page. */
export const kept = (): Record<string, string> => Object.fromEntries(memory);

function carry(): void {
  try {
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
  // `boot` says that this page is running; to the next one it would look like a crash.
  if (data && typeof data === 'object') for (const [k, v] of Object.entries(data)) if (typeof v === 'string' && k !== 'boot') memory.set(k, v);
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
