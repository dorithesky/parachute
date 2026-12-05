#!/usr/bin/env node
/**
 * G-J2 — the two-minute judge route, measured.
 *
 * Opens `?v=judge` in a fresh browser (no cookies, no wallet), walks the tour by
 * pressing Next, and screenshots each of the seven scenes. It prints the elapsed
 * time to the last scene, which must stay under 2:20.
 *
 *   node scripts/judge-route.cjs [url] [outDir]
 */
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const BASE = process.argv[2] || "https://dorithesky.github.io/parachute/?v=judge";
const OUT = path.resolve(process.argv[3] || path.join(process.cwd(), "docs", "judge-route"));

const SCENES = [
  ["v3-01-replay", "1/7"],
  ["v3-02-cover-touch", "2/7"],
  ["v3-03-trader-rail", "3/7"],
  ["v3-04-buy-ladder", "4/7"],
  ["v3-05-why-tabs", "5/7"],
  ["v3-06-proof-ledger", "6/7"],
  ["v3-07-developers", "7/7"],
];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  const t0 = Date.now();
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector('[role="region"][aria-label="Guided tour"]', { timeout: 30000 });
  await page.waitForTimeout(2500);

  const seen = [];
  for (let i = 0; i < SCENES.length; i++) {
    const [name, label] = SCENES[i];
    await page.waitForTimeout(1600);
    const caption = await page.locator(".tour-body b").first().textContent().catch(() => "");
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    seen.push({ name, caption: (caption || "").trim() });
    console.log(`${name}  ${(caption || "").trim()}  +${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (i < SCENES.length - 1) {
      await page.getByRole("button", { name: /Next/ }).click({ timeout: 10000 });
    }
  }
  const elapsed = (Date.now() - t0) / 1000;
  const ok = elapsed <= 140 && seen.every((s, i) => s.caption.includes(`${i + 1}/7`));
  fs.writeFileSync(
    path.join(OUT, "route.json"),
    JSON.stringify({ at: new Date().toISOString(), url: BASE, elapsedSec: Number(elapsed.toFixed(1)), scenes: seen, errors, ok }, null, 2) + "\n",
  );
  console.log(`elapsed ${elapsed.toFixed(1)}s · ${ok ? "G-J2 PASS" : "G-J2 FAIL"}${errors.length ? ` · errors: ${errors.join(" | ")}` : ""}`);
  await browser.close();
  process.exit(ok ? 0 : 2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
