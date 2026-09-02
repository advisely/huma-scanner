// Helius (Solana) + Alchemy (EVM) wrappers.
// POC scope: pulls only what the v0.1 features need (first inbound funder, first activity
// timestamp, recent outbound recipients). Each method is bounded — we don't paginate forever.

import { keccak_256 } from '@noble/hashes/sha3';

const HELIUS_BASE = 'https://mainnet.helius-rpc.com';

/**
 * Alchemy hosts per EVM network. Every one speaks the same `eth_*` JSON-RPC and
 * `alchemy_getAssetTransfers`, so a network costs one map entry — no per-chain
 * probe logic.
 *
 * Each network must be enabled on the operator's Alchemy app or the endpoint
 * answers HTTP 403 "<NET>_MAINNET is not enabled for this app". That is an
 * account setting, not a code path: see `checkEvmNetworks()`, which surfaces it
 * up front instead of mid-scan.
 */
const ALCHEMY_HOSTS = {
  ethereum: 'eth-mainnet',
  base: 'base-mainnet',
  arbitrum: 'arb-mainnet',
  optimism: 'opt-mainnet',
  polygon: 'polygon-mainnet',
  avalanche: 'avax-mainnet',
} as const;

export type EvmNetwork = keyof typeof ALCHEMY_HOSTS;
export const EVM_NETWORKS = Object.keys(ALCHEMY_HOSTS) as EvmNetwork[];

function alchemyUrl(network: EvmNetwork, apiKey: string): string {
  return `https://${ALCHEMY_HOSTS[network]}.g.alchemy.com/v2/${apiKey}`;
}

// ENS registry on mainnet (immutable since deployment). Same address on all
// chains where ENS is mirrored, but resolution only happens against mainnet.
const ENS_REGISTRY = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e';

// Function selectors (first 4 bytes of keccak256 of the signature).
// resolver(bytes32) → 0x0178b8bf
// addr(bytes32)     → 0x3b3b57de
const SEL_RESOLVER = '0x0178b8bf';
const SEL_ADDR = '0x3b3b57de';

/**
 * Address space, NOT the network. Every EVM network shares one address space, so
 * a corpus entry labeled `evm` matches that address on Ethereum, Base, Arbitrum,
 * Avalanche and the rest alike. This is why adding EVM networks costs no new
 * labels, while Solana is a genuinely separate space that needs its own.
 */
export type Chain = 'evm' | 'solana';

/** A concrete network a wallet is scanned on. */
export type WalletNetwork = EvmNetwork | 'solana';

/** The address space a network belongs to — what corpus lookups key on. */
export function addressSpace(network: WalletNetwork): Chain {
  return network === 'solana' ? 'solana' : 'evm';
}
export type AddressType = 'eoa' | 'contract' | 'unknown';

export interface ActivityProbe {
  firstInboundFrom: string | null;
  firstActivityTs: number | null; // unix seconds
  recentOutboundTo: string[]; // last N distinct recipient addresses
  txCount: number;
  chain: Chain;
  resolvedAddress: string; // post-ENS resolution, lowercased for evm
  addressType: AddressType; // 'contract' = smart contract (exchanges, bridges, multisigs); 'eoa' = externally-owned account (a human or bot)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class RpcError extends Error {
  constructor(
    message: string,
    readonly status: number | null, // null = RPC-level error, non-null = HTTP status
    readonly retryable: boolean
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

// 429 (rate limit) and 5xx (upstream) are transient — safe to retry after backoff.
// 4xx (400/401/403) are auth/permission/usage errors — retrying is pointless.
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

// NOTE (security): the HTTP error body is deliberately NOT included in the thrown
// message. Alchemy/Helius echo the request URL — which embeds the API key — into
// some error responses, and this string surfaces in scan output. Status only.
async function jsonRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) {
    throw new RpcError(
      `RPC ${method} HTTP ${res.status}`,
      res.status,
      isRetryableStatus(res.status)
    );
  }
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) {
    // RPC-level errors (bad params, method unsupported) are not retryable.
    throw new RpcError(`RPC ${method} error: ${body.error.message ?? 'unknown'}`, null, false);
  }
  return body.result;
}

// Bounded retry with exponential backoff for transient failures. Non-retryable
// errors (auth, bad params) throw immediately. Max ~3 attempts over ~3s.
export async function jsonRpcWithRetry(
  url: string,
  method: string,
  params: unknown[],
  maxAttempts = 3
): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await jsonRpc(url, method, params);
    } catch (err) {
      lastErr = err;
      if (!(err instanceof RpcError) || !err.retryable || attempt === maxAttempts) throw err;
      await sleep(300 * 2 ** (attempt - 1)); // 300ms, 600ms
    }
  }
  throw lastErr;
}

