import { Box, Collapsible, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  GetRankedRoomNotFoundError,
  GetRankedSeatNotFoundError,
  clearPlayerToken,
  loadHostToken,
  loadPlayerToken,
  postGetRankedAction,
} from "./api";
import {
  GetRankedAvatar,
  GetRankedBanner,
  GetRankedCard,
  GetRankedError,
  GetRankedShell,
} from "./GetRankedBits";
import { GetRankedLifetimeStatsGrid } from "./GetRankedLifetimeStatsPanel";
import {
  MODE_LABELS,
  RULES_HELP,
  collabOutcomeLabel,
  decidedByLabel,
  endedReasonLabel,
  orderCards,
  playerName,
  sameOrder,
} from "./getrankedUi";
import RankingList, { RankedReadout } from "./RankingList";
import type {
  GetRankedAction,
  GetRankedCard as GetRankedCardType,
  GetRankedSessionState,
} from "./types";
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

function matchTones(guess: number[] | undefined, subject: number[]): ("match" | "miss")[] {
  return subject.map((id, i) => (guess?.[i] === id ? "match" : "miss"));
}

export default function GetRankedPlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const playerToken = useMemo(() => loadPlayerToken(roomCode), [roomCode]);
  const hostToken = useMemo(() => loadHostToken(roomCode), [roomCode]);
  const [session, setSession] = useState<GetRankedSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [privateDraft, setPrivateDraft] = useState<Draft | null>(null);
  const [sharedDraft, setSharedDraft] = useState<Draft | null>(null);
  const skipRefetchAtVersionRef = useRef(0);
  const sharedSeqRef = useRef(0);
  const sharedTimerRef = useRef<number | null>(null);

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
      const next = await postGetRankedAction(roomCode, action, { playerToken, hostToken });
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
            { playerToken, hostToken },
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

  async function skipCard(topicId: number, currentIds: number[]) {
    const before = new Set(session?.state.cards.map((c) => c.topic_id) ?? []);
    const next = await act({ type: "skip_card", topic_id: topicId });
    if (!next) return;
    const added = next.state.cards.find((c) => !before.has(c.topic_id));
    if (added) {
      setPrivateDraft({
        key: cardsKeyFor(next),
        ids: currentIds.map((id) => (id === topicId ? added.topic_id : id)),
      });
    }
  }

  if (!playerToken || fatal) {
    return (
      <GetRankedShell>
        <GetRankedCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ?? "No seat on this device. Rejoin from the Get Ranked! page."}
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
  const scoreLine =
    collab && state.group_points != null
      ? ` · Group ${state.group_points} – Game ${state.game_points ?? 0}`
      : "";

  const header = (
    <GetRankedCard>
      <HStack justify="space-between" align="flex-start" gap="2">
        <Stack gap="0" flex="1" minW={0}>
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            {status === "ended" ? "" : `Round ${state.round} / ${state.round_count} · `}
            {MODE_LABELS[state.mode]}
            {scoreLine}
          </Text>
          <Heading as="h1" size="md">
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
    const downvoted = new Set(you.my_downvoted_topic_ids);
    const downvoteAction = (card: GetRankedCardType) => {
      if (!you.can_downvote) return null;
      const done = downvoted.has(card.topic_id);
      return (
        <PondButton
          size="xs"
          variant="ghost"
          colorPalette="gray"
          aria-label={done ? `Downvoted ${card.text}` : `Downvote ${card.text}`}
          title={done ? "Downvoted" : "Downvote this topic"}
          disabled={busy || done || you.paused}
          opacity={done ? 0.5 : 1}
          onClick={() => void act({ type: "downvote_card", topic_id: card.topic_id })}
        >
          👎
        </PondButton>
      );
    };

    const progress = (
      <Stack gap="1">
        {players.map((p) => {
          const ps = state.players[String(p.id)];
          const subject = ps?.role === "subject";
          const done = subject || !collab ? ps?.submitted : ps?.confirmed;
          const active = state.active_player_ids.includes(p.id);
          return (
            <HStack key={p.id} gap="2" opacity={active ? 1 : 0.5}>
              <GetRankedAvatar player={p} size="1.5rem" />
              <Text flex="1" fontSize={APP_TEXT_SIZES.helper} truncate>
                {p.display_name}
                {p.id === you.player_id ? " (you)" : ""}
                {subject ? " · Subject" : ""}
                {active ? "" : " · paused"}
              </Text>
              <Text fontSize={APP_TEXT_SIZES.helper} color={done ? "lilypad.solid" : "fg.muted"}>
                {done
                  ? subject || !collab
                    ? "Ranked ✓"
                    : "Confirmed ✓"
                  : subject || !collab
                    ? "Ranking…"
                    : "Deciding…"}
              </Text>
            </HStack>
          );
        })}
      </Stack>
    );

    if (you.can_edit_shared_ranking || (collab && !isSubject)) {
      const serverShared = you.shared_ranking ?? dealIds;
      const sharedIds = sharedDraft?.key === cardsKey ? sharedDraft.ids : serverShared;
      const guesserCount = state.guesser_ids.length;
      const confirmedGuessers = state.confirmed_player_ids.filter((id) =>
        state.guesser_ids.includes(id),
      );
      body = (
        <GetRankedCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>
              Work together: drag to build the group&apos;s guess of how <b>{subjectName}</b>{" "}
              ranked these. Everyone sees changes live.
            </Text>
            <RankingList
              cards={orderCards(state.cards, sharedIds)}
              disabled={!you.can_edit_shared_ranking || you.paused}
              onReorder={(ids) => queueSharedRanking(cardsKey, ids)}
              renderActions={downvoteAction}
            />
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Confirmed ({confirmedGuessers.length}/{guesserCount}):{" "}
              {confirmedGuessers.map((id) => playerName(players, id)).join(", ") || "nobody yet"}.
              Any reorder clears everyone&apos;s confirmation.
            </Text>
            <HStack gap="2">
              {you.can_confirm ? (
                <PondButton
                  disabled={busy || !!sharedDraft || you.paused}
                  onClick={() => void act({ type: "confirm_shared_ranking" })}
                >
                  Confirm
                </PondButton>
              ) : null}
              {you.can_unconfirm ? (
                <PondButton
                  variant="outline"
                  disabled={busy || you.paused}
                  onClick={() => void act({ type: "unconfirm_shared_ranking" })}
                >
                  Unconfirm
                </PondButton>
              ) : null}
            </HStack>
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
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>
              {isSubject ? (
                <>
                  Rank these from <b>best (1)</b> to <b>worst ({state.cards.length})</b> by your own
                  taste. Guessers are trying to match you.
                </>
              ) : (
                <>
                  Guess how <b>{subjectName}</b> ranked these, best on top. +1 for each card in the
                  right spot, −1 for each miss.
                </>
              )}
            </Text>
            <RankingList
              cards={orderCards(state.cards, privateIds)}
              disabled={!you.can_submit_ranking || you.paused}
              onReorder={(ids) => setPrivateDraft({ key: cardsKey, ids })}
              renderActions={(card) =>
                isSubject ? (
                  you.can_skip_card ? (
                    <PondButton
                      size="xs"
                      variant="outline"
                      title="Swap this card for a new one (once per round)"
                      disabled={busy || you.paused}
                      onClick={() => void skipCard(card.topic_id, privateIds)}
                    >
                      Swap
                    </PondButton>
                  ) : null
                ) : (
                  downvoteAction(card)
                )
              }
            />
            {isSubject && state.skipped_topic ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Swapped out: {state.skipped_topic.text}
              </Text>
            ) : null}
            {isSubject && you.can_skip_card ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                You can swap one card this round. Swapping resets everyone&apos;s rankings.
              </Text>
            ) : null}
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
                {isSubject ? "Waiting for the guessers…" : "Waiting for everyone else…"} You can
                still change your ranking until the round ends.
              </Text>
            ) : null}
          </Stack>
        </GetRankedCard>
      );
    }

    body = (
      <Stack gap="2">
        {body}
        <GetRankedCard>{progress}</GetRankedCard>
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

      if (last.mode === "collaborative") {
        const guess = last.shared_ranking ?? [];
        const tones = matchTones(guess, last.subject_ranking);
        reveal = (
          <Stack gap="3">
            <GetRankedBanner tone={(last.matches ?? 0) > (last.misses ?? 0) ? "success" : "info"}>
              {last.matches ?? 0} match{last.matches === 1 ? "" : "es"} (+{last.group_delta ?? 0}{" "}
              group) · {last.misses ?? 0} miss{last.misses === 1 ? "" : "es"} (+
              {last.game_delta ?? 0} game)
            </GetRankedBanner>
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {lastSubjectName}&apos;s ranking
            </Text>
            <RankedReadout
              cards={subjectCards}
              tones={tones}
              notes={tones.map((t, i) =>
                t === "miss" && guess[i] != null ? `Group guessed: ${byId.get(guess[i]) ?? "?"}` : null,
              )}
            />
            <Text fontSize={APP_TEXT_SIZES.body}>
              Group <b>{last.group_points ?? state.group_points ?? 0}</b> – Game{" "}
              <b>{last.game_points ?? state.game_points ?? 0}</b>
            </Text>
          </Stack>
        );
      } else {
        const guesses = [...(last.guesses ?? [])].sort((a, b) => b.delta - a.delta);
        const mine = guesses.find((g) => g.player_id === you?.player_id);
        const tones = mine ? matchTones(mine.ranking, last.subject_ranking) : undefined;
        const standings = [...players].sort((a, b) => b.score - a.score);
        reveal = (
          <Stack gap="3">
            {mine ? (
              <GetRankedBanner tone={mine.delta > 0 ? "success" : mine.delta < 0 ? "warning" : "info"}>
                You matched {mine.matches} of {last.subject_ranking.length} ({signed(mine.delta)})
              </GetRankedBanner>
            ) : null}
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {lastSubjectName}&apos;s ranking
            </Text>
            <RankedReadout
              cards={subjectCards}
              tones={tones}
              notes={
                mine && tones
                  ? tones.map((t, i) =>
                      t === "miss" ? `You guessed: ${byId.get(mine.ranking[i]) ?? "?"}` : null,
                    )
                  : undefined
              }
            />
            <Stack gap="1">
              <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
                This round
              </Text>
              {guesses.length === 0 ? (
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  No guesses were submitted.
                </Text>
              ) : null}
              {guesses.map((g) => (
                <HStack key={g.player_id} gap="2">
                  <Text flex="1" fontSize={APP_TEXT_SIZES.helper} truncate>
                    {playerName(players, g.player_id)}
                    {g.player_id === you?.player_id ? " (you)" : ""}
                  </Text>
                  <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                    {g.matches}/{last.subject_ranking.length}
                  </Text>
                  <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" minW="2.5rem" textAlign="right">
                    {signed(g.delta)}
                  </Text>
                </HStack>
              ))}
            </Stack>
            <Stack gap="1">
              <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
                Scores
              </Text>
              {standings.map((p) => (
                <HStack key={p.id} gap="2">
                  <GetRankedAvatar player={p} size="1.5rem" />
                  <Text flex="1" fontSize={APP_TEXT_SIZES.helper} truncate>
                    {p.display_name}
                  </Text>
                  <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold">
                    {p.score}
                  </Text>
                </HStack>
              ))}
            </Stack>
          </Stack>
        );
      }
    }

    body = (
      <GetRankedCard>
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
        <Stack gap="2" align="center" textAlign="center">
          <Text fontSize="3xl" aria-hidden>
            {final.outcome === "win" ? "🎉" : final.outcome === "tie" ? "🤝" : "🤖"}
          </Text>
          <Heading size="lg">{collabOutcomeLabel(final.outcome)}</Heading>
          <Text fontSize="xl" fontWeight="bold">
            Group {final.group_points ?? 0} – Game {final.game_points ?? 0}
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
                <Stack key={s.player_id} gap="1" align="center" flex="1" maxW="7rem" minW={0}>
                  <GetRankedAvatar
                    player={{ ...s, avatar_url: players.find((p) => p.id === s.player_id)?.avatar_url }}
                    size="2.25rem"
                  />
                  <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" truncate maxW="full">
                    {s.display_name}
                  </Text>
                  <Stack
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
                    <Text fontWeight="bold">{s.score}</Text>
                  </Stack>
                </Stack>
              );
            })}
          </HStack>
          <Stack gap="1">
            {final.standings.map((s) => (
              <HStack key={s.player_id} gap="2">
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
                <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold" minW="2.5rem" textAlign="right">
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
