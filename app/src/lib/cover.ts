/**
 * Perp position math + cover sizing.
 *
 * All of this runs in the browser and quotes come from the pm-AMM curve itself,
 * so the numbers a visitor sees are the numbers the trade uses.
 *
 * v2 rules (see docs/limits.md):
 *  - a cover pays out at most the margin at risk (that is the loss a liquidation
 *    takes), and at most MAX_PAYOUT_USD per position;
 *  - one cover buy may spend at most 3% of the market's reserve on the side it
 *    buys, so a demo buy cannot move the market more than a few percentage
 *    points — the next visitor sees the same honest screen;
 *  - every option reports the price impact it would have.
 */
import type { SwapDirection } from "@pm-amm/sdk";

/** Maintenance margin rate the calculator assumes (Phoenix-like). */
export const MMR = 0.005;

export type Side = "long" | "short";

export interface Position {
  side: Side;
  entry: number; // USD per SOL
  size: number; // SOL
  leverage: number;
  /** Real liquidation price from an exchange (Jupiter Perps), when known. */
  liqOverride?: number;
  /** Where the position came from, for the label. */
  source?: string;
  /** Collateral read from the exchange, when it differs from entry*size/lev. */
  marginOverride?: number;
}

/** Isolated-margin liquidation price with a maintenance margin rate. */
export function liqPrice({ side, entry, leverage, liqOverride }: Position, mmr = MMR): number {
  if (liqOverride && Number.isFinite(liqOverride) && liqOverride > 0) return liqOverride;
  if (side === "long") return (entry * (1 - 1 / leverage)) / (1 - mmr);
  return (entry * (1 + 1 / leverage)) / (1 + mmr);
}

/** Margin posted = the most a liquidation can take (isolated). */
export function marginOf({ entry, size, leverage, marginOverride }: Position): number {
  if (marginOverride && Number.isFinite(marginOverride) && marginOverride > 0) return marginOverride;
  return (entry * size) / leverage;
}

/** Unrealised PnL, floored at the margin: past the liquidation price you are out. */
export function perpPnl(p: Position, price: number): number {
  const liq = liqPrice(p);
  if (p.side === "long" && price <= liq) return -marginOf(p);
  if (p.side === "short" && price >= liq) return -marginOf(p);
  return p.side === "long" ? (price - p.entry) * p.size : (p.entry - price) * p.size;
}

/** True for a settlement rule that pays on a price barrier instead of a close. */
export function isTouchRule(rule: string | undefined | null): boolean {
  return rule === "touch-below" || rule === "touch-above";
}

/**
 * Which token side a cover buys.
 *
 * A touch market pays **YES** when the barrier is reached, so both a long and a
 * short buy YES on one — the barrier, not `buy NO`, is what makes it a cover.
 * An expiry market pays YES when the close is at or above the strike, so a long
 * (hurt below it) buys NO and a short buys YES.
 *
 * The direction used to be picked from the position side alone, which made a
 * long buy NO on a touch market: the exact complement of the cover, paying $0 in
 * the liquidation it was sold to protect.
 */
export function coverTokenSide(side: Side, rule: string | undefined | null = "expiry"): "yes" | "no" {
  if (isTouchRule(rule)) return "yes";
  return side === "long" ? "no" : "yes";
}

/** Which swap the cover needs. */
export function coverDirection(side: Side, rule: string | undefined | null = "expiry"): SwapDirection {
  return coverTokenSide(side, rule) === "no" ? "usdcToNo" : "usdcToYes";
}

/**
 * Can this market's rule pay for this position's bad outcome at all?
 *
 * `touch-below` pays when SOL falls to the strike — a long's accident, not a
 * short's. `touch-above` is the mirror. Offering the wrong barrier would be
 * selling a cover that cannot win the event it names.
 */
export function ruleFitsSide(side: Side, rule: string | undefined | null = "expiry"): boolean {
  if (rule === "touch-below") return side === "long";
  if (rule === "touch-above") return side === "short";
  return true;
}

