import { HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

import { APP_TEXT_SIZES } from "../theme/typography";
import { BlinkTwiceAvatar, BlinkTwiceCard } from "./BlinkTwiceBits";
import {
  buildResultsRows,
  getAnimatedScore,
  getResultsRevealPhase,
  prefersReducedMotion,
  serverClockOffsetMs,
  showRoundDelta,
  sortResultsRows,
  usePreRevealOrder,
  RESULTS_REORDER_MS,
} from "./blinktwiceScoreReveal";
import { PLACE_MEDALS, formatPoints } from "./blinktwiceUi";
import { MagnetBoardView } from "./MagnetBoard";
import type { BlinkTwiceGameState, BlinkTwicePlayer, BlinkTwiceSessionState } from "./types";

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => prefersReducedMotion());
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** Server-aligned clock that ticks while `active`. */
export function useServerClock(serverNow: string | null | undefined, active: boolean, stateVersion: number) {
  const offsetRef = useRef(0);
  const [now, setNow] = useState(() => Date.now());

  useLayoutEffect(() => {
    offsetRef.current = serverClockOffsetMs(serverNow, Date.now());
    setNow(Date.now() + offsetRef.current);
  }, [serverNow, stateVersion]);

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      setNow(Date.now() + offsetRef.current);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  return now;
}

function useRowFlip(orderKey: string, enabled: boolean, rowRefs: MutableRefObject<Map<number, HTMLDivElement>>) {
  const lastTops = useRef(new Map<number, number>());
  const previousOrder = useRef(orderKey);

  useLayoutEffect(() => {
    const refs = rowRefs.current;
    if (enabled && previousOrder.current !== orderKey) {
      for (const [id, el] of refs) {
        const prev = lastTops.current.get(id);
        if (prev == null) continue;
        const dy = prev - el.getBoundingClientRect().top;
        if (Math.abs(dy) < 0.5) continue;
        el.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
          { duration: RESULTS_REORDER_MS, easing: "ease-out" },
        );
      }
    }
    previousOrder.current = orderKey;
    const tops = new Map<number, number>();
    for (const [id, el] of refs) tops.set(id, el.getBoundingClientRect().top);
    lastTops.current = tops;
  }, [orderKey, enabled, rowRefs]);
}

type ResultsPhaseProps = {
  session: BlinkTwiceSessionState;
  youId: number;
  byId: Map<number, BlinkTwicePlayer>;
};

