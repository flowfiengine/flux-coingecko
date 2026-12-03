// FLUX Trade Guard. PURE: no network, no clock.
//
// Before a buy, an AI agent (or a person) asks: GO, CAUTION or STOP? Trade Guard answers from data, never from vibes:
//  - the quote gap: what this buy really pays per token on Jupiter's best route vs CoinGecko's market price;
//  - CoinGecko's token info: mint and freeze authority, honeypot flag, holder concentration, GeckoTerminal score;
//  - CoinGecko's most traded pool: liquidity and the last hour;
//  - Jupiter's price impact for this size.
// Every number comes back with its source and a link. A fact that couldn't be read is said, never guessed.
// It never signs, places or blocks a trade.
import { ATTRIBUTION, compactUsd, num, obj, poolUrl, price, tokenUrl } from "./util.js";

export const RULES = {
  stopGapPct: 10, cautionGapPct: 3, oddBelowPct: -10, // paid vs CoinGecko's market price
  stopImpactPct: 5, cautionImpactPct: 2, // Jupiter price impact for this size
  cautionTop10Pct: 60, // share of supply held by the 10 biggest wallets
  cautionLiquidityUsd: 10_000, // most traded pool
  cautionGtScore: 30, // GeckoTerminal score, 0-100
};

const flag = v => (v === "yes" || v === "no" ? v : null);

/** CoinGecko /networks/solana/tokens/{mint}/info → token facts. null = not a token answer. */
export function parseTokenInfo(json) {
  const a = obj(obj(obj(json)?.data)?.attributes);
  if (!a) return null;
  const holders = obj(a.holders);
  return {
    symbol: typeof a.symbol === "string" ? a.symbol : null,
    decimals: num(a.decimals),
    mintAuthority: flag(a.mint_authority),
    freezeAuthority: flag(a.freeze_authority),
    honeypot: flag(a.is_honeypot),
    top10Pct: num(obj(holders?.distribution_percentage)?.top_10),
    holders: num(holders?.count),
    gtScore: num(a.gt_score),
  };
}

/** CoinGecko /simple/networks/solana/token_price/{mint} → USD price, or null. */
export function parsePrice(json, mint) {
  const prices = obj(obj(obj(obj(json)?.data)?.attributes)?.token_prices);
  if (!prices) return null;
  const hit = Object.entries(prices).find(([k]) => k.toLowerCase() === mint.toLowerCase());
  const p = hit ? num(hit[1]) : null;
  return p !== null && p > 0 ? p : null;
}

/**
 * CoinGecko /networks/solana/tokens/{mint}/pools → the MOST TRADED pool (24h volume; reserve breaks ties).
 * Not the biggest reserve: a spoofed pool can claim billions in reserve with no trades and stale candles
 * (seen live on SOL on 2 Dec 2026: "MONERO / SOL", $2.2B reserve, no trade for 13 minutes).
 */
export function parseTopPool(json) {
  const list = obj(json)?.data;
  if (!Array.isArray(list)) return null;
  let best = null;
  let bestVol = -1;
  for (const p of list) {
    const a = obj(obj(p)?.attributes);
    if (!a || typeof a.address !== "string") continue;
    const dex = obj(obj(obj(obj(p)?.relationships)?.dex)?.data)?.id;
    const pool = {
      address: a.address,
      name: typeof a.name === "string" ? a.name : null,
      dex: typeof dex === "string" ? dex : null,
      liquidityUsd: num(a.reserve_in_usd),
      changeH1: num(obj(a.price_change_percentage)?.h1),
    };
    const vol = num(obj(a.volume_usd)?.h24) ?? -1;
    if (!best || vol > bestVol || (vol === bestVol && (pool.liquidityUsd ?? -1) > (best.liquidityUsd ?? -1))) {
      best = pool;
      bestVol = vol;
    }
  }
  return best;
}

/** Jupiter quote → { outAtomic, priceImpactPct }, or null. */
export function parseJupiterQuote(json) {
  const o = obj(json);
  const out = num(o?.outAmount);
  if (out === null || !(out > 0)) return null;
  const impact = num(o?.priceImpactPct);
  return { outAtomic: out, priceImpactPct: impact === null ? null : Math.round(Math.abs(impact) * 1e6) / 1e4 };
}

/** Price per token a buy of `spentUsd` pays when it receives `outAtomic` base units. */
export function paidPrice(spentUsd, outAtomic, decimals) {
  if (outAtomic == null || decimals == null || !(outAtomic > 0) || !(spentUsd > 0) || decimals < 0 || decimals > 18) return null;
  return spentUsd / (outAtomic / 10 ** decimals);
}

/** Percent the paid price sits above the market price (negative = below). */
export function quoteGap(paid, market) {
  if (paid == null || market == null || !(market > 0)) return null;
  return Math.round((paid / market - 1) * 10_000) / 100;
}

const pct = v => `${Math.abs(v) < 10 ? Math.abs(v).toFixed(1) : Math.abs(v).toFixed(0)}%`;
const yesNo = (f, yes, no) => (f === "yes" ? yes : f === "no" ? no : "not given");

/**
 * The verdict for a buy of `amountUsd` (paid in USDC) of `mint`.
 * `read` = { token, priceUsd, pool, quote } from parseTokenInfo / parsePrice / parseTopPool / parseJupiterQuote.
 */
