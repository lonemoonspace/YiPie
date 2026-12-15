import {
  MAX_MENU_MODELS,
  MODEL_CONFIGS_KEY,
  MODEL_CONFIGS_VERSION,
  ModelConfig,
  displayName,
  menuModelNames,
  renamedMenuModels,
  type ModelConfigPatch,
} from '@/contract/model-config';
import type {
  ListView,
  PanelModelConfig,
  PanelModelsView,
  ParsedModelConfigDraft,
} from '@/contract/rpc';
import { originsNoLongerNeeded } from '@/domain/origins';
import { createLogger } from '@/platform/logger';
import {
  ReadOnlyRecordError,
  createRepo,
  storedVersionOf,
  type Queue,
  type StorageLike,
} from '@/platform/storage';
import { SELECTION_KEY } from '@/contract/selection';
import {
  SELECTION_RECORD,
  createConfigListService,
  type ConfigListService,
} from './config-list-service';
import { NotFoundError } from './errors';

const logger = createLogger('settings');

export interface ModelConfigsService extends ConfigListService<
  ModelConfig,
  ParsedModelConfigDraft,
  ModelConfigPatch
> {
  /** What the panel may hold: the menu without credentials, and the model in use. */
  current(): Promise<PanelModelsView>;
  /**
   * The panel's menu: makes `id` the default, then answers like `current`.
   * With `model`, one of the names that configuration's menu offers, it
   * becomes the configuration's model name in the same change; the menu's
   * names stay as they were.
   */
  choose(id: string, model?: string): Promise<PanelModelsView>;
  /** `choose` for a task that already runs in the write queue. */
  chooseUnqueued(id: string, model?: string): Promise<PanelModelsView>;
  /**
   * The first-run page's save (#54): appends a configuration and makes it the
   * default in one slot of the write queue. A read-only default is refused
   * before anything is written; when storing the default fails anyway, the
   * new row is taken out again so a retry does not add a second copy. Taking
   * it out is best effort: if that write fails too, it is logged and the row
   * stays, and the error thrown is still the one from storing the default.
   */
  addAsDefault(draft: ParsedModelConfigDraft): Promise<ListView<ModelConfig>>;
  /**
   * The service of `id` refused `stream_options`: stop asking it for usage
   * (docs/development-plan.md §4.5, decision 2), then answer like `current`.
   */
  disableStreamUsage(id: string): Promise<PanelModelsView>;
  /** `disableStreamUsage` inside a task of the write queue the caller already holds. */
  disableStreamUsageUnqueued(id: string): Promise<PanelModelsView>;
  /**
   * Gives back host access no stored configuration needs, whatever asked for
   * it (#50), in a slot of the write queue: no change lands between reading
   * the list and giving access back. Does nothing while the list cannot be
   * read, since then nobody can tell what it needs.
   */
  releaseUnneededAccess(): Promise<void>;
}

export interface ModelConfigsDeps {
  newId?: () => string;
  /**
   * Gives back host access no configuration needs any more (docs/development-
   * plan.md §4.3, decision 5). Called inside the change's slot of the write
   * queue, so it sees the list as just written.
   */
  releaseOrigins?: (patterns: string[]) => Promise<void>;
  /**
   * Gives back every host access that none of `rows` (every stored row,
   * unrecognized ones included) needs. Called by `releaseUnneededAccess`.
   */
  releaseUnneeded?: (rows: readonly unknown[]) => Promise<void>;
}