export function BlinkTwiceResultsPhase({ session, youId, byId }: ResultsPhaseProps) {
  const game = session.state;
  const last = game.last_round;
  const reduced = useReducedMotion();
  const now = useServerClock(game.server_now, !reduced, session.state_version);
  const phase = reduced ? "done" : getResultsRevealPhase(game.results_revealed_at, now);
  const rowRefs = useRef(new Map<number, HTMLDivElement>());

  const seatOrder = useMemo(
    () => new Map(session.players.map((p) => [p.id, p.seat_order])),
    [session.players],
  );
  const rows = useMemo(
    () => buildResultsRows(session.players, last?.points),
    [session.players, last?.points],
  );
  const preOrder = usePreRevealOrder(phase);
  const sorted = useMemo(
    () => sortResultsRows(rows, preOrder, seatOrder),
    [rows, preOrder, seatOrder],
  );
  const orderKey = sorted.map((r) => r.id).join(",");
  useRowFlip(orderKey, !reduced, rowRefs);

  const finalOrder = sortResultsRows(rows, false, seatOrder);
  const lastRound = game.round >= game.round_count;
  const podium = new Set(last?.podium_player_ids ?? []);

  return (
    <Stack gap="2" className="blinktwice-phase-enter">
      <BlinkTwiceCard>
        <Stack gap="2">
          <HStack justify="space-between" gap="2">
            <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
              Round {last?.round ?? game.round} results
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {lastRound ? "Final standings next" : `Round ${game.round + 1} next`}
            </Text>
          </HStack>
          {last?.prompt_text ? (
            <Text fontSize={APP_TEXT_SIZES.helper} fontStyle="italic">
              “{last.prompt_text}”
            </Text>
          ) : null}
          <Stack gap="1" className="blinktwice-results">
            {sorted.map((row) => {
              const player = byId.get(row.id);
              const score = getAnimatedScore(row.previous, row.final, phase, game.results_revealed_at, now);
              const place = finalOrder.findIndex((r) => r.id === row.id);
              const deltaVisible = showRoundDelta(phase) && row.delta > 0;
              // Once the entrance has finished, drop the animation so moving the row
              // during the reorder cannot restart it.
              const deltaSettled = phase !== "hold" && phase !== "deltaIn";
              return (
                <div
                  key={row.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(row.id, el);
                    else rowRefs.current.delete(row.id);
                  }}
                  className={[
                    "blinktwice-results__row",
                    row.id === youId ? "blinktwice-results__row--you" : "",
                    phase === "done" && podium.has(row.id) ? "blinktwice-results__row--podium" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <Text className="blinktwice-results__place" aria-hidden>
                    {phase === "done" || phase === "reorder" ? (PLACE_MEDALS[place] ?? `${place + 1}`) : ""}
                  </Text>
                  {player ? <BlinkTwiceAvatar player={player} size="1.5rem" /> : null}
                  <Text flex="1" minW={0} truncate fontWeight="semibold">
                    {row.displayName}
                  </Text>
                  <span
                    className={[
                      "blinktwice-results__delta",
                      deltaVisible ? "blinktwice-results__delta--in" : "",
                      deltaVisible && deltaSettled ? "blinktwice-results__delta--settled" : "",
                    ].join(" ")}
                    aria-label={row.delta > 0 ? `Round points +${row.delta}` : undefined}
                  >
                    {row.delta > 0 ? `+${row.delta}` : ""}
                  </span>
                  <Text className="blinktwice-results__score">{score}</Text>
                </div>
              );
            })}
          </Stack>
        </Stack>
      </BlinkTwiceCard>

      {last && Object.keys(last.boards).length > 0 ? (
        <BlinkTwiceCard>
          <Stack gap="3">
            <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
              Round {last.round} notes
            </Text>
            <SimpleGrid columns={{ base: 1, sm: 2 }} gap="3">
              {Object.entries(last.boards).map(([pid, tiles], index) => {
                const player = byId.get(Number(pid));
                const pts = last.points[pid] ?? 0;
                return (
                  <Stack
                    key={pid}
                    gap="1"
                    className="blinktwice-note-enter"
                    style={{ animationDelay: `${index * 90}ms` }}
                  >
                    <HStack gap="1">
                      {player ? <BlinkTwiceAvatar player={player} size="1.25rem" /> : null}
                      <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold">
                        {player?.display_name}
                      </Text>
                      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                        · {formatPoints(pts)}
                      </Text>
                    </HStack>
                    <MagnetBoardView tiles={tiles} />
                  </Stack>
                );
              })}
            </SimpleGrid>
          </Stack>
        </BlinkTwiceCard>
      ) : null}
    </Stack>
  );
}

const FINAL_ROW_STAGGER_MS = 280;
const FINAL_ANIMATION_WINDOW_MS = 6000;

/** Final standings reveal one row at a time, with the winner stamped in. */
export function useFinalStandingsReveal(
  game: BlinkTwiceGameState,
  stateVersion: number,
  rowCount: number,
): { visibleRows: number; stampWinner: boolean; winnerSettled: boolean; complete: boolean } {
  const reduced = useReducedMotion();
  const revealAt = game.final_reveal_at;
  const animate = !!revealAt && !reduced;
  const offsetRef = useRef(serverClockOffsetMs(game.server_now, Date.now()));
  const [elapsed, setElapsed] = useState(() =>
    revealAt ? Date.now() + offsetRef.current - new Date(revealAt).getTime() : 0,
  );

  useLayoutEffect(() => {
    offsetRef.current = serverClockOffsetMs(game.server_now, Date.now());
  }, [game.server_now, stateVersion]);

  useEffect(() => {
    if (!animate || !revealAt) return;
    const start = new Date(revealAt).getTime();
    let timer = 0;
    const update = () => {
      const next = Date.now() + offsetRef.current - start;
      setElapsed(next);
      if (next < FINAL_ANIMATION_WINDOW_MS) timer = window.setTimeout(update, 80);
    };
    update();
    return () => window.clearTimeout(timer);
  }, [animate, revealAt]);

  if (!animate) return { visibleRows: rowCount, stampWinner: !!revealAt, winnerSettled: true, complete: true };
  if (elapsed > FINAL_ANIMATION_WINDOW_MS) {
    return { visibleRows: rowCount, stampWinner: true, winnerSettled: true, complete: true };
  }
  const visibleRows = Math.max(0, Math.min(rowCount, Math.floor(Math.max(0, elapsed) / FINAL_ROW_STAGGER_MS) + 1));
  return { visibleRows, stampWinner: true, winnerSettled: false, complete: visibleRows >= rowCount };
}
