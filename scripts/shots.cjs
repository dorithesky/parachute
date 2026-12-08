#!/usr/bin/env node
/**
 * Capture the live page (and print any console/page error it throws).
 *
 *   NODE_PATH=/workspace/opengame-jam/node_modules \
 *   PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
 *   node scripts/shots.cjs https://dorithesky.github.io/parachute/ docs/judge-route
 *
 * Writes PNGs into the given directory and logs console errors, so a crash on
 * the live build is visible here instead of as a white screen for a judge.
 */
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const BASE = process.argv[2] || "https://dorithesky.github.io/parachute/";
const OUT = path.resolve(process.argv[3] || "docs/judge-route");
const ONLY = process.argv[4] || "all";
// The live touch market to shoot; it changes whenever the keeper opens the next slot.
const TOUCH = process.env.SHOT_MARKET || "54866635542027";

const errors = [];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

  const shot = async (name) => {
    const file = path.join(OUT, name);
    await page.screenshot({ path: file, fullPage: false });
    console.log(`shot ${path.relative(process.cwd(), file)}`);
  };

  // 1. terminal + rule card + payoff
  await page.goto(`${BASE}?m=${TOUCH}`, { waitUntil: "networkidle", timeout: 60000 }).catch((e) =>
    errors.push(`goto: ${e.message}`),
  );
  await page.waitForTimeout(6000);
  if (await page.locator("canvas").count()) {
    await page.locator('[data-tour="chart"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await shot("v3-01-terminal.png");
    // hover the payoff for the tooltip
    await page.locator('[data-tour="payoff"] svg').hover({ position: { x: 380, y: 120 } }).catch(() => {});
    await page.waitForTimeout(400);
    await page.locator('[data-tour="payoff"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot("v3-02-payoff-hover.png");
  } else {
    errors.push("no chart canvas rendered");
  }

  // 2. replay R1 with a hover tooltip
  await page.goto(`${BASE}?preset=wick-1204`, { waitUntil: "networkidle", timeout: 60000 }).catch((e) =>
    errors.push(`goto replay: ${e.message}`),
  );
  await page.waitForTimeout(4000);
  const svg = page.locator(".modal.replay svg").first();
  if (await svg.count()) {
    await svg.hover({ position: { x: 300, y: 120 } }).catch(() => {});
    await page.waitForTimeout(400);
    await shot("v3-03-replay-R1.png");
    await page.locator('.modal.replay [role="tab"]', { hasText: "R2" }).first().click().catch(() => {});
    await page.waitForTimeout(1200);
    await page.locator(".modal.replay svg").first().hover({ position: { x: 420, y: 140 } }).catch(() => {});
    await page.waitForTimeout(400);
    await shot("v3-04-replay-R2.png");
  } else {
    errors.push("replay modal did not render");
    await shot("v3-03-replay-failure.png");
  }

  // 3. mobile 390px
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const mp = await mob.newPage();
  mp.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mp.goto(`${BASE}?m=${TOUCH}`, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
  await mp.waitForTimeout(6000);
  await mp.screenshot({ path: path.join(OUT, "v3-05-mobile-top.png") });
  console.log("shot v3-05-mobile-top.png");
  await mp.locator('[data-tour="cover"]').scrollIntoViewIfNeeded().catch(() => {});
  await mp.waitForTimeout(600);
  await mp.screenshot({ path: path.join(OUT, "v3-06-mobile-cover.png") });
  console.log("shot v3-06-mobile-cover.png");

  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(`mobile horizontal overflow: ${overflow}px`);
  if (overflow > 2) errors.push(`mobile overflows horizontally by ${overflow}px`);

  await browser.close();
  if (errors.length) {
    console.log("\nERRORS:");
    for (const e of errors) console.log(" -", e);
    process.exitCode = 1;
  } else {
    console.log("\nno console/page errors");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
