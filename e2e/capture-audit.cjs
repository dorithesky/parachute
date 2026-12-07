const { chromium } = require('playwright');
const BASE = 'https://dorithesky.github.io/parachute/';
const OUT = '/workspace/downloads';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-US', timezoneId: 'Asia/Seoul' });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(4000);

  // full element list with box + text to map the page
  const outline = await page.evaluate(() => {
    const rows = [];
    const walk = (el, depth) => {
      if (depth > 4) return;
      for (const c of el.children) {
        const tag = c.tagName.toLowerCase();
        if (['script', 'style', 'svg', 'path'].includes(tag)) continue;
        const r = c.getBoundingClientRect();
        const cls = typeof c.className === 'string' ? c.className : '';
        if (r.height > 24 && cls) {
          rows.push({ d: depth, tag, cls: cls.slice(0, 60), y: Math.round(r.top + scrollY), h: Math.round(r.height), w: Math.round(r.width), t: (c.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 70) });
        }
        walk(c, depth + 1);
      }
    };
    walk(document.body, 0);
    return rows;
  });
  console.log(JSON.stringify(outline, null, 0).slice(0, 12000));

  const targets = [
    ['parachute-audit-stage', '.stage'],
    ['parachute-audit-position', '.card.pos'],
    ['parachute-audit-cover', '.card.cover'],
    ['parachute-audit-chart', '.card.terminal'],
    ['parachute-audit-payoff', 'section.payoff, .payoff'],
    ['parachute-audit-markets', 'table'],
  ];
  for (const [name, sel] of targets) {
    const loc = page.locator(sel).first();
    if (await loc.count()) {
      try { await loc.screenshot({ path: `${OUT}/${name}.png`, timeout: 20000 }); console.log('OK', name); }
      catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); }
    } else console.log('MISSING', name, sel);
  }
  await browser.close();
})();
