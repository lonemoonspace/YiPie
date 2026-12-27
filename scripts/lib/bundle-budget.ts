/**
 * Size budgets per entry point, from §9 of docs/development-plan.md.
 * Sizes are minified and uncompressed (what Chrome parses); 1 kB = 1000 bytes,
 * matching WXT's build output.
 */
export const BUDGETS = {
  background: 110_000,
  contentScript: 100_000,
  sharedChunks: 390_000,
  panelEntry: 150_000,
  total: 900_000,
};

export type BudgetName = keyof typeof BUDGETS;

export type Category =
  'background' | 'contentScript' | 'panelEntry' | 'optionsEntry' | 'sharedChunks' | 'other';

export interface BuiltFile {
  /** Relative to the build directory, with forward slashes. */
  path: string;
  size: number;
}

export interface BudgetUse {
  name: BudgetName;
  size: number;
  budget: number;
  /** What may still be added; negative once the budget is exceeded. */
  left: number;
}

export interface BundleReport {
  totals: Record<Category | 'total', number>;
  budgets: BudgetUse[];
  violations: string[];
}

export function categorize(path: string): Category {
  if (path === 'background.js') return 'background';
  // Our one content script, injected on demand (src/entrypoints/injected.ts).
  if (path === 'injected.js' || /^content-scripts\/[^/]+\.js$/.test(path)) return 'contentScript';
  if (/^chunks\/panel-[^/]+\.js$/.test(path)) return 'panelEntry';
  if (/^chunks\/options-[^/]+\.js$/.test(path)) return 'optionsEntry';
  // Any other chunk is code shared between extension pages (React and friends).
  if (/^chunks\/[^/]+\.js$/.test(path)) return 'sharedChunks';
  return 'other';
}

export function evaluateBundle(
  files: BuiltFile[],
  budgets: Record<BudgetName, number> = BUDGETS,
): BundleReport {
  const totals: BundleReport['totals'] = {
    background: 0,
    contentScript: 0,
    panelEntry: 0,
    optionsEntry: 0,
    sharedChunks: 0,
    other: 0,
    total: 0,
  };

  for (const file of files) {
    totals[categorize(file.path)] += file.size;
    totals.total += file.size;
  }

  const uses = (Object.keys(budgets) as BudgetName[]).map((name) => ({
    name,
    size: totals[name],
    budget: budgets[name],
    left: budgets[name] - totals[name],
  }));
  const violations = uses
    .filter(({ left }) => left < 0)
    .map(({ name, size, budget }) => `${name}：${formatKb(size)}，超出预算 ${formatKb(budget)}`);

  return { totals, budgets: uses, violations };
}

/** One line per budget: how much of it is used and what is left. */
export function budgetLines(uses: readonly BudgetUse[]): string[] {
  return uses.map(({ name, size, budget, left }) => {
    const used = `${formatKb(size).padStart(9)} / ${formatKb(budget).padStart(9)}`;
    const share = `${Math.round((size / budget) * 100)}%`.padStart(4);
    return `${name.padEnd(13)} ${used} ${share}  剩 ${formatKb(left)}`;
  });
}

export function formatKb(bytes: number): string {
  return `${(bytes / 1000).toFixed(2)} kB`;
}

/**
 * Which of `keys` a built script contains. The service worker and the content
 * script carry only their own few messages (§9); a key of the extension
 * pages' table in either means that table came along. Keys have dots, so the
 * minifier keeps them quoted, as object keys and as arguments of `t` alike.
 */
export function leakedMessages(code: string, keys: readonly string[]): string[] {
  return keys.filter((key) =>
    [`"${key}"`, `'${key}'`, `\`${key}\``].some((quoted) => code.includes(quoted)),
  );
}
