// FLUX Hidden Cost. PURE: no network, no clock.
//
// For a Solana wallet's recent swaps: what each fill really cost compared with CoinGecko's market price at that minute.
// A buy that paid $103 for tokens the market valued at $100 cost $3 in slippage, price impact and route fees, money
// most traders never see. Every number links to its source: the transaction on Solscan, the candle's pool on
// GeckoTerminal. A swap that can't be priced is said, never guessed. Read only: it never signs or trades.
import { ATTRIBUTION, round } from "./util.js";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const QUOTES = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
};

/** One swap the wallet made: quote (SOL, USDC, USDT) for a token, or back. */
/** Rent-exempt deposit for a standard token account (165 bytes). */
export const TOKEN_ACCOUNT_RENT_SOL = 0.00203928;
const hasAccount = (list, wallet, mint) => (list ?? []).some(b => b.owner === wallet && b.mint === mint);

/** The wallet's change per mint in this transaction (whole tokens). PURE. */
function tokenDeltas(meta, wallet) {
  const out = new Map();
  const add = (list, sign) => {
    for (const b of list ?? []) {
      if (b.owner !== wallet || !b.mint || !b.uiTokenAmount?.amount) continue;
      const dec = b.uiTokenAmount.decimals ?? 0;
      const n = Number(b.uiTokenAmount.amount) / 10 ** dec;
      if (Number.isFinite(n)) out.set(b.mint, (out.get(b.mint) ?? 0) + sign * n);
    }
  };
  add(meta.postTokenBalances, 1);
  add(meta.preTokenBalances, -1);
  return out;
}

/**
 * The swap in one parsed transaction (getTransaction, jsonParsed), from the wallet's own balance changes: exactly one
 * non-quote token moved one way and one quote (SOL incl. wrapped SOL, USDC, USDT) the other. Anything else (transfers,
 * LP moves, token-for-token, failed txs) is null: not a swap this report can price honestly. PURE.
 */
export function parseSwap(tx, wallet) {
  const t = tx;
  const meta = t?.meta;
  const sig = t?.transaction?.signatures?.[0];
  if (!t || !meta || meta.err || !sig || !t.blockTime) return null;
  const keys = (t.transaction?.message?.accountKeys ?? []).map(k => typeof k === "string" ? k : k.pubkey ?? "");
  const idx = keys.indexOf(wallet);
  if (idx < 0) return null;
  const fee = (meta.fee ?? 0) / 1e9;
  const lamports = ((meta.postBalances?.[idx] ?? 0) - (meta.preBalances?.[idx] ?? 0)) / 1e9;
  const deltas = tokenDeltas(meta, wallet);
  // SOL moved by the swap = native change (fee given back, it is counted apart) + wrapped SOL change, without the
  // rent of a token account the swap opened (a first buy pays it) or closed (a full sell gets it back): rent is a
  // deposit, not a trading cost.
  const opened = [...deltas.keys()].filter(m => m !== SOL_MINT && !QUOTES[m] && hasAccount(meta.postTokenBalances, wallet, m) && !hasAccount(meta.preTokenBalances, wallet, m)).length;
  const closed = [...deltas.keys()].filter(m => m !== SOL_MINT && !QUOTES[m] && hasAccount(meta.preTokenBalances, wallet, m) && !hasAccount(meta.postTokenBalances, wallet, m)).length;
  const sol = lamports + fee + (deltas.get(SOL_MINT) ?? 0) + (opened - closed) * TOKEN_ACCOUNT_RENT_SOL;
  deltas.delete(SOL_MINT);
  const tokens = [...deltas].filter(([m, v]) => !QUOTES[m] && Math.abs(v) > 0);
  const stables = [...deltas].filter(([m, v]) => QUOTES[m] && Math.abs(v) > 1e-6);
  if (tokens.length !== 1) return null;
  const [mint, tokenDelta] = tokens[0];
  let quote;
  let quoteDelta;
  if (stables.length === 1 && Math.abs(sol) < 0.01) { quote = QUOTES[stables[0][0]]; quoteDelta = stables[0][1]; }
  else if (stables.length === 0 && Math.abs(sol) >= 0.0005) { // dust (fee rounding, tips) is not a swap
    quote = "SOL"; quoteDelta = sol;
  } else return null;
  // A buy: quote out, token in. A sell: token out, quote in.
  if (tokenDelta > 0 && quoteDelta < 0) return { signature: sig, time: t.blockTime, side: "buy", mint, tokens: tokenDelta, quote, quoteAmount: -quoteDelta, feeSol: fee };
  if (tokenDelta < 0 && quoteDelta > 0) return { signature: sig, time: t.blockTime, side: "sell", mint, tokens: -tokenDelta, quote, quoteAmount: quoteDelta, feeSol: fee };
  return null;
}