export function tradeGuard(mint, amountUsd, read) {
  const { token = null, priceUsd: market = null, pool = null, quote = null } = read ?? {};
  const paid = paidPrice(amountUsd, quote?.outAtomic ?? null, token?.decimals ?? null);
  const gap = quoteGap(paid, market);
  const impact = quote?.priceImpactPct ?? null;
  const stop = [];
  const caution = [];

  if (gap !== null && gap >= RULES.stopGapPct) stop.push(`This buy pays ${pct(gap)} above CoinGecko's market price (${price(paid)} vs ${price(market)} per token).`);
  else if (gap !== null && gap >= RULES.cautionGapPct) caution.push(`This buy pays ${pct(gap)} above CoinGecko's market price (${price(paid)} vs ${price(market)} per token).`);
  else if (gap !== null && gap <= RULES.oddBelowPct) caution.push(`The swap quote is ${pct(gap)} below CoinGecko's market price: one of the two is off, check again.`);
  if (token?.mintAuthority === "yes") stop.push("CoinGecko: mint authority is still active (more tokens can be created).");
  if (token?.freezeAuthority === "yes") stop.push("CoinGecko: freeze authority is still active (your tokens can be frozen).");
  if (token?.honeypot === "yes") stop.push("CoinGecko flags this token as a honeypot (you may not be able to sell).");
  if (impact !== null && impact >= RULES.stopImpactPct) stop.push(`A ${compactUsd(amountUsd)} buy moves the price ${pct(impact)} (Jupiter).`);
  else if (impact !== null && impact >= RULES.cautionImpactPct) caution.push(`A ${compactUsd(amountUsd)} buy moves the price ${pct(impact)} (Jupiter).`);
  if (token?.top10Pct != null && token.top10Pct >= RULES.cautionTop10Pct) caution.push(`The 10 biggest wallets hold ${token.top10Pct.toFixed(0)}% of supply.`);
  if (pool?.liquidityUsd != null && pool.liquidityUsd < RULES.cautionLiquidityUsd) caution.push(`Thin market: ${compactUsd(pool.liquidityUsd)} in the most traded pool.`);
  if (token?.gtScore != null && token.gtScore < RULES.cautionGtScore) caution.push(`GeckoTerminal score is ${Math.round(token.gtScore)}/100.`);
  if (!token && market === null && !pool) caution.push("CoinGecko's data couldn't be read for this token.");
  else if (market === null) caution.push("CoinGecko's market price couldn't be read.");
  if (!quote) caution.push("No Jupiter route for this buy right now.");

  const verdict = stop.length ? "STOP" : caution.length ? "CAUTION" : "GO";
  const reasons = [...stop, ...caution];
  const sym = token?.symbol ? `$${token.symbol}` : "this token";
  const headline = verdict === "GO" ? `Go: nothing in CoinGecko's or Jupiter's data stands against a ${compactUsd(amountUsd)} buy of ${sym}.`
    : `${verdict === "STOP" ? "Stop" : "Caution"} on ${sym}: ${reasons[0].charAt(0).toLowerCase()}${reasons[0].slice(1)}`;

  const evidence = [];
  const t = tokenUrl(mint);
  const jup = `https://jup.ag/swap/USDC-${mint}`;
  if (market !== null) evidence.push({ label: "Market price", value: price(market), source: "CoinGecko", url: t });
  if (paid !== null) evidence.push({ label: `Price paid for a ${compactUsd(amountUsd)} buy`, value: price(paid), source: "Jupiter", url: jup });
  if (gap !== null) evidence.push({ label: "Paid vs market", value: `${gap >= 0 ? "+" : "-"}${pct(gap)}`, source: "CoinGecko", url: t });
  if (impact !== null) evidence.push({ label: `Price impact of ${compactUsd(amountUsd)}`, value: pct(impact), source: "Jupiter", url: jup });
  if (token) {
    evidence.push({ label: "Mint authority", value: yesNo(token.mintAuthority, "active", "revoked"), source: "CoinGecko", url: t });
    evidence.push({ label: "Freeze authority", value: yesNo(token.freezeAuthority, "active", "revoked"), source: "CoinGecko", url: t });
    if (token.honeypot) evidence.push({ label: "Honeypot", value: token.honeypot, source: "CoinGecko", url: t });
    if (token.top10Pct !== null) evidence.push({ label: "Top 10 holders", value: `${token.top10Pct.toFixed(1)}%`, source: "CoinGecko", url: t });
    if (token.holders !== null) evidence.push({ label: "Holders", value: token.holders.toLocaleString("en-US"), source: "CoinGecko", url: t });
    if (token.gtScore !== null) evidence.push({ label: "GeckoTerminal score", value: `${Math.round(token.gtScore)}/100`, source: "CoinGecko", url: t });
  }
  if (pool?.liquidityUsd != null) evidence.push({ label: `Most traded pool${pool.dex ? ` (${pool.dex})` : ""}`, value: compactUsd(pool.liquidityUsd), source: "CoinGecko", url: poolUrl(pool.address) });
  if (pool?.changeH1 != null) evidence.push({ label: "Last hour", value: `${pool.changeH1 >= 0 ? "+" : "-"}${pct(pool.changeH1)}`, source: "CoinGecko", url: poolUrl(pool.address) });

  return { mint, symbol: token?.symbol ?? null, amountUsd, verdict, headline, reasons, marketPriceUsd: market, paidPriceUsd: paid, quoteGapPct: gap, priceImpactPct: impact, pool: pool?.address ?? null, evidence, attribution: ATTRIBUTION };
}

/** The answer as plain text, for a terminal or an agent. */
export function guardText(g) {
  return [
    `FLUX Trade Guard: ${g.verdict}`,
    g.headline,
    ...g.reasons.map(r => `- ${r}`),
    ...(g.evidence.length ? ["Evidence:", ...g.evidence.map(e => `- ${e.label}: ${e.value} (${e.source}: ${e.url})`)] : []),
    g.attribution,
    "A reading of known risks, not a promise. FLUX never signs or places a trade. Not financial advice, DYOR.",
  ].join("\n");
}
