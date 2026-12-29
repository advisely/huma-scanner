// Preloaded with `node --import` by scan-cli.test.ts. Replaces fetch with a small
// deterministic RPC, so the whole CLI runs without a network or an API key.
//
// Addresses starting 0x1 share a funder. FAKE_FAIL is a comma-separated list of
// address prefixes that answer FAKE_STATUS (default 400, a failure of that wallet
// alone); FAKE_STATUS=network makes fetch itself fail. FAKE_DISK_FULL=N cuts the Nth
// line appended to a file in half and reports a full disk, once. FAKE_EMPTY is an address
// without any activity.

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, _ms, ...args) => realSetTimeout(fn, 0, ...args);

const failing = (process.env.FAKE_FAIL ?? '').split(',').filter(Boolean);
const status = process.env.FAKE_STATUS ?? '400';
const empty = process.env.FAKE_EMPTY;
const reply = (result) => new Response(JSON.stringify({ result }), { status: 200 });

globalThis.fetch = async (_url, init) => {
  const { method, params } = JSON.parse(init.body);
  const [first] = params;
  // Every ENS name resolves to FAKE_ENS.
  if (method === 'eth_call') return reply(`0x${'0'.repeat(24)}${process.env.FAKE_ENS.slice(2)}`);
  const address = typeof first === 'string' ? first : (first.toAddress ?? first.fromAddress);
  if (failing.some((prefix) => address.startsWith(prefix))) {
    if (status === 'network') throw new TypeError('fetch failed');
    return new Response('{}', { status: Number(status) });
  }
  if (method === 'eth_getCode') return reply('0x');
  if (method === 'eth_getTransactionCount') return reply(address === empty ? '0x0' : '0x5');
  if (address === empty) return reply({ transfers: [] });
  if (first.toAddress) {
    const from =
      address[2] === '1' ? `0x${'f'.repeat(40)}` : `${address.slice(0, 12)}${'e'.repeat(30)}`;
    return reply({ transfers: [{ from, metadata: { blockTimestamp: '2025-01-01T00:00:00Z' } }] });
  }
  return reply({ transfers: [] });
};

let appendsLeft = Number(process.env.FAKE_DISK_FULL ?? 0);
const realAppend = fs.appendFileSync;
fs.appendFileSync = (file, data) => {
  if (--appendsLeft !== 0) return realAppend(file, data);
  realAppend(file, data.slice(0, data.length / 2));
  throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
};
syncBuiltinESMExports();
