import { describe, expect, it } from 'vitest';
import { checkRelease, type PackageFile } from '../../scripts/lib/release-check';

const manifest = (version: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    manifest_version: 3,
    name: '__MSG_extName__',
    version,
    default_locale: 'en',
    minimum_chrome_version: '140',
    permissions: ['storage', 'activeTab', 'scripting', 'contextMenus'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    action: { default_title: '__MSG_extName__' },
    commands: { 'summarize-page': { suggested_key: { default: 'Alt+Shift+Y' } } },
    web_accessible_resources: [
      { resources: ['panel.html'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true },
    ],
    content_security_policy: {
      extension_pages:
        "script-src 'self'; object-src 'none'; img-src 'self' data:; frame-src 'none'; form-action 'none'; base-uri 'none'",
    },
    icons: { '16': 'icon/16.png', '32': 'icon/32.png', '48': 'icon/48.png', '128': 'icon/128.png' },
    ...extra,
  });

const text = (path: string, content: string): PackageFile => ({
  path,
  bytes: new TextEncoder().encode(content),
});

/** The start of a PNG, all the check reads of its size, and one byte of its picture. */
const icon = (size: number, pixel = 0): PackageFile => {
  const bytes = new Uint8Array(25);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, size);
  view.setUint32(20, size);
  view.setUint8(24, pixel);
  return { path: `icon/${size}.png`, bytes };
};

const build = (version = '1.0.0'): PackageFile[] => [
  text('manifest.json', manifest(version)),
  text('_locales/zh_CN/messages.json', '{"extName":{"message":"一瞥"}}'),
  text('_locales/en/messages.json', '{"extName":{"message":"YiPie"}}'),
  text('background.js', 'console.log(1);'),
  ...[16, 32, 48, 128].map((size) => icon(size)),
];

/** `files` with `changed` in place of the file at its path. */
const swap = (files: PackageFile[], changed: PackageFile): PackageFile[] =>
  files.map((file) => (file.path === changed.path ? changed : file));

describe('checkRelease', () => {
  it('passes a package that is the build, at the version in package.json', () => {
    expect(checkRelease({ version: '1.0.0', zip: build(), build: build() })).toEqual([]);
  });

  it('catches a zip or a build at another version', () => {
    const problems = checkRelease({ version: '1.1.0', zip: build('1.0.0'), build: build('1.1.0') });
    expect(problems.join('\n')).toContain('zip 里 manifest 的 version 是 1.0.0');
    const stale = checkRelease({ version: '1.1.0', zip: build('1.1.0'), build: build('1.0.0') });
    expect(stale.join('\n')).toContain('.output/chrome-mv3 里 manifest 的 version 是 1.0.0');
  });

  it('catches source maps, .env files, test leftovers and E2E hooks', () => {
    const extra: PackageFile[] = [
      text('background.js.map', '{}'),
      text('.env.local', 'KEY=x'),
      text('e2e/fixtures.js', ''),
      text('chunks/panel.test.js', ''),
      text('chunks/hook.js', 'globalThis.__yipieE2E = {}'),
      text('chunks/mapped.js', 'x;\n//# sourceMappingURL=mapped.js.map'),
    ];
    const zip = [...build(), ...extra];
    const problems = checkRelease({ version: '1.0.0', zip, build: zip }).join('\n');
    expect(problems).toContain('source map：background.js.map');
    expect(problems).toContain('.env 文件：.env.local');
    expect(problems).toContain('测试目录：e2e/fixtures.js');
    expect(problems).toContain('测试文件：chunks/panel.test.js');
    expect(problems).toContain('chunks/hook.js 含有 E2E');
    expect(problems).toContain('chunks/mapped.js 引用了 source map');
  });

  it('catches permissions beyond appendix C, test host access included', () => {
    const zip = swap(
      build(),
      text('manifest.json', manifest('1.0.0', { host_permissions: ['http://127.0.0.1/*'] })),
    );
    expect(checkRelease({ version: '1.0.0', zip, build: zip }).join('\n')).toContain(
      'host_permissions',
    );
  });

  it('catches a zip that is not the build it was checked against', () => {
    const zip = [...swap(build(), text('background.js', 'console.log(2);')), text('old.js', '')];
    const problems = checkRelease({ version: '1.0.0', zip, build: build() }).join('\n');
    expect(problems).toContain('zip 里多出 old.js');
    expect(problems).toContain('zip 里的 background.js 与 .output/chrome-mv3 不同');
    const missing = checkRelease({
      version: '1.0.0',
      zip: build().filter((file) => file.path !== 'background.js'),
      build: build(),
    });
    expect(missing).toEqual(['zip 里缺少 background.js']);
  });

  it('compares images as bytes, not as text', () => {
    // Neither byte is valid UTF-8, so both read as the same character.
    const zip = swap(build(), icon(48, 0xfe));
    const kept = swap(build(), icon(48, 0xff));
    expect(checkRelease({ version: '1.0.0', zip, build: kept })).toEqual([
      'zip 里的 icon/48.png 与 .output/chrome-mv3 不同',
    ]);
  });

  it('catches an icon that is missing or not of the size the manifest declares', () => {
    const small = { ...icon(48), path: 'icon/128.png' };
    const zip = swap(build(), small).filter((file) => file.path !== 'icon/16.png');
    expect(checkRelease({ version: '1.0.0', zip, build: zip })).toEqual([
      'zip：图标 icon/16.png 不在构建里，或不是 PNG',
      'zip：图标 icon/128.png 是 48×48，manifest 写的是 128',
    ]);
  });

  it('catches a manifest name missing from a locale', () => {
    const zip = swap(build(), text('_locales/en/messages.json', '{}'));
    expect(checkRelease({ version: '1.0.0', zip, build: zip }).join('\n')).toContain(
      '_locales/en 缺少',
    );
  });
});