/** Which way the barrier must sit relative to the liquidation price. */
export function barrierOf(side: Side, rule: string | undefined | null = "expiry"): "below" | "above" {
  if (rule === "touch-above") return "above";
  if (rule === "touch-below") return "below";
  return side === "long" ? "below" : "above";
}

export interface CoverMarketLike {
  marketId: number;
  strike: number;
  endTs: number;
  name: string;
  /** Settlement rule; absent means "expiry" (markets created before v3). */
  rule?: string;
}

/**
 * Nearest strike that actually covers the liquidation: for a long the cover
 * must pay when SOL is BELOW the strike, so the strike has to sit at or above
 * the liquidation price (otherwise a gap remains). For a short, at or below.
 * Markets whose barrier points the other way are not covers and are skipped.
 */
export function pickStrike<T extends CoverMarketLike>(
  markets: T[],
  liq: number,
  side: Side,
  { now = Date.now() / 1000 }: { now?: number } = {},
): T | null {
  const usable = markets
    .filter((m) => ruleFitsSide(side, m.rule))
    .filter((m) => m.endTs - now > 60)
    .filter((m) => (side === "long" ? m.strike >= liq : m.strike <= liq));
  if (usable.length === 0) return null;
  usable.sort(
    (a, b) =>
      side === "long"
        ? a.strike - b.strike || a.endTs - b.endTs
        : b.strike - a.strike || a.endTs - b.endTs,
  );
  return usable[0];
}

/** Gap between the cover strike and the liquidation price, in %. */
export function strikeGapPct(liq: number, strike: number): number {
  return ((strike - liq) / liq) * 100;
}

// ---- v2: limits and the cover ladder ---------------------------------------

/** Hard ceiling on a single cover's payout. */
export const MAX_PAYOUT_USD = 250;
/** How much of the market's bought-side reserve one buy may take. */
export const DEPTH_CAP_FRACTION = 0.03;
/** No single cover buy spends more than this. */
export const MAX_PREMIUM_USD = 150;
/** Above this price impact the UI asks the user to split the cover. */
export const IMPACT_WARN_PP = 5;

export type OptionShape = "tight" | "standard" | "wide" | "over";

export interface OptionInput {
  marketId: number;
  strike: number;
  endTs: number;
  name: string;
  /** Settlement rule of this market: "expiry" (default) or touch-below/above. */
  rule?: string;
  /** Creation time, unix seconds — the start of a touch window. */
  windowStart?: number;
  /** YES price before the buy, in [0,1]. */
  price: number;
  /** Reserves in mUSDC (post-accrual). */
  x: number;
  y: number;
}

export interface CoverOption {
  marketId: number;
  strike: number;
  endTs: number;
  name: string;
  /** "expiry" unless the market settles on a price barrier. */
  rule: string;
  windowStart?: number;
  /** Token bought: the side that pays in this market's winning event. */
  side: "no" | "yes";
  direction: SwapDirection;
  /** True when the cover pays on a price touch rather than at the close. */
  touch: boolean;
  /** Which side of the strike the bad event is on. */
  barrier: "below" | "above";
  /** YES price before / after this buy. */
  priceBefore: number;
  priceAfter: number;
  impactPp: number;
  /** mUSDC paid. */
  premium: number;
  premiumMicro: number;
  /** mUSDC paid out if the cover wins (1 token = 1 mUSDC). */
  payout: number;
  tokens: number;
  /** premium / payout — what a $1 of protection costs. */
  efficiency: number;
  /** premium / margin at risk. */
  premiumOfMargin: number;
  /** (strike − liq) / liq, %. Negative for a long means a gap. */
  gapPct: number;
  coversLiquidation: boolean;
  /** True when the depth cap stopped the cover short of the full margin. */
  capped: boolean;
  capReason?: "depth" | "spend";
  shape: OptionShape;
  days: number;
  /** Largest premium this market allows for one buy (mUSDC). */
  depthLimit: number;
}

