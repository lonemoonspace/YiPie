import { originPattern } from '@/domain/url';

/**
 * The host permission pattern a stored model configuration needs, read from
 * its `baseURL` alone, so an unrecognized row (one a newer version wrote, say)
 * still counts: its service is still the user's. `null` without a usable URL.
 */
export function neededOrigin(row: unknown): string | null {
  if (typeof row !== 'object' || row === null) return null;
  const baseURL = (row as { baseURL?: unknown }).baseURL;
  if (typeof baseURL !== 'string') return null;
  try {
    const { protocol } = new URL(baseURL);
    return protocol === 'http:' || protocol === 'https:' ? originPattern(baseURL) : null;
  } catch {
    return null;
  }
}

/**
 * Granted host access that no stored configuration needs (#50): what a
 * connection test, a model fetch, the first-run page's detection or an import
 * asked for, and no saved configuration came to use. `granted` is what the
 * browser holds (`permissions.getAll`); `required` is the manifest's own, which
 * cannot be given back. Only exact origins such as `originPattern` writes are
 * candidates: the extension asks for nothing else, so a pattern with a
 * wildcard was the user's own grant in the browser's settings, and stays.
 * A granted origin is kept while any row's origin falls under it; one without
 * a port covers every port of its host, as the browser reads it.
 */
export function unneededOrigins(
  granted: readonly string[],
  rows: readonly unknown[],
  required: readonly string[] = [],
): string[] {
  const needed = rows.flatMap((row) => {
    const pattern = neededOrigin(row);
    const origin = pattern === null ? null : exactOrigin(pattern);
    return origin === null ? [] : [origin];
  });
  return granted.filter((pattern) => {
    if (required.includes(pattern)) return false;
    const origin = exactOrigin(pattern);
    if (origin === null) return false;
    return !needed.some(
      (use) =>
        use.protocol === origin.protocol &&
        use.hostname === origin.hostname &&
        (origin.port === '' || origin.port === use.port),
    );
  });
}

/**
 * The scheme, host and port of a pattern for one exact origin
 * (`http://localhost:11434/*`), as `URL` writes them; null for any other
 * pattern, such as one with a wildcard or a path.
 */
function exactOrigin(pattern: string): URL | null {
  const match = /^(https?):\/\/([^/*]+)\/\*$/i.exec(pattern);
  if (match === null) return null;
  try {
    return new URL(`${match[1]}://${match[2]}`);
  } catch {
    return null;
  }
}

/**
 * Origins the rows needed before a change and no longer need after it: the
 * access that can be given back (docs/development-plan.md §4.3, decision 5).
 * An origin any remaining row uses is kept; this is the reference count.
 */
export function originsNoLongerNeeded(
  before: readonly unknown[],
  after: readonly unknown[],
): string[] {
  const still = new Set(after.map(neededOrigin));
  const released = new Set<string>();
  for (const origin of before.map(neededOrigin)) {
    if (origin !== null && !still.has(origin)) released.add(origin);
  }
  return [...released];
}
