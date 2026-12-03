// A small local web app: one page and two JSON endpoints. No framework, no dependency.
//   GET /                                   → the page
//   GET /api/guard?mint=<mint>&usd=<amount> → FLUX Trade Guard (JSON)
//   GET /api/hidden-cost?wallet=<wallet>    → FLUX Hidden Cost (JSON)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { loadEnv, ADDRESS } from "./util.js";

await loadEnv();
const { readHiddenCost, readTradeGuard } = await import("./read.js");
const page = await readFile(new URL("../public/index.html", import.meta.url));

const send = (res, status, body, type = "application/json; charset=utf-8") => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname === "/") return send(res, 200, page, "text/html; charset=utf-8");
    if (url.pathname === "/api/guard") {
      const mint = url.searchParams.get("mint")?.trim() ?? "";
      const amount = Number(url.searchParams.get("usd") ?? 100);
      if (!ADDRESS.test(mint)) return send(res, 400, { error: "mint must be a Solana token address" });
      if (!(amount > 0 && amount <= 1_000_000)) return send(res, 400, { error: "usd must be between 0 and 1,000,000" });
      return send(res, 200, await readTradeGuard(mint, amount));
    }
    if (url.pathname === "/api/hidden-cost") {
      const wallet = url.searchParams.get("wallet")?.trim() ?? "";
      if (!ADDRESS.test(wallet)) return send(res, 400, { error: "wallet must be a Solana address" });
      const report = await readHiddenCost(wallet);
      return report ? send(res, 200, report) : send(res, 503, { error: "This wallet's history couldn't be read right now. Try again in a minute." });
    }
    send(res, 404, { error: "not found" });
  } catch {
    send(res, 500, { error: "something went wrong" });
  }
}).listen(Number(process.env.PORT) || 3000, () => console.log(`FLUX on http://localhost:${Number(process.env.PORT) || 3000}`));
