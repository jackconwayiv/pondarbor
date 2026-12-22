import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Reveal timeline in milliseconds from the moment this phone enters the reveal. */

/** Subject ranking settles in from top to bottom. */
export const SUBJECT_SLOT_STAGGER_MS = 90;
export const SUBJECT_SLOT_IN_MS = 280;
const SUBJECT_END_MS = 4 * SUBJECT_SLOT_STAGGER_MS + SUBJECT_SLOT_IN_MS;

/** Guesses follow together, with result colors and icons appearing slot by slot. */
export const GUESS_START_MS = SUBJECT_END_MS - 120;
export const GUESS_IN_MS = 260;
export const TONE_START_MS = GUESS_START_MS + 220;
export const TONE_STAGGER_MS = 130;
export const TONE_IN_MS = 220;
const TONES_END_MS = TONE_START_MS + 4 * TONE_STAGGER_MS + TONE_IN_MS;

/** Correct sequential runs that earned bonus points highlight. */
export const PAIR_START_MS = TONES_END_MS + 40;
export const PAIR_HIGHLIGHT_MS = 650;
const PAIR_END_MS = PAIR_START_MS + PAIR_HIGHLIGHT_MS;

/** Round score changes, counting totals, and the standings reorder. */
export const DELTA_START_MS = PAIR_END_MS + 40;
export const DELTA_IN_MS = 350;
export const COUNT_START_MS = DELTA_START_MS + DELTA_IN_MS;
export const COUNT_MS = 550;
const SETTLE_END_MS = COUNT_START_MS + COUNT_MS + 250;
export const REORDER_START_MS = SETTLE_END_MS;
export const REORDER_MS = 450;
export const REVEAL_TOTAL_MS = REORDER_START_MS + REORDER_MS;

/** Final results: podium columns rise, then the standings slide in. */
export const PODIUM_RISE_MS = 520;
export const STANDINGS_START_MS = 1050;
export const STANDINGS_TOTAL_MS = STANDINGS_START_MS + 4 * 80 + 380;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export type RevealMotion = {
  /** Milliseconds since the reveal animation started; Infinity when it should show the final state. */
  elapsed: number;
  animate: boolean;
  subjectVisible: (index: number) => boolean;
  guessesVisible: boolean;
  toneVisible: (index: number) => boolean;
  pairVisible: boolean;
  deltaVisible: boolean;
  counting: boolean;
  usePreviousOrder: boolean;
  reordering: boolean;
  displayScore: (previous: number, final: number) => number;
};

function motionAt(elapsed: number, animate: boolean): RevealMotion {
  const finished = !animate || elapsed >= REVEAL_TOTAL_MS;
  const t = finished ? Number.POSITIVE_INFINITY : elapsed;
  return {
    elapsed: t,
    animate: animate && !finished,
    subjectVisible: (index) => t >= index * SUBJECT_SLOT_STAGGER_MS,
    guessesVisible: t >= GUESS_START_MS,
    toneVisible: (index) => t >= TONE_START_MS + index * TONE_STAGGER_MS,
    pairVisible: t >= PAIR_START_MS && t < PAIR_END_MS,
    deltaVisible: t >= DELTA_START_MS,
    counting: t >= COUNT_START_MS,
    usePreviousOrder: t < REORDER_START_MS,
    reordering: t >= REORDER_START_MS && t < REVEAL_TOTAL_MS,
    displayScore: (previous, final) => {
      if (t < COUNT_START_MS) return previous;
      if (t >= COUNT_START_MS + COUNT_MS) return final;
      const progress = (t - COUNT_START_MS) / COUNT_MS;
      return Math.round(previous + (final - previous) * progress);
    },
  };
}

const rankingSeen = new Set<string>();
const revealSeen = new Set<string>();
const animationStarts = new Map<string, number>();

/**
 * Record which rounds this page load has watched while ranking.
 * A reveal animates only when the phone saw that round's ranking first,
 * so reloading during a reveal shows the finished result.
 */
export function useRevealVisit(
  roomCode: string,
  status: string | undefined,
  round: number | undefined,
) {
  useLayoutEffect(() => {
    if (!status || round == null) return;
    if (status === "ranking") rankingSeen.add(`${roomCode}:${round}`);
    if (status === "reveal") revealSeen.add(`${roomCode}:${round}`);
  }, [roomCode, status, round]);
}

function startTimeFor(key: string, eligible: boolean): number | null {
  const existing = animationStarts.get(key);
  if (existing != null) return existing;
  if (!eligible || prefersReducedMotion()) {
    animationStarts.set(key, Number.NEGATIVE_INFINITY);
    return null;
  }
  const now = performance.now();
  animationStarts.set(key, now);
  return now;
}

function useElapsed(start: number | null, total: number): number {
  const [, setFrame] = useState(0);

  useEffect(() => {
    if (start == null) return;
    let frame = 0;
    const tick = () => {
      setFrame((n) => n + 1);
      if (performance.now() - start < total) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [start, total]);

  // Read the clock during render so the first frame of a reveal starts at the beginning.
  return start == null ? Number.POSITIVE_INFINITY : Math.max(0, performance.now() - start);
}

/** Pulse a value when it changes to true after the first render. */
export function useChangePulse(active: boolean): boolean {
  const previousRef = useRef(active);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    const changed = active && !previousRef.current;
    previousRef.current = active;
    if (!changed || prefersReducedMotion()) return;
    setPulse(true);
    const timer = window.setTimeout(() => setPulse(false), 700);
    return () => window.clearTimeout(timer);
  }, [active]);
  return pulse;
}

