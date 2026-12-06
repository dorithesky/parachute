/**
 * ?v=judge — six steps, auto-advancing, in screen order.
 *
 * The submission link is this URL, so a judge who has 120 seconds sees the
 * product without reading anything. Each step scrolls its section into view;
 * Escape, the ✕, or the last step's Done ends it.
 */
import { useEffect, useState } from "react";
import { TOUR_STEPS, type Panel } from "../lib/deeplink";

export function JudgeTour({
  quiet,
  onDone,
  onPanel,
}: {
  quiet: boolean;
  onDone: () => void;
  /** The tour crosses pages: a step may live on /why, /proof or /developers. */
  onPanel?: (panel: Panel | null) => void;
}) {
  const [i, setI] = useState(0);
  const step = TOUR_STEPS[Math.min(i, TOUR_STEPS.length - 1)];

  useEffect(() => {
    onPanel?.(step.panel ?? null);
    const t = setTimeout(() => {
      const el = document.querySelector(`[data-tour="${step.anchor}"]`);
      // The tour starts at the hero, never mid-page. The card is a bar at the
      // bottom: centring the target keeps every Buy button above it.
      if (!el || step.anchor === "hero") window.scrollTo({ top: 0, behavior: "smooth" });
      else el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 260);
    return () => clearTimeout(t);
  }, [step.anchor, step.panel, onPanel]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (i >= TOUR_STEPS.length - 1) onDone();
      else setI((v) => v + 1);
    }, 18_000);
    return () => clearTimeout(t);
  }, [i, onDone]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone();
      if (e.key === "ArrowRight") setI((v) => Math.min(TOUR_STEPS.length - 1, v + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  const last = i >= TOUR_STEPS.length - 1;
  return (
    <div className="tour" role="region" aria-label="Guided tour">
      <div className="tour-dots" aria-hidden>
        {TOUR_STEPS.map((s, k) => (
          <span key={s.anchor} className={k === i ? "on" : k < i ? "past" : ""} />
        ))}
      </div>
      <div className="tour-body">
        <b>{step.title}</b>
        {!quiet && <p>{step.caption}</p>}
      </div>
      <div className="tour-actions">
        <button className="mini ghost" onClick={onDone}>
          {last ? "Close" : "Exit"}
        </button>
        <button className="mini" onClick={() => (last ? onDone() : setI(i + 1))}>
          {last ? "Done" : "Next →"}
        </button>
      </div>
    </div>
  );
}

/** ?v=world|phoenix|solflare|predict — three sentences for that judge. */
export function VStrip({
  title,
  lines,
  onJump,
  onClose,
}: {
  title: string;
  lines: string[];
  onJump: () => void;
  onClose: () => void;
}) {
  return (
    <div className="vstrip">
      <div>
        <b>{title}</b>
        <ol>
          {lines.map((l) => (
            <li key={l.slice(0, 24)}>{l}</li>
          ))}
        </ol>
      </div>
      <div className="vstrip-actions">
        <button className="mini" onClick={onJump}>
          Show me
        </button>
        <button className="mini ghost" onClick={onClose}>
          ✕
        </button>
      </div>
    </div>
  );
}
