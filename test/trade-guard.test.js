import assert from "node:assert/strict";
import { test } from "node:test";
import { guardText, paidPrice, parseJupiterQuote, parsePrice, parseTokenInfo, parseTopPool, quoteGap, tradeGuard } from "../src/trade-guard.js";

const MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const token = (o = {}) => ({ symbol: "JUP", decimals: 6, mintAuthority: "no", freezeAuthority: "no", honeypot: null, top10Pct: 40, holders: 825236, gtScore: 89.6, ...o });
const pool = (o = {}) => ({ address: "POOL", name: "JUP / USDC", dex: "meteora", liquidityUsd: 1_600_000, changeH1: -0.8, ...o });
// $100 buys 425.0 JUP at $0.2353 market = paid $0.2353: no gap.
const fair = { outAtomic: 425_000_000, priceImpactPct: 0.1 };

test("parses CoinGecko's real response shapes (token info, price, pools) and Jupiter's quote", () => {
  const info = { data: { attributes: { symbol: "JUP", decimals: 6, mint_authority: "no", freeze_authority: "no", is_honeypot: "unknown", gt_score: 89.61,
    holders: { count: 825236, distribution_percentage: { top_10: "64.6286" } } } } };
  assert.deepEqual(parseTokenInfo(info), { symbol: "JUP", decimals: 6, mintAuthority: "no", freezeAuthority: "no", honeypot: null, top10Pct: 64.6286, holders: 825236, gtScore: 89.61 });
  assert.equal(parseTokenInfo({ status: { error_code: 429 } }), null);
  assert.equal(parsePrice({ data: { attributes: { token_prices: { [MINT.toLowerCase()]: "0.4213" } } } }, MINT), 0.4213);
  assert.equal(parsePrice({ data: { attributes: { token_prices: { [MINT]: "0" } } } }, MINT), null);
  assert.deepEqual(parseJupiterQuote({ outAmount: "425000000", priceImpactPct: "0.001" }), { outAtomic: 425_000_000, priceImpactPct: 0.1 });
  assert.equal(parseJupiterQuote({ error: "no route" }), null);
});

test("pool: the most traded pool, not a spoofed one with a giant reserve (real case, SOL, 2 Dec 2026)", () => {
  const pools = { data: [
    { attributes: { address: "S", name: "MONERO / SOL", reserve_in_usd: "2245781264", volume_usd: { h24: "1790" }, price_change_percentage: { h1: "0" } }, relationships: { dex: { data: { id: "raydium" } } } },
    { attributes: { address: "B", name: "SOL / USDC", reserve_in_usd: "18825400", volume_usd: { h24: "68248053" }, price_change_percentage: { h1: "0.4" } }, relationships: { dex: { data: { id: "orca" } } } },
  ] };
  assert.deepEqual(parseTopPool(pools), { address: "B", name: "SOL / USDC", dex: "orca", liquidityUsd: 18825400, changeH1: 0.4 });
  assert.equal(parseTopPool({ data: [] }), null);
});

test("paid price and the gap against CoinGecko's market price", () => {
  assert.equal(paidPrice(100, 400_000_000, 6), 0.25);
  assert.equal(paidPrice(100, null, 6), null);
  assert.equal(quoteGap(0.275, 0.25), 10);
  assert.equal(quoteGap(0.25, null), null);
});

test("GO when nothing stands against the buy, with every number sourced", () => {
  const g = tradeGuard(MINT, 100, { token: token(), priceUsd: 100 / 425, pool: pool(), quote: fair });
  assert.equal(g.verdict, "GO");
  assert.deepEqual(g.reasons, []);
  assert.ok(g.evidence.every(e => e.url.startsWith("https://")));
  assert.ok(g.evidence.some(e => e.label === "Market price" && e.source === "CoinGecko"));
  assert.ok(g.evidence.some(e => e.label === "Most traded pool (meteora)"));
  assert.match(g.attribution, /CoinGecko/);
});

test("STOP: paying 10%+ over market, an active mint or freeze authority, a honeypot, or a 5%+ price impact", () => {
  const over = tradeGuard(MINT, 100, { token: token(), priceUsd: 0.2, pool: pool(), quote: { outAtomic: 440_000_000, priceImpactPct: 0.1 } }); // paid $0.227
  assert.equal(over.verdict, "STOP");
  assert.match(over.reasons[0], /pays 14% above CoinGecko's market price/);
  assert.equal(tradeGuard(MINT, 100, { token: token({ mintAuthority: "yes" }), priceUsd: 100 / 425, pool: pool(), quote: fair }).verdict, "STOP");
  assert.equal(tradeGuard(MINT, 100, { token: token({ freezeAuthority: "yes" }), priceUsd: 100 / 425, pool: pool(), quote: fair }).verdict, "STOP");
  assert.equal(tradeGuard(MINT, 100, { token: token({ honeypot: "yes" }), priceUsd: 100 / 425, pool: pool(), quote: fair }).verdict, "STOP");
  assert.equal(tradeGuard(MINT, 10_000, { token: token(), priceUsd: 10_000 / 42_500, pool: pool(), quote: { outAtomic: 42_500_000_000, priceImpactPct: 6 } }).verdict, "STOP");
});

test("CAUTION: concentrated holders, a thin pool, a low score, or data that couldn't be read (said, never guessed)", () => {
  assert.equal(tradeGuard(MINT, 100, { token: token({ top10Pct: 65 }), priceUsd: 100 / 425, pool: pool(), quote: fair }).verdict, "CAUTION");
  assert.equal(tradeGuard(MINT, 100, { token: token(), priceUsd: 100 / 425, pool: pool({ liquidityUsd: 4_000 }), quote: fair }).verdict, "CAUTION");
  const unread = tradeGuard(MINT, 100, { token: null, priceUsd: null, pool: null, quote: null });
  assert.equal(unread.verdict, "CAUTION");
  assert.ok(unread.reasons.includes("CoinGecko's data couldn't be read for this token."));
  assert.ok(unread.reasons.includes("No Jupiter route for this buy right now."));
});

test("the text answer an agent reads carries the verdict, evidence, attribution and the never-signs line", () => {
  const t = guardText(tradeGuard(MINT, 100, { token: token(), priceUsd: 100 / 425, pool: pool(), quote: fair }));
  assert.match(t, /^FLUX Trade Guard: GO/);
  assert.match(t, /Market price: \$0\.2353 \(CoinGecko: https:\/\/www\.geckoterminal\.com\/solana\/tokens\//);
  assert.match(t, /Market data by CoinGecko/);
  assert.match(t, /FLUX never signs or places a trade/);
});