// ───────────────────────── ENS resolution (mainnet only) ─────────────────────────

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ZERO_BYTES32 = '0x0000000000000000000000000000000000000000000000000000000000000000';

function hex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    out += (b >>> 4).toString(16) + (b & 0x0f).toString(16);
  }
  return out;
}

/**
 * EIP-137 namehash. Recursive keccak256 over label hashes.
 * namehash('') = 0x000...000
 * namehash('eth') = keccak256(namehash('') || keccak256('eth'))
 * namehash('vitalik.eth') = keccak256(namehash('eth') || keccak256('vitalik'))
 */
export function namehash(name: string): string {
  let node = new Uint8Array(32); // all zeros
  if (name.length === 0) return `0x${hex(node)}`;
  const labels = name.toLowerCase().split('.');
  for (let i = labels.length - 1; i >= 0; i--) {
    const labelHash = keccak_256(new TextEncoder().encode(labels[i]!));
    const concat = new Uint8Array(64);
    concat.set(node, 0);
    concat.set(labelHash, 32);
    node = keccak_256(concat);
  }
  return `0x${hex(node)}`;
}

export class EnsResolutionError extends Error {}

/**
 * Resolve `name.eth` (or any ENS name) to a 0x address via the mainnet registry.
 * Returns lowercased hex. Throws EnsResolutionError on unresolvable name.
 *
 * Two RPC calls (eth_call):
 *   1. ENS registry: resolver(node) → resolver address
 *   2. Resolver: addr(node) → 0x address
 *
 * Only attempts to resolve .eth and other dot-suffixed names; raw 0x addresses
 * are returned lowercased without an RPC call.
 */
export async function resolveEns(name: string, alchemyKey: string): Promise<string> {
  if (name.startsWith('0x')) return name.toLowerCase();
  if (!name.includes('.')) {
    throw new EnsResolutionError(`Not a valid ENS name or 0x address: "${name}"`);
  }

  const url = alchemyUrl('ethereum', alchemyKey); // ENS resolves on mainnet only
  const node = namehash(name);

  // Step 1: registry.resolver(node) — pad node to 32 bytes (it already is)
  const resolverResp = (await jsonRpcWithRetry(url, 'eth_call', [
    { to: ENS_REGISTRY, data: SEL_RESOLVER + node.slice(2) },
    'latest',
  ])) as string;
  if (!resolverResp || resolverResp === '0x') {
    throw new EnsResolutionError(`ENS name "${name}" has no resolver`);
  }
  // Last 20 bytes (40 hex chars) of the 32-byte response is the address
  const resolverAddr = `0x${resolverResp.slice(-40)}`;
  if (resolverAddr === ZERO_ADDRESS) {
    throw new EnsResolutionError(`ENS name "${name}" has no resolver`);
  }

  // Step 2: resolver.addr(node)
  const addrResp = (await jsonRpcWithRetry(url, 'eth_call', [
    { to: resolverAddr, data: SEL_ADDR + node.slice(2) },
    'latest',
  ])) as string;
  if (!addrResp || addrResp === '0x' || addrResp === ZERO_BYTES32) {
    throw new EnsResolutionError(`ENS name "${name}" does not resolve to an address`);
  }
  const resolved = `0x${addrResp.slice(-40)}`;
  if (resolved === ZERO_ADDRESS) {
    throw new EnsResolutionError(`ENS name "${name}" resolves to the zero address`);
  }
  return resolved.toLowerCase();
}

// ───────────────────────── EVM (Alchemy) ─────────────────────────

