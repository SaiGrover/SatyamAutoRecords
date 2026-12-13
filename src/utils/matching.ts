import Fuse from 'fuse.js';
import type { ClientMatch } from '@/types';
import { normalizeClientName } from './normalizeClientName';

/**
 * What the app should do once the owner has finished typing a business name.
 *
 * Fuzzy similarity NEVER selects or merges a client on its own:
 *   exact     identical after normalization   -> select the existing client
 *   confirm   almost certainly the same        -> ask "is this the same business?"
 *   possible  some resemblance                 -> list the options, allow "create new"
 *   none      nothing similar                  -> offer to create a new client
 */
export type MatchDecision =
  | { kind: 'exact'; client: ClientMatch }
  | { kind: 'confirm'; client: ClientMatch; others: ClientMatch[] }
  | { kind: 'possible'; matches: ClientMatch[] }
  | { kind: 'none' };

export function decideMatch(results: ClientMatch[]): MatchDecision {
  const exact = results.find((r) => r.match_type === 'exact');
  if (exact) return { kind: 'exact', client: exact };

  const high = results.filter((r) => r.match_type === 'high');
  if (high.length > 0) {
    return { kind: 'confirm', client: high[0], others: results.filter((r) => r.id !== high[0].id && r.match_type !== 'low') };
  }

  const possible = results.filter((r) => r.match_type === 'medium');
  if (possible.length > 0) return { kind: 'possible', matches: possible };

  return { kind: 'none' };
}

export interface NameEntry {
  id: string;
  business_name: string;
  is_active: boolean;
}

interface IndexedName extends NameEntry {
  normalized: string;
  compact: string;
}

export type NameIndex = Fuse<IndexedName>;

/**
 * Client-side index over the already-loaded list of client names. It gives
 * instant suggestions while the authoritative database search is in flight.
 */
export function createNameIndex(names: NameEntry[]): NameIndex {
  const items = names.map((n) => {
    const normalized = normalizeClientName(n.business_name);
    return { ...n, normalized, compact: normalized.replace(/ /g, '') };
  });
  return new Fuse(items, {
    keys: [
      { name: 'normalized', weight: 0.7 },
      { name: 'compact', weight: 0.3 },
    ],
    threshold: 0.4,
    ignoreLocation: true,
    includeScore: true,
    minMatchCharLength: 2,
  });
}

export function localSuggestions(index: NameIndex, query: string, limit = 6): NameEntry[] {
  const normalized = normalizeClientName(query);
  if (normalized.length < 2) return [];
  return index.search(normalized, { limit }).map((r) => ({ id: r.item.id, business_name: r.item.business_name, is_active: r.item.is_active }));
}
