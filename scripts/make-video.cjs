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
      await page.waitForTimeout(1800);
      await hold(3000);
      await page.evaluate(() => window.scrollBy({ top: 210, behavior: "smooth" }));
      await hold(2600);
      await page.evaluate(() => window.scrollBy({ top: 260, behavior: "smooth" }));
      await hold(2400);
    },
  },
  {
    id: "01-replay",
    async run(page, hold) {
      await page.goto(`${BASE}?preset=wick-1204`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=52.10", { timeout: 60000 });
      await hold(2600);
      const box = await page.locator(".modal").boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.55, { steps: 24 });
        await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.62, { steps: 24 });
      }
      await hold(2600);
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 20 });
      await hold(2000);
    },
  },
  {
    id: "02-touch",
    async run(page, hold) {
      await page.goto(`${BASE}?m=119112909655768`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".opt", { timeout: 60000 });
      await page.waitForTimeout(1200);
      await page.locator('[data-tour="cover"]').scrollIntoViewIfNeeded();
      await hold(2200);
      const expiry = page.getByRole("button", { name: /^Expiry$/ }).first();
      if (await expiry.count()) {
        await expiry.click().catch(() => {});
        await hold(1600);
      }
      const touch = page.getByRole("button", { name: /^Touch$/ }).first();
      if (await touch.count()) {
        await touch.click().catch(() => {});
        await hold(2200);
      }
      await page.evaluate(() => window.scrollBy(0, 260));
      await hold(2200);
    },
  },
  {
    id: "03-rail",
    async run(page, hold) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-tour="rail"]', { timeout: 60000 });
      await page.waitForTimeout(2500);
      await page.locator('[data-tour="rail"]').scrollIntoViewIfNeeded();
      await hold(2400);
      const card = page.locator('[data-tour="rail"] button, [data-tour="rail"] a').first();
      if (await card.count()) await card.click().catch(() => {});
      await hold(3000);
      await page.evaluate(() => window.scrollBy(0, 220));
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
      await hold(2000);
      const buy = page.getByRole("button", { name: /Buy cover|Buy the cover|Cover this/i }).first();
      if (await buy.count()) await buy.click().catch(() => {});
      await page.waitForTimeout(1500);
      await hold(3200);
      const sim = page.getByRole("button", { name: /Quote|Simulate/i }).first();
      if (await sim.count()) await sim.click().catch(() => {});
      await hold(3000);
    },
  },
  {
    id: "05-invariant",
    async run(page, hold) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".inv", { timeout: 60000 });
      await page.waitForTimeout(2000);
      await hold(2200);
      await page.locator(".inv").click().catch(() => {});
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
      await hold(2600);
      await page.getByRole("tab", { name: /No maker/ }).click().catch(() => {});
      await hold(2800);
      await page.getByRole("tab", { name: /\$1 returns/ }).click().catch(() => {});
      await hold(2800);
    },
  },
  {
    id: "07-proof",
    async run(page, hold) {
      await page.goto(`${BASE}?p=proof`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Every number here is a transaction", { timeout: 60000 });
      await page.waitForTimeout(1200);
      await hold(2400);
      await page.evaluate(() => window.scrollBy(0, 420));
      await hold(2200);
      await page.getByRole("tab", { name: /settlements/ }).click().catch(() => {});
      await hold(2600);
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

  for (const scene of scenes) {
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
