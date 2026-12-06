import { useEffect, useRef, useState } from "react";

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Tween a small set of numbers (premium, coverage, strike…). The UI moves from
 * the old value to the new one in ~200ms instead of snapping, which is what
 * makes a slider feel attached to the number it changes. Reduced motion wins:
 * the value lands immediately.
 */
export function useTween<T extends Record<string, number>>(target: T, ms = 200): T {
  const [out, setOut] = useState<T>(target);
  const outRef = useRef<T>(target);
  const raf = useRef<number | null>(null);
  const sig = JSON.stringify(target);

  useEffect(() => {
    const to = JSON.parse(sig) as T;
    const from = { ...outRef.current } as T;
    if (prefersReducedMotion() || ms <= 0) {
      outRef.current = to;
      setOut(to);
      return;
    }
    const t0 = performance.now();
    if (raf.current) cancelAnimationFrame(raf.current);
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const next = {} as T;
      for (const key of Object.keys(to) as (keyof T)[]) {
        const a = Number(from[key]);
        const b = Number(to[key]);
        next[key] = (Number.isFinite(a) ? a + (b - a) * e : b) as T[keyof T];
      }
      outRef.current = next;
      setOut(next);
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [sig, ms]);

  return out;
}

/** round to the nearest half, the step the leverage slider uses */
export const snapHalf = (v: number) => Math.round(v * 2) / 2;