export function useRevealMotion(
  roomCode: string,
  active: boolean,
  round: number | null | undefined,
): RevealMotion {
  const key = `${roomCode}:reveal:${round ?? 0}`;
  const startRef = useRef<{ key: string; start: number | null } | null>(null);
  if (active && round != null && startRef.current?.key !== key) {
    const eligible = rankingSeen.has(`${roomCode}:${round}`) && !animationStarts.has(key);
    startRef.current = { key, start: startTimeFor(key, eligible) };
  }
  const start = active && startRef.current?.key === key ? startRef.current.start : null;
  const elapsed = useElapsed(active ? start : null, REVEAL_TOTAL_MS);
  return motionAt(active ? elapsed : Number.POSITIVE_INFINITY, active && start != null);
}

export function useResultsMotion(roomCode: string, active: boolean, lastRound: number | null | undefined): {
  animate: boolean;
  elapsed: number;
} {
  const key = `${roomCode}:ended`;
  const startRef = useRef<{ key: string; start: number | null } | null>(null);
  if (active && startRef.current?.key !== key) {
    const eligible =
      lastRound != null && revealSeen.has(`${roomCode}:${lastRound}`) && !animationStarts.has(key);
    startRef.current = { key, start: startTimeFor(key, eligible) };
  }
  const start = active && startRef.current?.key === key ? startRef.current.start : null;
  const elapsed = useElapsed(active ? start : null, STANDINGS_TOTAL_MS);
  const animate = active && start != null && elapsed < STANDINGS_TOTAL_MS;
  return { animate, elapsed: animate ? elapsed : Number.POSITIVE_INFINITY };
}

/** Adjacent pairs in the guess that are also adjacent, in the same order, in the Subject's ranking. */
export function consecutivePairStarts(guess: number[], subject: number[]): boolean[] {
  const subjectNext = new Map<number, number>();
  for (let i = 0; i < subject.length - 1; i += 1) subjectNext.set(subject[i], subject[i + 1]);
  return guess.slice(0, -1).map((id, i) => subjectNext.get(id) === guess[i + 1]);
}

export type RevealTone = "match" | "run" | "miss";

/**
 * Reveal result for each guessed card: green for the exact position, yellow when the card is
 * in the wrong position but belongs to a correct sequential run, and red otherwise.
 */
export function revealTones(guess: number[], subject: number[]): RevealTone[] {
  const links = consecutivePairStarts(guess, subject);
  const inRun = guess.map((_, i) => !!links[i] || (i > 0 && !!links[i - 1]));
  return guess.map((id, i) => {
    if (subject[i] === id) return "match";
    return inRun[i] ? "run" : "miss";
  });
}

/** Lengths of maximal correct sequential runs of 2 or more cards. */
export function runLengths(guess: number[], subject: number[]): number[] {
  const links = consecutivePairStarts(guess, subject);
  const lengths: number[] = [];
  let start = 0;
  for (let i = 0; i < guess.length; i += 1) {
    if (links[i]) continue;
    const length = i - start + 1;
    if (length >= 2) lengths.push(length);
    start = i + 1;
  }
  return lengths;
}

export function runSummary(lengths: number[]): string {
  if (lengths.length === 0) return "no correct runs";
  const parts = lengths.map((n) => `run of ${n}`);
  return `${parts.join(", ")} (+${lengths.reduce((sum, n) => sum + n, 0)})`;
}

export function isNailedIt(guess: number[] | undefined, subject: number[]): boolean {
  return (
    !!guess &&
    subject.length > 0 &&
    guess.length === subject.length &&
    guess.every((id, i) => id === subject[i])
  );
}

const FLIP_MS = 320;

/**
 * Slide items to their new positions when their order changes outside a drag.
 * Items are marked with `data-gr-flip="<id>"` inside `rootRef`.
 */
export function useFlipMotion(
  rootRef: RefObject<HTMLElement | null>,
  orderKey: string,
  enabled: boolean,
  skip: () => boolean = () => false,
) {
  const previousRef = useRef<Map<string, number>>(new Map());
  const orderRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) {
      // The list is not on screen, so do not compare the next list with an earlier one.
      previousRef.current = new Map();
      orderRef.current = null;
      return;
    }
    const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-gr-flip]"));
    const current = new Map<string, number>();
    for (const node of nodes) {
      const id = node.dataset.grFlip ?? "";
      // offsetTop follows layout and ignores transforms from entrance or slide animations.
      current.set(id, node.offsetTop);
    }

    const orderChanged = orderRef.current !== null && orderRef.current !== orderKey;
    const previous = previousRef.current;
    if (enabled && orderChanged && !skip() && !prefersReducedMotion() && previous.size > 0) {
      for (const node of nodes) {
        const id = node.dataset.grFlip ?? "";
        const before = previous.get(id);
        const after = current.get(id);
        if (before == null || after == null) continue;
        const dy = before - after;
        if (Math.abs(dy) < 1) continue;
        node.getAnimations().forEach((animation) => {
          if (animation.id === "getranked-flip") animation.cancel();
        });
        const animation = node.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
          { duration: FLIP_MS, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
        );
        animation.id = "getranked-flip";
      }
    }

    previousRef.current = current;
    orderRef.current = orderKey;
  }, [rootRef, orderKey, enabled, skip]);
}
