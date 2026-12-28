import { Box, Collapsible, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  GetRankedRoomNotFoundError,
  GetRankedSeatNotFoundError,
  clearPlayerToken,
  postGetRankedAction,
} from "./api";
import {
  GetRankedAvatar,
  GetRankedBanner,
  GetRankedCard,
  GetRankedError,
  GetRankedFlair,
  GetRankedShell,
} from "./GetRankedBits";
import { GetRankedLifetimeStatsGrid } from "./GetRankedLifetimeStatsPanel";
import {
  FLAG_HINT,
  MAX_ROUND_POINTS,
  MODE_LABELS,
  RULES_HELP,
  decidedByLabel,
  endedReasonLabel,
  formatGrade,
  orderCards,
  playerName,
  sameOrder,
  waitingSuggestion,
} from "./getrankedUi";
import { GetRankedAwardsList } from "./GetRankedAwards";
import { GetRankedProgressStatus } from "./GetRankedProgressStatus";
import {
  PODIUM_RISE_MS,
  STANDINGS_START_MS,
  consecutivePairStarts,
  isNailedIt,
  revealTones,
  runLengths,
  runSummary,
  useFlipMotion,
  useResultsMotion,
  useRevealMotion,
  useRevealVisit,
} from "./getrankedRevealAnimation";
import RankingList, { RankedReadout, type RankingFlag } from "./RankingList";
import type { GetRankedAction, GetRankedSessionState } from "./types";
import { useGetRankedAccessToken } from "./useGetRankedAccessToken";
import { useGetRankedElapsed } from "./useGetRankedElapsed";
import { useGetRankedSeatTokens } from "./useGetRankedSeatTokens";
import { useGetRankedSessionSync } from "./useGetRankedSessionSync";

const SHARED_RANKING_DEBOUNCE_MS = 150;
const PODIUM_MEDALS = ["🥇", "🥈", "🥉"];

type Draft = { key: string; ids: number[] };

function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}

function cardsKeyFor(session: GetRankedSessionState | null): string {
  if (!session) return "";
  return `${session.state.round}:${session.state.cards.map((c) => c.topic_id).join(",")}`;
}

const GUESS_SCORING_TEXT =
  "+1 for each card in the right spot, and each run of 2 or more cards in the Subject's order adds points equal to the length of that run.";

function NailedItBadge({ show, pending }: { show: boolean; pending: boolean }) {
  if (!show) return null;
  return (
    <span className={pending ? "getranked-pending" : "getranked-flair-wrap"}>
      <GetRankedFlair>Nailed It!</GetRankedFlair>
    </span>
  );
}

