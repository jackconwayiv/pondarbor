import { Box, Collapsible, Heading, HStack, Image, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  BlinkTwiceRoomNotFoundError,
  BlinkTwiceSeatNotFoundError,
  clearPlayerToken,
  loadHostToken,
  loadPlayerToken,
  postBlinkTwiceAction,
} from "./api";
import {
  BlinkTwiceAvatar,
  BlinkTwiceBanner,
  BlinkTwiceCard,
  BlinkTwiceError,
  BlinkTwiceRoomCode,
  BlinkTwiceShell,
} from "./BlinkTwiceBits";
import BlinkTwiceComposePhase, { type TilePlacement } from "./BlinkTwiceComposePhase";
import { BlinkTwiceResultsPhase, useFinalStandingsReveal, useReducedMotion } from "./BlinkTwiceResults";
import {
  PLACE_LABELS,
  PLACE_MEDALS,
  ROUND_POINTS,
  applyLocalTileMove,
  formatPoints,
  isInGameStatus,
} from "./blinktwiceUi";
import { MagnetBoardView } from "./MagnetBoard";
import type {
  BlinkTwiceAction,
  BlinkTwiceBoardTile,
  BlinkTwiceGameState,
  BlinkTwicePlayer,
  BlinkTwiceSessionState,
  BlinkTwiceTileZone,
  BlinkTwiceYouState,
} from "./types";
import { useBlinkTwiceSessionSync } from "./useBlinkTwiceSessionSync";
import "./blinktwice.css";

function newerOrEqual(next: BlinkTwiceSessionState, cur: BlinkTwiceSessionState | null) {
  return !cur || next.state_version >= cur.state_version;
}

function seatStatusIcon(p: BlinkTwicePlayer, session: BlinkTwiceSessionState): ReactNode {
  if (p.host_paused) return "⏸️";
  if (!p.connected && isInGameStatus(session.status)) return "📵";
  const ps = session.state.players[String(p.id)];
  if (session.status === "compose") {
    return ps?.submitted ? (
      <span className="blinktwice-stamp" key={`${p.id}-submitted`}>
        ✅
      </span>
    ) : (
      "✍️"
    );
  }
  if (session.status === "reading") {
    if (session.state.reading_player_id === p.id) return "📣";
    return ps?.passed_reading ? "✔️" : "";
  }
  if (session.status === "ranking") return ps?.ranked ? "✅" : "🤔";
  return "";
}