function shapeOf(gapPct: number, side: Side, _covers: boolean): OptionShape {
  // gapPct = (strike − liq)/liq. For a long, a strike ABOVE the liquidation
  // price pays a little early (over-protection); below it leaves a gap.
  const over = side === "long" ? gapPct : -gapPct;
  if (over >= -1.5) return over <= 2.5 ? "tight" : "over";
  return over >= -6.5 ? "standard" : "wide";
}

/**
 * Size and price one cover on one market.
 *
 * @param quote    exact pm-AMM quote for `(direction, amountInMicro)`
 * @param after    YES price after `(direction, amountInMicro)` (impact)
 */
export function buildOption(
  p: Position,
  m: OptionInput,
  quote: (direction: SwapDirection, amountInMicro: number) => { out: number },
  after: (direction: SwapDirection, amountInMicro: number) => number,
  nowSecs = Date.now() / 1000,
): CoverOption | null {
  const liq = liqPrice(p);
  const margin = marginOf(p);
  if (!(liq > 0) || !(margin > 0)) return null;
  if (m.endTs - nowSecs < 60) return null;

  const rule = m.rule ?? "expiry";
  // A barrier that pays the other way is not a cover for this position.
  if (!ruleFitsSide(p.side, rule)) return null;
  const side = coverTokenSide(p.side, rule);
  const direction = coverDirection(p.side, rule);
  const touch = isTouchRule(rule);
  const barrier = barrierOf(p.side, rule);
  const reserve = side === "no" ? m.y : m.x; // mUSDC on the side being bought
  const depthLimit = Math.max(0, Math.min(reserve * DEPTH_CAP_FRACTION, MAX_PREMIUM_USD));
  const targetPayout = Math.min(margin, MAX_PAYOUT_USD);

  // Walk the premium up to the largest amount this market accepts, then read
  // how much payout that buys. Cheap markets hit the payout target first.
  let lo = 0;
  let hi = Math.floor(depthLimit * 1_000_000);
  for (let i = 0; i < 44; i++) {
    const mid = Math.floor((lo + hi) / 2);
    let outMicro = 0;
    try {
      outMicro = quote(direction, mid).out;
    } catch {
      outMicro = 0;
    }
    if (outMicro / 1_000_000 < targetPayout) lo = mid + 1;
    else hi = mid;
  }
  const affordable = hi < Math.floor(depthLimit * 1_000_000);
  const premiumMicro = affordable ? hi : Math.floor(depthLimit * 1_000_000);
  const premium = premiumMicro / 1_000_000;
  let delivered = 0;
  try {
    delivered = quote(direction, premiumMicro).out / 1_000_000;
  } catch {
    delivered = 0;
  }
  if (delivered <= 0) return null;
  const priceBefore = m.price;
  let priceAfter = priceBefore;
  try {
    priceAfter = after(direction, premiumMicro);
  } catch {
    /* keep before */
  }
  const gapPct = strikeGapPct(liq, m.strike);
  const covers = p.side === "long" ? m.strike >= liq * 0.9995 : m.strike <= liq * 1.0005;
  return {
    marketId: m.marketId,
    strike: m.strike,
    endTs: m.endTs,
    name: m.name,
    rule,
    windowStart: m.windowStart,
    side,
    direction,
    touch,
    barrier,
    priceBefore,
    priceAfter,
    impactPp: Math.abs(priceAfter - priceBefore) * 100,
    premium,
    premiumMicro,
    payout: delivered,
    tokens: delivered,
    efficiency: delivered > 0 ? premium / delivered : 0,
    premiumOfMargin: margin > 0 ? premium / margin : 0,
    gapPct,
    coversLiquidation: covers,
    capped: !affordable,
    capReason: affordable ? undefined : "depth",
    shape: shapeOf(gapPct, p.side, covers),
    days: Math.max(0, (m.endTs - nowSecs) / 86400),
    depthLimit,
  };
}

