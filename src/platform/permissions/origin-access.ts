import { browser } from 'wxt/browser';
import { unneededOrigins } from '@/domain/origins';
import { originPattern } from '@/domain/url';
import { createLogger } from '@/platform/logger';

const logger = createLogger('permissions');

/** The part of `browser.permissions` used here. */
export interface PermissionsLike {
  request(permissions: { origins: string[] }): Promise<boolean>;
  contains(permissions: { origins: string[] }): Promise<boolean>;
  remove(permissions: { origins: string[] }): Promise<boolean>;
}

/** The part of `browser.permissions` that gives access back. */
export interface GrantedPermissionsLike extends Pick<PermissionsLike, 'remove'> {
  getAll(): Promise<{ origins?: string[] }>;
}

/**
 * Asks for access to the origin of `baseURL` (and nothing wider). Chrome shows
 * the prompt only during a user gesture, so call this synchronously from the
 * click or submit handler, before any `await` (docs/development-plan.md §4.2).
 *
 * Resolves to whether access is held afterwards. A refusal is not an error:
 * the configuration is saved either way, because a service that allows
 * cross-origin requests works without the permission.
 */
export function requestOriginAccess(
  baseURL: string,
  permissions: PermissionsLike = browser.permissions,
): Promise<boolean> {
  const pattern = originPattern(baseURL);
  return permissions.request({ origins: [pattern] }).catch((error: unknown) => {
    // The origin only: the base URL's query may carry a key.
    logger.warn('Could not request access to', pattern, error);
    return false;
  });
}

/**
 * `requestOriginAccess` for several base URLs at once (an import): one prompt
 * for all their origins, since the browser shows one per user gesture.
 */
export function requestOriginsAccess(
  baseURLs: readonly string[],
  permissions: PermissionsLike = browser.permissions,
): Promise<boolean> {
  const origins = [...new Set(baseURLs.map(originPattern))];
  if (origins.length === 0) return Promise.resolve(true);
  return permissions.request({ origins }).catch((error: unknown) => {
    logger.warn('Could not request access to', origins.join(', '), error);
    return false;
  });
}

export function hasOriginAccess(
  baseURL: string,
  permissions: PermissionsLike = browser.permissions,
): Promise<boolean> {
  // Rejects when the browser cannot say: a failed request is then explained
  // as a network failure, not as one the browser blocked (#28).
  const pattern = originPattern(baseURL);
  return permissions.contains({ origins: [pattern] }).catch((error: unknown) => {
    logger.warn('Could not check access to', pattern, error);
    throw error;
  });
}

/** Whether we hold access to an origin pattern (`originPattern`). */
export function hasPatternAccess(
  pattern: string,
  permissions: PermissionsLike = browser.permissions,
): Promise<boolean> {
  return permissions.contains({ origins: [pattern] }).catch((error: unknown) => {
    logger.warn('Could not check access to', pattern, error);
    return false;
  });
}

/**
 * Gives back access to origin patterns no configuration uses any more
 * (docs/development-plan.md §4.3, decision 5). Runs in the service worker,
 * right after the change that freed them; no user gesture is needed to give
 * a permission up. One pattern at a time, so one the browser will not drop
 * (a permission the manifest requires, in the E2E build) does not keep the
 * others. Never throws: the change itself has already happened.
 */
export async function releaseOriginAccess(
  patterns: readonly string[],
  permissions: Pick<PermissionsLike, 'remove'> = browser.permissions,
): Promise<void> {
  for (const pattern of patterns) {
    try {
      await permissions.remove({ origins: [pattern] });
      logger.info('Released access to', pattern);
    } catch (error) {
      logger.warn('Could not release access to', pattern, error);
    }
  }
}

/**
 * Gives back every host access no stored configuration needs (#50), not only
 * what a change just freed: a connection test, a model fetch, the first-run
 * page's detection and an import ask for access before anything is saved,
 * and may never save it. `rows` is every stored row, unrecognized ones
 * included (`unneededOrigins`); the manifest's own host access stays. Never
 * throws.
 */
export async function releaseUnneededAccess(
  rows: readonly unknown[],
  permissions: GrantedPermissionsLike = browser.permissions,
  required: readonly string[] = manifestHostPermissions(),
): Promise<void> {
  let granted: string[];
  try {
    granted = (await permissions.getAll()).origins ?? [];
  } catch (error) {
    logger.warn('Could not list the access held:', error);
    return;
  }
  await releaseOriginAccess(unneededOrigins(granted, rows, required), permissions);
}

/** Host access the manifest asks for (only the E2E build has any): not ours to give back. */
function manifestHostPermissions(): string[] {
  const declared: unknown = browser.runtime.getManifest().host_permissions;
  return Array.isArray(declared)
    ? declared.filter((pattern): pattern is string => typeof pattern === 'string')
    : [];
}

/** Calls `listener` whenever this extension gains or loses a permission; returns the unsubscribe. */
export function onPermissionsChanged(listener: () => void): () => void {
  browser.permissions.onAdded.addListener(listener);
  browser.permissions.onRemoved.addListener(listener);
  return () => {
    browser.permissions.onAdded.removeListener(listener);
    browser.permissions.onRemoved.removeListener(listener);
  };
}
