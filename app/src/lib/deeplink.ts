/**
 * Deep links — one URL is the whole demo.
 *
 * The judge gets a link, not instructions. Every parameter here changes what
 * the page does on mount, so the submission form, a tweet, or a QR code can
 * point at a specific story:
 *
 *   ?v=judge            six-step guided tour (auto-advances, click to advance,
 *                       X or Escape to leave)
 *   ?v=world|phoenix|solflare|predict
 *                       a three-sentence strip for that judge, and the section
 *                       they came for scrolled into view
 *   ?trader=<pubkey>    read that wallet's live Jupiter Perps positions on mount
 *   ?preset=wick-1204   open the Dec 4 replay (also squeeze-1123)
 *   ?m=<marketId>       select that cover market and show its invariant row
 *   ?q=1                the same tour without prose (silent, captions only)
 *   ?p=why|proof|developers
 *                       open that page instead of the terminal (the tour uses
 *                       it, and every page links to the others)
 *
 * Everything is read once at mount; the app then runs normally.
 */
export type JudgeView = "world" | "phoenix" | "solflare" | "predict";
export type Panel = "why" | "proof" | "developers";

export interface Deeplink {
  /** Six-step guided tour. */
  judge: boolean;
  /** Tour without prose (?q=1). */
  quiet: boolean;
  view: JudgeView | null;
  trader: string | null;
  preset: string | null;
  marketId: number | null;
  /** ?p= — which page to open (null = the terminal). */
  panel: Panel | null;
  /** The raw query, for the developer panel. */
  href: string;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function parseDeeplink(search: string, href = ""): Deeplink {
  const p = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const v = (p.get("v") ?? "").toLowerCase();
  const trader = (p.get("trader") ?? "").trim();
  const preset = (p.get("preset") ?? "").trim().toLowerCase();
  const m = Number(p.get("m"));
  const panelRaw = (p.get("p") ?? p.get("page") ?? "").toLowerCase();
  const panel: Panel | null =
    panelRaw === "why" || panelRaw === "proof" || panelRaw === "developers" ? (panelRaw as Panel) : null;
  const view =
    v === "world" || v === "phoenix" || v === "solflare" || v === "predict" ? (v as JudgeView) : null;
  return {
    judge: v === "judge" || p.get("q") === "1",
    quiet: p.get("q") === "1",
    view,
    trader: BASE58.test(trader) ? trader : null,
    preset: preset === "wick-1204" || preset === "squeeze-1123" ? preset : null,
    marketId: Number.isFinite(m) && m > 0 ? m : null,
    panel,
    href,
  };
}

export interface JudgeCopy {
  title: string;
  lines: string[];
  /** data-tour anchor this judge is sent to. */
  anchor: string;
}

/** Three sentences per judge, from the plan's appendix D. Read as written. */
export const JUDGE_COPY: Record<JudgeView, JudgeCopy> = {
  world: {
    title: "For World — a prediction market for any strike",
    lines: [
      "Parachute opens a prediction market on an arbitrary liquidation price in about 30 seconds.",
      "The pm-AMM is always the counterparty, so a market trades the moment it exists — no maker to find — and the settlement rule is public and re-runnable.",
      "The next step is a 'perpetual liquidation' category in World's catalogue; the markets you see here are the same primitive.",
    ],
    anchor: "cover",
  },
  phoenix: {
    title: "For Phoenix — a risk tool for the order book",
    lines: [
      "The largest loss on an order-book perp is a liquidation, and a liquidation is binary: it happens or it does not.",
      "Parachute sells a cover struck exactly at the liquidation price and settles on the published touch rule — the price reaching the strike, any minute before expiry.",
      "A PositionSource adapter interface is open; the Jupiter reader here is the first implementation, and nothing about Phoenix is claimed that is not built.",
    ],
    anchor: "replay",
  },
  solflare: {
    title: "For Solflare — read without a signature",
    lines: [
      "A visitor experiences the product with a public wallet's position: no extension, no signature, no approval.",
      "Connect Solflare and the position is read with zero signatures; buying the cover is one signature.",
      "The layout is checked at 390px, because the wallet is where the trader actually is.",
    ],
    anchor: "wallet",
  },
  predict: {
    title: "For PREDICT — pm-AMM is the core, not a wrapper",
    lines: [
      "Create, swap in six directions, deposit liquidity, resolve, claim: the pm-AMM instructions are the product's core, not a token wrapper.",
      "The binary market's settlement rule is defined as a price barrier, which leaves the AMM's pricing, decay and solvency untouched and changes only the instrument.",
      "Half of the 2% market-creation fee goes to the creator — Parachute earns by opening cover markets, which is the standalone business.",
    ],
    anchor: "cover",
  },
};

/** The guided tour, in screen order — seven steps in about two minutes. */
export const TOUR_STEPS: { anchor: string; title: string; caption: string; panel?: Panel }[] = [
  {
    anchor: "replay",
    title: "1/7 · Dec 4, 22:45",
    caption:
      "Three real liquidation prices sat inside one five-minute candle. SOL closed above all of them, so a closing-price cover paid $0. Next opens the tape.",
  },
  {
    anchor: "cover",
    title: "2/7 · What actually pays",
    caption:
      "A cover struck at the liquidation price, settled on the published touch rule — did SOL reach the strike, any minute before expiry.",
  },
  {
    anchor: "rail",
    title: "3/7 · Watch a real trader",
    caption:
      "Live Jupiter Perps positions from the public leaderboard, read-only. Open one and the ladder fills with its liquidation price.",
  },
  {
    anchor: "cover",
    title: "4/7 · Buy the cover",
    caption:
      "One button buys it on devnet with the demo wallet — the transaction is real and links to Solscan. Play money, real ledger.",
  },
  {
    anchor: "why",
    panel: "why",
    title: "5/7 · Why the pm-AMM",
    caption:
      "Three tabs, live numbers: liquidity decays on schedule, a market opens with no maker, and every vault is measured against what it owes.",
  },
  {
    anchor: "proof",
    panel: "proof",
    title: "6/7 · Check the receipts",
    caption:
      "Markets, settlements, claims, fees and the keeper that resolves them — each line a devnet transaction.",
  },
  {
    anchor: "developers",
    panel: "developers",
    title: "7/7 · Three lines",
    caption:
      "The same wallet this page is showing, read by the SDK and priced by the market — copy it and it runs.",
  },
];