export async function probeEvm(
  address: string,
  apiKey: string,
  network: EvmNetwork = 'ethereum'
): Promise<ActivityProbe> {
  const url = alchemyUrl(network, apiKey);

  // Accept ENS names (anything not starting with 0x and containing a dot) — resolve via mainnet
  // registry. .eth is the common case; .uni, .luxe, etc. also work through the same registry.
  const looksLikeName = !address.startsWith('0x') && address.includes('.');
  const resolved = looksLikeName ? await resolveEns(address, apiKey) : address.toLowerCase();

  // CHEAP CHECK FIRST: is this a contract? `eth_getCode` returns '0x' for EOAs,
  // bytecode for contracts.
  //
  // EIP-7702 wrinkle: as of Pectra (2024–2025), EOAs can attach delegated code
  // pointing at a smart-wallet implementation. That code is exactly:
  //   "0x" + "ef0100" + 40-hex-char target address = 48 chars total.
  // These addresses are STILL EOAs (humans/bots), just with a smart-wallet attachment.
  // Treat them as EOA so we don't false-flag every smart-wallet user as a contract.
  //
  // Contracts (exchanges, bridges, multisigs, ERC20s) are not humans and shouldn't be
  // scored on the human-likeness scale.
  const code = (await jsonRpcWithRetry(url, 'eth_getCode', [resolved, 'latest'])) as string;
  const isEmpty = !code || code === '0x' || code === '0x0';
  const isEip7702Delegation =
    typeof code === 'string' && code.toLowerCase().startsWith('0xef0100') && code.length === 48;
  const isContract = !isEmpty && !isEip7702Delegation;

  if (isContract) {
    await sleep(120);
    return {
      firstInboundFrom: null,
      firstActivityTs: null,
      recentOutboundTo: [],
      txCount: 0,
      chain: 'evm',
      resolvedAddress: resolved,
      addressType: 'contract',
    };
  }

  // Earliest inbound transfer → identifies the funder.
  const inbound = (await jsonRpcWithRetry(url, 'alchemy_getAssetTransfers', [
    {
      fromBlock: '0x0',
      toBlock: 'latest',
      toAddress: resolved,
      category: ['external', 'erc20'],
      withMetadata: true,
      excludeZeroValue: true,
      maxCount: '0x14', // 20
      order: 'asc',
    },
  ])) as { transfers?: Array<{ from: string; metadata?: { blockTimestamp?: string } }> };

  const firstInbound = inbound.transfers?.[0];
  const firstInboundFrom = firstInbound?.from?.toLowerCase() ?? null;
  const firstActivityTs = firstInbound?.metadata?.blockTimestamp
    ? Math.floor(new Date(firstInbound.metadata.blockTimestamp).getTime() / 1000)
    : null;

  // Recent outbound — the exit signal.
  const outbound = (await jsonRpcWithRetry(url, 'alchemy_getAssetTransfers', [
    {
      fromBlock: '0x0',
      toBlock: 'latest',
      fromAddress: resolved,
      category: ['external', 'erc20'],
      excludeZeroValue: true,
      maxCount: '0x32', // 50
      order: 'desc',
    },
  ])) as { transfers?: Array<{ to: string }> };

  const recipients = (outbound.transfers ?? [])
    .map((t) => t.to?.toLowerCase())
    .filter((x): x is string => Boolean(x));
  const distinctRecipients = Array.from(new Set(recipients)).slice(0, 20);

  // Coarse tx count via Alchemy's getCount (cheap CU).
  const countHex = (await jsonRpcWithRetry(url, 'eth_getTransactionCount', [
    resolved,
    'latest',
  ])) as string;
  const txCount = Number.parseInt(countHex, 16);

  await sleep(120); // be polite to the free tier
  return {
    firstInboundFrom,
    firstActivityTs,
    recentOutboundTo: distinctRecipients,
    txCount,
    chain: 'evm',
    resolvedAddress: resolved,
    addressType: 'eoa',
  };
}

// ─────────────────────── Solana (Helius) ───────────────────────

