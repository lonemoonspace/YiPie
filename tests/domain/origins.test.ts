import { describe, expect, it } from 'vitest';
import { neededOrigin, originsNoLongerNeeded, unneededOrigins } from '@/domain/origins';

const row = (baseURL: unknown) => ({ id: String(baseURL), baseURL });

describe('neededOrigin', () => {
  it('is the origin pattern of the base URL, port included', () => {
    expect(neededOrigin(row('http://localhost:11434/v1?key=x'))).toBe('http://localhost:11434/*');
    expect(neededOrigin(row('https://API.example.com:443/v1'))).toBe('https://api.example.com/*');
  });

  it('is nothing for a row without a usable http(s) URL', () => {
    for (const value of [row('not a url'), row('file:///x'), row(42), { id: 'a' }, null, 'x']) {
      expect(neededOrigin(value)).toBeNull();
    }
  });
});

describe('originsNoLongerNeeded', () => {
  const openai = row('https://api.openai.com/v1');
  const ollama = row('http://localhost:11434/v1');
  const ollamaToo = row('http://localhost:11434/api');

  it('releases the origin of a removed configuration nothing else uses', () => {
    expect(originsNoLongerNeeded([openai, ollama], [ollama])).toEqual(['https://api.openai.com/*']);
  });

  it('keeps an origin another configuration still uses', () => {
    expect(originsNoLongerNeeded([ollama, ollamaToo], [ollamaToo])).toEqual([]);
  });

  it('keeps an origin an unrecognized row still uses', () => {
    const fromNewerVersion = { baseURL: 'https://api.openai.com/v1', shape: 'unknown' };
    expect(originsNoLongerNeeded([openai, fromNewerVersion], [fromNewerVersion])).toEqual([]);
  });

  it('releases the old origin when a base URL moves elsewhere', () => {
    expect(originsNoLongerNeeded([ollama], [row('http://localhost:8000/v1')])).toEqual([
      'http://localhost:11434/*',
    ]);
  });

  it('releases nothing when nothing changed', () => {
    expect(originsNoLongerNeeded([openai, ollama], [ollama, openai])).toEqual([]);
  });
});

describe('unneededOrigins (#50)', () => {
  const openai = row('https://api.openai.com/v1');
  const ollama = row('http://localhost:11434/v1');

  it('gives back what was granted and no row uses: a test or a detection never saved', () => {
    expect(
      unneededOrigins(
        ['https://api.openai.com/*', 'http://localhost:11434/*', 'http://localhost:1234/*'],
        [openai, ollama],
      ),
    ).toEqual(['http://localhost:1234/*']);
    expect(unneededOrigins(['https://api.openai.com/*'], [])).toEqual(['https://api.openai.com/*']);
  });

  it('keeps an origin any row uses, an unrecognized one included', () => {
    const fromNewerVersion = { baseURL: 'https://gw.example:8443/v9', shape: 'v9' };
    expect(unneededOrigins(['https://gw.example:8443/*'], [fromNewerVersion])).toEqual([]);
  });

  it('tells ports apart, as the browser does', () => {
    expect(unneededOrigins(['http://localhost:1234/*'], [ollama])).toEqual([
      'http://localhost:1234/*',
    ]);
    // Without a port, the browser's pattern covers every port of the host.
    expect(unneededOrigins(['http://localhost/*'], [ollama])).toEqual([]);
  });

  it('compares origins, not the way they are written', () => {
    expect(
      unneededOrigins(['https://API.OpenAI.com:443/*'], [row('https://api.openai.com/v1')]),
    ).toEqual([]);
    // The default port is no port: such a grant covers the host, so it stays.
    expect(unneededOrigins(['http://localhost:80/*'], [row('http://localhost/v1')])).toEqual([]);
  });

  it('reads IPv6 addresses, port included', () => {
    const ipv6 = row('http://[::1]:11434/v1');
    expect(unneededOrigins(['http://[::1]:11434/*'], [ipv6])).toEqual([]);
    expect(unneededOrigins(['http://[::1]:1234/*'], [ipv6])).toEqual(['http://[::1]:1234/*']);
  });

  it("leaves the manifest's own access, and any pattern the extension never asks for", () => {
    expect(
      unneededOrigins(
        [
          'http://127.0.0.1/*',
          'https://*/*',
          'https://*.example.com/*',
          '*://example.org/*',
          'https://example.net/docs/*',
        ],
        [],
        ['http://127.0.0.1/*'],
      ),
    ).toEqual([]);
  });
});
