import { existsSync, readFileSync } from 'node:fs';

// What a scan needs, and nothing else. A .env can come with a folder from someone else, so it
// must not choose the command `huma update` runs or pass as the key a report is checked with.
const SETTINGS = new Set([
  'ALCHEMY_API_KEY',
  'HELIUS_API_KEY',
  'HUMA_SIGNING_PRIVATE_KEY_B64',
  'HUMA_PUBLIC_KEY_ID',
]);

/**
 * Take the settings of a scan from the first file that exists. What `env` has already wins.
 * Returns the path when something was taken from it.
 */
export function loadEnvFile(
  candidates: string[],
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const path = candidates.find((p) => existsSync(p));
  if (!path) return null;
  let used = false;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const eq = line.indexOf('=');
    const name = line.slice(0, eq).trim();
    if (eq < 0 || !SETTINGS.has(name) || env[name]) continue;
    env[name] = line
      .slice(eq + 1)
      .trim()
      .replace(/^"(.*)"$/, '$1');
    used = true;
  }
  return used ? path : null;
}
