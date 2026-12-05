#!/usr/bin/env node
/**
 * Copy the SDK packages into the served folder, so the browser can import them
 * with one URL and there is still only one source of truth (packages/*).
 *
 *   node scripts/sync-sdk.cjs
 *
 * Writes app/public/sdk/{core.mjs,jupiter.mjs,parachute.esm.js}.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "app", "public", "sdk");
const HEADER = "// Generated from packages/%s by scripts/sync-sdk.cjs — edit the package, not this file.\n";

fs.mkdirSync(OUT, { recursive: true });
const copies = [
  ["core/src/index.mjs", "core.mjs", "core"],
  ["jupiter/src/index.mjs", "jupiter.mjs", "jupiter"],
];
for (const [src, dest, pkg] of copies) {
  const body = fs.readFileSync(path.join(ROOT, "packages", src), "utf8");
  fs.writeFileSync(path.join(OUT, dest), HEADER.replace("%s", pkg) + body);
}
fs.writeFileSync(
  path.join(OUT, "parachute.esm.js"),
  `${HEADER.replace("%s", "*")}
// One URL, two modules. Import this in a browser console or a bot:
//
//   import { readSolPerp, coverQuote } from "https://dorithesky.github.io/parachute/sdk/parachute.esm.js";
//   const { positions: [pos] } = await readSolPerp("<wallet>");
//   const q = await coverQuote(pos, { rule: "touch", horizon: "7d" });
export * from "./core.mjs";
export { readSolPerp, JUP_POSITIONS, SOL_MINT, JUP_MARKETS } from "./jupiter.mjs";
`,
);
console.log(`sdk synced → app/public/sdk (${fs.readdirSync(OUT).join(", ")})`);
