// CoinGecko onchain API client. With COINGECKO_API_KEY: pro-api.coingecko.com (x-cg-pro-api-key header).
// Without: the public GeckoTerminal API (same paths and shapes, about 30 calls a minute).
const PRO = "https://pro-api.coingecko.com/api/v3/onchain";
const PUBLIC = "https://api.geckoterminal.com/api/v2";

const cache = new Map();

/** GET one onchain path. Returns the JSON, or null on any failure (never throws). Cached for `ttlSeconds`. */
export async function cg(path, ttlSeconds = 60) {
  const key = process.env.COINGECKO_API_KEY?.trim();
  const url = `${key ? PRO : PUBLIC}${path}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlSeconds * 1000) return hit.json;
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", ...(key ? { "x-cg-pro-api-key": key } : {}) },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    cache.set(url, { at: Date.now(), json });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return json;
  } catch {
    return null;
  }
}

export const usingKey = () => Boolean(process.env.COINGECKO_API_KEY?.trim());

const enc = encodeURIComponent;
export const tokenInfo = mint => cg(`/networks/solana/tokens/${enc(mint)}/info`, 3600);
export const tokenPrice = mint => cg(`/simple/networks/solana/token_price/${enc(mint)}`, 30);
export const tokenPools = mint => cg(`/networks/solana/tokens/${enc(mint)}/pools?page=1`, 300);
/** Minute or hour candles for `mint` on `pool`, ending at `before` (unix seconds). Past candles never change. */
export const poolCandles = (pool, mint, timeframe, before, limit = 20) =>
  cg(`/networks/solana/pools/${enc(pool)}/ohlcv/${timeframe}?aggregate=1&limit=${limit}&before_timestamp=${before}&currency=usd&token=${enc(mint)}`, 86_400);
