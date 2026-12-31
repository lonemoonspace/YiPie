import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MANIFEST_POLICY } from '../../scripts/lib/manifest-policy';

const folder = '.github/workflows';
const workflows = readdirSync(folder).map((name) => ({
  name,
  text: readFileSync(`${folder}/${name}`, 'utf8'),
}));
const textOf = (name: string) => workflows.find((workflow) => workflow.name === name)?.text ?? '';

/** The text of each job in a workflow, by its name. */
function jobsOf(text: string): Map<string, string> {
  const [, jobs = ''] = text.split(/^jobs:$/m);
  const [, ...parts] = jobs.split(/^ {2}([\w-]+):$/m);
  return new Map(
    parts.flatMap((name, index) => (index % 2 === 0 ? [[name, parts[index + 1] ?? '']] : [])),
  );
}

describe('the workflows', () => {
  it('pin every action to a commit, and say which version that is', () => {
    for (const { name, text } of workflows) {
      const uses = text.match(/uses:.*/g) ?? [];
      expect(uses, name).not.toEqual([]);
      for (const line of uses) {
        expect(line, name).toMatch(/^uses: [\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      }
    }
  });

  it('give no write access to a job that runs the dependencies', () => {
    for (const { name, text } of workflows) {
      const jobs = jobsOf(text);
      expect(jobs.size, name).toBeGreaterThan(0);
      expect(text.slice(0, text.indexOf('jobs:')), name).not.toContain(': write');
      for (const [job, steps] of jobs) {
        if (!/\bnpm |\bnpx /.test(steps)) continue;
        expect(steps, `${name}: ${job}`).not.toContain(': write');
        // The token must not be left in .git/config, nor in every step.
        expect(steps, `${name}: ${job}`).toContain('persist-credentials: false');
        expect(steps.split('steps:')[0], `${name}: ${job}`).not.toContain('github.token');
      }
    }
  });

  it('publish from a job of its own, after the one that built and checked the package', () => {
    const jobs = jobsOf(textOf('release.yml'));
    expect([...jobs.keys()]).toEqual(['build', 'publish']);
    expect(jobs.get('build')).toContain('verify:release');
    expect(jobs.get('publish')).toContain('needs: build');
    expect(jobs.get('publish')).toContain('contents: write');
  });

  it('run the E2E tests on the oldest browser the manifest accepts, and on the current one', () => {
    const oldest = String(MANIFEST_POLICY.exact.minimum_chrome_version);
    expect(textOf('quality.yml')).toContain(`chrome: ['${oldest}', stable]`);
  });
});
