import type * as z from 'zod/mini';

/** What a length is counted in; everything else is a bare number. */
const UNITS: Partial<Record<string, string>> = { string: 'character', array: 'item' };

/**
 * What is wrong with a value that failed its schema, one line per issue, led
 * by the field: `contextWindow: expected more than 0`. For replies and logs,
 * so in English like every other technical detail, and never with the value
 * itself, which may be a credential or part of a page.
 *
 * The contract uses `zod/mini`, whose own message is "Invalid input" for
 * everything. Its table of English messages would add 3 kB to every context
 * that parses; this covers what our schemas can find wrong. A rule of ours
 * (`z.refine`, `z.superRefine`) brings its own message.
 */
export function describeIssues({ issues }: Pick<z.core.$ZodError, 'issues'>): string[] {
  return issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    return path === '' ? reasonOf(issue) : `${path}: ${reasonOf(issue)}`;
  });
}

function reasonOf(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return `expected ${issue.expected}`;
    case 'invalid_value':
      return `expected ${oneOf(issue.values)}`;
    case 'invalid_union':
      // Only a union told apart by one field knows what that field may be.
      return 'options' in issue && issue.options?.length
        ? `expected ${oneOf(issue.options)}`
        : 'matches none of the expected forms';
    case 'invalid_format':
      return `not a valid ${issue.format}`;
    case 'too_small':
      return `expected ${issue.inclusive ? 'at least' : 'more than'} ${counted(issue.minimum, UNITS[issue.origin])}`;
    case 'too_big':
      return `expected ${issue.inclusive ? 'at most' : 'less than'} ${counted(issue.maximum, UNITS[issue.origin])}`;
    case 'unrecognized_keys':
      return `unknown field${issue.keys.length === 1 ? '' : 's'} ${issue.keys.join(', ')}`;
    default:
      return issue.message;
  }
}

function oneOf(values: readonly z.core.util.Primitive[]): string {
  return values.map(String).join(' | ');
}

function counted(limit: number | bigint, unit: string | undefined): string {
  if (unit === undefined) return String(limit);
  return `${limit} ${unit}${Number(limit) === 1 ? '' : 's'}`;
}
