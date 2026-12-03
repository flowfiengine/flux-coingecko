import assert from "node:assert/strict";
import { test } from "node:test";
import { hiddenCostReport, minuteOpen, parseSwap, priceSwap, SOL_MINT, TOKEN_ACCOUNT_RENT_SOL } from "../src/hidden-cost.js";

const W = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const TOKEN = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const bal = (mint, amount, decimals = 6, owner = W) => ({ accountIndex: 1, mint, owner, uiTokenAmount: { amount: String(Math.round(amount * 10 ** decimals)), decimals } });
const tx = (o) => ({
  blockTime: 1_796_000_000,
  meta: { err: o.err ?? null, fee: o.fee ?? 5_000, preBalances: [o.lamports?.[0] ?? 5e9], postBalances: [o.lamports?.[1] ?? 5e9], preTokenBalances: o.pre ?? [], postTokenBalances: o.post ?? [] },
  transaction: { signatures: ["SIG1"], message: { accountKeys: (o.keys ?? [W]).map(pubkey => ({ pubkey })) } },
});

test("SOL buy: the fee and the new token account's rent are not counted as the price", () => {
  // Spent 1 SOL on the swap + 0.000005 fee + rent for the new JUP account.
  const spent = 1 + 0.000005 + TOKEN_ACCOUNT_RENT_SOL;
  const s = parseSwap(tx({ lamports: [5e9, Math.round((5 - spent) * 1e9)], post: [bal(TOKEN, 400)] }), W);
  assert.equal(s.side, "buy");
  assert.equal(s.quote, "SOL");
  assert.equal(s.mint, TOKEN);
  assert.equal(s.tokens, 400);
  assert.ok(Math.abs(s.quoteAmount - 1) < 1e-6, String(s.quoteAmount));
  assert.equal(s.feeSol, 0.000005);
});

test("USDC sell, wrapped SOL counted as SOL, and non-swaps are null", () => {
  const sell = parseSwap(tx({ pre: [bal(TOKEN, 100), bal(USDC, 0)], post: [bal(TOKEN, 0), bal(USDC, 49.5)] }), W);
  assert.deepEqual([sell.side, sell.quote, sell.tokens, sell.quoteAmount], ["sell", "USDC", 100, 49.5]);
  const wsol = parseSwap(tx({ lamports: [5e9, 5e9 - 5_000], pre: [bal(SOL_MINT, 2, 9), bal(TOKEN, 0)], post: [bal(SOL_MINT, 1, 9), bal(TOKEN, 300)] }), W);
  assert.deepEqual([wsol.side, wsol.quote, wsol.tokens], ["buy", "SOL", 300]);
  assert.ok(Math.abs(wsol.quoteAmount - 1) < 1e-9);
  assert.equal(parseSwap(tx({ pre: [bal(TOKEN, 10)], post: [bal(TOKEN, 0)] }), W), null, "a plain transfer out");
  assert.equal(parseSwap(tx({ err: { InstructionError: [0, "x"] }, post: [bal(TOKEN, 5)] }), W), null, "failed tx");
  assert.equal(parseSwap(tx({ keys: ["someoneElse"] , post: [bal(TOKEN, 5)] }), W), null, "wallet not in the tx");
  const other = "So1idTokenAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  assert.equal(parseSwap(tx({ pre: [bal(TOKEN, 10), bal(other, 0)], post: [bal(TOKEN, 0), bal(other, 3)] }), W), null, "token for token");
});

const swap = (o = {}) => ({ signature: "S", time: 1_796_000_000, side: "buy", mint: TOKEN, tokens: 400, quote: "USDC", quoteAmount: 103, feeSol: 0.00001, ...o });

test("price a swap: buy paid over market = cost; sell got under market = cost", () => {
  const b = priceSwap(swap(), 0.25, 200, "POOL"); // 400 tokens worth $100 at market, paid $103
  assert.deepEqual([b.valueUsd, b.costUsd, b.costPct, b.feeUsd], [103, 3, 2.91, 0.002]);
  const s = priceSwap(swap({ side: "sell", quoteAmount: 95 }), 0.25, 200, "POOL"); // worth $100, got $95
  assert.deepEqual([s.costUsd, s.costPct], [5, 5.26]);
  const sol = priceSwap(swap({ quote: "SOL", quoteAmount: 0.5 }), 0.25, 200, "POOL"); // $100 paid, $100 worth
  assert.equal(sol.costUsd, 0);
  assert.equal(priceSwap(swap({ quote: "SOL", quoteAmount: 0.5 }), 0.25, null, "POOL").costUsd, null, "no SOL price = not priced");
  assert.equal(priceSwap(swap(), null, 200, null).costUsd, null, "no market price = not priced");
  assert.equal(priceSwap(swap({ quote: "SOL", quoteAmount: 0.005 }), 0.25, 200, "POOL").costUsd, null, "too small to price fairly");
});

test("report: totals only from priced swaps, costliest first", () => {
  const r = hiddenCostReport(W, [priceSwap(swap(), 0.25, 200, "P"), priceSwap(swap({ signature: "S2", side: "sell", quoteAmount: 95 }), 0.25, 200, "P"), priceSwap(swap({ signature: "S3" }), null, 200, null)]);
  assert.deepEqual([r.priced, r.unpriced, r.volumeUsd, r.hiddenCostUsd, r.hiddenCostPct], [2, 1, 198, 8, 4.04]);
  assert.deepEqual(r.worst.map(s => s.signature), ["S2", "S"]);
  assert.match(r.attribution, /CoinGecko/);
});

test("market price at the minute: that candle's open, else the last close within 15 minutes", () => {
  const m = Math.floor(1_796_000_030 / 60) * 60;
  assert.equal(minuteOpen([[m - 60, 1, 1, 1, 1.1, 1], [m, 1.2, 1.3, 1.1, 1.25, 1]], 1_796_000_030), 1.2);
  assert.equal(minuteOpen([[m - 120, 1, 1, 1, 1.05, 1]], 1_796_000_030), 1.05);
  assert.equal(minuteOpen([[m - 3_600, 1, 1, 1, 1.05, 1]], 1_796_000_030), null);
});

test("a real mainnet buy (2 Dec 2026, wrapped SOL → JUP) reads the same amounts as GeckoTerminal's trade record", () => {
  const w = "MfDuWeqSHEqTFVYZ7LoexgAK9dxk7cy4DFJWjWMGVWa";
  const b = (i, mint, amount, d) => ({ accountIndex: i, mint, owner: w, uiTokenAmount: { amount, decimals: d } });
  const real = { blockTime: 1796248241, meta: { err: null, fee: 1332500, preBalances: [294217821475], postBalances: [294216488975],
    preTokenBalances: [b(9, SOL_MINT, "101365857529015", 9), b(12, TOKEN, "1241427892567", 6)], postTokenBalances: [b(9, SOL_MINT, "101344005965952", 9), b(12, TOKEN, "1248083861601", 6)] },
    transaction: { signatures: ["2NSjzwDUgGLc"], message: { accountKeys: [{ pubkey: w }] } } };
  const s = parseSwap(real, w);
  assert.deepEqual([s.side, s.quote], ["buy", "SOL"]);
  assert.ok(Math.abs(s.quoteAmount - 21.851563063) < 1e-9); // GeckoTerminal: from 21.851563063 SOL
  assert.ok(Math.abs(s.tokens - 6655.969034) < 1e-6); // GeckoTerminal: to 6655.969034 JUP
  assert.equal(priceSwap(s, 0.23515053, 71.6266679, "POOL").valueUsd, 1565.15); // GeckoTerminal: $1,565.15
});