/** Swaps under this many SOL aren't priced: rent and fee rounding would be a large share of them. */
export const MIN_SOL_SWAP = 0.01;


/**
 * Prices one swap: `tokenPriceUsd` is CoinGecko's price for the token at the start of that minute, `solPriceUsd` the same
 * for SOL (needed when the quote or the fee is SOL). Buy cost = what was paid − what the tokens were worth at market;
 * sell cost = what the tokens were worth − what was received. PURE.
 */
export function priceSwap(s, tokenPriceUsd, solPriceUsd, pool) {
  const quoteUsd = s.quote === "SOL" ? (solPriceUsd && solPriceUsd > 0 ? solPriceUsd : null) : 1;
  const tooSmall = s.quote === "SOL" && s.quoteAmount < MIN_SOL_SWAP;
  const valueUsd = quoteUsd === null || tooSmall ? null : s.quoteAmount * quoteUsd;
  const market = tokenPriceUsd && tokenPriceUsd > 0 ? tokenPriceUsd : null;
  const fill = valueUsd !== null && s.tokens > 0 ? valueUsd / s.tokens : null;
  const atMarket = market !== null ? s.tokens * market : null;
  const costUsd = valueUsd !== null && atMarket !== null ? round(s.side === "buy" ? valueUsd - atMarket : atMarket - valueUsd) : null;
  const costPct = costUsd !== null && valueUsd ? round((costUsd / valueUsd) * 100) : null;
  const feeUsd = solPriceUsd && solPriceUsd > 0 ? round(s.feeSol * solPriceUsd, 4) : null;
  return { ...s, valueUsd: valueUsd === null ? null : round(valueUsd), marketPriceUsd: market, fillPriceUsd: fill, costUsd, costPct, feeUsd, pool };
}

/** The report from priced swaps (newest first). Unpriced swaps are listed and counted, never in the totals. PURE. */
export function hiddenCostReport(wallet, swaps) {
  const priced = swaps.filter(s => s.costUsd !== null && s.valueUsd !== null);
  const volumeUsd = round(priced.reduce((a, s) => a + (s.valueUsd ?? 0), 0));
  const hiddenCostUsd = round(priced.reduce((a, s) => a + (s.costUsd ?? 0), 0));
  return {
    wallet,
    swaps,
    priced: priced.length,
    unpriced: swaps.length - priced.length,
    volumeUsd,
    hiddenCostUsd,
    hiddenCostPct: volumeUsd > 0 ? round((hiddenCostUsd / volumeUsd) * 100) : null,
    feesUsd: round(swaps.reduce((a, s) => a + (s.feeUsd ?? 0), 0)),
    worst: [...priced].sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0)).filter(s => (s.costUsd ?? 0) > 0).slice(0, 3),
    attribution: ATTRIBUTION,
  };
}

/** CoinGecko pool candles → the price at the start of the minute `time` falls in (that candle's open). PURE. */
export function minuteOpen(candles, time) {
  const minute = Math.floor(time / 60) * 60;
  const exact = candles.find(c => c[0] === minute);
  if (exact && exact[1] > 0) return exact[1];
  // No trade in that pool that minute: the last close before it (within 15 minutes) is the market price.
  const before = candles.filter(c => c[0] < minute && c[0] >= minute - 900 && c[4] > 0).sort((a, b) => b[0] - a[0])[0];
  return before ? before[4] : null;
}

