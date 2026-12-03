// CoinGecko onchain API client.
//  - COINGECKO_API_KEY set: pro-api.coingecko.com (x-cg-pro-api-key), or with COINGECKO_API_PLAN=demo the free Demo
//    plan on api.coingecko.com (x-cg-demo-api-key).
//  - No key: the public GeckoTerminal API (same paths and shapes, about 30 calls a minute per IP).
const PRO = "https://pro-api.coingecko.com/api/v3/onchain";
const DEMO = "https://api.coingecko.com/api/v3/onchain";
const PUBLIC = "https://api.geckoterminal.com/api/v2";

const cache = new Map();
const inFlight = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Base URL and auth header for the configured plan: a paid key (pro), a free Demo key, or no key (public). */
function endpoint() {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) return { base: PUBLIC, headers: {} };
  return process.env.COINGECKO_API_PLAN?.trim().toLowerCase() === "demo"
    ? { base: DEMO, headers: { "x-cg-demo-api-key": key } }
    : { base: PRO, headers: { "x-cg-pro-api-key": key } };
}

async function fetchJson(url, headers) {
  // The public API answers 429 when its per-minute limit is hit: wait as asked (or 2 s, then 4 s) and try twice more.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", ...headers },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 && attempt < 2) {
        const wait = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait, 30) * 1000 : 2000 * 2 ** attempt);
        continue;
      }
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** GET one onchain path. Returns the JSON, or null on any failure (never throws). Cached for `ttlSeconds`; the same
 * path asked twice at once is fetched once. */
export async function cg(path, ttlSeconds = 60) {
  const { base, headers } = endpoint();
  const url = `${base}${path}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlSeconds * 1000) return hit.json;
  if (inFlight.has(url)) return inFlight.get(url);
  const p = fetchJson(url, headers).then(json => {
    inFlight.delete(url);
    if (json !== null) {
      cache.set(url, { at: Date.now(), json });
      if (cache.size > 2000) cache.delete(cache.keys().next().value);
    }
    return json;
  });
  inFlight.set(url, p);
  return p;
}

export const usingKey = () => Boolean(process.env.COINGECKO_API_KEY?.trim());

const enc = encodeURIComponent;
export const tokenInfo = mint => cg(`/networks/solana/tokens/${enc(mint)}/info`, 3600);
export const tokenPrice = mint => cg(`/simple/networks/solana/token_price/${enc(mint)}`, 30);
export const tokenPools = mint => cg(`/networks/solana/tokens/${enc(mint)}/pools?page=1`, 300);
/** Minute or hour candles for `mint` on `pool`, ending at `before` (unix seconds). Past candles never change. */
export const poolCandles = (pool, mint, timeframe, before, limit = 20) =>
  cg(`/networks/solana/pools/${enc(pool)}/ohlcv/${timeframe}?aggregate=1&limit=${limit}&before_timestamp=${before}&currency=usd&token=${enc(mint)}`, 86_400);
