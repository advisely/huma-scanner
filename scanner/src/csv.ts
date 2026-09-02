// CSV input parser for the scanner.
// Handles quoted fields (per RFC 4180), escaped double-quotes (""), CRLF, and
// optional allocation columns for $-at-risk reporting.

import type { WalletInput } from './features.js';
import { EVM_NETWORKS, type WalletNetwork, addressSpace } from './providers.js';

export class CsvError extends Error {}

// RFC-4180-style line parser: respects double-quoted fields containing commas,
// and "" as an escaped double-quote inside a quoted field.
function parseLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else if (ch === '"' && cur.length === 0) {
      inQuotes = true;
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

export function parseCsv(text: string): WalletInput[] {
  // Split on raw CR/LF, then drop blank + comment lines, but preserve commas inside quoted fields.
  const raw = text.split(/\r?\n/);
  const lines = raw.filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (lines.length === 0) return [];

  const header = parseLine(lines[0]!).map((h) => h.toLowerCase());
  const addrIdx = header.indexOf('address');
  const chainIdx = header.indexOf('chain');
  const labelIdx = header.indexOf('label');
  const allocUsdIdx = header.indexOf('allocation_usd');
  const allocTokIdx = header.indexOf('allocation_tokens');

  if (addrIdx < 0 || chainIdx < 0) {
    throw new CsvError(
      'CSV must include `address` and `chain` columns. Optional: `label`, `allocation_usd`, `allocation_tokens`.'
    );
  }

  return lines.slice(1).map((l, i) => {
    const cells = parseLine(l);
    const address = cells[addrIdx];
    const chainRaw = cells[chainIdx]?.toLowerCase();
    if (!address) {
      throw new CsvError(`Row ${i + 2}: missing address`);
    }
    // `evm` stays accepted as an alias for Ethereum mainnet so every existing
    // CSV keeps working; concrete network names route to their own RPC.
    const network = chainRaw === 'evm' ? 'ethereum' : (chainRaw as WalletNetwork);
    if (network !== 'solana' && !(EVM_NETWORKS as string[]).includes(network)) {
      throw new CsvError(
        `Row ${i + 2}: unsupported chain "${chainRaw}" — must be one of: evm, ${EVM_NETWORKS.join(', ')}, solana`
      );
    }
    const allocUsdRaw = allocUsdIdx >= 0 ? cells[allocUsdIdx] : '';
    const allocTokRaw = allocTokIdx >= 0 ? cells[allocTokIdx] : '';
    const allocation_usd = allocUsdRaw ? Number(allocUsdRaw) : undefined;
    const allocation_tokens = allocTokRaw ? Number(allocTokRaw) : undefined;
    return {
      address,
      chain: addressSpace(network),
      network,
      label: labelIdx >= 0 ? cells[labelIdx] || undefined : undefined,
      allocation_usd: Number.isFinite(allocation_usd) ? allocation_usd : undefined,
      allocation_tokens: Number.isFinite(allocation_tokens) ? allocation_tokens : undefined,
    };
  });
}