/** Model configurations (D1): a list with a default, stored in `storage.local`. */
export function createModelConfigsService(
  store: StorageLike,
  queue: Queue,
  { newId = () => crypto.randomUUID(), releaseOrigins, releaseUnneeded }: ModelConfigsDeps = {},
): ModelConfigsService {
  const configs = createConfigListService(store, queue, {
    what: 'model configuration',
    list: {
      key: MODEL_CONFIGS_KEY,
      version: MODEL_CONFIGS_VERSION,
      row: ModelConfig,
      defaults: () => [],
    },
    selectionField: 'defaultModelId',
    create: (draft: ParsedModelConfigDraft, id) => ModelConfig.parse({ ...draft, id }),
    newId,
    // Every row counts, unrecognized ones too: an origin is released only
    // when no stored configuration uses it.
    afterChange: async (before, after) => {
      const released = originsNoLongerNeeded(before, after);
      if (released.length > 0 && releaseOrigins) await releaseOrigins(released);
    },
  });

  const selection = createRepo(store, queue, SELECTION_RECORD);
  /** Refuses, before anything is written, when a newer version wrote the default. */
  const assertDefaultWritableUnqueued = async () => {
    const choice = await selection.read();
    if (choice.status === 'invalid' && choice.readOnly) {
      throw new ReadOnlyRecordError(SELECTION_KEY, storedVersionOf(choice.raw));
    }
  };

  const addAsDefault = (draft: ParsedModelConfigDraft) =>
    queue(async () => {
      await assertDefaultWritableUnqueued();
      // Appended after every recognized row, so the last item is the new one.
      const added = (await configs.addAllUnqueued([draft])).items.at(-1);
      if (added === undefined) throw new NotFoundError('model configuration', 'just added');
      try {
        return await configs.setDefaultUnqueued(added.id);
      } catch (error) {
        await configs
          .removeAllUnqueued([added.id])
          .catch((undo: unknown) => logger.error('Could not undo adding a model:', undo));
        throw error;
      }
    });

  const chooseUnqueued = async (id: string, model?: string) => {
    if (model === undefined) return forPanel(await configs.setDefaultUnqueued(id));

    const config = (await configs.list()).items.find((item) => item.id === id);
    if (config === undefined) throw new NotFoundError('model configuration', id);
    const names = menuModelNames(config);
    if (!names.includes(model)) throw new NotFoundError(`model of ${id} named`, model);
    if (model === config.model) return forPanel(await configs.setDefaultUnqueued(id));

    // The model name and the default are two records (#54): refuse before
    // writing either when the default is read-only, and put the name back
    // when storing the default fails anyway.
    await assertDefaultWritableUnqueued();
    // The list keeps the name picked away from, unless that would take it
    // past what the settings page can save (#30): then it stays as the user
    // wrote it, which already has the pick.
    const menuModels = names.length <= MAX_MENU_MODELS ? names : config.menuModels;
    await configs.updateUnqueued(id, { model, menuModels });
    try {
      return forPanel(await configs.setDefaultUnqueued(id));
    } catch (error) {
      await configs
        .updateUnqueued(id, { model: config.model, menuModels: config.menuModels })
        .catch((undo: unknown) => logger.error('Could not undo a model pick:', undo));
      throw error;
    }
  };

  /**
   * A rename moves the old name's place on the menu's list to the new name,
   * here in the queue, on the list as stored: the settings page then sends
   * only the model name, and an entry another tab added meanwhile stays (#30).
   */
  const update = (id: string, patch: ModelConfigPatch) =>
    queue(async () => {
      if (patch.model === undefined || patch.menuModels !== undefined) {
        return configs.updateUnqueued(id, patch);
      }
      const stored = (await configs.list()).items.find((item) => item.id === id);
      const menuModels =
        stored === undefined
          ? undefined
          : renamedMenuModels(stored.menuModels, stored.model, patch.model);
      return configs.updateUnqueued(
        id,
        menuModels === undefined || menuModels === stored?.menuModels
          ? patch
          : { ...patch, menuModels },
      );
    });

  return {
    ...configs,
    update,
    current: async () => forPanel(await configs.list()),
    choose: (id, model) => queue(() => chooseUnqueued(id, model)),
    chooseUnqueued,
    addAsDefault,
    disableStreamUsage: async (id) => forPanel(await configs.update(id, { streamUsage: false })),
    disableStreamUsageUnqueued: async (id) =>
      forPanel(await configs.updateUnqueued(id, { streamUsage: false })),
    releaseUnneededAccess: () =>
      queue(async () => {
        const rows = await configs.storedRows();
        if (rows !== null && releaseUnneeded) await releaseUnneeded(rows);
      }),
  };
}

/**
 * Narrows the list to what the panel needs: names for its menu, and the one
 * configuration it calls. Another model's key never reaches the panel.
 */
export function forPanel(view: ListView<ModelConfig>): PanelModelsView {
  const current = view.items.find((config) => config.id === view.defaultId);
  return {
    choices: view.items.map((config) => ({
      id: config.id,
      name: displayName(config),
      model: config.model,
      models: menuModelNames(config),
    })),
    current: current === undefined ? null : requestFields(current),
  };
}

/** The known fields, copied one by one: nothing else stored on the row comes along. */
function requestFields(config: ModelConfig): PanelModelConfig {
  return {
    id: config.id,
    name: config.name,
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    model: config.model,
    headers: config.headers,
    extraBody: config.extraBody,
    contextWindow: config.contextWindow,
    streamUsage: config.streamUsage,
  };
}
