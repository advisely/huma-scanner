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

/** The network a wallet is read on. Lists from before networks existed mean Ethereum. */
export function networkOf(w: { chain: Chain; network?: WalletNetwork }): WalletNetwork {
  return w.network ?? (w.chain === 'solana' ? 'solana' : 'ethereum');
}

/** One wallet on one network. The same EVM address on two networks is two wallets. */
export function walletKey(w: { address: string; chain: Chain; network?: WalletNetwork }): string {
  return `${networkOf(w)}:${normalizeAddress(w)}`;
}

/** EVM addresses are the same in any letter case; Solana addresses are not. */
export function normalizeAddress(w: { address: string; chain: Chain }): string {
  return w.chain === 'evm' ? w.address.toLowerCase() : w.address;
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
    readonly status: number | null, // HTTP status; null = RPC-level or network error
    readonly retryable: boolean,
    /** JSON-RPC error code, when the answer carried one. */
    readonly code?: number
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

/**
 * True when the cause is the account or the network, not this wallet: the next
 * wallet will fail the same way, so a scan that sees it again and again must stop.
 */
export function isSystemicFailure(err: unknown): boolean {
  return err instanceof RpcError && (err.retryable || [401, 402, 403].includes(err.status ?? 0));
}

const RPC_TIMEOUT_MS = 30_000;

/** Rate-limit codes that arrive inside an HTTP 200 body (JSON-RPC, Helius, Solana). */
const RATE_LIMIT_CODES = [429, -32429, -32005];

type RpcBody = { result?: unknown; error?: { code?: number; message?: string } } | null;

/** Provider text without the URL and the API key it embeds, and short enough to print. */
function redact(text: string, url: string): string {
  const key = url.split(/[/=]/).at(-1) || url;
  return text
    .replace(/https?:\/\/\S+/g, '<url>')
    .replaceAll(key, '<key>')
    .slice(0, 200);
}

// NOTE (security): the HTTP error body is deliberately NOT included in the thrown
// message. Alchemy/Helius echo the request URL — which embeds the API key — into
// some error responses, and this string surfaces in scan output. Status only.
async function jsonRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  let res: Response;
  let body: RpcBody | undefined;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    if (res.ok) body = (await res.json()) as RpcBody;
  } catch (err) {
    // The code only (ENOTFOUND, TimeoutError): the message can carry the URL.
    const { cause, name } = err as { cause?: { code?: string }; name?: string };
    throw new RpcError(`RPC ${method} network error (${cause?.code ?? name})`, null, true);
  }
  if (!res.ok) {
    throw new RpcError(
      `RPC ${method} HTTP ${res.status}`,
      res.status,
      isRetryableStatus(res.status)
    );
  }
  if (body?.error) {
    if (RATE_LIMIT_CODES.includes(body.error.code ?? 0)) {
      throw new RpcError(`RPC ${method} rate limit`, 429, true);
    }
    // Other RPC-level errors (bad params, method unsupported) are not retryable.
    const { code, message } = body.error;
    const text = redact(String(message ?? 'unknown'), url);
    throw new RpcError(`RPC ${method} error: ${text}`, null, false, code);
  }
  if (body?.result === undefined) {
    throw new RpcError(`RPC ${method} gave no result`, null, true);
  }
  return body.result;
}

// Bounded retry with exponential backoff for transient failures. Non-retryable
// errors (auth, bad params) throw immediately. 5 attempts, 4.5s of waiting at most.
export async function jsonRpcWithRetry(
  url: string,
  method: string,
  params: unknown[],
  maxAttempts = 5
): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await jsonRpc(url, method, params);
    } catch (err) {
      lastErr = err;
      if (!(err instanceof RpcError) || !err.retryable || attempt === maxAttempts) throw err;
      await sleep(300 * 2 ** (attempt - 1)); // 300, 600, 1200, 2400 ms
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
  // An address has no dot, and `0xname.eth` is a name.
  if (name.startsWith('0x') && !name.includes('.')) return name.toLowerCase();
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

  // Accept ENS names (anything with a dot) — resolve via mainnet
  // registry. .eth is the common case; .uni, .luxe, etc. also work through the same registry.
  const looksLikeName = address.includes('.');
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
  const code = await jsonRpcWithRetry(url, 'eth_getCode', [resolved, 'latest']);
  if (typeof code !== 'string') throw unusable('eth_getCode');
  const isEmpty = code === '' || code === '0x' || code === '0x0';
  const isEip7702Delegation = code.toLowerCase().startsWith('0xef0100') && code.length === 48;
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
  ])) as { transfers?: Array<{ from: string; metadata?: { blockTimestamp?: string } }> } | null;
  if (!Array.isArray(inbound?.transfers)) throw unusable('alchemy_getAssetTransfers');

  const firstInbound = inbound.transfers[0];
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
  ])) as { transfers?: Array<{ to: string }> } | null;
  if (!Array.isArray(outbound?.transfers)) throw unusable('alchemy_getAssetTransfers');

  const recipients = outbound.transfers
    .map((t) => t.to?.toLowerCase())
    .filter((x): x is string => Boolean(x));
  const distinctRecipients = Array.from(new Set(recipients)).slice(0, 20);

  // Coarse tx count via Alchemy's getCount (cheap CU).
  const countHex = (await jsonRpcWithRetry(url, 'eth_getTransactionCount', [
    resolved,
    'latest',
  ])) as string;
  const txCount = Number.parseInt(countHex, 16);
  if (Number.isNaN(txCount)) throw unusable('eth_getTransactionCount');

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

