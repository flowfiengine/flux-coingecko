// The wiring: CoinGecko + Jupiter + Solana RPC → the pure functions. Never throws: a failed read becomes "not read".
import { poolCandles, tokenInfo, tokenPools, tokenPrice, usingKey } from "./coingecko.js";
import { parseJupiterQuote, parsePrice, parseTokenInfo, parseTopPool, tradeGuard } from "./trade-guard.js";
import { hiddenCostReport, minuteOpen, parseSwap, priceSwap, SOL_MINT } from "./hidden-cost.js";
import { num } from "./util.js";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const rpcUrl = () => process.env.SOLANA_RPC_URL?.trim() || "https://solana-rpc.publicnode.com";

async function getJson(url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function rpc(method, params) {
  const json = await getJson(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return json?.result ?? null;
}

/** Jupiter's best route for spending `amountUsd` USDC on `mint` (keyless lite API). */
async function jupiterQuote(mint, amountUsd) {
  const amount = Math.round(amountUsd * 1e6);
  return parseJupiterQuote(await getJson(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC}&outputMint=${mint}&amount=${amount}&slippageBps=50`));
}

/** FLUX Trade Guard for a USDC buy of `amountUsd` of `mint`. 4 CoinGecko-or-Jupiter calls, in parallel. */
export async function readTradeGuard(mint, amountUsd) {
  const [info, priceJson, pools, quote] = await Promise.all([tokenInfo(mint), tokenPrice(mint), tokenPools(mint), jupiterQuote(mint, amountUsd)]);
  return tradeGuard(mint, amountUsd, { token: parseTokenInfo(info), priceUsd: parsePrice(priceJson, mint), pool: parseTopPool(pools), quote });
}

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

/** CoinGecko's USD price for `mint` at the start of the minute `time` falls in, on `pool`'s minute candles. */
async function priceAt(pool, mint, time) {
  if (!pool) return null;
  const before = Math.floor(time / 60) * 60 + 60;
  const list = (await poolCandles(pool, mint, "minute", before))?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return null;
  const candles = list.map(c => (Array.isArray(c) ? c.map(num) : null)).filter(c => c && c.length >= 5 && c.every(v => v !== null));
  return minuteOpen(candles, time);
}

/**
 * FLUX Hidden Cost for a wallet's newest swaps. null = the wallet's history couldn't be read.
 * Calls: 1 getSignaturesForAddress + up to 25 getTransaction (Solana RPC); 1 pools call per distinct token + SOL,
 * and 1-2 minute-candle calls per swap (CoinGecko).
 */
export async function readHiddenCost(wallet) {
  const sigs = await rpc("getSignaturesForAddress", [wallet, { limit: 40 }]);
  if (!Array.isArray(sigs)) return null;
  const ok = sigs.filter(s => !s.err).slice(0, 25).map(s => s.signature);
  const txs = await inBatches(ok, 5, sig => rpc("getTransaction", [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]));
  // Without a key the public API allows about 30 calls a minute: price fewer swaps rather than fail them all.
  const swaps = txs.map(t => parseSwap(t, wallet)).filter(Boolean).slice(0, usingKey() ? 15 : 5);
  const mints = [...new Set(swaps.map(s => s.mint))];
  const pools = new Map(await Promise.all([SOL_MINT, ...mints].map(async m => [m, parseTopPool(await tokenPools(m))?.address ?? null])));
  const priced = await inBatches(swaps, usingKey() ? 4 : 1, async s => {
    const [token, sol] = await Promise.all([priceAt(pools.get(s.mint), s.mint, s.time), priceAt(pools.get(SOL_MINT), SOL_MINT, s.time)]);
    return priceSwap(s, token, sol, pools.get(s.mint) ?? null);
  });
  return hiddenCostReport(wallet, priced);
}
