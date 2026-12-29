import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadEnvFile } from './env-file.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'huma-env-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function load(text: string, env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  writeFileSync(join(dir, '.env'), text);
  loadEnvFile([join(dir, 'missing'), join(dir, '.env')], env);
  return env;
}

it('takes scan settings, and keeps what the shell has set', () => {
  const env = load(
    '# note\nALCHEMY_API_KEY="a=b"\n HELIUS_API_KEY = c \r\nHUMA_PUBLIC_KEY_ID=x\n',
    {
      HUMA_PUBLIC_KEY_ID: 'shell',
    }
  );
  expect(env).toEqual({
    ALCHEMY_API_KEY: 'a=b',
    HELIUS_API_KEY: 'c',
    HUMA_PUBLIC_KEY_ID: 'shell',
  });
});

it.each([
  'HUMA_UPDATE_SOURCE',
  'HUMA_UPDATE_INSTALL_CMD',
  'HUMA_PUBLIC_KEY_B64',
  'NODE_OPTIONS',
  'PATH',
])('ignores %s, which a file from someone else must not choose', (name) => {
  expect(load(`${name}=x\n`)).toEqual({});
});

it('reads only the first file that exists', () => {
  writeFileSync(join(dir, 'second'), 'HELIUS_API_KEY=second\n');
  writeFileSync(join(dir, 'first'), 'ALCHEMY_API_KEY=first\n');
  const env: NodeJS.ProcessEnv = {};
  expect(loadEnvFile([join(dir, 'first'), join(dir, 'second')], env)).toBe(join(dir, 'first'));
  expect(loadEnvFile([join(dir, 'first')], env)).toBeNull(); // nothing left to take
  expect(env).toEqual({ ALCHEMY_API_KEY: 'first' });
});
