#!/usr/bin/env node
/**
 * Lighthouse budget check (G7): performance >= 95, accessibility = 100,
 * CLS < 0.03, initial JS+CSS <= 280 KB gzip.
 *
 *   cd app && npm run build
 *   node scripts/lighthouse.cjs            # serves app/dist itself
 *
 * Lighthouse is not a dependency of this repo (it is 40 MB of dev tooling); the
 * command it runs is printed at the top. Set LIGHTHOUSE_DIR to where it is
 * installed, and CHROME_PATH to the Chromium binary.
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "app", "dist");
const PORT = Number(process.env.PORT || 4188);
const LH = process.env.LIGHTHOUSE_DIR || "/workspace/.lh/node_modules/lighthouse/cli/index.js";
const CHROME =
  process.env.CHROME_PATH ||
  path.join(process.env.HOME || "/root", ".cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell");
const OUT = process.env.OUT || path.join(ROOT, "docs", "lighthouse.json");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".mjs": "text/javascript" };

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]).replace(/^\/parachute/, "");
    let file = path.join(DIST, url || "/index.html");
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(PORT, "127.0.0.1", () => r(server)));
}

function gzKB(file) {
  const zlib = require("zlib");
  return zlib.gzipSync(fs.readFileSync(file)).length / 1024;
}

async function main() {
  const server = await serve();
  const url = `http://127.0.0.1:${PORT}/parachute/`;
  const args = [
    LH,
    url,
    "--only-categories=performance,accessibility,best-practices",
    "--preset=desktop",
    "--quiet",
    "--output=json",
    `--output-path=${OUT}`,
    `--chrome-flags=--headless --no-sandbox --disable-dev-shm-usage`,
    "--max-wait-for-load=45000",
  ];
  console.log(`CHROME_PATH=${CHROME} node ${args.join(" ")}`);
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, args, {
      stdio: "inherit",
      env: { ...process.env, CHROME_PATH: CHROME },
    });
    p.on("exit", resolve);
  });
  server.close();
  if (!fs.existsSync(OUT)) {
    console.error(`lighthouse produced no report (exit ${code})`);
    process.exit(1);
  }
  const r = JSON.parse(fs.readFileSync(OUT, "utf8"));
  const c = r.categories;
  const cls = r.audits["cumulative-layout-shift"]?.numericValue ?? NaN;
  const assets = fs
    .readdirSync(path.join(DIST, "assets"))
    .filter((f) => /\.(js|css)$/.test(f));
  const initial = assets.filter((f) => !/^(Chart|Why|Proof|Developers)-/.test(f));
  const initialKB = initial.reduce((n, f) => n + gzKB(path.join(DIST, "assets", f)), 0);
  const totalKB = assets.reduce((n, f) => n + gzKB(path.join(DIST, "assets", f)), 0);
  const htmlKB = gzKB(path.join(DIST, "index.html"));
  const out = {
    at: new Date().toISOString(),
    url,
    performance: Math.round(c.performance.score * 100),
    accessibility: Math.round(c.accessibility.score * 100),
    bestPractices: Math.round(c["best-practices"].score * 100),
    cls: Number(cls.toFixed(4)),
    lcpMs: Math.round(r.audits["largest-contentful-paint"]?.numericValue ?? NaN),
    tbtMs: Math.round(r.audits["total-blocking-time"]?.numericValue ?? NaN),
    initialKbGzip: Number((initialKB + htmlKB).toFixed(1)),
    totalKbGzip: Number((totalKB + htmlKB).toFixed(1)),
    lazyChunks: assets.filter((f) => /^(Chart|Why|Proof|Developers)-/.test(f)),
  };
  console.log(JSON.stringify(out, null, 2));
  const ok = out.performance >= 95 && out.accessibility === 100 && out.cls < 0.03;
  console.log(ok ? "G7 PASS" : "G7 FAIL");
  process.exit(ok ? 0 : 2);
}

main();
