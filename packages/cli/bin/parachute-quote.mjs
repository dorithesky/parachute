#!/usr/bin/env node
/**
 * parachute-quote — price a liquidation cover for a perp position, from a shell.
 *
 *   parachute-quote --entry 56.50 --size 10 --lev 10 --liq 51.2 --touch 7d
 *   parachute-quote --address 8LXPFB… --index 0 --touch 7d
 *   parachute-quote --help
 *
 * Prints one JSON object on stdout: the position it priced, the cover it found,
 * and the market's own price and model probability behind the premium. Exit
 * code 1 means no market covers that liquidation price.
 *
 *   npm i -g @parachute/cli   (or: node packages/cli/bin/parachute-quote.mjs)
 */
import { coverQuote, liquidationPrice, marginOf } from "../../core/src/index.mjs";
import { readSolPerp } from "../../jupiter/src/index.mjs";

const HELP = `parachute-quote — price a cover for a perp position

Options
  --entry <usd>       entry price per SOL            (or --address)
  --size <sol>        position size in SOL
  --lev <x>           leverage                        (default 10)
  --liq <usd>         liquidation price from the exchange (recommended)
  --side long|short   default long
  --touch <horizon>   touch cover (default): 48h, 7d, 2w …
  --expiry            closing-price cover instead of a touch cover
  --spot <usd>        spot override (otherwise the published quote's spot)
  --address <pubkey>  read live Jupiter Perps positions instead of typing one
  --index <n>         which SOL position to use (default 0)
  --quote <url|file>  quote.json override
  --pretty            indented JSON
  --help

The output is JSON because the next thing that reads it is a bot, not a person.
`;

function parseArgs(argv) {
  const out = { side: "long", lev: 10, index: 0, rule: "touch", pretty: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case "--help":
      case "-h":
        out.help = true;
        break;
      case "--entry":
        out.entry = Number(next());
        break;
      case "--size":
        out.size = Number(next());
        break;
      case "--lev":
      case "--leverage":
        out.lev = Number(next());
        break;
      case "--liq":
      case "--liquidation":
        out.liq = Number(next());
        break;
      case "--side":
        out.side = next() === "short" ? "short" : "long";
        break;
      case "--touch":
        out.rule = "touch";
        out.horizon = next();
        break;
      case "--expiry":
        out.rule = "expiry";
        out.horizon = out.horizon ?? "auto";
        break;
      case "--spot":
        out.spot = Number(next());
        break;
      case "--address":
        out.address = next();
        break;
      case "--index":
        out.index = Number(next());
        break;
      case "--quote":
        out.quote = next();
        break;
      case "--pretty":
        out.pretty = true;
        break;
      default:
        if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    }
  }
  return out;
}

async function loadQuoteArg(arg) {
  if (!arg) return undefined;
  if (/^https?:\/\//.test(arg)) {
    const res = await fetch(arg);
    if (!res.ok) throw new Error(`quote ${res.status}`);
    return res.json();
  }
  const fs = await import("node:fs/promises");
  return JSON.parse(await fs.readFile(arg, "utf8"));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }

  let position;
  let source = "manual";
  if (args.address) {
    const read = await readSolPerp(args.address);
    const live = read.positions[args.index];
    if (!live) throw new Error(`no SOL-PERP position at index ${args.index} for ${args.address}`);
    position = {
      side: live.side,
      entry: live.entry,
      size: live.size,
      leverage: live.leverage,
      liq: live.liq,
      margin: live.margin,
    };
    source = `Jupiter Perps · ${args.address} · read at ${read.readAt}`;
  } else {
    if (!args.entry || !args.size) {
      process.stderr.write(HELP);
      throw new Error("give --entry and --size, or --address");
    }
    position = { side: args.side, entry: args.entry, size: args.size, leverage: args.lev, liq: args.liq };
  }

  const quote = await coverQuote(position, {
    rule: args.rule,
    horizon: args.horizon,
    spot: args.spot,
    quote: await loadQuoteArg(args.quote),
  });

  const out = {
    position: {
      source,
      side: position.side,
      entry: position.entry,
      size: position.size,
      leverage: position.leverage,
      liquidation: Number(liquidationPrice(position).toFixed(4)),
      margin: Number(marginOf(position).toFixed(4)),
    },
    cover: quote,
  };
  process.stdout.write(JSON.stringify(out, null, args.pretty ? 2 : 0) + "\n");
}

main().catch((e) => {
  process.stderr.write(`parachute-quote: ${e.message}\n`);
  process.exit(1);
});
