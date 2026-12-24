const DEFAULT_MAX_ENTRIES = 50;
const INDEX_PREFIX = "__mc_lru__:";

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function indexKey(prefix: string): string {
  return `${INDEX_PREFIX}${prefix}`;
}

function readIndex(storage: Storage, prefix: string): string[] {
  try {
    const raw = storage.getItem(indexKey(prefix));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function writeIndex(storage: Storage, prefix: string, keys: string[]): void {
  try {
    if (keys.length === 0) storage.removeItem(indexKey(prefix));
    else storage.setItem(indexKey(prefix), JSON.stringify(keys));
  } catch {
    /* Private browsing or quota limits. */
  }
}

function collectKeysForPrefix(storage: Storage, prefix: string): string[] {
  const tracked = readIndex(storage, prefix).filter((k) => {
    try {
      return storage.getItem(k) !== null;
    } catch {
      return false;
    }
  });
  const seen = new Set(tracked);
  const untracked: string[] = [];
  const idxKey = indexKey(prefix);
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k !== idxKey && k.startsWith(prefix) && !seen.has(k)) {
        untracked.push(k);
        seen.add(k);
      }
    }
  } catch {
    /* Ignore restricted storage enumeration errors. */
  }
  return [...untracked, ...tracked];
}

export function readBoundedItem(key: string): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function prunePrefix(prefix: string, maxEntries = DEFAULT_MAX_ENTRIES): number {
  const storage = getStorage();
  if (!storage) return 0;
  const limit = Math.max(0, Math.floor(maxEntries));
  const keys = collectKeysForPrefix(storage, prefix);
  let removed = 0;
  while (keys.length > limit) {
    const oldest = keys.shift();
    if (!oldest) break;
    try {
      storage.removeItem(oldest);
      removed += 1;
    } catch {
      /* Ignore removal errors in restricted environments. */
    }
  }
  writeIndex(storage, prefix, keys);
  return removed;
}

export function writeBoundedItem(
  prefix: string,
  key: string,
  value: string,
  maxEntries = DEFAULT_MAX_ENTRIES,
): boolean {
  const storage = getStorage();
  if (!storage) return false;
  const limit = Math.max(1, Math.floor(maxEntries));

  let written = false;
  try {
    storage.setItem(key, value);
    written = true;
  } catch {
    prunePrefix(prefix, Math.max(0, Math.floor(limit / 2)));
    try {
      storage.setItem(key, value);
      written = true;
    } catch {
      return false;
    }
  }
  if (!written) return false;

  const keys = collectKeysForPrefix(storage, prefix).filter((k) => k !== key);
  keys.push(key);
  while (keys.length > limit) {
    const oldest = keys.shift();
    if (!oldest) break;
    try {
      storage.removeItem(oldest);
    } catch {
      /* Ignore removal errors in restricted environments. */
    }
  }
  writeIndex(storage, prefix, keys);
  return true;
}