export async function probeSolana(address: string, apiKey: string): Promise<ActivityProbe> {
  const url = `${HELIUS_BASE}/?api-key=${apiKey}`;

  // getSignaturesForAddress: oldest pages first via `before` cursor walking is expensive.
  // For POC, fetch the most recent N and the oldest N separately. The oldest is anchored
  // via `until=null` + `limit=1000` then sort. Limits help us stay within the 1M credit budget.
  const sigs = (await jsonRpcWithRetry(url, 'getSignaturesForAddress', [
    address,
    { limit: 1000 },
  ])) as Array<{ signature: string; blockTime?: number }>;

  if (!sigs || sigs.length === 0) {
    return {
      firstInboundFrom: null,
      firstActivityTs: null,
      recentOutboundTo: [],
      txCount: 0,
      chain: 'solana',
      resolvedAddress: address,
      addressType: 'unknown',
    };
  }

  const sortedAsc = [...sigs].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0));
  const firstSig = sortedAsc[0]!;
  const firstActivityTs = firstSig.blockTime ?? null;

  // Resolve first inbound funder: fetch the first transaction and find an Account that
  // transferred SOL into our address.
  let firstInboundFrom: string | null = null;
  try {
    const firstTx = (await jsonRpcWithRetry(url, 'getTransaction', [
      firstSig.signature,
      { maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' },
    ])) as {
      transaction?: { message?: { accountKeys?: Array<{ pubkey: string; signer?: boolean }> } };
      meta?: { preBalances?: number[]; postBalances?: number[] };
    } | null;

    const keys = firstTx?.transaction?.message?.accountKeys ?? [];
    const pre = firstTx?.meta?.preBalances ?? [];
    const post = firstTx?.meta?.postBalances ?? [];
    // The first signer whose balance decreased is the funder candidate.
    for (let i = 0; i < keys.length; i++) {
      const delta = (post[i] ?? 0) - (pre[i] ?? 0);
      if (keys[i]?.pubkey !== address && keys[i]?.signer && delta < 0) {
        firstInboundFrom = keys[i].pubkey;
        break;
      }
    }
  } catch {
    // First-tx parse can fail on edge cases (e.g., old versioned txs). Leave funder null.
  }

  // Recent exit recipients: peek at the most recent ~30 tx and collect any non-self account
  // whose balance increased. Coarse but sufficient for cohort-level overlap detection.
  const recentTop = sigs.slice(0, 30);
  const exitCounts = new Map<string, number>();
  for (const s of recentTop) {
    try {
      const tx = (await jsonRpcWithRetry(url, 'getTransaction', [
        s.signature,
        { maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' },
      ])) as {
        transaction?: { message?: { accountKeys?: Array<{ pubkey: string }> } };
        meta?: { preBalances?: number[]; postBalances?: number[] };
      } | null;
      const keys = tx?.transaction?.message?.accountKeys ?? [];
      const pre = tx?.meta?.preBalances ?? [];
      const post = tx?.meta?.postBalances ?? [];
      for (let i = 0; i < keys.length; i++) {
        const delta = (post[i] ?? 0) - (pre[i] ?? 0);
        if (keys[i]?.pubkey !== address && delta > 1_000_000) {
          // >0.001 SOL gain — counts as a transfer to that account
          exitCounts.set(keys[i].pubkey, (exitCounts.get(keys[i].pubkey) ?? 0) + 1);
        }
      }
      await sleep(140); // pace under 10 RPS
    } catch {
      // ignore individual tx parse failures
    }
  }

  const recentOutboundTo = [...exitCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([addr]) => addr);

  return {
    firstInboundFrom,
    firstActivityTs,
    recentOutboundTo,
    txCount: sigs.length,
    chain: 'solana',
    resolvedAddress: address,
    addressType: 'eoa', // POC: Solana contract/program detection is more involved (executable flag on account); deferred
  };
}

// ───────────────────────── Dispatcher ─────────────────────────

export async function probe(
  address: string,
  network: WalletNetwork,
  keys: { helius: string; alchemy: string }
): Promise<ActivityProbe> {
  if (network === 'solana') return probeSolana(address, keys.helius);
  return probeEvm(address, keys.alchemy, network);
}

// ───────────────────────── Network preflight ─────────────────────────

export interface NetworkStatus {
  network: EvmNetwork;
  enabled: boolean;
  detail: string;
}

/**
 * Probe each EVM network for reachability on THIS operator's Alchemy key.
 *
 * Alchemy gates networks per app: a key with only Ethereum enabled answers
 * HTTP 403 "<NET>_MAINNET is not enabled for this app" for everything else.
 * Discovering that 40 minutes into a scan — as a per-wallet probe failure that
 * looks like a transient RPC error — is the failure mode this prevents. Enable
 * networks at dashboard.alchemy.com -> your app -> Networks.
 *
 * One cheap `eth_blockNumber` per network; never logs the URL (it embeds the key).
 */
export async function checkEvmNetworks(
  apiKey: string,
  networks: EvmNetwork[] = EVM_NETWORKS
): Promise<NetworkStatus[]> {
  return Promise.all(
    networks.map(async (network): Promise<NetworkStatus> => {
      try {
        const res = await fetch(alchemyUrl(network, apiKey), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        });
        if (!res.ok) {
          return {
            network,
            enabled: false,
            detail: res.status === 403 ? 'not enabled on this Alchemy app' : `HTTP ${res.status}`,
          };
        }
        const body = (await res.json()) as { result?: string; error?: { message?: string } };
        if (body.error)
          return { network, enabled: false, detail: body.error.message ?? 'rpc error' };
        return {
          network,
          enabled: true,
          detail: `head ${Number.parseInt(body.result ?? '0x0', 16)}`,
        };
      } catch (err) {
        return {
          network,
          enabled: false,
          detail: err instanceof Error ? err.message.slice(0, 60) : 'unreachable',
        };
      }
    })
  );
}
