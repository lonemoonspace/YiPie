import type { ModelConfigDraft } from '@/contract/model-config';
import { callRpc } from '@/platform/rpc/client';

/**
 * Adds the configuration the first-run page set up and makes it the default,
 * so the next panel uses it whatever was there before. Resolves to the name
 * the panel's menu shows.
 */
export async function saveFirstModel(draft: ModelConfigDraft): Promise<string> {
  // One call: adding and making it the default succeed or fail together, so
  // a retry after a failure does not add a second copy (#54).
  await callRpc('models.addAsDefault', draft);
  return draft.name !== undefined && draft.name !== '' ? draft.name : draft.model;
}
