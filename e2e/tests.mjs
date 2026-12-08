/**
 * The checks behind `npm run e2e` (the terminal, the deep links, the panels, a
 * 390px pass, and the direction guard on the touch cover).
 *
 * Each test loads the real built app in Chromium, waits for live data, and
 * asserts on what a judge would see — not on internals. A page that throws, a
 * link with no transaction, or a panel that renders empty fails here.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4187/parachute/";
const TOUCH_MARKET = "54866635542027";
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
  assert.match(body, /touches \$53\.40|TOUCH SOL <= \$53\.4/, "the source rule must be on screen");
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

test("4 · /why: three tabs, a create transaction, and the on-chain invariant", async () => {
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
  // The badge counts the live markets of the day; read that number from the
  // published measurement instead of pinning the count of the day the test was
  // written (it was 20/20 and slot capacity moved it to 11/11).
  const inv = await (await fetch(`${BASE}invariants.json?t=${Date.now()}`, { cache: "no-store" })).json();
  assert.match(body, new RegExp(`\\b${inv.ok}/${inv.checked}\\b`), `every live market must be measured (${inv.ok}/${inv.checked})`);
  assert.equal(inv.ok, inv.checked, "no market may fail the invariant");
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
  // The KPI above the table must equal the rows in it (it used to say 5 vs 3).
  const rows = await page.locator(".proof-table .tr").count();
  const kpi = await page.locator(".kpi", { hasText: "settled" }).innerText();
  const shown = Number((kpi.match(/settled\s*(\d+)/i) ?? [])[1]);
  assert.equal(shown, rows - 1, `settled KPI (${shown}) must equal the ledger rows (${rows}-1)`);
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
    const q = await sdk.coverQuote(pos, { horizon: "auto" });
    return {
      side: pos.side,
      rule: q.rule,
      buys: q.buys,
      liq: q.liquidation,
      strike: q.strike,
      premium: q.premium,
      payout: q.payout,
      coverage: q.coverage,
    };
  });
  assert.ok(out && !out.error, `SDK run failed: ${JSON.stringify(out)}`);
  assert.ok(out.premium > 0 && out.payout > 0, "a quote must have a premium and a payout");
  assert.ok(out.coverage > 0 && out.coverage <= 1, "coverage is a fraction of the margin");
  // A cover is only a cover if it pays in this position's bad event: a
  // touch-below barrier pays when SOL falls, so it can never cover a short.
  if (out.rule === "touch-below") assert.equal(out.side, "long", "a touch-below was quoted for a short");
  if (out.rule === "touch-above") assert.equal(out.side, "short", "a touch-above was quoted for a long");
  if (/^touch/.test(out.rule)) assert.equal(out.buys, "YES", "a touch cover buys YES");
  assert.equal(out.buys === "NO", out.side === "long" && out.rule === "expiry", "side and token must agree");
  // The copy button must hand over the same three lines.
  await page.getByRole("button", { name: /Copy code/ }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
  assert.match(copied || "", /readSolPerp\(/, "the copy button must put the code on the clipboard");
  await ctx.close();
});

test("7 · 390px: the terminal and the panels do not scroll sideways", async () => {
  const { page, ctx } = await open("", { width: 390, height: 844 });
  // Bouncing between the terminal and a panel used to throw "Object is
  // disposed" from the chart library's own resize observer, after remove().
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.waitForTimeout(2500);
  for (const q of ["", "?p=why", "?p=proof", "?p=developers", ""]) {
    if (q) await page.goto(`${BASE}${q}`, { waitUntil: "domcontentloaded" });
    else await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => {});
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 2, `${q || "terminal"} overflows by ${overflow}px at 390px`);
  }
  assert.deepEqual(pageErrors, [], `page errors while switching pages: ${pageErrors.join(" | ")}`);
  await ctx.close();
});

test("8 · Apple pass: the stepper is readable, the fonts are one family, the chart shows liq", async () => {
  const { page, ctx, errors } = await open();
  await page.waitForSelector(".opt", { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(3500);

  // Every element uses the page font: Arial was 82 elements before `font: inherit`.
  const families = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .map((e) => getComputedStyle(e).fontFamily)
      .filter((f) => /arial/i.test(f)),
  );
  assert.equal(families.length, 0, `Arial elements left: ${families.length}`);

  // Type ramp: nothing renders below 12.5px.
  const tiny = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .filter((e) => e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 12.5).length,
  );
  assert.equal(tiny, 0, `${tiny} elements render below 12.5px`);

  // The stepper's stages are rows, not a 16px column.
  await page.locator(".buy").click();
  await page.waitForSelector(".tx-step", { timeout: 20000 });
  await page.waitForTimeout(2500);
  const step = await page.evaluate(() => {
    const li = document.querySelector(".tx-step");
    const body = document.querySelector(".tx-body");
    return { n: document.querySelectorAll(".tx-step").length, w: body ? body.getBoundingClientRect().width : 0 };
  });
  assert.equal(step.n, 6, "six stages");
  assert.ok(step.w > 200, `a stage body must be wider than 200px (was 16px), saw ${step.w}`);
  await page.locator('.modal .mini.ghost', { hasText: "Close" }).first().click();

  // The liquidation line is on screen in the default view.
  const liq = await page.locator(".liq-grip").boundingBox();
  const host = await page.locator(".chart-host").boundingBox();
  assert.ok(liq && host && liq.y > host.y - 2 && liq.y < host.y + host.height + 2, "the liq handle must sit inside the chart");

  const fatal = errors.filter((e) => !/Failed to load resource|429/.test(e));
  assert.deepEqual(fatal, [], `console errors: ${fatal.join(" | ")}`);
  await ctx.close();
});

test("9 · honesty: at 20x the hero does not claim a full cap", async () => {
  const { page, ctx } = await open();
  await page.waitForSelector('.slider[aria-label="Leverage"]', { timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.locator('.slider[aria-label="Leverage"]').fill("20");
  await page.waitForTimeout(900);
  const hero = await page.locator(".hero").innerText();
  assert.doesNotMatch(hero, /Cap a/, "a partial cover must not read as a full cap");
  assert.match(hero, /This cover pays/, "the partial cover says what it pays");
  assert.match(hero, /% of the \$/, "and what share of the margin that is");
  // The same truth is on the meter.
  assert.ok((await page.locator(".meter").count()) > 0, "the coverage meter renders");
  await page.screenshot({ path: "/workspace/downloads/parachute-v3-hero-20x.png" });
  await ctx.close();
});

test("10 · the liquidation line is draggable and moves leverage in 0.5x steps", async () => {
  const { page, ctx } = await open();
  await page.waitForSelector(".liq-grip", { timeout: 30000 });
  await page.waitForTimeout(3000);
  await page.locator(".card.terminal").scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const before = await page.locator('.slider[aria-label="Leverage"]').inputValue();
  const grip = await page.locator(".liq-grip").boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 30, { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after = await page.locator('.slider[aria-label="Leverage"]').inputValue();
  assert.notEqual(after, before, "dragging the line must change the leverage");
  assert.equal(Number(after) * 2, Math.round(Number(after) * 2), "leverage snaps to 0.5x");
  await ctx.close();
});

test("11 · expiry tabs are unique and every cover names the same expiry everywhere", async () => {
  const { page, ctx } = await open();
  await page.waitForSelector(".mat", { timeout: 40000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const tabs = await page.locator(".mat").allInnerTexts();
  assert.ok(tabs.length > 1, "more than one expiry");
  assert.equal(new Set(tabs).size, tabs.length, `duplicate expiry tabs: ${tabs.join(" | ")}`);
  const buy = await page.locator(".buy").innerText();
  const cover = await page.locator(".card.cover h2").innerText();
  const m = buy.match(/Buy (\S+) cover/);
  assert.ok(m, "the buy button names its maturity");
  assert.ok(cover.includes(m[1]), `cover header "${cover}" must name the same maturity "${m[1]}"`);
  await page.locator(".buy").click();
  await page.waitForSelector(".stepper h2", { timeout: 20000 });
  const title = await page.locator(".stepper h2").innerText();
  assert.ok(title.includes(m[1]), `stepper title "${title}" must match the button "${m[1]}"`);
  await ctx.close();
});

test("12 · payoff: price ticks, a scrub readout, and a strike you can drag", async () => {
  const { page, ctx } = await open();
  await page.waitForSelector('[data-tour="payoff"] svg', { timeout: 40000 });
  await page.waitForTimeout(2500);
  await page.locator('[data-tour="payoff"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  // The default cover can be the single-strike touch market (one card, nothing
  // to drag to); switch to the nearest tab that sells more than one strike.
  const tabs = await page.locator(".mat").allInnerTexts();
  const multi = tabs.findIndex((t) => /\b[2-9]\d? strikes?\b/.test(t));
  if (multi >= 0) {
    await page.locator(".mat").nth(multi).click();
    await page.waitForTimeout(1200);
  }
  const ticks = await page.locator('[data-tour="payoff"] .payoff-axis').allTextContents();
  // The y axis labels dollars ("$0", "-$25") and the x axis labels prices
  // ("$55.00"). How many ticks `niceTicks` draws follows the live price band, so
  // assert both axes are labelled instead of a fixed total (it was 6 and the
  // count moves with SOL).
  const dollarTicks = ticks.filter((t) => /^-?\$[\d,]+$/.test(t));
  const priceTicks = ticks.filter((t) => /^\$\d+\.\d{2}$/.test(t));
  assert.ok(dollarTicks.length >= 3, `y axis dollar ticks: ${dollarTicks.join(" ")}`);
  assert.ok(priceTicks.length >= 2, `x axis price ticks: ${priceTicks.join(" ")}`);
  assert.ok(ticks.length >= 5, `axis labels drawn: ${ticks.join(" ")}`);
  const svg = await page.locator('[data-tour="payoff"] svg').boundingBox();
  await page.mouse.move(svg.x + svg.width * 0.3, svg.y + svg.height * 0.4);
  await page.waitForTimeout(300);
  const chip = await page.locator(".payoff-chip").innerText();
  assert.match(chip, /no cover/, "the readout chip shows the unprotected number");
  assert.match(chip, /with cover/, "and the protected number");
  // The grip moves while the curve tweens; hover waits for it to settle. Drag
  // to one edge, and if that was already the edge, to the other.
  await page.waitForTimeout(900);
  const before = await page.locator(".strike-grip").getAttribute("aria-valuetext");
  const dragTo = async (fx) => {
    const grip = await page.locator(".strike-grip").boundingBox();
    await page.locator(".strike-grip").hover();
    await page.mouse.down();
    await page.mouse.move(svg.x + svg.width * fx, grip.y + 40, { steps: 14 });
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(700);
    return page.locator(".strike-grip").getAttribute("aria-valuetext");
  };
  let after = await dragTo(0.1);
  if (after === before) after = await dragTo(0.9);
  assert.notEqual(after, before, "dragging the strike line switches markets");
  await ctx.close();
});

test("13 · ?v=judge starts at the hero and never covers the primary action", async () => {
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { page, ctx } = await open("?v=judge", vp);
    await page.waitForSelector(".tour", { timeout: 20000 });
    await page.waitForTimeout(2500);
    const start = await page.evaluate(() => Math.round(window.scrollY));
    assert.equal(start, 0, `the tour must start at the hero (scrollY ${start})`);
    const h = await page.evaluate(() => Math.round(document.querySelector(".tour").getBoundingClientRect().height));
    if (vp.width <= 620) assert.ok(h <= 96, `mobile tour card must be <=96px, saw ${h}`);
    for (let i = 0; i < 4; i++) {
      const hit = await page.evaluate(() =>
        ["cta-primary", "buy"].flatMap((cls) =>
          [...document.querySelectorAll("." + cls)].map((e) => {
            const a = e.getBoundingClientRect();
            const t = document.querySelector(".tour").getBoundingClientRect();
            return { cls, overlap: a.left < t.right && a.right > t.left && a.top < t.bottom && a.bottom > t.top };
          }),
        ),
      );
      assert.deepEqual(hit.filter((x) => x.overlap), [], "the tour card must not cover a primary action");
      const next = page.locator('.tour-actions button:has-text("Next")').first();
      if (await next.count()) await next.click();
      await page.waitForTimeout(1200);
    }
    await ctx.close();
  }
});

test("14 · a touch cover buys YES at the touch price — card, panel and stepper agree", async () => {
  // The bug this guard exists for: a long bought NO on a touch-below market, so
  // the cover paid in the complement of the liquidation it was sold to protect
  // (and was priced at the complement's ~70¢ instead of the touch's ~30¢).
  const { page, ctx } = await open(`?m=${TOUCH_MARKET}`);
  await page.waitForSelector(".opt.sel", { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1800);

  const card = await page.locator(".opt.sel").innerText();
  assert.match(card, /YES ·\s*touch \$53\.4\d or below/, `the touch card must say YES on the barrier: ${card}`);
  assert.doesNotMatch(card, /\bNO ·/, `no NO card on a touch market: ${card}`);
  const cents = Number((card.match(/([\d.]+)¢ per \$1/) ?? [])[1]);
  assert.ok(cents > 20 && cents < 45, `a touch cover prices near the touch probability (~30¢), saw ${cents}¢`);

  const panel = await page.locator(".card.cover").innerText();
  assert.match(panel, /Payout on a touch/, "the figure is a touch payout, not a liquidation payout");
  assert.match(panel, /touches \$53\.4\d or below/, `the panel must name the barrier: ${panel}`);

  // The trade the stepper would send buys the YES token.
  const buy = page.locator(".card.cover .buy").first();
  await page
    .waitForFunction(() => {
      const b = document.querySelector(".card.cover .buy");
      return b instanceof HTMLButtonElement && !b.disabled;
    }, null, { timeout: 30000 })
    .catch(() => {});
  assert.ok(await buy.isEnabled(), `the buy button must arm (wallet: ${await page.locator(".wallet, .wallet-panel").first().innerText().catch(() => "n/a")})`);
  await buy.click();
  await page.waitForSelector(".stepper", { timeout: 20000 });
  const line = await page.locator(".stepper p.muted.small").first().innerText();
  assert.match(line, /^YES on /, `the stepper must buy YES on the touch market: ${line}`);
  assert.match(line, /TOUCH SOL/, "and name the touch market it buys");
  await page.locator('.modal .mini.ghost', { hasText: "Close" }).first().click();
  await ctx.close();
});
