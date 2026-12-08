#!/usr/bin/env node
/**
 * `npm run e2e` — the end-to-end checks against the built app (see tests.mjs).
 *
 * Starts a static server on top of `app/dist` (the same files `publish-pages.sh`
 * uploads), runs the checks with the real browser, and stops the server. No
 * mocks: the pages read devnet, the public Jupiter API and Coinbase, exactly as
 * a judge's browser will.
 *
 *   cd app && npm run e2e
 *   BASE_URL=https://dorithesky.github.io/parachute/ node e2e/run.mjs   # live
 *
 * Playwright is a devDependency of `e2e/`; if it is installed elsewhere, point
 * NODE_PATH at it (that is how this workspace runs it).
 */
const path = require("path");
const fs = require("fs");
const http = require("http");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "app", "dist");
const PORT = Number(process.env.PORT || 4187);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".mjs": "text/javascript; charset=utf-8",
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]);
    let file = path.join(DIST, url.replace(/^\/parachute/, ""));
    if (url === "/parachute" || url === "/parachute/" || url === "/") file = path.join(DIST, "index.html");
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      // SPA fallback, like the 404.html that publish-pages copies
      file = path.join(DIST, "404.html");
      if (!fs.existsSync(file)) file = path.join(DIST, "index.html");
    }
    const ext = path.extname(file);
    res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}

async function main() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    console.error("app/dist is missing — run `npm run build` in app/ first");
    process.exit(1);
  }
  let server = null;
  let base = process.env.BASE_URL;
  if (!base) {
    server = await serve();
    base = `http://127.0.0.1:${PORT}/parachute/`;
  }
  console.log(`e2e against ${base}`);
  const child = spawn(process.execPath, ["--test", path.join(ROOT, "e2e", "tests.mjs")], {
    stdio: "inherit",
    env: { ...process.env, BASE_URL: base },
  });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  if (server) server.close();
  process.exit(code ?? 1);
}

main();