/** Maturity bucket label, e.g. "24h", "3d", "7d", "12d". */
export function maturityLabel(days: number): string {
  // A market that expires in 1.2 hours is not a "24h" cover; two groups both
  // labelled 24h were the visible symptom of this rounding.
  if (days < 0.2) return `${Math.max(1, Math.round(days * 24))}h`;
  if (days < 1.6) return "24h";
  return `${Math.round(days)}d`;
}

/**
 * An expiry as a person reads a clock: KST, because the trader is in Seoul.
 * A 24h label alone named two different expiries "24h"; the tab, the card and
 * the stepper all carry the timestamp so no two choices read the same.
 */
export function fmtExpiry(endTs: number, withZone = false): string {
  if (!(endTs > 0)) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(endTs * 1000));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("month")}-${get("day")} ${get("hour")}:${get("minute")}${withZone ? " KST" : ""}`;
}

/** A market's catalogue name, without the horizon that its expiry now states. */
export function cleanMarketName(name: string): string {
  return name.replace(/\s+at\s+\d+h$/i, "").replace(/\u0000/g, "").trim();
}

/** The label used wherever a cover is named: maturity plus its clock time. */
export function coverWhen(o: Pick<CoverOption, "days" | "endTs">): string {
  return `${maturityLabel(o.days)} · ${fmtExpiry(o.endTs)}`;
}

/**
 * The event a cover pays on, in the words of the rule that settles it:
 * "touches $53.40 or below" on a touch market, "ends below $54.50" at expiry.
 *
 * One sentence is reused by the hero, the cards and the stepper so the screen a
 * visitor reads and the rule the keeper resolves never say different things.
 */
export function payoffPhrase(o: Pick<CoverOption, "touch" | "barrier" | "strike">): string {
  return o.touch
    ? `touches ${fmtPrice(o.strike)} or ${o.barrier}`
    : `ends ${o.barrier} ${fmtPrice(o.strike)}`;
}

/** Group options by expiry, nearest first; keep the best option per shape. */
export function ladder(options: CoverOption[]): {
  key: string;
  label: string;
  days: number;
  endTs: number;
  options: CoverOption[];
}[] {
  const groups = new Map<number, CoverOption[]>();
  for (const o of options) {
    const key = Math.round(o.endTs / 3600);
    const list = groups.get(key) ?? [];
    list.push(o);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      list.sort((a, b) => a.strike - b.strike);
      const days = Math.min(...list.map((o) => o.days));
      const endTs = Math.min(...list.map((o) => o.endTs));
      return { key: String(key), label: maturityLabel(days), days, endTs, options: list };
    })
    .sort((a, b) => a.days - b.days);
}

/**
 * The three cards for one maturity: tight (at the liquidation price), standard
 * (a few % inside it, cheaper but a gap), wide (far inside, cheapest), and the
 * over-protected strike when a market sits on the far side.
 *
 * `keep` is the option the panel currently has selected. It is always on the
 * card list: a market that is bought but never shown was the one place where
 * the card, the button and the stepper disagreed (a $0 card next to a $51 buy).
 */
export function ladderCards(
  options: CoverOption[],
  side: Side,
  keep?: CoverOption | null,
): CoverOption[] {
  const sorted = [...options].sort((a, b) =>
    side === "long" ? b.strike - a.strike : a.strike - b.strike,
  );
  const tight = sorted.find((o) => o.shape === "tight");
  const standard = sorted.find((o) => o.shape === "standard");
  const wide = sorted.find((o) => o.shape === "wide");
  const over = sorted.find((o) => o.shape === "over");
  const out: CoverOption[] = [];
  for (const o of [tight, standard, wide, over]) if (o && !out.includes(o)) out.push(o);
  // Always offer at least two choices so the trade-off is visible.
  for (const o of sorted) {
    if (out.length >= 2) break;
    if (!out.includes(o)) out.push(o);
  }
  if (keep && !out.includes(keep)) out.push(keep);
  // Keep the tight → wide reading order whatever order they were added in.
  const order = new Map(sorted.map((o, i) => [o.marketId, i]));
  return out.sort((a, b) => (order.get(a.marketId) ?? 0) - (order.get(b.marketId) ?? 0));
}

/**
 * How close to the liquidation price a strike may sit and still be sold as
 * full protection. A market whose strike is 0.5% inside the liquidation price
 * still pays the whole margin whenever the position is actually liquidated; the
 * hero names that gap instead of hiding it.
 */
export const NEAR_FULL_GAP_PCT = 1;
/** Payout at or above this share of the margin counts as full protection. */
export const FULL_COVERAGE_RATIO = 0.95;

/** True when this cover pays (nearly) the whole margin: the hero's default. */
export function coversMargin(o: CoverOption, targetPayout: number): boolean {
  const target = Math.max(1, targetPayout);
  return (
    !o.capped &&
    o.payout >= target * FULL_COVERAGE_RATIO &&
    (o.coversLiquidation || Math.abs(o.gapPct) <= NEAR_FULL_GAP_PCT)
  );
}

/**
 * Cheapest full-protection option: the default the hero points at.
 *
 * "Full" now includes a strike that sits within 1% of the liquidation price — a
 * 0.5% gap used to exclude the only 100%-payout cover on the screen and hand the
 * hero a depth-capped 8% cover instead. The hero says what the gap is.
 */
export function bestCover(options: CoverOption[], targetPayout = 0): CoverOption | null {
  const target = Math.max(1, targetPayout);
  // Everything that pays (nearly) the whole margin is a full cover.
  const pays = options.filter((o) => !o.capped && o.payout >= target * FULL_COVERAGE_RATIO);
  // Of those, the one closest to the liquidation price is the most protection:
  // a strike 3% inside it leaves 30% of a 10x margin in the uncovered band, and
  // it used to win simply because it was the cheapest per dollar.
  const pick = pays.sort(
    (a, b) =>
      Number(!a.coversLiquidation) - Number(!b.coversLiquidation) ||
      Math.abs(a.gapPct) - Math.abs(b.gapPct) ||
      a.efficiency - b.efficiency ||
      a.days - b.days,
  );
  if (pick[0]) return pick[0];
  // A partial cover is only ever the fallback (nothing pays the margin): show
  // the one that pays the most of it, and the cheapest of those.
  const partial = options.filter((o) => o.payout > 0);
  return partial.sort((a, b) => b.payout - a.payout || a.efficiency - b.efficiency)[0] ?? null;
}

/** PnL at expiry across a price range: unprotected vs protected. */
export function payoffSeries(
  p: Position,
  plan: Pick<CoverOption, "strike" | "payout" | "premium" | "side">,
  from: number,
  to: number,
  steps = 60,
) {
  const out: { price: number; naked: number; covered: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const price = from + ((to - from) * i) / steps;
    const naked = perpPnl(p, price);
    const wins = p.side === "long" ? price < plan.strike : price > plan.strike;
    const covered = naked + (wins ? plan.payout : 0) - plan.premium;
    out.push({ price, naked, covered });
  }
  return out;
}

export function fmtUsd(n: number, digits = 0): string {
  const abs = Math.abs(n);
  const s = abs.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${n < 0 ? "-" : ""}$${s}`;
}

export function fmtPct(n: number, digits = 0): string {
  return `${n >= 0 ? "" : "-"}${Math.abs(n * 100).toFixed(digits)}%`;
}

export function fmtPrice(n: number): string {
  return `$${n.toFixed(2)}`;
}

export function fmtCountdown(endTs: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.floor(endTs - now));
  if (s === 0) return "expired";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
