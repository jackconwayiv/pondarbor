import { Box, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { formatTeamScore } from "./onesenoughUi";

const COUNT_MS = 750;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** Team score that counts from `from` to `points`, in the style of the WhatIf scoreboard reveal. */
export default function OnesEnoughAnimatedScore({
  points,
  rounds,
  from,
  delayMs = 0,
  perfect = false,
}: {
  points: number;
  rounds: number;
  from: number;
  delayMs?: number;
  perfect?: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState(() => (reduced || from === points ? points : from));

  useEffect(() => {
    if (reduced || from === points) {
      setShown(points);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    setShown(from);
    const tick = (now: number) => {
      if (start == null) start = now + delayMs;
      const t = Math.min(1, Math.max(0, (now - start) / COUNT_MS));
      const eased = 1 - (1 - t) ** 3;
      setShown(Math.round(from + (points - from) * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [from, points, delayMs, reduced]);

  return (
    <Box className={`onesenough-score${perfect ? " onesenough-score--perfect" : ""}`}>
      {perfect ? <Box className="onesenough-score__sunburst" aria-hidden /> : null}
      <Text as="span" className="onesenough-score__value" aria-label={formatTeamScore(points, rounds)}>
        <span aria-hidden>{formatTeamScore(shown, rounds)}</span>
      </Text>
    </Box>
  );
}
