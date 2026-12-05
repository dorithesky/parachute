/**
 * The six checks behind `npm run e2e` (plus a 390px layout check).
 *
 * Each test loads the real built app in Chromium, waits for live data, and
 * asserts on what a judge would see — not on internals. A page that throws, a
 * link with no transaction, or a panel that renders empty fails here.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4187/parachute/";
const TOUCH_MARKET = "119112909655768";
let browser;

before(async () => {
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
});

async function open(query = "", viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({
    viewport,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(`pageerror ${e.message}`));
  await page.goto(`${BASE}${query}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  return { page, ctx, errors };
}

test("1 · terminal: live price, ladder and the six-step buy path", async () => {
  const { page, ctx, errors } = await open();
  await page.waitForSelector("text=Parachute", { timeout: 20000 });
  await page.waitForSelector('[data-tour="cover"]', { timeout: 20000 });
  // The price and the market list are fetched; wait for the number, not for the element.
  await page
    .waitForFunction(() => /\$\d+\.\d{2}/.test(document.querySelector(".spot-value")?.textContent ?? ""), null, {
      timeout: 30000,
    })
    .catch(() => {});
  const spot = await page.locator(".spot-value").first().textContent();
  assert.match(spot ?? "", /\$\d+\.\d{2}/, "spot price must render");
  // Cards only appear once the pm-AMM markets are read from devnet.
  await page.waitForSelector(".opt", { timeout: 45000 }).catch(() => {});
  const cards = await page.locator(".opt").count();
  assert.ok(cards > 0, "the cover ladder must render at least one option");
  await page.waitForTimeout(4000); // let markets + positions settle
  const fatal = errors.filter((e) => !/Failed to load resource/.test(e));
  assert.deepEqual(fatal, [], `console errors: ${fatal.join(" | ")}`);
  await ctx.close();
});

test("2 · ?m= deep link opens the touch market and prints its rule", async () => {
  const { page, ctx } = await open(`?m=${TOUCH_MARKET}`);
  await page
    .waitForFunction(() => /TOUCH SOL/.test(document.body.innerText), null, { timeout: 40000 })
    .catch(() => {});
  await page.waitForTimeout(1200);
  const body = await page.locator("body").innerText();
  assert.match(body, /touches \$55\.70|TOUCH SOL <= \$55\.7/, "the source rule must be on screen");
  assert.match(body, /at any minute/, "the rule sentence must be the barrier rule");
  await ctx.close();
});

test("3 · ?preset=wick-1204 replays the Dec 4 tape with the real low", async () => {
  const { page, ctx } = await open("?preset=wick-1204");
  await page.waitForSelector("text=52.10", { timeout: 30000 });
  const body = await page.locator("body").innerText();
  assert.match(body, /56\.09|56\.1/, "the close must be shown next to the low");
  await ctx.close();
});

test("4 · /why: three tabs, a create transaction, and the 20/20 invariant", async () => {
  const { page, ctx } = await open("?p=why");
  await page.waitForSelector('[role="tab"]', { timeout: 20000 });
  assert.equal(await page.getByRole("tab").count(), 3);
  await page.getByRole("tab", { name: /No maker/ }).click();
  await page.waitForTimeout(800);
  const hrefs = await page.locator('a[href*="solscan.io/tx"]').count();
  assert.ok(hrefs >= 1, "tab 2 must link a real create transaction");
  await page.getByRole("tab", { name: /\$1 returns/ }).click();
  await page.waitForSelector("text=100% collateral", { timeout: 20000 });
  const body = await page.locator("body").innerText();
  assert.match(body, /20\/20/, "every live market must be measured");
  await ctx.close();
});

test("5 · /proof: markets carry create signatures and settlements carry resolve signatures", async () => {
  const { page, ctx } = await open("?p=proof");
  await page.waitForSelector("text=Every number here is a transaction", { timeout: 20000 });
  await page.waitForTimeout(1500);
  const markets = await page.locator('a[href*="solscan.io/tx"]').count();
  assert.ok(markets >= 10, `expected many create tx links, saw ${markets}`);
  await page.getByRole("tab", { name: /settlements/ }).click();
  await page.waitForTimeout(500);
  const body = await page.locator("body").innerText();
  assert.match(body, /resolve ↗/, "each settlement must link its resolve transaction");
  await page.getByRole("tab", { name: /covers/ }).click();
  await page.waitForTimeout(400);
  assert.match(await page.locator("body").innerText(), /buy tx|→/, "covers must show what was paid");
  await ctx.close();
});

test("6 · /developers: the SDK ESM runs in the page and returns a real quote", async () => {
  const { page, ctx } = await open("?p=developers");
  await page.waitForSelector("text=Three lines", { timeout: 20000 });
  const out = await page.evaluate(async () => {
    const url = new URL("sdk/parachute.esm.js", location.href).href;
    const sdk = await import(url);
    const read = await sdk.readSolPerp("8LXPFBQCkN7wNtZajCg8b8gSabDTFZZUJhJRAiQoojd5");
    const pos = read.positions[0];
    if (!pos) return { error: "no position" };
    const q = await sdk.coverQuote(pos, { rule: "touch", horizon: "7d" });
    return { liq: q.liquidation, strike: q.strike, premium: q.premium, payout: q.payout, coverage: q.coverage };
  });
  assert.ok(out && !out.error, `SDK run failed: ${JSON.stringify(out)}`);
  assert.ok(out.premium > 0 && out.payout > 0, "a quote must have a premium and a payout");
  assert.ok(out.coverage > 0 && out.coverage <= 1, "coverage is a fraction of the margin");
  // The copy button must hand over the same three lines.
  await page.getByRole("button", { name: /Copy code/ }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
  assert.match(copied || "", /readSolPerp\(/, "the copy button must put the code on the clipboard");
  await ctx.close();
});

test("7 · 390px: the terminal and the panels do not scroll sideways", async () => {
  const { page, ctx } = await open("", { width: 390, height: 844 });
  await page.waitForTimeout(2500);
  for (const q of ["", "?p=why", "?p=proof", "?p=developers"]) {
    if (q) await page.goto(`${BASE}${q}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 2, `${q || "terminal"} overflows by ${overflow}px at 390px`);
  }
  await ctx.close();
});
