import { useEffect, useRef, useState } from 'react';

export function useAnimatedNumber(target: number, durationMs = 520, resetKey?: string): number {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);
  const prevKeyRef = useRef(resetKey);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    // Snap cleanly without interpolating across different units (e.g. Projects <-> M GSM)
    if (resetKey !== undefined && prevKeyRef.current !== resetKey) {
      prevKeyRef.current = resetKey;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const startVal = currentRef.current;
    if (Math.abs(target - startVal) < 0.0001) {
      setDisplay(target);
      currentRef.current = target;
      return;
    }

    const startTime = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      const next = startVal + (target - startVal) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (p < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [target, durationMs, resetKey]);

  return display;
}
