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
    // Kept in memory for this visit.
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
