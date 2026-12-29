// Reads the operator's wallet list. Everything wrong with the list is reported here,
// with a row number, before the scan spends a single RPC call.

import type { WalletInput } from './features.js';
import {
  EVM_NETWORKS,
  type WalletNetwork,
  addressSpace,
  normalizeAddress,
  walletKey,
} from './providers.js';
import { CsvError, parseCsvRecords, plain, refuseSeveralLines } from './text.js';

export interface WalletList {
  wallets: WalletInput[];
  /** Rows that repeated an earlier wallet on the same network. */
  duplicatesRemoved: number;
  /** Rows below the header that start with #. */
  commentedOut: number;
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// ENS allows letters of any script, emoji and signs like $ or ’. What it never holds is
// spaces, invisible characters (see isName) and characters that mean something elsewhere.
const ENS_NAME = /^[^\s.,:/@=<>"'`|\\()[\]{}]+(\.[^\s.,:/@=<>"'`|\\()[\]{}]+)+$/;

// Where a joiner or a variation selector belongs: inside an emoji. Anywhere else it is
// invisible, and makes a name that looks like another one.
const EMOJI_JOINTS =
  /(?<=\p{Extended_Pictographic}|\p{Emoji_Modifier})\ufe0f|(?<=[0-9#*])\ufe0f(?=\u20e3)|(?<=\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)\u200d(?=\p{Extended_Pictographic})/gu;
const HIDDEN = /\u200d|\u200c|\u2800|\p{Variation_Selector}/u;

function isName(text: string): boolean {
  return (
    ENS_NAME.test(text) && plain(text) === text && !HIDDEN.test(text.replace(EMOJI_JOINTS, ''))
  );
}

/**
 * `$1,250.00` is 1250. Blank is "not given". Anything unclear is an error, not a guess:
 * in a file delimited by `;` the comma is usually the decimal mark, so it is refused.
 */
function parseAmount(
  raw: string | undefined,
  column: string,
  row: number,
  delimiter: string
): number | undefined {
  if (!raw) return undefined;
  let text = raw.replace(/^\$\s*/, '');
  if (delimiter === ',' && /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replaceAll(',', '');
  if (/^\+?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text))) {
    return Number(text);
  }
  throw new CsvError(`Row ${row}: cannot read ${column} "${plain(raw)}". Write it like 1250.50`);
}

/**
 * Merge a repeated wallet into the first row. The first label wins. Allocations must
 * agree: adding them or picking one would change the dollar figures in the report.
 *
 * @throws CsvError when two rows give different allocations.
 */
export function mergeDuplicate(first: WalletInput, again: WalletInput, where: string): void {
  first.label ??= again.label;
  for (const column of ['allocation_usd', 'allocation_tokens'] as const) {
    first[column] ??= again[column];
    if (again[column] !== undefined && first[column] !== again[column]) {
      throw new CsvError(
        `${where}: the same wallet with different ${column} (${first[column]} and ${again[column]}). Give both rows the same amount.`
      );
    }
  }
}

/**
 * A list can have a `chain` and a `network` column; our own exports do. `evm` and
 * `mainnet` say too little to name a network, and two names must agree.
 */
function readNetwork(chain: string, network: string, row: number): WalletNetwork {
  const given = [chain, network];
  const names = given.filter((n) => !['', 'evm', 'mainnet'].includes(n));
  const unknown = names.find((n) => n !== 'solana' && !(EVM_NETWORKS as string[]).includes(n));
  if (unknown !== undefined || (names.length === 0 && !given.includes('evm'))) {
    throw new CsvError(
      `Row ${row}: unsupported chain "${plain(unknown ?? (chain || network))}" — must be one of: evm, ${EVM_NETWORKS.join(', ')}, solana`
    );
  }
  // `evm` alone has always meant Ethereum mainnet.
  const [name = 'ethereum', other = name] = names;
  if (name !== other || (name === 'solana' && given.includes('evm'))) {
    throw new CsvError(`Row ${row}: chain "${chain}" and network "${network}" disagree`);
  }
  return name as WalletNetwork;
}

/** @throws CsvError with the row number when the list cannot be used as it is. */
export function parseWalletCsv(text: string): WalletList {
  const { delimiter, records } = parseCsvRecords(text);
  const [header, ...rows] = records;
  if (!header) throw new CsvError('The CSV has no wallet rows');

  const names = header.cells.map((h) => h.trim().toLowerCase());
  const column = (...accepted: string[]) => {
    const found = accepted.map((a) => names.indexOf(a)).filter((i) => i >= 0);
    // The first of the accepted columns that has a value in this row.
    return (cells: string[]) => found.map((i) => cells[i]?.trim()).find(Boolean);
  };
  const has = (...accepted: string[]) => accepted.some((a) => names.includes(a));
  if (!has('address', 'wallet_address', 'wallet') || !has('network', 'chain')) {
    throw new CsvError(
      'The CSV needs an `address` and a `chain` column (also accepted: `wallet`, `wallet_address`, `network`). Optional: `label`, `allocation_usd`, `allocation_tokens`.'
    );
  }
  const addressOf = column('address', 'wallet_address', 'wallet');
  const chainOf = column('chain');
  const networkCell = column('network');
  const labelIndex = names.indexOf('label');
  const usdOf = column('allocation_usd');
  const tokensOf = column('allocation_tokens');

  const byKey = new Map<string, { wallet: WalletInput; line: number }>();
  let count = 0;
  let commentedOut = 0;
  for (const { line, cells } of rows) {
    if (cells.every((cell) => cell === '')) continue;
    refuseSeveralLines({ line, cells });
    // A row can be commented out, but a label may also start with #.
    const address = addressOf(cells) ?? '';
    if (cells[0]!.startsWith('#') && (address === '' || address.startsWith('#'))) {
      commentedOut++;
      continue;
    }
    count++;
    if (cells.length > header.cells.length) {
      throw new CsvError(
        `Row ${line}: ${cells.length} cells, but the header has ${header.cells.length}. Put quotes around a value that contains the delimiter.`
      );
    }
    if (!address) throw new CsvError(`Row ${line}: missing address`);

    const network = readNetwork(
      chainOf(cells)?.toLowerCase() ?? '',
      networkCell(cells)?.toLowerCase() ?? '',
      line
    );
    const valid =
      network === 'solana'
        ? SOLANA_ADDRESS.test(address)
        : EVM_ADDRESS.test(address) || isName(address);
    if (!valid) {
      throw new CsvError(`Row ${line}: "${plain(address)}" is not a valid ${network} address`);
    }

    const wallet: WalletInput = {
      // ENS registers emoji without U+FE0F. With it, the name could belong to someone else.
      address: address.replaceAll('\ufe0f', ''),
      chain: addressSpace(network),
      network,
      label: cells[labelIndex] || undefined,
      allocation_usd: parseAmount(usdOf(cells), 'allocation_usd', line, delimiter),
      allocation_tokens: parseAmount(tokensOf(cells), 'allocation_tokens', line, delimiter),
    };
    const first = byKey.get(walletKey(wallet));
    if (first) mergeDuplicate(first.wallet, wallet, `Rows ${first.line} and ${line}`);
    else byKey.set(walletKey(wallet), { wallet, line });
  }
  const wallets = [...byKey.values()].map((entry) => entry.wallet);
  if (count === 0) throw new CsvError('The CSV has no wallet rows');
  return { wallets, duplicatesRemoved: count - wallets.length, commentedOut };
}

/**
 * The duplicate rule again, after ENS: `name.eth` and the address behind it are one
 * wallet. The report lists the address, because a name can move to another owner.
 *
 * @throws CsvError when the two rows give different allocations.
 */
export function mergeResolved<T extends WalletInput & { probe: { resolvedAddress: string } }>(
  probed: T[]
): T[] {
  const byKey = new Map<string, T>();
  for (const w of probed) {
    const key = walletKey({ ...w, address: w.probe.resolvedAddress });
    const first = byKey.get(key);
    if (!first) {
      byKey.set(key, { ...w });
      continue;
    }
    mergeDuplicate(first, w, `${plain(first.address)} and ${plain(w.address)}`);
    // Anyone can point a name at an address, so the row with the address decides.
    if (normalizeAddress(w) === w.probe.resolvedAddress) {
      first.address = w.address;
      first.label = w.label ?? first.label;
    }
  }
  return [...byKey.values()];
}
