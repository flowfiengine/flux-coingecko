export const num = v => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
export const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
export const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
/** A token price, readable at any size ($0.00001234 keeps 4 significant digits). */
export const price = v => (v >= 1 ? `$${v.toFixed(v >= 1000 ? 0 : 2)}` : `$${Number(v.toPrecision(4))}`);
export const usd = v => `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const compactUsd = v => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
export const tokenUrl = mint => `https://www.geckoterminal.com/solana/tokens/${mint}`;
export const poolUrl = pool => `https://www.geckoterminal.com/solana/pools/${pool}`;
export const txUrl = sig => `https://solscan.io/tx/${sig}`;
export const ATTRIBUTION = "Market data by CoinGecko (coingecko.com)";
/** A Solana address (base58, 32 to 44 characters). */
export const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Loads ./.env if present, without a dependency. Real environment variables win. */
export async function loadEnv() {
  const { readFile } = await import("node:fs/promises");
  try {
    const text = await readFile(new URL("../.env", import.meta.url), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[2] !== "" && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch { /* no .env: fine */ }
}
