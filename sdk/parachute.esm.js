// Generated from packages/* by scripts/sync-sdk.cjs — edit the package, not this file.

// One URL, two modules. Import this in a browser console or a bot:
//
//   import { readSolPerp, coverQuote } from "https://dorithesky.github.io/parachute/sdk/parachute.esm.js";
//   const { positions: [pos] } = await readSolPerp("<wallet>");
//   const q = await coverQuote(pos, { rule: "touch", horizon: "7d" });
export * from "./core.mjs";
export { readSolPerp, JUP_POSITIONS, SOL_MINT, JUP_MARKETS } from "./jupiter.mjs";
