#!/usr/bin/env node
/**
 * Screenshot helper for the local build (or any URL).
 *
 *   NODE_PATH=/workspace/opengame-jam/node_modules \
 *   PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
 *   node scripts/panel-shots.cjs http://127.0.0.1:4173/parachute/ /tmp/shots
 *
 * Prints console errors so a broken panel is visible here instead of as a white
 * screen for a judge.
 */
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const BASE = process.argv[2] || "http://127.0.0.1:4173/parachute/";
const OUT = path.resolve(process.argv[3] || "/tmp/shots");
const ONLY = process.argv[4] || "all";

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

  const shot = async (name, full = false) => {
    await page.screenshot({ path: path.join(OUT, name), fullPage: full });
    console.log("shot", name);
  };

  const targets = [
    ["why", "?p=why"],
    ["why-maker", "?p=why"],
    ["why-dollar", "?p=why"],
    ["proof", "?p=proof"],
    ["developers", "?p=developers"],
  ];

  for (const [name, q] of targets) {
    if (ONLY !== "all" && ONLY !== name) continue;
    await page.goto(`${BASE}${q}`, { waitUntil: "networkidle", timeout: 60000 }).catch((e) => errors.push(`goto ${name}: ${e.message}`));
    await page.waitForTimeout(2500);
    if (name === "why-maker") {
      await page.getByRole("tab", { name: /No maker/ }).click().catch((e) => errors.push(String(e)));
      await page.waitForTimeout(900);
    }
    if (name === "why-dollar") {
      await page.getByRole("tab", { name: /\$1 returns/ }).click().catch((e) => errors.push(String(e)));
      await page.waitForTimeout(900);
    }
    if (name === "developers") await page.waitForTimeout(3500);
    await shot(`${name}.png`);
  }

  console.log(errors.length ? `ERRORS:\n${errors.join("\n")}` : "no console errors");
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