/** An answer without the data asked for. Reading it as "none" would make the wallet look clean. */
function unusable(method: string): RpcError {
  return new RpcError(`RPC ${method} gave an unusable answer`, null, false);
}

/** Solana: the transaction exists, and this RPC cannot decode its version. */
const UNSUPPORTED_TRANSACTION_VERSION = -32015;

interface SolanaBalances {
  keys: Array<{ pubkey: string; signer?: boolean }>;
  pre: number[];
  post: number[];
}

/**
 * The accounts of a transaction with their balances before and after. Null only when
 * the RPC cannot decode this version of transaction. Every other failure (quota,
 * network, missing data) fails the wallet.
 */
async function solanaBalances(url: string, signature: string): Promise<SolanaBalances | null> {
  let tx: {
    transaction?: { message?: { accountKeys?: SolanaBalances['keys'] } };
    meta?: { preBalances?: number[]; postBalances?: number[] } | null;
  } | null;
  const read = async () =>
    (await jsonRpcWithRetry(url, 'getTransaction', [
      signature,
      { maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' },
    ])) as typeof tx;
  try {
    tx = await read();
    if (tx === null) {
      // A node that lags behind may have the signature before the transaction.
      await sleep(1000);
      tx = await read();
    }
  } catch (err) {
    if (err instanceof RpcError && err.code === UNSUPPORTED_TRANSACTION_VERSION) return null;
    throw err;
  }
  const keys = tx?.transaction?.message?.accountKeys;
  const pre = tx?.meta?.preBalances;
  const post = tx?.meta?.postBalances;
  if (!Array.isArray(keys) || !Array.isArray(pre) || !Array.isArray(post)) {
    throw unusable('getTransaction');
  }
  return { keys, pre, post };
}

export async function probeSolana(address: string, apiKey: string): Promise<ActivityProbe> {
  const url = `${HELIUS_BASE}/?api-key=${apiKey}`;

  // getSignaturesForAddress: oldest pages first via `before` cursor walking is expensive.
  // For POC, fetch the most recent N and the oldest N separately. The oldest is anchored
  // via `until=null` + `limit=1000` then sort. Limits help us stay within the 1M credit budget.
  const sigs = (await jsonRpcWithRetry(url, 'getSignaturesForAddress', [
    address,
    { limit: 1000 },
  ])) as Array<{ signature: string; blockTime?: number }>;
  if (!Array.isArray(sigs)) throw unusable('getSignaturesForAddress');

  if (sigs.length === 0) {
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
  const first = await solanaBalances(url, firstSig.signature);
  if (first) {
    // The first signer whose balance decreased is the funder candidate.
    const funder = first.keys.find(
      (k, i) => k.pubkey !== address && k.signer && (first.post[i] ?? 0) < (first.pre[i] ?? 0)
    );
    firstInboundFrom = funder?.pubkey ?? null;
  }

  // Recent exit recipients: peek at the most recent ~30 tx and collect any non-self account
  // whose balance increased. Coarse but sufficient for cohort-level overlap detection.
  const recentTop = sigs.slice(0, 30);
  const exitCounts = new Map<string, number>();
  for (const s of recentTop) {
    const tx = await solanaBalances(url, s.signature);
    if (!tx) continue;
    for (const [i, key] of tx.keys.entries()) {
      const delta = (tx.post[i] ?? 0) - (tx.pre[i] ?? 0);
      if (key.pubkey !== address && delta > 1_000_000) {
        // >0.001 SOL gain — counts as a transfer to that account
        exitCounts.set(key.pubkey, (exitCounts.get(key.pubkey) ?? 0) + 1);
      }
    }
    await sleep(140); // pace under 10 RPS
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
