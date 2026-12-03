# FLUX × CoinGecko: proof before the trade, and after it

Two tools for Solana traders and their AI agents, built on CoinGecko's onchain API for the CoinGecko API × Superteam "Long Tail" hackathon (December 2026).

| | Track | What it answers |
|---|---|---|
| **FLUX Trade Guard** | AI Agents | "Should I make this buy?" GO, CAUTION or STOP, with every number linked to its source. |
| **FLUX Hidden Cost** | Trading & Financial Markets | "What did my swaps really cost?" Each fill compared with CoinGecko's market price in the minute it happened. |

Both are **read only**: FLUX never signs, places or blocks a trade.

**Live:** [flowfiengine.app/flux](https://flowfiengine.app/flux) · Agents use Trade Guard through the FLUX MCP server and the `check_trade` tool ($0.02 per answer over x402).

## Run it in one minute

Needs Node.js 20 or newer. No dependency to install.

```bash
git clone <this repo> && cd flux-coingecko
cp .env.example .env          # optional: add your CoinGecko API key
npm test                      # 13 tests, offline

node src/cli.js guard JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN 100
node src/cli.js hidden-cost <any Solana wallet>
npm start                     # web app on http://localhost:3000
```

Add `--json` to either command for machine-readable output (what an agent would read).

Tip: the keyless public API limits each IP to about 30 calls a minute, and shared cloud IPs are often already over it (you'll see "couldn't price"). A free [CoinGecko Demo key](https://www.coingecko.com/en/api/pricing) with `COINGECKO_API_PLAN=demo` avoids that.

### Environment

| Variable | Needed? | What it does |
|---|---|---|
| `COINGECKO_API_KEY` | Optional | Uses `pro-api.coingecko.com` with your key. Without it, the public GeckoTerminal API is used (same data, about 30 calls a minute, so Hidden Cost prices 5 swaps instead of 15). |
| `COINGECKO_API_PLAN` | Optional | `demo` if your key is a free CoinGecko Demo key (uses `api.coingecko.com`), otherwise paid plans use `pro-api.coingecko.com`. |
| `SOLANA_RPC_URL` | Optional | Any Solana JSON-RPC endpoint. Default: `https://solana-rpc.publicnode.com`. |
| `PORT` | Optional | Port for `npm start`. Default 3000. |

## FLUX Trade Guard

Before a buy, Trade Guard reads four things in parallel and returns a verdict an agent can act on:

1. **CoinGecko token info**: mint authority, freeze authority, honeypot flag, top-10 holder share, holder count, GeckoTerminal score.
2. **CoinGecko price**: the token's market price right now.
3. **CoinGecko pools**: the most traded pool, its liquidity and last-hour move.
4. **Jupiter quote**: what this exact buy size really pays per token on the best route, and its price impact.

The key number is the **quote gap**: the price this buy really pays versus CoinGecko's market price. Paying 10% or more over market is STOP; 3% or more is CAUTION. An active mint or freeze authority, a honeypot flag, or a 5%+ price impact is STOP. Concentrated holders (top 10 ≥ 60%), a thin pool (< $10K), a low GeckoTerminal score (< 30), or any fact that couldn't be read is CAUTION. Missing data is said, never guessed.

```
FLUX Trade Guard: CAUTION
Caution on $JUP: the 10 biggest wallets hold 65% of supply.
- The 10 biggest wallets hold 65% of supply.
Evidence:
- Market price: $0.2352 (CoinGecko: https://www.geckoterminal.com/solana/tokens/JUP…)
- Price paid for a $100 buy: $0.2296 (Jupiter: https://jup.ag/swap/USDC-JUP…)
- Mint authority: revoked (CoinGecko: …)
- Most traded pool (meteora): $1.6M (CoinGecko: https://www.geckoterminal.com/solana/pools/…)
Market data by CoinGecko (coingecko.com)
```

## FLUX Hidden Cost

Paste a wallet. Hidden Cost reads its latest swaps from Solana and prices each one against CoinGecko:

- **Reading the swap**: from the wallet's own balance changes in the transaction (`getTransaction`, `jsonParsed`). Exactly one token moved one way and one quote (SOL including wrapped SOL, USDC or USDT) the other. Network fees and the rent of a token account the swap opened or closed are removed, because they are not a trading cost. Transfers, LP moves, token-for-token swaps and failed transactions are skipped.
- **Pricing it**: the open of CoinGecko's **minute candle** for the token's most traded pool, in the minute of the swap (or the last close within 15 minutes when the pool didn't trade that minute). SOL-quoted swaps are converted with SOL's own minute candle.
- **The hidden cost**: for a buy, what was paid minus what the tokens were worth at market; for a sell, what the tokens were worth minus what was received. This is slippage, price impact and route fees, the cost no swap screen shows.

Every swap links to Solscan and every market price links to its pool on GeckoTerminal. A swap that can't be priced is listed as "couldn't price" and left out of the totals.

Checked against reality: a real mainnet buy (2 Dec 2026, 21.851563063 wrapped SOL → 6,655.969034 JUP) reads exactly the amounts and the $1,565.15 value shown in GeckoTerminal's own trade record (see `test/hidden-cost.test.js`).

## How the CoinGecko API is used

| Endpoint | Used for | Cache |
|---|---|---|
| `/onchain/networks/solana/tokens/{mint}/info` | Mint and freeze authority, honeypot flag, holders, top-10 share, GeckoTerminal score | 1 hour |
| `/onchain/simple/networks/solana/token_price/{mint}` | Market price for Trade Guard | 30 s |
| `/onchain/networks/solana/tokens/{mint}/pools` | The most traded pool (by 24h volume) for liquidity, last hour and candles | 5 min |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute?token={mint}&before_timestamp=…` | The market price at the minute of each swap | 1 day (past candles never change) |

**Why "most traded" and not "deepest":** on 2 Dec 2026 CoinGecko's pool list for SOL put a spoofed "MONERO / SOL" pool first by reserve ($2.2B claimed) while its newest candle was 13 minutes old. The real SOL/USDC pool had a candle 7 seconds old. Ranking by 24h volume fixed every unpriced swap. That case is a test.

## How Solana is used

- **Solana JSON-RPC**: `getSignaturesForAddress` (the wallet's latest 40 transactions) and `getTransaction` with `jsonParsed` (pre and post SOL and token balances) for Hidden Cost.
- **Jupiter** (Solana's swap aggregator): the keyless quote API for the real price and price impact of a USDC buy of the token, for Trade Guard.
- All addresses, transactions and pools link to Solscan, Jupiter and GeckoTerminal.

## What's new since 1 December 2026

Everything in this repository was built from 2 December 2026 for the hackathon:

- FLUX Trade Guard: the CoinGecko evidence layer, the quote-gap rule and the sourced answer. In FlowFi it sits on top of FLUX's existing trade check and only ever raises its verdict.
- A public scoreboard (live on flowfiengine.app/flux/scoreboard): every Trade Guard verdict is saved with CoinGecko's price and graded 24 hours later on CoinGecko's hourly candles (held, dropped 20%+, crashed 50%+).
- FLUX Hidden Cost: the swap reader, minute-candle pricing and report.
- The pool fix above.

FlowFi's app, FLUX's MCP server and its x402 payments existed before; they are not part of this submission except as the place these features run.

## Layout

```
src/trade-guard.js   pure: parse CoinGecko + Jupiter, verdict, evidence
src/hidden-cost.js   pure: read a swap from a transaction, price it, report
src/coingecko.js     CoinGecko onchain client (pro with a key, public without)
src/read.js          wiring: CoinGecko + Jupiter + Solana RPC → the pure functions
src/cli.js           command line
src/server.js        local web app (public/index.html) and JSON API
test/                node:test, offline, real response shapes
```

## Screenshots

**FLUX Hidden Cost** on flowfiengine.app: a real wallet's latest 15 swaps, each fill against CoinGecko's minute price.

![FLUX Hidden Cost: hidden cost, network fees, costliest fills and every swap priced against CoinGecko](docs/hidden-cost.jpg)

**FLUX Trade Guard** proof page for a $100 buy of JUP: every number with its source. In FlowFi the verdict also counts FlowFi's own signals (here its trust score and LIVE map), so it can be stricter than this repo's CoinGecko-only answer (CAUTION for the same buy); it never goes lower.

![FLUX Trade Guard: STOP for a $100 buy of JUP, with CoinGecko and Jupiter evidence](docs/trade-guard.jpg)

## Attribution and disclaimer

Market data by [CoinGecko](https://www.coingecko.com/en/api). Quotes by Jupiter. A reading of known risks, not a promise. FLUX never signs or places a trade. Not financial advice, DYOR.

MIT licensed.