function TypewriterText({ text, revealKey }: { text: string; revealKey: string }) {
  const reduced = useReducedMotion();
  const [count, setCount] = useState(reduced ? text.length : 0);

  useEffect(() => {
    if (reduced) {
      setCount(text.length);
      return;
    }
    setCount(0);
    const stepMs = Math.max(18, Math.min(45, 1400 / Math.max(1, text.length)));
    let shown = 0;
    const timer = window.setInterval(() => {
      shown += 1;
      setCount(shown);
      if (shown >= text.length) window.clearInterval(timer);
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [text, revealKey, reduced]);

  const done = count >= text.length;
  return (
    <span className="blinktwice-typewriter">
      <span className="blinktwice-typewriter__ghost" aria-hidden>
        {text}
      </span>
      <span className="blinktwice-typewriter__typed" aria-hidden>
        {text.slice(0, count)}
        {!done ? <span className="blinktwice-typewriter__cursor" /> : null}
      </span>
      <span className="blinktwice-sr-only">{text}</span>
    </span>
  );
}

function PromptCard({ game }: { game: BlinkTwiceGameState }) {
  const credit = game.proposed_by?.display_name ? game.proposed_by : null;
  return (
    <BlinkTwiceCard className="blinktwice-prompt" bg="#f7f0dc" borderColor="#6b5d48">
      <Text fontSize={APP_TEXT_SIZES.helper} color="#6a5c49" textTransform="uppercase" letterSpacing="0.1em">
        Round {game.round} of {game.round_count}
      </Text>
      <Text fontFamily='"Special Elite", "Courier New", Courier, monospace' fontSize={{ base: "lg", md: "xl" }} lineHeight="short">
        <TypewriterText
          text={game.prompt_text ?? "…"}
          revealKey={`${game.round}:${game.prompt_id ?? ""}`}
        />
      </Text>
      {credit ? (
        <HStack gap="1.5" pt="1">
          {credit.avatar_url ? (
            <Image src={credit.avatar_url} alt="" w="1.25rem" h="1.25rem" borderRadius="full" objectFit="cover" />
          ) : null}
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            Prompt submitted by {credit.display_name}
          </Text>
        </HStack>
      ) : null}
    </BlinkTwiceCard>
  );
}

function ScoreStrip({
  session,
  youId,
  exhibition,
}: {
  session: BlinkTwiceSessionState;
  youId: number;
  exhibition: boolean;
}) {
  return (
    <HStack gap="1" flexWrap="wrap">
      {session.players.map((p) => (
        <HStack
          key={p.id}
          gap="1"
          px="2"
          py="1"
          borderWidth="1px"
          borderColor={p.id === youId ? "#8c2f2a" : "#8a7652"}
          bg="#f7f0dc"
          borderRadius="2px"
          opacity={p.paused ? 0.6 : 1}
        >
          <BlinkTwiceAvatar player={p} size="1.25rem" />
          <Text fontSize="xs" fontWeight="medium" maxW="6rem" truncate>
            {p.display_name}
          </Text>
          {!exhibition && session.status !== "results" ? (
            <Text fontSize="xs" fontWeight="bold">
              {p.score}
            </Text>
          ) : null}
          <Text fontSize="xs" aria-hidden>
            {seatStatusIcon(p, session)}
          </Text>
        </HStack>
      ))}
    </HStack>
  );
}

function NoteCard({
  player,
  tiles,
  footer,
}: {
  player?: BlinkTwicePlayer;
  tiles: BlinkTwiceBoardTile[];
  footer?: string;
}) {
  return (
    <Stack gap="1">
      {player ? (
        <HStack gap="1">
          <BlinkTwiceAvatar player={player} size="1.25rem" />
          <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold">
            {player.display_name}
          </Text>
          {footer ? (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              · {footer}
            </Text>
          ) : null}
        </HStack>
      ) : null}
      <MagnetBoardView tiles={tiles} />
    </Stack>
  );
}

function LastRoundCard({
  game,
  byId,
}: {
  game: BlinkTwiceGameState;
  byId: Map<number, BlinkTwicePlayer>;
}) {
  const [open, setOpen] = useState(false);
  const last = game.last_round;
  if (!last) return null;
  const exhibitionRound = !!last.exhibition || !!game.is_exhibition;
  const scored = Object.entries(last.points)
    .map(([pid, pts]) => ({ player: byId.get(Number(pid)), pts }))
    .filter((r) => r.player && r.pts > 0)
    .sort((a, b) => b.pts - a.pts);
  return (
    <BlinkTwiceCard>
      <Collapsible.Root open={open} onOpenChange={(d) => setOpen(d.open)}>
        <HStack justify="space-between" gap="2">
          <Stack gap="0" minW={0}>
            <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
              Round {last.round} {exhibitionRound ? "notes" : "results"}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {exhibitionRound
                ? "No scoring this round."
                : scored.length > 0
                  ? scored.map((r) => `${r.player!.display_name} +${r.pts}`).join(" · ")
                  : "No points awarded."}
            </Text>
          </Stack>
          <Collapsible.Trigger asChild>
            <PondButton size="xs" variant="outline" colorPalette="sky">
              {open ? "Hide notes" : "Show notes"}
            </PondButton>
          </Collapsible.Trigger>
        </HStack>
        <Collapsible.Content>
          <Stack gap="3" pt="2">
            {last.prompt_text ? (
              <Text fontSize={APP_TEXT_SIZES.helper} fontStyle="italic">
                “{last.prompt_text}”
              </Text>
            ) : null}
            {Object.entries(last.boards).map(([pid, tiles]) => (
              <NoteCard
                key={pid}
                player={byId.get(Number(pid))}
                tiles={tiles}
                footer={exhibitionRound ? undefined : formatPoints(last.points[pid] ?? 0)}
              />
            ))}
          </Stack>
        </Collapsible.Content>
      </Collapsible.Root>
    </BlinkTwiceCard>
  );
}

function ReadingPhase({
  game,
  you,
  byId,
  busy,
  onPass,
  onContinue,
}: {
  game: BlinkTwiceGameState;
  you: BlinkTwiceYouState;
  byId: Map<number, BlinkTwicePlayer>;
  busy: boolean;
  onPass: () => void;
  onContinue: () => void;
}) {
  if (game.is_exhibition && game.exhibition_reveal) {
    const continued = game.exhibition_continued ?? [];
    const iContinued = continued.includes(you.player_id);
    const waiting = game.active_player_ids
      .filter((pid) => !continued.includes(pid))
      .map((pid) => byId.get(pid)?.display_name)
      .filter(Boolean);
    const notes = Object.entries(game.players)
      .filter(([, ps]) => ps.board)
      .map(([pid, ps]) => ({ player: byId.get(Number(pid)), tiles: ps.board! }));
    return (
      <Stack gap="2" key="exhibition-reveal" className="blinktwice-phase-enter">
        <BlinkTwiceCard>
          <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
            Both notes
          </Text>
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            Here are both submissions from this round.
          </Text>
        </BlinkTwiceCard>
        <SimpleGrid columns={{ base: 1, sm: 2 }} gap="2">
          {notes.map((r, i) => (
            <div
              key={r.player?.id ?? i}
              className={i % 2 === 0 ? "blinktwice-note-slide-left" : "blinktwice-note-slide-right"}
              style={{ animationDelay: `${i * 120}ms` }}
            >
              <NoteCard player={r.player} tiles={r.tiles} />
            </div>
          ))}
        </SimpleGrid>
        {iContinued ? (
          <Text fontSize={APP_TEXT_SIZES.body}>
            ✅ Ready. {waiting.length > 0 ? `Waiting for ${waiting.join(", ")}…` : "Continuing…"}
          </Text>
        ) : (
          <PondButton size="lg" loading={busy} disabled={you.paused} onClick={onContinue}>
            Continue
          </PondButton>
        )}
      </Stack>
    );
  }

  const readerId = game.reading_player_id;
  const reader = readerId != null ? byId.get(readerId) : undefined;
  const yourTurn = readerId === you.player_id;
  const alreadyRead = Object.entries(game.players)
    .filter(([pid, ps]) => ps.board && Number(pid) !== you.player_id)
    .map(([pid, ps]) => ({ player: byId.get(Number(pid)), tiles: ps.board! }));

  return (
    <Stack gap="2" key={`reader-${readerId ?? "none"}`} className="blinktwice-reader-enter">
      {yourTurn ? (
        <>
          <BlinkTwiceBanner>📣 Your turn! Read your note aloud to the room.</BlinkTwiceBanner>
          <MagnetBoardView tiles={you.board} />
          <PondButton size="lg" loading={busy} disabled={you.paused} onClick={onPass}>
            Done reading — pass
          </PondButton>
        </>
      ) : (
        <>
          <BlinkTwiceCard textAlign="center" py="4">
            <Text fontSize="2xl" aria-hidden>
              👂
            </Text>
            <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
              {reader ? `${reader.display_name} is reading…` : "Waiting for the next reader…"}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {game.is_exhibition
                ? you.passed_reading
                  ? "Listen up."
                  : "Listen up — then you'll share yours."
                : "Listen up — you'll rank the notes next."}
            </Text>
          </BlinkTwiceCard>
          {you.board.length > 0 ? (
            <Stack gap="1">
              <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold">
                {you.passed_reading ? "Your note (read)" : "Your note (coming up)"}
              </Text>
              <MagnetBoardView tiles={you.board} />
            </Stack>
          ) : null}
        </>
      )}
      {alreadyRead.length > 0 ? (
        <Stack gap="2" pt="2">
          <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" color="fg.muted">
            Already read
          </Text>
          <SimpleGrid columns={2} gap="2">
            {alreadyRead.map((r, i) => (
              <NoteCard key={r.player?.id ?? i} player={r.player} tiles={r.tiles} />
            ))}
          </SimpleGrid>
        </Stack>
      ) : null}
    </Stack>
  );
}

function RankingPhase({
  game,
  you,
  byId,
  busy,
  onSubmit,
}: {
  game: BlinkTwiceGameState;
  you: BlinkTwiceYouState;
  byId: Map<number, BlinkTwicePlayer>;
  busy: boolean;
  onSubmit: (places: number[]) => void;
}) {
  const [picks, setPicks] = useState<number[]>([]);
  const places = you.rank_places;
  const submitted = you.ranking != null;
  const shown = submitted ? you.ranking ?? [] : picks;

  useEffect(() => {
    setPicks([]);
  }, [game.round]);

  function toggle(pid: number) {
    if (submitted || you.paused) return;
    setPicks((cur) =>
      cur.includes(pid) ? cur.filter((x) => x !== pid) : cur.length < places ? [...cur, pid] : cur,
    );
  }

  const pending = game.active_player_ids
    .filter((pid) => !game.players[String(pid)]?.ranked)
    .map((pid) => byId.get(pid)?.display_name)
    .filter(Boolean);

  return (
    <Stack gap="2">
      <BlinkTwiceCard>
        {submitted ? (
          <Text fontSize={APP_TEXT_SIZES.body}>
            <span className="blinktwice-stamp" aria-hidden>
              ✅
            </span>{" "}
            Rankings in.{" "}
            {pending.length > 0 ? `Waiting for ${pending.join(", ")}…` : "Tallying scores…"}
          </Text>
        ) : places > 0 ? (
          <Text fontSize={APP_TEXT_SIZES.body}>
            Tap your favorite notes in order:{" "}
            {Array.from({ length: places }, (_, i) => `${PLACE_MEDALS[i]} ${ROUND_POINTS[i]} pts`).join(" · ")}
          </Text>
        ) : (
          <Text fontSize={APP_TEXT_SIZES.body}>No other notes to rank this round.</Text>
        )}
      </BlinkTwiceCard>

      <SimpleGrid columns={{ base: 1, sm: 2 }} gap="2">
        {you.rank_candidates.map((pid) => {
          const tiles = game.players[String(pid)]?.board ?? [];
          const placeIdx = shown.indexOf(pid);
          const classes = [
            "blinktwice-rank-card",
            placeIdx >= 0 ? "blinktwice-rank-card--picked" : "",
            submitted ? "blinktwice-rank-card--disabled" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <Box
              key={pid}
              as="button"
              className={classes}
              textAlign="left"
              onClick={() => toggle(pid)}
              aria-pressed={placeIdx >= 0}
              aria-label={`Note by ${byId.get(pid)?.display_name ?? "player"}${placeIdx >= 0 ? `, ${PLACE_LABELS[placeIdx]} place` : ""}`}
            >
              {placeIdx >= 0 ? (
                <span
                  key={`${pid}-${placeIdx}`}
                  className="blinktwice-rank-card__badge blinktwice-stamp"
                >
                  {PLACE_MEDALS[placeIdx]}
                </span>
              ) : null}
              <NoteCard player={byId.get(pid)} tiles={tiles} />
            </Box>
          );
        })}
      </SimpleGrid>

      {!submitted ? (
        <PondButton
          size="lg"
          loading={busy}
          disabled={picks.length !== places || you.paused}
          onClick={() => onSubmit(picks)}
        >
          {places > 0 ? `Submit rankings (${picks.length}/${places})` : "Continue"}
        </PondButton>
      ) : null}

      {you.board.length > 0 ? (
        <Stack gap="1" pt="2">
          <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" color="fg.muted">
            Your note
          </Text>
          <MagnetBoardView tiles={you.board} />
        </Stack>
      ) : null}
    </Stack>
  );
}

function EndedPhase({
  session,
  youId,
  onExit,
}: {
  session: BlinkTwiceSessionState;
  youId: number;
  onExit: () => void;
}) {
  const game = session.state;
  const exhibition = !!(session.is_exhibition || game.is_exhibition);
  const winner = game.final_scores.find((r) => r.player_id === game.winner_player_id);
  const lifetime = game.your_lifetime;
  const rows = game.final_scores;
  const reveal = useFinalStandingsReveal(game, session.state_version, exhibition ? 0 : rows.length);
  // Reveal from the bottom of the standings upward, so the winner lands last.
  const hiddenFromTop = exhibition ? 0 : Math.max(0, rows.length - reveal.visibleRows);
  const winnerRevealed = exhibition || reveal.complete;
  return (
    <Stack gap="2" className="blinktwice-phase-enter">
      <BlinkTwiceCard textAlign="center" py="3">
        <Heading size="lg">{exhibition ? "Exhibition over" : "Game over"}</Heading>
        <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted" minH="1.5em">
          {game.ended_reason === "no_more_prompts"
            ? "We ran out of prompts!"
            : exhibition
              ? "Nice practice round — you can propose new words and prompts now."
              : !winnerRevealed
                ? "\u00a0"
                : winner
                  ? `${winner.display_name} wins!`
                  : game.final_scores.length > 0
                    ? "It's a tie at the top!"
                    : ""}
        </Text>
        {!exhibition && winner && winnerRevealed && game.final_reveal_at ? (
          <span className="blinktwice-winner-stamp" aria-hidden>
            Winner
          </span>
        ) : null}
      </BlinkTwiceCard>
      <BlinkTwiceCard>
        <Stack gap="2">
          {rows.map((row, index) => (
            <HStack
              key={row.player_id}
              gap="2"
              px="2"
              py="1"
              borderRadius="2px"
              bg={row.player_id === youId ? "#e4d3a8" : undefined}
              className={[
                "blinktwice-final-row",
                index < hiddenFromTop ? "blinktwice-final-row--hidden" : "blinktwice-final-row--shown",
                reveal.stampWinner && winnerRevealed && row.player_id === game.winner_player_id && game.final_reveal_at
                  ? "blinktwice-final-row--winner"
                  : "",
                reveal.stampWinner && winnerRevealed && reveal.winnerSettled && row.player_id === game.winner_player_id && game.final_reveal_at
                  ? "blinktwice-final-row--winner-settled"
                  : "",
              ].join(" ")}
              aria-hidden={index < hiddenFromTop}
            >
              {!exhibition ? (
                <Text w="2rem" textAlign="center" fontSize="lg">
                  {PLACE_MEDALS[row.rank - 1] ?? `#${row.rank}`}
                </Text>
              ) : null}
              <BlinkTwiceAvatar player={row} />
              <Stack gap="0" flex="1" minW={0}>
                <Text fontWeight="semibold" truncate>
                  {row.display_name}
                </Text>
                {row.lifetime_line ? (
                  <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" truncate>
                    {row.lifetime_line}
                  </Text>
                ) : null}
              </Stack>
              {!exhibition ? <Text fontWeight="bold">{formatPoints(row.score)}</Text> : null}
            </HStack>
          ))}
        </Stack>
      </BlinkTwiceCard>
      {lifetime?.is_personal_best_this_session ? (
        <BlinkTwiceBanner>🎉 New personal best!</BlinkTwiceBanner>
      ) : null}
      <PondButton onClick={onExit}>Back to Blink Twice</PondButton>
    </Stack>
  );
}

function HostSeatControls({
  session,
  busy,
  onTogglePause,
}: {
  session: BlinkTwiceSessionState;
  busy: boolean;
  onTogglePause: (playerId: number, paused: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const youId = session.state.you?.player_id;
  return (
    <BlinkTwiceCard>
      <Collapsible.Root open={open} onOpenChange={(d) => setOpen(d.open)}>
        <HStack justify="space-between">
          <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold">
            👑 Room creator controls
          </Text>
          <Collapsible.Trigger asChild>
            <PondButton size="xs" variant="outline" colorPalette="sky">
              {open ? "Hide" : "Manage seats"}
            </PondButton>
          </Collapsible.Trigger>
        </HStack>
        <Collapsible.Content>
          <Stack gap="1" pt="2">
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Pause a player who walked away so the table doesn&apos;t wait on them.
            </Text>
            {session.players
              .filter((p) => p.id !== youId)
              .map((p) => (
                <HStack key={p.id} gap="2" justify="space-between">
                  <HStack gap="1" minW={0}>
                    <BlinkTwiceAvatar player={p} size="1.25rem" />
                    <Text fontSize={APP_TEXT_SIZES.helper} truncate>
                      {p.display_name}
                    </Text>
                    <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                      {p.host_paused ? "paused" : p.connected ? "online" : "disconnected"}
                    </Text>
                  </HStack>
                  <PondButton
                    size="xs"
                    variant="outline"
                    colorPalette={p.host_paused ? "lilypad" : "nautical"}
                    disabled={busy}
                    onClick={() => onTogglePause(p.id, !p.host_paused)}
                  >
                    {p.host_paused ? "Resume" : "Pause"}
                  </PondButton>
                </HStack>
              ))}
          </Stack>
        </Collapsible.Content>
      </Collapsible.Root>
    </BlinkTwiceCard>
  );
}

export default function BlinkTwicePlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const playerToken = useMemo(() => loadPlayerToken(roomCode), [roomCode]);
  const hostToken = useMemo(() => loadHostToken(roomCode), [roomCode]);
  const [session, setSession] = useState<BlinkTwiceSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [socketOpen, setSocketOpen] = useState(false);
  const [everConnected, setEverConnected] = useState(false);
  const [showReconnect, setShowReconnect] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);
  const moveSeqRef = useRef(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const applyState = useCallback((next: BlinkTwiceSessionState) => {
    setSession((cur) => (newerOrEqual(next, cur) ? next : cur));
  }, []);

  const { refetch } = useBlinkTwiceSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onConnectionChange: (open) => {
      setSocketOpen(open);
      if (open) setEverConnected(true);
    },
    onState: (next) => {
      applyState(next);
      if (next.status === "lobby") navigate(`/blinktwice/lobby/${roomCode}`, { replace: true });
    },
    onError: (e) => {
      if (e instanceof BlinkTwiceSeatNotFoundError || e instanceof BlinkTwiceRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the game.");
      }
    },
  });

  const resultsDeadline = session?.status === "results" ? session.state.results_advance_not_before : null;
  const resultsServerNow = session?.state.server_now;
  useEffect(() => {
    if (session?.status !== "results") return;
    let cancelled = false;
    let timer = 0;
    const deadline = resultsDeadline ? new Date(resultsDeadline).getTime() : Date.now();
    const offset = resultsServerNow ? new Date(resultsServerNow).getTime() - Date.now() : 0;
    const schedule = (delay: number) => {
      timer = window.setTimeout(async () => {
        await refetch();
        if (cancelled) return;
        // The server may still be inside the pause if this request arrived early.
        if (sessionRef.current?.status === "results") schedule(700);
      }, Math.max(0, delay));
    };
    if (Number.isFinite(deadline)) {
      schedule(deadline - (Date.now() + offset) + 150);
    } else {
      schedule(5000);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [session?.status, session?.state_version, resultsDeadline, resultsServerNow, refetch]);

  useEffect(() => {
    if (socketOpen || !everConnected) {
      setShowReconnect(false);
      return;
    }
    const timer = window.setTimeout(() => setShowReconnect(true), 2500);
    return () => window.clearTimeout(timer);
  }, [socketOpen, everConnected]);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 7000);
    return () => window.clearTimeout(t);
  }, [error]);

  async function act(action: BlinkTwiceAction, opts: { host?: boolean } = {}) {
    setBusy(true);
    setError(null);
    try {
      const next = await postBlinkTwiceAction(roomCode, action, {
        playerToken,
        hostToken: opts.host ? hostToken : null,
      });
      skipRefetchAtVersionRef.current = Math.max(skipRefetchAtVersionRef.current, next.state_version);
      applyState(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function moveTile(tileId: number, destination: BlinkTwiceTileZone, placement?: TilePlacement) {
    const seq = ++moveSeqRef.current;
    const previous = sessionRef.current;
    setSession((cur) => {
      if (!cur?.state.you) return cur;
      return {
        ...cur,
        state: { ...cur.state, you: applyLocalTileMove(cur.state.you, tileId, destination, placement) },
      };
    });
    try {
      const next = await postBlinkTwiceAction(
        roomCode,
        { type: "move_tile", tile_id: tileId, destination, ...placement },
        { playerToken },
      );
      skipRefetchAtVersionRef.current = Math.max(skipRefetchAtVersionRef.current, next.state_version);
      if (seq === moveSeqRef.current) applyState(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't move that word.");
      if (seq === moveSeqRef.current && previous) setSession(previous);
    }
  }

  if (!playerToken || fatal) {
    return (
      <BlinkTwiceShell>
        <BlinkTwiceCard>
          <Stack gap="2">
            <Heading size="md">👀 Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ??
                "This device doesn't have a seat in this game. If you were playing, resume from the Blink Twice page."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/blinktwice")}>
              Back to Blink Twice
            </PondButton>
          </Stack>
        </BlinkTwiceCard>
      </BlinkTwiceShell>
    );
  }

  if (!session || !session.state.you) {
    return (
      <BlinkTwiceShell>
        <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted" p="2">
          Loading game…
        </Text>
        <BlinkTwiceError message={error} />
      </BlinkTwiceShell>
    );
  }

  const game = session.state;
  const you = game.you!;
  const byId = new Map(session.players.map((p) => [p.id, p]));
  const me = byId.get(you.player_id);
  const inGame = isInGameStatus(session.status);
  const isCreator = !!hostToken && game.host_player_id === you.player_id;
  const exhibition = !!(session.is_exhibition || game.is_exhibition);

  return (
    <BlinkTwiceShell>
      <HStack justify="space-between" gap="2">
        <Heading as="h1" size="md">
          👀 Blink Twice{exhibition ? " · Exhibition" : ""}
        </Heading>
        <BlinkTwiceRoomCode code={roomCode} />
      </HStack>

      <ScoreStrip session={session} youId={you.player_id} exhibition={exhibition} />

      {inGame && showReconnect ? (
        <div
          className="blinktwice-reconnect-icon"
          role="status"
          aria-label="Reconnecting. Your seat is paused until you're back."
          title="Reconnecting…"
        >
          <span aria-hidden>📵</span>
        </div>
      ) : null}
      {inGame && socketOpen && me?.host_paused ? (
        <BlinkTwiceBanner tone="warning">
          The room creator paused your seat. Ask them to resume you to keep playing.
        </BlinkTwiceBanner>
      ) : null}
      {inGame && game.waiting_for_players ? (
        <BlinkTwiceBanner tone="warning">
          Waiting for players to reconnect… at least {session.min_players} need to be active.
        </BlinkTwiceBanner>
      ) : null}

      <BlinkTwiceError message={error} />

      <div key={`phase-${session.status}`} className="blinktwice-phase-enter">
      {session.status === "compose" ? (
        <>
          {game.last_round && game.last_round.round === game.round - 1 ? (
            <LastRoundCard game={game} byId={byId} />
          ) : null}
          <PromptCard game={game} />
          <BlinkTwiceComposePhase
            game={game}
            you={you}
            players={session.players}
            busy={busy}
            onMove={(id, dest, placement) => void moveTile(id, dest, placement)}
            onSubmit={() => void act({ type: "submit_note" })}
            onToggleSkip={() =>
              void act({ type: you.skip_voted ? "unvote_skip_prompt" : "vote_skip_prompt" })
            }
          />
        </>
      ) : null}

      {session.status === "reading" ? (
        <>
          <PromptCard game={game} />
          <ReadingPhase
            game={game}
            you={you}
            byId={byId}
            busy={busy}
            onPass={() => void act({ type: "pass_reading" })}
            onContinue={() => void act({ type: "continue_exhibition" })}
          />
        </>
      ) : null}

      {session.status === "ranking" ? (
        <>
          <PromptCard game={game} />
          <RankingPhase
            game={game}
            you={you}
            byId={byId}
            busy={busy}
            onSubmit={(places) => void act({ type: "submit_ranking", places })}
          />
        </>
      ) : null}

      {session.status === "results" ? (
        <BlinkTwiceResultsPhase session={session} youId={you.player_id} byId={byId} />
      ) : null}

      {session.status === "ended" ? (
        <Stack gap="2">
          <EndedPhase session={session} youId={you.player_id} onExit={() => navigate("/blinktwice")} />
          {game.last_round ? <LastRoundCard game={game} byId={byId} /> : null}
        </Stack>
      ) : null}
      </div>

      {inGame && isCreator ? (
        <HostSeatControls
          session={session}
          busy={busy}
          onTogglePause={(target, paused) =>
            void act({ type: "set_player_paused", target_player_id: target, paused }, { host: true })
          }
        />
      ) : null}
    </BlinkTwiceShell>
  );
}
