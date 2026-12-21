import type { BrowserHistory } from './browserHistory.types';

export function getBrowserHistoryEntryId(prefix: string, sequence: number) {
  return `${prefix}:${sequence}`;
}

export function findBrowserHistoryEntry(history: BrowserHistory, id: string) {
  const { entries, idPrefix } = history;
  // An untracked browser entry can become the first snapshot with an ID from another page load.
  if (entries[0]?.id === id) {
    return entries[0];
  }
  const prefix = `${idPrefix}:`;
  if (!id.startsWith(prefix)) {
    return undefined;
  }

  // Pushes append increasing sequence numbers, even after discarding forward entries.
  const sequence = Number(id.slice(prefix.length));
  let low = 1;
  let high = entries.length - 1;
  while (low <= high) {
    const midpoint = Math.floor((low + high) / 2);
    const entry = entries[midpoint]!;
    if (entry.id === id) {
      return entry;
    }
    if (sequence < Number(entry.id.slice(prefix.length))) {
      high = midpoint - 1;
    } else {
      low = midpoint + 1;
    }
  }
  return undefined;
}
