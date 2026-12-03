#!/usr/bin/env node
// flux guard <mint> [usd]        → GO / CAUTION / STOP for a USDC buy, every number sourced
// flux hidden-cost <wallet>      → what a wallet's latest swaps really cost vs CoinGecko's price at that minute
// Add --json for machine-readable output (for agents).
import { loadEnv, ADDRESS, price, txUrl, usd } from "./util.js";
import { guardText } from "./trade-guard.js";

await loadEnv();
const { readHiddenCost, readTradeGuard } = await import("./read.js");
const args = process.argv.slice(2).filter(a => a !== "--json");
const json = process.argv.includes("--json");
const [cmd, target, size] = args;

function usage(msg) {
  if (msg) console.error(msg);
  console.error("Usage:\n  flux guard <token mint> [usd=100] [--json]\n  flux hidden-cost <wallet> [--json]");
  process.exit(1);
}

if (!cmd || !target) usage();
if (!ADDRESS.test(target)) usage("That isn't a Solana address.");

if (cmd === "guard") {
  const amount = size === undefined ? 100 : Number(size);
  if (!(amount > 0 && amount <= 1_000_000)) usage("The amount must be between 0 and 1,000,000 USD.");
  const g = await readTradeGuard(target, amount);
  console.log(json ? JSON.stringify(g, null, 2) : guardText(g));
} else if (cmd === "hidden-cost") {
  const r = await readHiddenCost(target);
  if (!r) { console.error("This wallet's history couldn't be read right now (Solana RPC). Try again in a minute."); process.exit(2); }
  if (json) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  console.log(`FLUX Hidden Cost for ${r.wallet}`);
  console.log(`Hidden cost: ${usd(r.hiddenCostUsd)}${r.hiddenCostPct === null ? "" : ` (${r.hiddenCostPct}% of ${usd(r.volumeUsd)} traded)`} across ${r.priced} priced swap(s). Network fees: ${usd(r.feesUsd)}.`);
  if (r.unpriced) console.log(`${r.unpriced} swap(s) couldn't be priced (no candle that minute, or too small): left out of the totals.`);
  for (const s of r.swaps) {
    const when = new Date(s.time * 1000).toISOString().slice(0, 16).replace("T", " ");
    const cost = s.costUsd === null ? "couldn't price" : `${usd(s.costUsd)} (${s.costPct > 0 ? "+" : ""}${s.costPct}%)`;
    console.log(`${when} ${s.side.toUpperCase().padEnd(4)} ${s.mint.slice(0, 4)}…${s.mint.slice(-4)}  value ${s.valueUsd === null ? "n/a" : usd(s.valueUsd)}  fill ${s.fillPriceUsd === null ? "n/a" : price(s.fillPriceUsd)}  market ${s.marketPriceUsd === null ? "n/a" : price(s.marketPriceUsd)}  hidden cost ${cost}  ${txUrl(s.signature)}`);
  }
  console.log(r.attribution);
  console.log("Read only: FLUX never signs or places a trade. Not financial advice, DYOR.");
} else usage(`Unknown command: ${cmd}`);
