#!/usr/bin/env node
/**
 * Record the v3 demo: seven real UI scenes + a title card, at 1440×810
 * (upscaled to 1080p in assembly).
 *
 *   node scripts/make-video.cjs [baseUrl] [outDir]
 *
 * Each scene is its own browser context, so every scene is an independent webm
 * and the assembly step can trim it to its narration. Nothing is animated by
 * hand: every frame is the deployed app reacting to a real click.
 */
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const BASE = process.argv[2] || "https://dorithesky.github.io/parachute/";
const OUT = path.resolve(process.argv[3] || path.join(process.cwd(), "build-video", "v3"));
const W = 1440;
const H = 810;

const HOLD_SCALE = Number(process.env.HOLD_SCALE || 1);

const scenes = [
  {
    id: "00-hero",
    async run(page, hold) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".opt", { timeout: 60000 });
      await page.waitForTimeout(2200);
      await hold(3200);
      // The hero's button, then the sliders it leads to.
      await page.locator(".cta-primary").click().catch(() => {});
      await hold(2600);
      await page.evaluate(() => window.scrollBy({ top: -240, behavior: "smooth" }));
      await hold(500);
      const lev = page.locator('.slider[aria-label="Leverage"]');
      if (await lev.count()) {
        await lev.fill("16").catch(() => {});
        await hold(1600);
        await lev.fill("10").catch(() => {});
      }
      await hold(2200);
      await page.evaluate(() => window.scrollBy({ top: 420, behavior: "smooth" }));
      await hold(2400);
    },
  },
  {
    id: "01-replay",
    async run(page, hold) {
      await page.goto(`${BASE}?preset=wick-1204`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=52.10", { timeout: 60000 });
      await hold(3600);
      const box = await page.locator(".modal").boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.55, { steps: 24 });
        await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.62, { steps: 24 });
      }
      await hold(3600);
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 20 });
      await hold(6200);
    },
  },
  {
    id: "02-touch",
    async run(page, hold) {
      await page.goto(`${BASE}?m=119112909655768`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".opt", { timeout: 60000 });
      await page.waitForTimeout(1500);
      await page.locator('[data-tour="payoff"]').scrollIntoViewIfNeeded();
      await hold(3000);
      const expiry = page.getByRole("tab", { name: /^Expiry$/ }).first();
      if (await expiry.count()) {
        await expiry.click().catch(() => {});
        await hold(2400);
      }
      const touch = page.getByRole("tab", { name: /^Touch$/ }).first();
      if (await touch.count()) {
        await touch.click().catch(() => {});
        await hold(3600);
      }
      const pb = await page.locator('[data-tour="payoff"] svg').boundingBox();
      if (pb) {
        await page.mouse.move(pb.x + pb.width * 0.3, pb.y + pb.height * 0.45, { steps: 18 });
        await page.mouse.move(pb.x + pb.width * 0.42, pb.y + pb.height * 0.5, { steps: 18 });
      }
      await hold(7200);
    },
  },
  {
    id: "03-rail",
    async run(page, hold) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".card.pos", { timeout: 60000 });
      await page.waitForTimeout(2500);
      // The trader rail lives in a fold now: open it, then open a trader.
      const fold = page.locator("details.fold").first();
      await fold.scrollIntoViewIfNeeded();
      await fold.locator("summary").click().catch(() => {});
      await hold(2200);
      const card = fold.locator(".rail-card").first();
      if (await card.count()) await card.click().catch(() => {});
      await hold(3000);
      await page.evaluate(() => window.scrollBy(0, -160));
      await hold(2200);
    },
  },
  {
    id: "04-buy",
    async run(page, hold) {
      await page.goto(`${BASE}?m=119112909655768`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".opt", { timeout: 60000 });
      await page.waitForTimeout(1500);
      await page.locator('[data-tour="cover"]').scrollIntoViewIfNeeded();
      await hold(2600);
      const buy = page.locator(".buy").first();
      if (await buy.count()) await buy.click().catch(() => {});
      await page.waitForTimeout(2200);
      await hold(4200);
      await page.screenshot({ path: path.join(OUT, "04-stepper.png") }).catch(() => {});
      await hold(3000);
    },
  },
  {
    id: "05-invariant",
    async run(page, hold) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".brand-inv", { timeout: 60000 });
      await page.waitForTimeout(2000);
      await hold(2200);
      await page.locator(".brand-inv").click().catch(() => {});
      await page.waitForTimeout(900);
      await hold(3800);
      await page.evaluate(() => window.scrollBy(0, 180));
      await hold(2000);
    },
  },
  {
    id: "06-why",
    async run(page, hold) {
      await page.goto(`${BASE}?p=why`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[role="tab"]', { timeout: 60000 });
      await page.waitForTimeout(1500);
      await hold(3400);
      await page.getByRole("tab", { name: /No maker/ }).click().catch(() => {});
      await hold(3600);
      await page.getByRole("tab", { name: /\$1 returns/ }).click().catch(() => {});
      await hold(5600);
    },
  },
  {
    id: "07-proof",
    async run(page, hold) {
      await page.goto(`${BASE}?p=proof`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Every number here is a transaction", { timeout: 60000 });
      await page.waitForTimeout(1200);
      await hold(3200);
      await page.evaluate(() => window.scrollBy(0, 420));
      await hold(3200);
      await page.getByRole("tab", { name: /settlements/ }).click().catch(() => {});
      await hold(5000);
    },
  },
  {
    id: "08-sdk",
    async run(page, hold) {
      await page.goto(`${BASE}?p=developers`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Three lines", { timeout: 60000 });
      await page.waitForTimeout(3500);
      await hold(3200);
      await page.getByRole("button", { name: /Run it here/ }).click().catch(() => {});
      await hold(3600);
    },
  },
];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const report = [];
  // SCENES="00-hero,04-buy" records a subset (a full pass takes minutes; a
  // re-cut of one scene should not re-record the other eight).
  const only = (process.env.SCENES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const record = only.length > 0 ? scenes.filter((s) => only.some((o) => s.id.startsWith(o))) : scenes;

  for (const scene of record) {
    const ctx = await browser.newContext({
      viewport: { width: W, height: H },
      recordVideo: { dir: path.join(OUT, "raw"), size: { width: W, height: H } },
    });
    const page = await ctx.newPage();
    const t0 = Date.now();
    const holds = [];
    const hold = async (ms) => {
      const s = Date.now();
      await page.waitForTimeout(Math.round(ms * HOLD_SCALE));
      holds.push(Date.now() - s);
    };
    try {
      await scene.run(page, hold);
    } catch (e) {
      console.error(`${scene.id}: ${e.message}`);
    }
    const video = page.video();
    await ctx.close();
    const file = await video.path();
    const shot = path.join(OUT, `${scene.id}.webm`);
    fs.renameSync(file, shot);
    const dur = (Date.now() - t0) / 1000;
    report.push({ id: scene.id, file: path.relative(process.cwd(), shot), recordedSec: Number(dur.toFixed(1)) });
    console.log(`${scene.id}: ${dur.toFixed(1)}s → ${path.relative(process.cwd(), shot)}`);
  }

  // Title card: a static frame the assembly holds for the last five seconds.
  if (only.length > 0 && !only.some((o) => "09-title".startsWith(o))) {
    await browser.close();
    fs.writeFileSync(path.join(OUT, "record.json"), JSON.stringify({ at: new Date().toISOString(), base: BASE, scenes: report }, null, 2) + "\n");
    return;
  }
  const ctx = await browser.newContext({ viewport: { width: W, height: H } });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><html><head><style>
    html,body{margin:0;width:${W}px;height:${H}px;background:radial-gradient(700px 380px at 60% 10%,#10202b,#07090f 60%);color:#e7edf7;
      font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;display:grid;place-items:center}
    .c{text-align:center}
    h1{font-size:96px;letter-spacing:-.04em;margin:0 0 18px}
    p{color:#8b97ab;font-size:30px;margin:0}
  </style></head><body><div class="c"><h1>Parachute</h1><p>Give your perp a parachute.</p></div></body></html>`);
  await page.screenshot({ path: path.join(OUT, "09-title.png") });
  await ctx.close();
  await browser.close();

  fs.writeFileSync(path.join(OUT, "record.json"), JSON.stringify({ at: new Date().toISOString(), base: BASE, scenes: report }, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
