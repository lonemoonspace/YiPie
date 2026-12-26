// Are the model names of the first-run page still in service? Run by hand
// before a release: `npm run check:models`. It reads the public catalogue
// models.dev; no key is needed and nothing about the user is sent. A machine
// that cannot reach the site can check a saved copy of the catalogue:
// `npm run check:models -- api.json`.
import { readFile } from 'node:fs/promises';
import { FREE_SERVICES, KEY_SERVICES } from '../src/domain/onboarding.ts';
import { checkStartModels, type Catalogue } from './lib/model-check.ts';

const CATALOGUE_URL = 'https://models.dev/api.json';

async function readCatalogue(file: string | undefined): Promise<Catalogue> {
  if (file !== undefined) return JSON.parse(await readFile(file, 'utf8')) as Catalogue;
  const response = await fetch(CATALOGUE_URL, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${CATALOGUE_URL} 返回 ${response.status}`);
  return (await response.json()) as Catalogue;
}

const checks = checkStartModels(
  [...KEY_SERVICES, ...FREE_SERVICES],
  await readCatalogue(process.argv[2]),
);

console.log('服务、会选中的模型、每百万 tokens 的价格（输入 / 输出，美元）：');
for (const { service, picked, price, problems } of checks) {
  const mark = problems.length === 0 ? '✓' : '✗';
  console.log(`  ${mark} ${service.padEnd(17)} ${(picked ?? '（没有）').padEnd(36)} ${price}`);
  for (const problem of problems) console.log(`      ${problem}`);
}

if (checks.some(({ problems }) => problems.length > 0)) {
  console.error(
    '先到这些服务的官方页面核对（目录由志愿者维护，可能有误），再改 src/domain/onboarding.ts。',
  );
  process.exitCode = 1;
} else {
  console.log('推荐的模型都还在服务。');
}
