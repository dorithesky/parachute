#!/usr/bin/env node
/**
 * OG cards + the static tour pages.
 *
 * GitHub Pages cannot unfurl a SPA: a link to `/?v=judge` previews as the same
 * generic card everywhere. So each judge gets a tiny static page whose only job
 * is a real `og:` block, plus a 0.4s redirect into the app. The images are
 * rendered here at 1200×630 from the same palette as the app, not hand-drawn.
 *
 *   node scripts/make-og.cjs
 *
 * Writes app/public/tour/img/*.png and app/public/tour/*.html.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const TOUR = path.join(ROOT, "app", "public", "tour");
const IMG = path.join(TOUR, "img");
const SITE = "https://dorithesky.github.io/parachute";

const CARDS = [
  {
    id: "judge",
    kicker: "Solana Perps & Prediction Markets · devnet",
    title: "Give your perp a parachute.",
    sub: "Read any live position — yours or a public trader's — and cover it at the liquidation price, on a rule that pays when the price actually touches it.",
    target: "?v=judge",
    accent: "#7cf7c4",
  },
  {
    id: "wick",
    kicker: "December 4, 22:45 UTC · SOL −12% in five minutes",
    title: "Three liquidation prices sat inside one candle.",
    sub: "The close was $56.09. A closing-price cover paid $0. A touch cover pays at $53.64 — the minute the low printed $52.10.",
    target: "?preset=wick-1204",
    accent: "#f97362",
  },
  {
    id: "world",
    kicker: "For World · prediction markets",
    title: "A market on any strike, in about 30 seconds.",
    sub: "The pm-AMM is the counterparty, so a new market trades the moment it exists. The settlement rule is public and re-runnable.",
    target: "?v=world",
    accent: "#38bdf8",
  },
  {
    id: "phoenix",
    kicker: "For Phoenix · order-book perps",
    title: "The cover that pays at your liquidation price.",
    sub: "Struck exactly at the liquidation, settled on the published touch rule: did SOL reach it, any minute before expiry. A PositionSource adapter is open.",
    target: "?v=phoenix",
    accent: "#fbbf24",
  },
  {
    id: "solflare",
    kicker: "For Solflare · wallets",
    title: "Read a position with zero signatures.",
    sub: "Paste a public wallet and the ladder fills. Connecting changes nothing about that: reading is free, and buying is one signature.",
    target: "?v=solflare",
    accent: "#a78bfa",
  },
  {
    id: "predict",
    kicker: "For PREDICT · pm-AMM bounty",
    title: "One dollar of cover is one dollar in escrow.",
    sub: "Create, swap six ways, seed at 1–99%, resolve, claim — the pm-AMM instructions are the product, and half the fee goes to the market's creator.",
    target: "?v=predict",
    accent: "#7cf7c4",
  },
];

function page({ kicker, title, sub, accent }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:1200px;height:630px;background:#07090f;color:#e7edf7;
      font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;overflow:hidden}
    .card{position:relative;width:1200px;height:630px;padding:64px 72px 54px;
      background:radial-gradient(900px 420px at 78% -8%, rgba(56,189,248,.16), transparent 60%),
                 radial-gradient(700px 380px at 8% 108%, rgba(124,247,196,.10), transparent 62%),#07090f;
      display:flex;flex-direction:column;justify-content:space-between}
    .grid{position:absolute;inset:0;background-image:linear-gradient(#ffffff08 1px,transparent 1px),linear-gradient(90deg,#ffffff08 1px,transparent 1px);background-size:64px 64px;mask-image:radial-gradient(600px 400px at 50% 40%,#000,transparent)}
    .brand{display:flex;align-items:center;gap:14px;position:relative}
    .mark{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;
      background:linear-gradient(160deg,${accent}33,${accent}0d);border:1px solid ${accent}55;font-size:22px}
    .name{font-weight:750;font-size:24px;letter-spacing:-.02em}
    .devnet{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:${accent};border:1px solid ${accent}55;padding:4px 10px;border-radius:999px}
    .kick{font-size:19px;color:#8b97ab;letter-spacing:.02em;position:relative}
    h1{position:relative;font-family:inherit;font-weight:700;font-size:${title.length > 42 ? 62 : 76}px;line-height:1.04;letter-spacing:-.025em;max-width:1000px}
    .sub{position:relative;font-family:inherit;font-size:22px;line-height:1.42;color:#aeb9c9;max-width:980px}
    .foot{position:relative;display:flex;justify-content:space-between;align-items:center;font-size:17px;color:#8b97ab;border-top:1px solid #1b2231;padding-top:20px}
    .foot b{color:${accent};font-weight:600}
  </style></head><body>
    <div class="card">
      <div class="grid"></div>
      <div class="brand"><div class="mark">🪂</div><span class="name">Parachute</span><span class="devnet">devnet</span></div>
      <div>
        <div class="kick">${kicker}</div>
        <h1>${title}</h1>
        <p class="sub">${sub}</p>
      </div>
      <div class="foot"><span>dorithesky.github.io/parachute</span><b>Read any perp. Cover the liquidation.</b></div>
    </div>
  </body></html>`;
}

function tourPage(card) {
  const img = `${SITE}/tour/img/${card.id}.png`;
  const url = `${SITE}/${card.target}`;
  const title = card.title;
  const desc = card.sub;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title} · Parachute</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${desc}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Parachute">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="${SITE}/tour/${card.id}.html">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${img}">
<link rel="canonical" href="${SITE}/tour/${card.id}.html">
<meta http-equiv="refresh" content="0;url=../${card.target}">
<style>
html,body{margin:0;height:100%;background:#07090f;color:#e7edf7;font-family:ui-sans-serif,system-ui,sans-serif}
main{min-height:100%;display:grid;place-items:center;text-align:center;padding:24px}
a{color:#7cf7c4}
p{color:#8b97ab;font-size:14px}
</style>
</head>
<body>
<main>
  <div>
    <h1 style="font:600 26px/1.2 Georgia,serif;margin:0 0 8px">${title}</h1>
    <p>${desc}</p>
    <p><a href="../${card.target}">Open Parachute →</a></p>
  </div>
</main>
<script>setTimeout(function(){location.replace("../${card.target}")},400)</script>
</body>
</html>
`;
}

async function main() {
  fs.mkdirSync(IMG, { recursive: true });
  const browser = await chromium.launch();
  const page1 = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const card of CARDS) {
    await page1.setContent(page(card), { waitUntil: "load" });
    await page1.screenshot({ path: path.join(IMG, `${card.id}.png`) });
    fs.writeFileSync(path.join(TOUR, `${card.id}.html`), tourPage(card));
    console.log(`card ${card.id}.png + tour/${card.id}.html`);
  }
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