export default function GetRankedPlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming } = useGetRankedSeatTokens(roomCode);
  const accessToken = useGetRankedAccessToken();
  const [session, setSession] = useState<GetRankedSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  const [privateDraft, setPrivateDraft] = useState<Draft | null>(null);
  const [sharedDraft, setSharedDraft] = useState<Draft | null>(null);
  const skipRefetchAtVersionRef = useRef(0);
  const sharedSeqRef = useRef(0);
  const sharedTimerRef = useRef<number | null>(null);
  const standingsRef = useRef<HTMLDivElement>(null);
  const elapsed = useGetRankedElapsed(
    session?.status === "ranking" ? session.state.round_started_at : null,
    session?.status === "ranking",
  );

  useRevealVisit(roomCode, session?.status, session?.state.round);
  const revealMotion = useRevealMotion(
    roomCode,
    session?.status === "reveal",
    session?.state.last_round?.round ?? session?.state.round,
  );
  const resultsMotion = useResultsMotion(
    roomCode,
    session?.status === "ended",
    session?.state.last_round?.round ?? session?.state.round,
  );
  const revealRound = session?.status === "reveal" ? session.state.last_round : null;
  const revealDeltas = new Map(
    (revealRound?.guesses ?? []).map((g) => [g.player_id, g.delta] as const),
  );
  const standingsOrderKey =
    session && revealRound && revealRound.mode !== "collaborative"
      ? [...session.players]
          .sort((a, b) => {
            const scoreA = revealMotion.usePreviousOrder ? a.score - (revealDeltas.get(a.id) ?? 0) : a.score;
            const scoreB = revealMotion.usePreviousOrder ? b.score - (revealDeltas.get(b.id) ?? 0) : b.score;
            return scoreB - scoreA;
          })
          .map((p) => p.id)
          .join(",")
      : "";
  useFlipMotion(standingsRef, `${revealRound?.round ?? ""}|${standingsOrderKey}`, revealMotion.animate);

  useEffect(
    () => () => {
      if (sharedTimerRef.current !== null) window.clearTimeout(sharedTimerRef.current);
    },
    [],
  );

  function applySession(next: GetRankedSessionState) {
    skipRefetchAtVersionRef.current = Math.max(skipRefetchAtVersionRef.current, next.state_version);
    setSession((prev) => (prev && prev.state_version > next.state_version ? prev : next));
  }

  useGetRankedSessionSync({
    roomCode,
    playerToken,
    accessToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status === "lobby") {
        navigate(`/getranked/lobby/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof GetRankedSeatNotFoundError || e instanceof GetRankedRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not sync.");
      }
    },
  });

  async function act(action: GetRankedAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postGetRankedAction(roomCode, action, { playerToken, hostToken, accessToken });
      applySession(next);
      return next;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  function queueSharedRanking(key: string, ids: number[]) {
    setSharedDraft({ key, ids });
    setError(null);
    const seq = ++sharedSeqRef.current;
    if (sharedTimerRef.current !== null) window.clearTimeout(sharedTimerRef.current);
    sharedTimerRef.current = window.setTimeout(() => {
      sharedTimerRef.current = null;
      void (async () => {
        try {
          const next = await postGetRankedAction(
            roomCode,
            { type: "update_shared_ranking", ranking: ids },
            { playerToken, hostToken, accessToken },
          );
          applySession(next);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Could not update the shared ranking.");
        } finally {
          if (seq === sharedSeqRef.current) setSharedDraft(null);
        }
      })();
    }, SHARED_RANKING_DEBOUNCE_MS);
  }

  if (reclaiming) {
    return (
      <GetRankedShell>
        <GetRankedCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  if (!playerToken || fatal) {
    return (
      <GetRankedShell>
        <GetRankedCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ??
                "No seat on this device. If you were already playing, sign in with the same account, or go back to Get Ranked! and tap Resume."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/getranked")}>
              Back
            </PondButton>
          </Stack>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  if (!session) {
    return (
      <GetRankedShell>
        <GetRankedCard>
          <Text color="fg.muted">Loading…</Text>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  const { status, state, players } = session;
  const you = state.you;
  const collab = state.mode === "collaborative";
  const isSubject = you?.role === "subject";
  const subjectName = playerName(players, state.subject_player_id);
  const cardsKey = cardsKeyFor(session);
  const dealIds = state.cards.map((c) => c.topic_id);
  const rankerName = playerName(players, state.ranker_player_id);
  let headerGrade = collab ? state.grade : null;
  if (collab && revealRound && revealMotion.animate && !revealMotion.counting) {
    const possibleBefore = (revealRound.possible_points ?? 0) - (revealRound.possible ?? MAX_ROUND_POINTS);
    const earnedBefore = (revealRound.group_points ?? 0) - (revealRound.group_delta ?? 0);
    headerGrade = possibleBefore > 0 ? (earnedBefore * 100) / possibleBefore : null;
  }
  const scoreLine = headerGrade != null ? ` · Grade ${formatGrade(headerGrade)}` : "";
  const timerLine = elapsed ? ` · ${elapsed}` : "";

  const header = (
    <GetRankedCard>
      <HStack justify="space-between" align="flex-start" gap="2">
        <Stack gap="1" flex="1" minW={0}>
          <Heading as="h1" size="lg" className="getranked-game-title">
            📊 Get Ranked!
          </Heading>
          <Text className="getranked-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            {status === "ended" ? "" : `Round ${state.round} / ${state.round_count} · `}
            {MODE_LABELS[state.mode]}
            {scoreLine}
            {timerLine}
          </Text>
          <Heading
            as="h2"
            size={status === "ranking" ? "2xl" : "md"}
            className={status === "ranking" ? "getranked-subject-name" : undefined}
            lineHeight="1.15"
          >
            {status === "ended"
              ? "Game over"
              : isSubject
                ? "You're the Subject"
                : `Subject: ${subjectName}`}
          </Heading>
        </Stack>
        <PondButton
          size="sm"
          variant="outline"
          className="getranked-button-outline"
          aria-label="How to play"
          onClick={() => setHelpOpen((o) => !o)}
        >
          ?
        </PondButton>
      </HStack>
      <Collapsible.Root open={helpOpen} onOpenChange={(d) => setHelpOpen(d.open)}>
        <Collapsible.Content>
          <Box mt="2" whiteSpace="pre-wrap" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            {RULES_HELP}
          </Box>
        </Collapsible.Content>
      </Collapsible.Root>
      {state.waiting_for_players ? (
        <Box mt="2">
          <GetRankedBanner tone="warning">
            Waiting for at least {state.min_active_players} connected players…
          </GetRankedBanner>
        </Box>
      ) : null}
      {you?.paused && status !== "ended" ? (
        <Box mt="2">
          <GetRankedBanner tone="warning">
            Your seat is paused. Stay on this page to reconnect, or ask the room creator to resume
            you.
          </GetRankedBanner>
        </Box>
      ) : null}
    </GetRankedCard>
  );

  let body: ReactNode = null;

  if (status === "ranking" && you) {
    const flag: RankingFlag | undefined = you.can_downvote
      ? {
          flagged: new Set(you.my_downvoted_topic_ids),
          disabled: busy || you.paused,
          onFlag: (topicId) => void act({ type: "downvote_card", topic_id: topicId }),
        }
      : undefined;
    const flagHint = flag ? (
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        {FLAG_HINT}
      </Text>
    ) : null;

    const progress = (
      <Stack gap="1">
        {players.map((p) => {
          const ps = state.players[String(p.id)];
          const subject = ps?.role === "subject";
          const ranker = collab && p.id === state.ranker_player_id;
          const done = subject || !collab ? !!ps?.submitted : false;
          const active = state.active_player_ids.includes(p.id);
          const label = done
            ? "Ranked ✓"
            : subject || !collab
              ? "Ranking…"
              : state.waiting_for_subject
                ? "Waiting…"
                : ranker
                  ? "Ranking…"
                  : "Discussing…";
          return (
            <HStack key={p.id} className="getranked-observation" gap="2" opacity={active ? 1 : 0.5}>
              <GetRankedAvatar player={p} size="1.5rem" />
              <Text flex="1" fontSize={APP_TEXT_SIZES.helper} truncate>
                {p.display_name}
                {p.id === you.player_id ? " (you)" : ""}
                {subject ? " · Subject" : ranker ? " · Ranker" : ""}
                {active ? "" : " · paused"}
              </Text>
              <GetRankedProgressStatus done={done} label={label} />
            </HStack>
          );
        })}
      </Stack>
    );

    const assumeRanker = you.can_assume_ranker ? (
      <Stack gap="2">
        <GetRankedBanner tone="warning">
          {rankerName} is away. Wait for them to return, or take over as the Ranker.
        </GetRankedBanner>
        <PondButton
          alignSelf="flex-start"
          disabled={busy}
          onClick={() => void act({ type: "assume_ranker" })}
        >
          Assume Ranker
        </PondButton>
      </Stack>
    ) : null;

    if (you.waiting_for_subject) {
      body = (
        <GetRankedCard>
          <Stack gap="2">
            {collab ? (
              <Box className="getranked-marquee">
                <Text className="getranked-marquee__text">
                  {subjectName} is ranking their topics.
                </Text>
                <Text fontSize={APP_TEXT_SIZES.body}>
                  Hang tight, you&apos;re about to guess their rankings! <b>{rankerName}</b> will be
                  the Ranker this round.
                </Text>
              </Box>
            ) : (
              <Box className="getranked-marquee">
                <Text className="getranked-marquee__prefix">
                  While you're waiting for {subjectName} to rank these, you could…
                </Text>
                <Text className="getranked-marquee__text">{waitingSuggestion(state.round)}</Text>
              </Box>
            )}
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              The cards appear once {subjectName} locks in a ranking.
            </Text>
            {assumeRanker}
          </Stack>
        </GetRankedCard>
      );
    } else if (collab && !isSubject) {
      const serverShared = you.shared_ranking ?? dealIds;
      const sharedIds =
        you.is_ranker && sharedDraft?.key === cardsKey ? sharedDraft.ids : serverShared;
      body = (
        <GetRankedCard>
          <Stack gap="2">
            {assumeRanker}
            <Text fontSize={APP_TEXT_SIZES.body}>
              {you.is_ranker ? (
                <>
                  <b>You&apos;re the Ranker!</b> Discuss with the team what order you think{" "}
                  <b>{subjectName}</b> ranked these five topics and confirm when consensus has been
                  reached.
                </>
              ) : (
                <>
                  <b>{rankerName}</b> is the Ranker. Discuss with the team how you think{" "}
                  <b>{subjectName}</b> ranked these five topics.
                </>
              )}
            </Text>
            <RankingList
              cards={orderCards(state.cards, sharedIds)}
              dealKey={cardsKey}
              disabled={!you.can_edit_shared_ranking || you.paused}
              onReorder={(ids) => queueSharedRanking(cardsKey, ids)}
              flag={flag}
            />
            {flagHint}
            {you.can_confirm ? (
              <PondButton
                alignSelf="flex-start"
                disabled={busy || !!sharedDraft || you.paused}
                onClick={() => void act({ type: "confirm_shared_ranking" })}
              >
                Confirm
              </PondButton>
            ) : you.is_ranker ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Ranking confirmed. Waiting for players to reconnect…
              </Text>
            ) : null}
          </Stack>
        </GetRankedCard>
      );
    } else {
      const baseIds = you.my_ranking ?? dealIds;
      const privateIds = privateDraft?.key === cardsKey ? privateDraft.ids : baseIds;
      const dirty = !you.my_ranking || !sameOrder(privateIds, you.my_ranking);
      const submitLabel = !you.has_submitted
        ? "Lock in ranking"
        : dirty
          ? "Update ranking"
          : "Ranking locked in ✓";
      body = (
        <GetRankedCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>
              {isSubject ? (
                <>
                  Rank these from <b>best (1)</b> to <b>worst ({state.cards.length})</b> by your own
                  taste. Guessers are trying to match you.
                </>
              ) : (
                <>
                  Guess how <b>{subjectName}</b> ranked these, best on top. {GUESS_SCORING_TEXT}
                </>
              )}
            </Text>
            <RankingList
              cards={orderCards(state.cards, privateIds)}
              dealKey={cardsKey}
              disabled={!you.can_submit_ranking || you.paused || (isSubject && you.has_submitted && state.mode !== "head_to_head")}
              onReorder={(ids) => setPrivateDraft({ key: cardsKey, ids })}
              flag={flag}
            />
            {flagHint}
            {you.can_submit_ranking ? (
              <PondButton
                alignSelf="flex-start"
                disabled={busy || !dirty || you.paused}
                onClick={() => void act({ type: "submit_ranking", ranking: privateIds })}
              >
                {submitLabel}
              </PondButton>
            ) : null}
            {you.has_submitted ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                {isSubject ? "Waiting for the guessers…" : "Waiting for everyone else…"}{" "}
                {isSubject && state.mode !== "head_to_head"
                  ? "Your ranking is locked in and cannot be changed."
                  : "You can still change your ranking until the round ends."}
              </Text>
            ) : null}
          </Stack>
        </GetRankedCard>
      );
    }

    body = (
      <Stack gap="1.5">
        {body}
        <GetRankedCard>
          <Collapsible.Root open={playersOpen} onOpenChange={(d) => setPlayersOpen(d.open)}>
            <Collapsible.Trigger asChild>
              <button type="button" className="getranked-players-toggle">
                <span className="getranked-players-toggle__chevron" aria-hidden>
                  ›
                </span>
                <Text as="span" flex="1" fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
                  Players
                </Text>
                <Text as="span" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  {players.length}
                </Text>
              </button>
            </Collapsible.Trigger>
            <Collapsible.Content>
              <Box pt="1.5">{progress}</Box>
            </Collapsible.Content>
          </Collapsible.Root>
        </GetRankedCard>
      </Stack>
    );
  }

  if (status === "reveal") {
    const last = state.last_round;
    const lastSubjectName = playerName(players, last?.subject_player_id);
    const nextName = playerName(players, state.next_actor_player_id);
    let reveal: ReactNode = null;

    if (last) {
      const subjectCards = orderCards(last.cards, last.subject_ranking);
      const byId = new Map(last.cards.map((c) => [c.topic_id, c.text]));

      const groupFinal = last.group_points ?? state.group_points ?? 0;
      const deltaClass = `getranked-delta${revealMotion.animate ? " getranked-delta--enter" : ""}`;
      const scoreSummaryClass = `getranked-score-summary${
        revealMotion.animate && !revealMotion.deltaVisible ? " getranked-score-summary--pending" : ""
      }`;
      const guessSectionClass = revealMotion.animate && !revealMotion.guessesVisible ? "getranked-pending" : "";

      if (last.mode === "collaborative") {
        const guess = last.shared_ranking ?? [];
        const groupNailed = last.nailed_it ?? isNailedIt(guess, last.subject_ranking);
        const possibleFinal = last.possible_points ?? state.possible_points ?? MAX_ROUND_POINTS;
        const possibleBefore = possibleFinal - (last.possible ?? MAX_ROUND_POINTS);
        const gradeFinal = last.grade ?? (groupFinal * 100) / possibleFinal;
        const gradeBefore =
          possibleBefore > 0 ? ((groupFinal - (last.group_delta ?? 0)) * 100) / possibleBefore : 0;
        const gradeShown = revealMotion.displayScore(gradeBefore * 10, gradeFinal * 10) / 10;
        reveal = (
          <Stack gap="3">
            <div className={scoreSummaryClass}>
            <GetRankedBanner tone={(last.group_delta ?? 0) >= MAX_ROUND_POINTS / 2 ? "success" : "info"}>
              {last.matches ?? 0} exact match{last.matches === 1 ? "" : "es"} ·{" "}
              {runSummary(last.run_lengths ?? runLengths(guess, last.subject_ranking))} ·{" "}
              {last.earned ?? last.matches ?? 0} of {MAX_ROUND_POINTS} points this round
            </GetRankedBanner>
            </div>
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {lastSubjectName}&apos;s ranking
            </Text>
            <RankedReadout
              cards={subjectCards}
              motion={revealMotion}
              role="subject"
              notes={last.subject_ranking.map((id, i) =>
                guess[i] !== id && guess[i] != null ? `Group guessed: ${byId.get(guess[i]) ?? "?"}` : null,
              )}
            />
            <div className={guessSectionClass}>
            <HStack gap="2" align="center" flexWrap="wrap">
              <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
                Group&apos;s ranking
              </Text>
              <NailedItBadge
                show={groupNailed}
                pending={revealMotion.animate && !revealMotion.deltaVisible}
              />
            </HStack>
            </div>
            <RankedReadout
              cards={orderCards(last.cards, guess)}
              tones={revealTones(guess, last.subject_ranking)}
              motion={revealMotion}
              pairStarts={consecutivePairStarts(guess, last.subject_ranking)}
            />
            <div className={scoreSummaryClass}>
            <HStack gap="2" fontSize={APP_TEXT_SIZES.body} align="baseline" flexWrap="wrap">
              <Text>Group grade</Text>
              <Text as="b" className="getranked-score getranked-grade">
                {formatGrade(gradeShown)}
              </Text>
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                {groupFinal} of {possibleFinal} points
              </Text>
            </HStack>
            </div>
          </Stack>
        );
      } else {
        const guesses = [...(last.guesses ?? [])].sort((a, b) => b.delta - a.delta);
        const mine = guesses.find((g) => g.player_id === you?.player_id);
        const deltaByPlayer = new Map(guesses.map((g) => [g.player_id, g.delta]));
        const standings = [...players].sort((a, b) => {
          const scoreA = revealMotion.usePreviousOrder ? a.score - (deltaByPlayer.get(a.id) ?? 0) : a.score;
          const scoreB = revealMotion.usePreviousOrder ? b.score - (deltaByPlayer.get(b.id) ?? 0) : b.score;
          return scoreB - scoreA;
        });
        reveal = (
          <Stack gap="3">
            <div className={scoreSummaryClass}>
            {mine ? (
              <GetRankedBanner tone={mine.delta > 0 ? "success" : mine.delta < 0 ? "warning" : "info"}>
                You matched {mine.matches} of {last.subject_ranking.length} slots, with{" "}
                {runSummary(mine.run_lengths ?? runLengths(mine.ranking, last.subject_ranking))} (
                {signed(mine.delta)} this round, {mine.earned ?? mine.matches} of 10 earned)
              </GetRankedBanner>
            ) : isSubject ? (
              <GetRankedBanner tone="info">
                Here is where each guess landed against your ranking.
              </GetRankedBanner>
            ) : null}
            </div>
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {lastSubjectName}&apos;s ranking
            </Text>
            <RankedReadout cards={subjectCards} motion={revealMotion} role="subject" />
            <Stack gap="3" className={guessSectionClass}>
              <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
                Guesses
              </Text>
              {guesses.length === 0 ? (
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  No guesses were submitted.
                </Text>
              ) : null}
              {guesses.map((g) => (
                <Stack key={g.player_id} gap="1">
                  <HStack gap="2">
                    <Text flex="1" fontSize={APP_TEXT_SIZES.body} fontWeight="semibold" truncate>
                      {playerName(players, g.player_id)}
                      {g.player_id === you?.player_id ? " (you)" : ""}
                    </Text>
                    <NailedItBadge
                      show={g.nailed_it ?? isNailedIt(g.ranking, last.subject_ranking)}
                      pending={revealMotion.animate && !revealMotion.deltaVisible}
                    />
                    <Text
                      className={`getranked-score${revealMotion.animate && !revealMotion.deltaVisible ? " getranked-pending" : ""}`}
                      fontSize={APP_TEXT_SIZES.helper}
                      color="fg.muted"
                    >
                      {g.earned ?? g.matches} of 10
                    </Text>
                    <Text
                      className={`getranked-score ${revealMotion.animate && !revealMotion.deltaVisible ? "getranked-pending" : deltaClass}`}
                      fontSize={APP_TEXT_SIZES.helper}
                      fontWeight="semibold"
                      minW="2.5rem"
                      textAlign="right"
                    >
                      {signed(g.delta)}
                    </Text>
                  </HStack>
                  <Text
                    className={revealMotion.animate && !revealMotion.deltaVisible ? "getranked-pending" : ""}
                    fontSize={APP_TEXT_SIZES.helper}
                    color="fg.muted"
                  >
                    {g.matches} exact · {runSummary(g.run_lengths ?? runLengths(g.ranking, last.subject_ranking))}
                  </Text>
                  <RankedReadout
                    cards={orderCards(last.cards, g.ranking)}
                    tones={revealTones(g.ranking, last.subject_ranking)}
                    motion={revealMotion}
                    pairStarts={consecutivePairStarts(g.ranking, last.subject_ranking)}
                  />
                </Stack>
              ))}
            </Stack>
            <Stack gap="1" ref={standingsRef}>
              <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
                Scores
              </Text>
              {standings.map((p) => {
                const delta = deltaByPlayer.get(p.id) ?? 0;
                const previous = p.score - delta;
                return (
                <HStack key={p.id} data-gr-flip={p.id} gap="2" className="getranked-standing">
                  <GetRankedAvatar player={p} size="1.5rem" />
                  <Text flex="1" fontSize={APP_TEXT_SIZES.helper} truncate>
                    {p.display_name}
                  </Text>
                  {revealMotion.deltaVisible && delta !== 0 ? (
                    <Text
                      className={`getranked-score ${delta > 0 ? "getranked-delta--positive" : "getranked-delta--negative"} ${deltaClass}`}
                      fontSize={APP_TEXT_SIZES.helper}
                    >
                      {signed(delta)}
                    </Text>
                  ) : null}
                  <Text className="getranked-score" fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" minW="2rem" textAlign="right">
                    {revealMotion.displayScore(previous, p.score)}
                  </Text>
                </HStack>
                );
              })}
            </Stack>
          </Stack>
        );
      }
    }

    body = (
        <GetRankedCard className="getranked-reveal">
        <Stack gap="3">
          {reveal}
          {you?.can_advance ? (
            <PondButton disabled={busy} onClick={() => void act({ type: "next_round" })}>
              {you.advance_label}
            </PondButton>
          ) : (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Waiting for {nextName} to continue…
            </Text>
          )}
          {!state.is_final_round && state.incoming_subject_player_id ? (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Next Subject:{" "}
              {state.incoming_subject_player_id === you?.player_id
                ? "you"
                : playerName(players, state.incoming_subject_player_id)}
            </Text>
          ) : null}
        </Stack>
      </GetRankedCard>
    );
  }

  if (status === "ended") {
    const final = state.final;
    const reasonNote = endedReasonLabel(state.ended_reason || session.ended_reason);
    let result: ReactNode = null;

    if (final && final.mode === "collaborative") {
      result = (
        <Stack
          gap="2"
          align="center"
          textAlign="center"
          className={resultsMotion.animate ? "getranked-reveal" : ""}
        >
          <Text className="getranked-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            Final grade
          </Text>
          <Heading className="getranked-final-grade">{formatGrade(final.grade)}</Heading>
          <Text className="getranked-score" fontSize={APP_TEXT_SIZES.body} color="fg.muted">
            {final.group_points ?? 0} of {final.possible_points ?? 0} points
          </Text>
        </Stack>
      );
    } else if (final) {
      const winner = final.standings.find((s) => s.is_winner);
      const tiebreak = winner ? decidedByLabel(winner.decided_by) : "";
      result = (
        <Stack gap="3">
          <Heading size="lg" textAlign="center">
            {winner ? `${winner.display_name} wins!` : "Dead heat!"}
          </Heading>
          {tiebreak ? (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" textAlign="center">
              {tiebreak}
            </Text>
          ) : null}
          <HStack gap="2" justify="center" align="flex-end">
            {[1, 0, 2].map((idx) => {
              const s = final.standings[idx];
              if (!s) return null;
              const heights = ["6rem", "4.5rem", "3.5rem"];
              return (
                <Stack
                  key={s.player_id}
                  gap="1"
                  align="center"
                  flex="1"
                  maxW="7rem"
                  minW={0}
                  className={resultsMotion.animate ? "getranked-podium-column" : ""}
                  style={
                    {
                      "--gr-delay": `${idx === 1 ? 0 : idx === 2 ? 220 : 440}ms`,
                      "--gr-duration": `${PODIUM_RISE_MS}ms`,
                    } as CSSProperties
                  }
                >
                  <GetRankedAvatar
                    player={{ ...s, avatar_url: players.find((p) => p.id === s.player_id)?.avatar_url }}
                    size="2.25rem"
                  />
                  <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" truncate maxW="full">
                    {s.display_name}
                  </Text>
                  <Stack
                    className={`getranked-podium${idx === 0 ? " getranked-podium--first" : ""}`}
                    w="full"
                    h={heights[idx]}
                    bg={idx === 0 ? "lilypad.subtle" : "bg.muted"}
                    borderWidth="1px"
                    borderColor={idx === 0 ? "lilypad.solid" : "border"}
                    borderTopRadius="lg"
                    align="center"
                    justify="center"
                    gap="0"
                  >
                    <Text fontSize="xl" aria-hidden>
                      {PODIUM_MEDALS[idx]}
                    </Text>
                    <Text className="getranked-score" fontWeight="bold">{s.score}</Text>
                  </Stack>
                </Stack>
              );
            })}
          </HStack>
          <Stack gap="1">
            {final.standings.map((s, index) => (
              <HStack
                key={s.player_id}
                gap="2"
                className={resultsMotion.animate ? "getranked-standing--enter" : ""}
                style={
                  {
                    "--gr-delay": `${STANDINGS_START_MS + index * 80}ms`,
                  } as CSSProperties
                }
              >
                <Text fontSize={APP_TEXT_SIZES.helper} minW="1.5rem" fontWeight="semibold">
                  {s.rank}.
                </Text>
                <Text flex="1" fontSize={APP_TEXT_SIZES.helper} truncate>
                  {s.display_name}
                  {s.player_id === you?.player_id ? " (you)" : ""}
                </Text>
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  off by {s.rank_distance}
                </Text>
                <Text className="getranked-score" fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" minW="2.5rem" textAlign="right">
                  {s.score}
                </Text>
              </HStack>
            ))}
          </Stack>
        </Stack>
      );
    }

    body = (
      <Stack gap="2">
        <GetRankedCard>
          <Stack gap="3">
            {result}
            {reasonNote ? <GetRankedBanner tone="warning">{reasonNote}</GetRankedBanner> : null}
            {final && !final.recorded ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                This game ended early, so it doesn&apos;t count toward lifetime stats.
              </Text>
            ) : null}
            <GetRankedAwardsList awards={final?.awards} />
            <PondButton alignSelf="flex-start" onClick={() => navigate("/getranked")}>
              Done
            </PondButton>
          </Stack>
        </GetRankedCard>
        {state.your_lifetime ? (
          <GetRankedCard>
            <Text fontWeight="semibold" mb="2">
              Your lifetime
            </Text>
            <GetRankedLifetimeStatsGrid stats={state.your_lifetime} />
          </GetRankedCard>
        ) : null}
      </Stack>
    );
  }

  return (
    <GetRankedShell>
      {header}
      {body}
      <GetRankedError message={error} />
    </GetRankedShell>
  );
}
