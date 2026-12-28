import { useAuth0 } from "@auth0/auth0-react";
import {
  Avatar,
  Box,
  Code,
  Flex,
  Grid,
  GridItem,
  Heading,
  HStack,
  Input,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";

import { validateWhatIfDisplayName } from "../forms/validation";
import PondButton from "../PondButton";
import {
  auth0LoginAuthorizationParams,
  auth0LoginWithReturnTo,
} from "../auth/auth0LoginParams";
import { useAppSession } from "../auth/AppSessionContext";
import { loadGuestDisplayName } from "../guest/guestIdentity";
import {
  clearPlayerToken,
  fetchWhatIfTvState,
  friendlyWhatIfActionMessage,
  joinWhatIfSession,
  postWhatIfAction,
  rejoinWhatIfSession,
  savePlayerToken,
} from "./api";
import { useWhatIfSeatTokens } from "./useWhatIfSeatTokens";
import { useWhatIfSessionSync } from "./useWhatIfSessionSync";
import { resolveWhatIfViewerFallbackAvatarUrl } from "./whatifPlayerAvatar";
import WhatIfEndgameStats from "./WhatIfEndgameStats";
import WhatIfShell from "./WhatIfShell";
import { whatifInputProps } from "./whatifFieldProps";
import type { WhatIfPlayer, WhatIfSessionState } from "./types";
import { isWhatIfLobbyStatus } from "./whatifSessionStatus";
import { voteOptionFontSize } from "./whatifHandVoteUi";
import {
  formatWhatIfTopVoteLine,
  scoreboardCompetitionRanks,
  scoreboardRowMedalGradient,
} from "./whatifScoreboardUi";
import { hasChallengeTarget } from "./whatifChallengeTarget";
import { WhatIfNpcFace, WhatIfPlayerFace } from "./whatifPlayerFace";
import { whatifPlayerSeatIndex } from "./whatifPlayerSeatColors";
import { subjectDieSeatHandLabel, subjectDieSeatMeta } from "./whatifSubjectBoardUi";
import { isVotingDeadlineElapsed, votingPauseControlsAvailable } from "./whatifVotingTimerRing";

const DISPLAY_NAME_RE = /^[A-Za-z0-9 ]*$/;

function sanitizeDisplayNameInput(raw: string): string {
  return raw.split("").filter((ch) => DISPLAY_NAME_RE.test(ch)).join("").slice(0, 12);
}

/** Seat label for UI; Challenge uses italic + exclamation on cards; sentence uses no `!` (period follows). */
function subjectDieSeatLabelContent(label: string, opts?: { sentence?: boolean }) {
  if (label === "Challenge") {
    const withBang = !opts?.sentence;
    return (
      <Text as="span" fontStyle="italic">
        Challenge{withBang ? "!" : ""}
      </Text>
    );
  }
  return label;
}

function normalizeWhatIfDisplayNameForCompare(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Header total score: "0 Points", "1 Point", "2 Points", … */
function formatHandTotalScoreLabel(score: number): string {
  if (score === 1) return "1 Point";
  return `${score} Points`;
}

type WhatIfHandVoteOptionTileProps = {
  idx: number;
  answer: string;
  isSelected: boolean;
  disabled: boolean;
  allowUnvote: boolean;
  onVote: (idx: number) => void;
  onUnvote: () => void;
};

function WhatIfHandVoteOptionTile({
  idx,
  answer,
  isSelected,
  disabled,
  allowUnvote,
  onVote,
  onUnvote,
}: WhatIfHandVoteOptionTileProps) {
  return (
    <PondButton
      type="button"
      bg="white"
      color="black"
      borderWidth="6px"
      borderColor={isSelected ? "teal.solid" : "transparent"}
      borderRadius="lg"
      h="100%"
      w="100%"
      py="1"
      px="1"
      whiteSpace="normal"
      textAlign="center"
      disabled={disabled}
      _hover={
        disabled
          ? undefined
          : {
              bg: "white",
              color: "black",
              borderColor: "teal.solid",
              borderWidth: "6px",
            }
      }
      onClick={() => {
        if (isSelected) {
          if (allowUnvote) onUnvote();
        } else {
          onVote(idx);
        }
      }}
    >
      <Stack gap="0.5" align="center" justify="center" maxW="100%">
        <Text fontSize="xs" opacity={0.25} lineHeight="1">
          {idx}
        </Text>
        <Text
          fontWeight="semibold"
          textAlign="center"
          lineHeight="1.15"
          fontSize={voteOptionFontSize(answer)}
          wordBreak="break-word"
        >
          {answer}
        </Text>
      </Stack>
    </PondButton>
  );
}

/** Human ordinal for place (1st, 2nd, 3rd, 4th, …). */
function ordinalPlace(n: number): string {
  const j = n % 10;
  const k = n % 100;
  if (k >= 11 && k <= 13) {
    return `${n}th`;
  }
  if (j === 1) {
    return `${n}st`;
  }
  if (j === 2) {
    return `${n}nd`;
  }
  if (j === 3) {
    return `${n}rd`;
  }
  return `${n}th`;
}

export default function WhatIfHandPage() {
  const { code = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const roomCode = code.toUpperCase();
  const { loginWithRedirect } = useAuth0();
  const {
    sessionUser,
    auth0User,
    isAuthenticated,
    getApiAccessToken,
    resyncSessionSilently,
  } = useAppSession();
  const joinPreviewAvatarUrl = resolveWhatIfViewerFallbackAvatarUrl(
    sessionUser,
    auth0User,
  );
  const [state, setState] = useState<WhatIfSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [name, setName] = useState("");
  const [enrolledPlayerNames, setEnrolledPlayerNames] = useState<string[]>([]);
  const [prefetchRoomStatus, setPrefetchRoomStatus] = useState<
    WhatIfSessionState["status"] | null | "loading"
  >("loading");
  const [confirmSkip, setConfirmSkip] = useState(false);
  const confirmSkipRef = useRef<HTMLButtonElement | null>(null);
  const { playerToken: storedPlayerToken, reclaiming: reclaimingSeat } = useWhatIfSeatTokens(roomCode);
  const [sessionPlayerSecret, setSessionPlayerSecret] = useState<string | null>(
    null,
  );
  const playerToken = sessionPlayerSecret ?? storedPlayerToken;
  const endedProfileRefreshRef = useRef(false);
  const skipRefetchAtVersionRef = useRef(0);

  useEffect(() => {
    endedProfileRefreshRef.current = false;
    setSessionPlayerSecret(null);
  }, [roomCode]);

  useEffect(() => {
    if (!isAuthenticated || state?.status !== "ended") return;
    if (endedProfileRefreshRef.current) return;
    endedProfileRefreshRef.current = true;
    void resyncSessionSilently();
  }, [isAuthenticated, resyncSessionSilently, state?.status]);

  useEffect(() => {
    if (!isAuthenticated) {
      setName(sanitizeDisplayNameInput(loadGuestDisplayName()));
      return;
    }
    const raw = sessionUser?.profile?.display_name ?? "";
    if (raw) setName(sanitizeDisplayNameInput(raw));
    else setName("");
  }, [isAuthenticated, sessionUser?.profile?.display_name]);

  useEffect(() => {
    if (playerToken || roomCode.length !== 4) {
      setEnrolledPlayerNames([]);
      setPrefetchRoomStatus(playerToken ? "loading" : null);
      return;
    }
    setPrefetchRoomStatus("loading");
    let cancelled = false;
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const sess = await fetchWhatIfTvState(roomCode);
          if (cancelled || !sess) return;
          setPrefetchRoomStatus(sess.status);
          setEnrolledPlayerNames([
            ...(sess.players ?? []).map((p) => p.display_name),
            ...(sess.npcs ?? []).map((n) => n.display_name),
          ]);
        } catch {
          if (!cancelled) {
            setEnrolledPlayerNames([]);
            setPrefetchRoomStatus(null);
          }
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [roomCode, playerToken]);

  useWhatIfSessionSync({
    roomCode,
    mode: "hand",
    playerToken,
    enabled: !!playerToken,
    sessionStatus: state?.status ?? null,
    onState: setState,
    onError: setError,
    skipRefetchAtVersionRef,
  });

  useEffect(() => {
    if (state?.status !== "post_results") return;
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [state?.status]);

  useEffect(() => {
    if (!confirmSkip) return;
    function onPointerDown(ev: PointerEvent) {
      if (confirmSkipRef.current?.contains(ev.target as Node)) return;
      setConfirmSkip(false);
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") setConfirmSkip(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [confirmSkip]);

  const nameTakenInRoom = useMemo(() => {
    if (playerToken) return false;
    const candidate = sanitizeDisplayNameInput(name.trim());
    if (!candidate) return false;
    const c = normalizeWhatIfDisplayNameForCompare(candidate);
    return enrolledPlayerNames.some((n) => normalizeWhatIfDisplayNameForCompare(n) === c);
  }, [name, enrolledPlayerNames, playerToken]);

  const joinBlockedBecauseStarted =
    prefetchRoomStatus !== "loading" &&
    prefetchRoomStatus != null &&
    !isWhatIfLobbyStatus(prefetchRoomStatus);

  const joinHandDisabled =
    busy ||
    !sanitizeDisplayNameInput(name.trim()) ||
    nameTakenInRoom ||
    joinBlockedBecauseStarted ||
    prefetchRoomStatus === "loading";

  const joinNamePlaceholder = isAuthenticated
    ? "Letters, numbers, spaces (max 12)"
    : "Enter a player name";

  async function handleJoin() {
    const displayName = sanitizeDisplayNameInput(name.trim());
    setBusy(true);
    setError(null);
    try {
      const token = isAuthenticated ? await getApiAccessToken() : null;
      const rejoined = await rejoinWhatIfSession(roomCode, token);
      if (rejoined) {
        savePlayerToken(roomCode, rejoined.player_secret);
        setSessionPlayerSecret(rejoined.player_secret);
        return;
      }
      const nameErr = validateWhatIfDisplayName(displayName);
      if (nameErr) {
        setError(nameErr);
        return;
      }
      if (nameTakenInRoom) {
        setError("That name is already taken in this room.");
        return;
      }
      const joined = await joinWhatIfSession(roomCode, displayName, token);
      savePlayerToken(roomCode, joined.player_secret);
      setSessionPlayerSecret(joined.player_secret);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to join");
    } finally {
      setBusy(false);
    }
  }

  async function action(payload: Parameters<typeof postWhatIfAction>[1]) {
    if (!playerToken) return;
    setBusy(true);
    setActionError(null);
    try {
      const next = await postWhatIfAction(roomCode, payload, { playerToken });
      skipRefetchAtVersionRef.current = next.state_version;
      setState(next);
    } catch (e) {
      setActionError(friendlyWhatIfActionMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleLeaveGame() {
    if (!playerToken) return;
    setBusy(true);
    setActionError(null);
    try {
      await postWhatIfAction(roomCode, { type: "leave_game" }, { playerToken });
      clearPlayerToken(roomCode);
      setSessionPlayerSecret(null);
      navigate("/whatif?tab=join");
    } catch (e) {
      setActionError(friendlyWhatIfActionMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (reclaimingSeat && !playerToken) {
    return (
      <WhatIfShell withPanel>
        <Text>Looking for your seat…</Text>
      </WhatIfShell>
    );
  }

  if (!playerToken) {
    if (joinBlockedBecauseStarted) {
      return (
        <WhatIfShell withPanel>
          <Stack gap="5">
            <Heading as="h1" size="lg">
              Game in progress
            </Heading>
            <Stack gap="1">
              <Text fontSize="sm" fontWeight="medium" color="gray.700">
                Room Code:
              </Text>
              <Code fontSize="2em" w="fit-content">
                {roomCode}
              </Code>
            </Stack>
            <Text color="gray.700">
              This game has already started. New players cannot join this room.
            </Text>
            <Text color="gray.700">
              If you were already playing on this device, return to your seat.
            </Text>
            <PondButton
              type="button"
              colorPalette="teal"
              size="md"
              alignSelf="flex-start"
              loading={busy}
              onClick={() => void handleJoin()}
            >
              Back to my seat
            </PondButton>
            <PondButton
              type="button"
              variant="outline"
              size="md"
              alignSelf="flex-start"
              onClick={() => navigate("/whatif")}
            >
              Back to WhatIf
            </PondButton>
          </Stack>
        </WhatIfShell>
      );
    }

    return (
      <WhatIfShell withPanel>
        <Stack gap="5">
          <Heading as="h1" size="lg">
            Join Whatif
          </Heading>
          <Stack gap="1">
            <Text fontSize="sm" fontWeight="medium" color="gray.700">
              Room Code:
            </Text>
            <Code fontSize="2em" w="fit-content">
              {roomCode}
            </Code>
          </Stack>
          <Text color="gray.700">
            Enter the name others will see on this phone. The TV shows the main board; this screen is for your votes
            and choices.
          </Text>

          {!isAuthenticated ? (
            <HStack gap="3" flexWrap="wrap" align="center">
              <Text fontSize="sm" color="gray.600">
                Playing as guest.
              </Text>
              <PondButton
                type="button"
                size="sm"
                variant="outline"
                colorPalette="lilypad"
                onClick={() =>
                  void loginWithRedirect(
                    auth0LoginWithReturnTo(`${location.pathname}${location.search}`, {
                      authorizationParams: auth0LoginAuthorizationParams(),
                    }),
                  )
                }
              >
                Log in
              </PondButton>
            </HStack>
          ) : null}

          <Stack gap="1" w="100%">
            <Text fontSize="sm" fontWeight="medium" color="gray.700">
              Player Name:
            </Text>
            <HStack align="center" gap="3" w="100%">
              <Avatar.Root size="md" flexShrink={0}>
                <Avatar.Image
                  src={isAuthenticated ? joinPreviewAvatarUrl || undefined : undefined}
                />
                <Avatar.Fallback
                  name={
                    isAuthenticated
                      ? sessionUser?.profile?.display_name || sessionUser?.user?.email || "User"
                      : "Guest"
                  }
                  bg={!isAuthenticated ? "gray.200" : undefined}
                  color={!isAuthenticated ? "gray.600" : undefined}
                />
              </Avatar.Root>
              <Input
                flex="1"
                minW={0}
                value={name}
                onChange={(e) => setName(sanitizeDisplayNameInput(e.target.value))}
                placeholder={joinNamePlaceholder}
                maxLength={12}
                {...whatifInputProps}
              />
            </HStack>
          </Stack>
          {nameTakenInRoom ? (
            <Text fontSize="sm" color="orange.solid">
              That name is already taken in this room.
            </Text>
          ) : null}
          <Text fontSize="xs" color="gray.600">
            Letters, numbers, and spaces only (max 12 characters).
          </Text>

          <PondButton
            type="button"
            colorPalette="teal"
            size="md"
            alignSelf="flex-start"
            onClick={() => void handleJoin()}
            loading={busy}
            disabled={joinHandDisabled}
          >
            Join this phone
          </PondButton>

          {error ? (
            <Text role="alert" color="nautical.solid">
              {error}
            </Text>
          ) : null}
        </Stack>
      </WhatIfShell>
    );
  }

  const me = state?.state?.you;
  const playerList = state?.players ?? [];
  const npcList = state?.npcs ?? [];
  const mySeatIndex = me != null ? whatifPlayerSeatIndex(me.id, playerList) : -1;
  const seatIndexFor = (playerId: number) => {
    const i = whatifPlayerSeatIndex(playerId, playerList);
    return i >= 0 ? i : undefined;
  };
  const isActive = !!me && me.id === state?.state?.active_player_id;
  const duel = state?.state?.duel;
  const subjectCandidateIds = state?.state?.subject_candidate_ids ?? [];
  const subjectOptions = state?.state?.subject_options ?? [];
  const subjectCandidates = subjectCandidateIds
    .map((id) => playerList.find((p) => p.id === id))
    .filter((p): p is WhatIfPlayer => p != null);
  const dieValue = state?.state?.subject_die_value ?? null;
  const seatA = state?.state?.subject_candidate_seat_a ?? null;
  const seatB = state?.state?.subject_candidate_seat_b ?? null;
  const dieDegenerate = !!state?.state?.subject_pick_degenerate;
  // Hand UI intentionally flips A/B orientation to match player expectations vs TV direction.
  const displaySeatA = seatB;
  const displaySeatB = seatA;
  const metaA =
    typeof displaySeatA === "number" ? subjectDieSeatMeta(playerList, npcList, displaySeatA) : null;
  const metaB =
    typeof displaySeatB === "number" ? subjectDieSeatMeta(playerList, npcList, displaySeatB) : null;
  const displayLabelA = metaA ? subjectDieSeatHandLabel(metaA) : "Option1";
  const displayLabelB = metaB ? subjectDieSeatHandLabel(metaB) : "Option2";
  const displayIsChallengeA = metaA?.kind === "challenge";
  const displayIsChallengeB = metaB?.kind === "challenge";
  const displayPlayerA = metaA?.kind === "player" ? metaA.player : null;
  const displayPlayerB = metaB?.kind === "player" ? metaB.player : null;
  const displayNpcA = metaA?.kind === "npc" ? metaA.npc : null;
  const displayNpcB = metaB?.kind === "npc" ? metaB.npc : null;

  const needPickOpponent = state?.status === "turn" && duel?.step === "pick_opponent";
  const needDuelSubjectPick = state?.status === "turn" && duel?.step === "pick_subject";
  const needDieSubjectPick =
    state?.status === "turn" &&
    !!state?.challenge_mode &&
    !hasChallengeTarget(state?.state) &&
    (!duel?.step || duel?.step === "pick_subject") &&
    typeof dieValue === "number" &&
    typeof seatA === "number" &&
    typeof seatB === "number";
  const needNormalSubjectPick =
    state?.status === "turn" &&
    !duel?.step &&
    !hasChallengeTarget(state?.state) &&
    subjectCandidates.length > 0;
  const needSubjectPhaseWaiting =
    state?.status === "turn" &&
    !hasChallengeTarget(state?.state) &&
    !needPickOpponent &&
    !needDuelSubjectPick &&
    (needDieSubjectPick || needNormalSubjectPick || subjectOptions.length > 0);

  const activeId = state?.state?.active_player_id;
  const activeName = playerList.find((p) => p.id === activeId)?.display_name ?? "Active player";
  const roundNumber = state?.state?.round_number;
  const roundPossessive = roundNumber != null ? `Round ${roundNumber}'s` : "this round's";
  const roundLabel = roundNumber != null ? `Round ${roundNumber}` : "this round";
  const answers = state?.state?.question?.answers ?? {};
  const votedIds = state?.state?.voted_player_ids ?? [];
  const eligibleVoterIds = new Set(playerList.filter((p) => !p.paused).map((p) => p.id));

  const duelVoting = duel?.step === "voting" && duel.challenged_player_id != null;
  const allPlayersVoted = (() => {
    if (playerList.length === 0) return false;
    if (duelVoting && activeId != null) {
      const ch = duel!.challenged_player_id!;
      for (const pid of [activeId, ch]) {
        const pl = playerList.find((p) => p.id === pid);
        if (pl && !pl.paused && !votedIds.includes(pid)) return false;
      }
      return true;
    }
    if (eligibleVoterIds.size === 0) return true;
    return [...eligibleVoterIds].every((id) => votedIds.includes(id));
  })();

  const votingPaused = !!state?.state?.voting_paused;

  const canReveal = state?.status === "voting" && isActive && allPlayersVoted;

  const imPaused = !!me?.paused;
  const myVote = state?.state?.your_vote ?? null;
  const myLastVote = state?.state?.your_last_vote ?? null;
  const votingDeadlineIso = state?.state?.voting_deadline_at ?? null;
  const votingTimeUp = isVotingDeadlineElapsed(votingDeadlineIso, nowMs, votingPaused);
  const displayedVote = myVote ?? (votingTimeUp ? myLastVote : null);
  const canUnvote = myVote != null && !votingTimeUp && !imPaused && !votingPaused;
  const waitUntil = state?.state?.next_turn_not_before ? new Date(state.state.next_turn_not_before).getTime() : 0;
  const canAdvance = nowMs >= waitUntil;
  const finalScores = state?.state?.final_scores ?? [];
  const myPlacement = me ? finalScores.find((row) => row.player_id === me.id) : undefined;
  const tiedPeersAtMyRank =
    myPlacement != null ? finalScores.filter((row) => row.rank === myPlacement.rank).length : 0;
  const showTiedPlacementMessage = tiedPeersAtMyRank > 1;
  const didWin = !!me && state?.state?.winner_player_id === me.id;
  const nextPlayerName = (() => {
    if (playerList.length === 0) return "Next player";
    const idx = playerList.findIndex((p) => p.id === activeId);
    const nextIdx = idx >= 0 ? (idx + 1) % playerList.length : 0;
    return playerList[nextIdx]?.display_name ?? "Next player";
  })();
  const myRoundPoints =
    me != null ? Number(state?.state?.round_scores?.[String(me.id)] ?? 0) : 0;
  const myRoundPointsDisplay = (() => {
    if (myRoundPoints > 0) {
      return myRoundPoints === 1 ? "+1 point" : `+${myRoundPoints} points`;
    }
    if (myRoundPoints < 0) {
      return myRoundPoints === -1 ? "-1 point" : `${myRoundPoints} points`;
    }
    return "0 points";
  })();
  const qid = state?.state?.question_id ?? null;
  const skipSuppressed = state?.state?.skip_ui_suppressed_for_question_id === qid;
  const pendingSkipId = state?.state?.pending_question_skip_by_player_id ?? null;
  const showSkipButton =
    state?.status === "voting" &&
    !duelVoting &&
    !imPaused &&
    me &&
    myVote == null &&
    !allPlayersVoted &&
    !skipSuppressed &&
    !pendingSkipId;

  const challengedPlayerId = duel?.challenged_player_id ?? null;
  const challengerName = playerList.find((p) => p.id === challengedPlayerId)?.display_name ?? "Player";
  const isChallengedPlayerWaitingOnSubject =
    needDuelSubjectPick && !isActive && me != null && challengedPlayerId != null && me.id === challengedPlayerId;
  const isDuelist =
    duelVoting && me && activeId != null && (me.id === activeId || me.id === duel?.challenged_player_id);
  const showVoteGrid =
    state?.status === "voting" && (!duelVoting || !!isDuelist) && Object.keys(answers).length > 0;
  const challengeHeaderInvolved =
    !!me &&
    (duel?.step === "pick_opponent" || duel?.step === "pick_subject" || duel?.step === "voting") &&
    (me.id === activeId || (challengedPlayerId != null && me.id === challengedPlayerId));
  const headerMutedColor = challengeHeaderInvolved ? "whiteAlpha.800" : "gray.700";

  /** Spectators see no duel round_scores row; hide the large “0 points” line after a challenge reveal. */
  const suppressSpectatorZeroRoundPoints =
    state?.status === "post_results" &&
    duel?.step === "voting" &&
    challengedPlayerId != null &&
    typeof activeId === "number" &&
    me != null &&
    myRoundPoints === 0 &&
    me.id !== activeId &&
    me.id !== challengedPlayerId;

  const inLobby = isWhatIfLobbyStatus(state?.status ?? "");
  const showLeaveGameButton = inLobby && !!me;
  const showPauseGameButton =
    state?.status === "voting" &&
    isActive &&
    !imPaused &&
    votingPauseControlsAvailable(state?.state?.voting_deadline_at, votingPaused) &&
    (!canReveal || votingPaused);
  const showRevealVotesButton =
    state?.status === "voting" && isActive && !imPaused && canReveal && !votingPaused;
  const pendingWinnerId = state?.state?.pending_winner_player_id;
  const showNextTurnButton =
    state?.status === "post_results" &&
    isActive &&
    canAdvance &&
    pendingWinnerId == null;
  const duelPostResults =
    state?.status === "post_results" &&
    duel?.step === "voting" &&
    duel?.challenged_player_id != null;
  const topVoteLine =
    (state?.status === "post_results" || state?.status === "ended") && !duelPostResults
      ? formatWhatIfTopVoteLine(state?.state?.vote_counts, answers)
      : null;

  const myScoreMedalBg = useMemo(() => {
    if (!me) return undefined;
    const ranks = scoreboardCompetitionRanks(
      playerList.map((p) => ({ id: p.id, score: p.score })),
    );
    return scoreboardRowMedalGradient(ranks[me.id]);
  }, [me, playerList]);

  const myPlacementBoxBg = scoreboardRowMedalGradient(myPlacement?.rank) ?? "white";

  const showHandAwardsCard =
    state?.status === "ended" &&
    ((me != null &&
      (state?.state?.endgame_awards ?? []).some(
        (a) => a.player_names.length > 0 && a.player_ids.includes(me.id),
      )) ||
      !!state?.state?.your_lifetime);

  const hasHandHeaderCenterAction =
    showPauseGameButton ||
    showLeaveGameButton ||
    showRevealVotesButton ||
    showNextTurnButton;

  const handHeaderCenterAction = showPauseGameButton ? (
    <PondButton
      type="button"
      {...(challengeHeaderInvolved && !votingPaused
        ? {
            variant: "outline" as const,
            borderColor: "white",
            color: "white",
            borderWidth: "2px",
            _hover: { bg: "whiteAlpha.200" },
          }
        : {
            colorPalette: votingPaused ? ("lilypad" as const) : ("orange" as const),
            variant: votingPaused ? ("solid" as const) : ("outline" as const),
          })}
      onClick={() => void action({ type: "toggle_voting_pause" })}
      loading={busy}
      disabled={busy}
    >
      {votingPaused ? "Resume game" : "Pause game"}
    </PondButton>
  ) : showLeaveGameButton ? (
    <PondButton
      type="button"
      variant="outline"
      colorPalette="gray"
      onClick={() => void handleLeaveGame()}
      loading={busy}
      disabled={busy}
    >
      Leave Game
    </PondButton>
  ) : showRevealVotesButton ? (
    <PondButton
      type="button"
      colorPalette="teal"
      onClick={() => void action({ type: "reveal" })}
      loading={busy}
      disabled={busy || votingPaused}
    >
      Reveal votes
    </PondButton>
  ) : showNextTurnButton ? (
    <PondButton
      type="button"
      colorPalette="teal"
      onClick={() => void action({ type: "next_turn" })}
      loading={busy}
      disabled={busy || imPaused}
    >
      {`${nextPlayerName}'s turn`}
    </PondButton>
  ) : null;

  return (
    <WhatIfShell withPanel={false}>
      <Stack
        gap="5"
        w="100%"
        align="stretch"
        pb={showVoteGrid ? "max(0.75rem, env(safe-area-inset-bottom, 0px))" : undefined}
      >
        {pendingSkipId && isActive && me && pendingSkipId !== me.id ? (
          <Box
            role="dialog"
            aria-modal="true"
            p="4"
            borderRadius="xl"
            borderWidth="2px"
            borderColor="orange.solid"
            bg="orange.50"
          >
            <Stack gap="3">
              <Text fontWeight="bold">
                {playerList.find((p) => p.id === pendingSkipId)?.display_name ?? "A player"} would like to skip this
                question. Do you agree?
              </Text>
              <HStack gap="3" flexWrap="wrap">
                <PondButton
                  type="button"
                  colorPalette="teal"
                  size="sm"
                  loading={busy}
                  onClick={() => void action({ type: "resolve_question_skip", approve: false })}
                >
                  Keep Question
                </PondButton>
                <PondButton
                  type="button"
                  colorPalette="orange"
                  size="sm"
                  loading={busy}
                  onClick={() => void action({ type: "resolve_question_skip", approve: true })}
                >
                  Confirm Veto
                </PondButton>
              </HStack>
            </Stack>
          </Box>
        ) : null}

        <Stack
          gap="3"
          p="4"
          borderWidth="1px"
          borderColor="border"
          borderRadius="xl"
          bg={challengeHeaderInvolved ? "nautical.solid" : "white"}
          color={challengeHeaderInvolved ? "white" : undefined}
          flexShrink={0}
        >
          <Flex align="center" w="100%" gap={{ base: 3, sm: 4 }} minH="2.75rem">
            <Box flexShrink={0} display="flex" alignItems="center">
              {me ? (
                <Box aria-label={me.display_name}>
                  <WhatIfPlayerFace
                    player={me}
                    viewerPlayerId={me.id}
                    seatIndex={mySeatIndex >= 0 ? mySeatIndex : undefined}
                    avatarSize="lg"
                  />
                </Box>
              ) : (
                <Heading as="h1" size="xl" lineHeight="1.2" truncate minW={0}>
                  WhatIf
                </Heading>
              )}
            </Box>

            {hasHandHeaderCenterAction ? (
              <Flex flex="1" justify="center" align="center" minW={0} px={{ base: 0, sm: 1 }}>
                {handHeaderCenterAction}
              </Flex>
            ) : (
              <Box flex="1" minW={0} aria-hidden />
            )}

            <HStack
              flexShrink={0}
              gap="2"
              align="center"
              justify="flex-end"
              ml={hasHandHeaderCenterAction ? undefined : "auto"}
            >
              {showSkipButton ? (
                <PondButton
                  ref={confirmSkip ? confirmSkipRef : undefined}
                  type="button"
                  colorPalette="orange"
                  disabled={busy || imPaused}
                  onClick={() => {
                    if (!confirmSkip) {
                      setConfirmSkip(true);
                      return;
                    }
                    void action({ type: "request_question_skip" });
                    setConfirmSkip(false);
                  }}
                >
                  {confirmSkip ? "Confirm Veto" : "Veto Question"}
                </PondButton>
              ) : me && !(state?.status === "voting" && showSkipButton) ? (
                myScoreMedalBg ? (
                  <Box px="2.5" py="1" borderRadius="md" bg={myScoreMedalBg} flexShrink={0} lineHeight="1">
                    <Text fontSize="1.5rem" fontWeight="semibold" lineHeight="1.1">
                      {formatHandTotalScoreLabel(me.score)}
                    </Text>
                  </Box>
                ) : (
                  <Text fontSize="1.5rem" fontWeight="semibold" lineHeight="1.1" flexShrink={0}>
                    {formatHandTotalScoreLabel(me.score)}
                  </Text>
                )
              ) : null}
            </HStack>
          </Flex>
          {actionError || error ? (
            <Text role="alert" color={challengeHeaderInvolved ? "orange.100" : "nautical.solid"} fontWeight="medium">
              {actionError ?? error}
            </Text>
          ) : null}
          {inLobby ? (
            <Text color={headerMutedColor} fontWeight="medium" fontSize="lg" lineHeight="1.35">
              You&apos;re in! Waiting for the host to start the game...
            </Text>
          ) : null}
          {imPaused ? (
            <Text p="3" borderRadius="md" bg="orange.100" color="gray.800" fontWeight="medium">
              You&apos;re paused by the host. Your vote isn&apos;t needed this round; ask them to tap Resume on the TV
              when you&apos;re back.
            </Text>
          ) : null}
          {state?.state?.question ? (
            <>
              <Text fontWeight="bold">{state.state.question.prompt}</Text>
              {(state?.status === "post_results" || state?.status === "ended") && topVoteLine ? (
                <Text
                  fontSize="lg"
                  fontWeight="semibold"
                  lineHeight="1.3"
                  color={challengeHeaderInvolved ? "white" : undefined}
                >
                  {topVoteLine}
                </Text>
              ) : null}
              {showVoteGrid ? (
                <Text color={headerMutedColor} fontWeight="medium">
                  Secretly vote for the best option:
                </Text>
              ) : null}
              {state.state.question.proposed_by?.display_name ? (
                <HStack gap="2" align="center">
                  {state.state.question.proposed_by.avatar_url ? (
                    <Avatar.Root size="sm">
                      <Avatar.Image src={state.state.question.proposed_by.avatar_url} />
                      <Avatar.Fallback name={state.state.question.proposed_by.display_name} />
                    </Avatar.Root>
                  ) : null}
                  <Text fontSize="sm" color={headerMutedColor}>
                    Question submitted by {state.state.question.proposed_by.display_name}
                  </Text>
                </HStack>
              ) : null}
            </>
          ) : null}
          {needPickOpponent && !isActive ? (
            <Text color={headerMutedColor}>Waiting for {activeName} to challenge someone…</Text>
          ) : null}
          {isChallengedPlayerWaitingOnSubject ? (
            <Text color={headerMutedColor}>
              {activeName} has challenged YOU! Waiting for {activeName} to choose the challenge subject.
            </Text>
          ) : needDuelSubjectPick && !isActive ? (
            <Text color={headerMutedColor}>Waiting for {activeName} to choose the challenge subject…</Text>
          ) : null}
          {duelVoting && !isDuelist ? (
            <Text color={headerMutedColor}>
              {activeName} and {challengerName} are in a challenge round!
            </Text>
          ) : null}
          {needSubjectPhaseWaiting && !needPickOpponent && !needDuelSubjectPick && !isActive ? (
            <Text color={headerMutedColor}>
              Waiting for {activeName} to choose {roundPossessive} subject…
            </Text>
          ) : null}
          {needSubjectPhaseWaiting &&
          isActive &&
          !needPickOpponent &&
          !needDuelSubjectPick &&
          !needDieSubjectPick &&
          (needNormalSubjectPick || subjectOptions.length > 0) ? (
            <Text fontWeight="medium">Pick who {roundLabel} is about:</Text>
          ) : null}
          {needPickOpponent && isActive ? <Text fontWeight="medium">Who do you challenge?</Text> : null}
          {(needDuelSubjectPick || needDieSubjectPick) && isActive ? (
            <Text fontWeight="medium">
              {needDieSubjectPick && dieDegenerate
                ? "Confirm this landing spot."
                : `Choose ${roundPossessive} subject…`}
            </Text>
          ) : null}
          {state?.status === "voting" && votingPaused ? (
            <Text
              p="3"
              borderRadius="md"
              bg="orange.100"
              color="gray.800"
              fontWeight="medium"
            >
              {isActive
                ? "Game paused. Voting is locked until you resume."
                : `Game paused by ${activeName}. Voting is locked until they resume.`}
            </Text>
          ) : null}
          {state?.status === "post_results" ? (
            <Stack gap="2">
              {topVoteLine ? (
                <Text
                  fontSize="lg"
                  fontWeight="semibold"
                  textAlign="center"
                  w="100%"
                  color={challengeHeaderInvolved ? "white" : undefined}
                  lineHeight="1.3"
                >
                  {topVoteLine}
                </Text>
              ) : null}
              {!suppressSpectatorZeroRoundPoints ? (
                <Text
                  fontSize="32px"
                  lineHeight={1.05}
                  fontWeight="semibold"
                  textAlign="center"
                  w="100%"
                  my={3}
                >
                  {myRoundPointsDisplay}
                </Text>
              ) : null}
              {pendingWinnerId != null ? (
                <Text fontSize="sm" color={headerMutedColor} textAlign="center" w="100%">
                  Declaring winner…
                </Text>
              ) : isActive ? (
                !canAdvance ? (
                  <Text fontSize="sm" color={headerMutedColor}>
                    Waiting for score reveal timer…
                  </Text>
                ) : null
              ) : (
                <Text fontSize="sm" color={headerMutedColor}>
                  Waiting for {activeName} to start {nextPlayerName}'s turn…
                </Text>
              )}
            </Stack>
          ) : null}
        </Stack>

        {needPickOpponent && isActive ? (
          <Stack gap="3" w="100%">
            {playerList
              .filter((p) => p.id !== activeId)
              .map((p) => (
                <PondButton
                  key={p.id}
                  type="button"
                  bg="nautical.solid"
                  color="white"
                  borderWidth="2px"
                  borderColor="transparent"
                  borderRadius="lg"
                  minH="56px"
                  h="auto"
                  py="3"
                  px="3"
                  w="100%"
                  justifyContent="flex-start"
                  disabled={busy || imPaused}
                  _hover={{
                    bg: "nautical.emphasized",
                    color: "white",
                    borderColor: "teal.solid",
                  }}
                  onClick={() => void action({ type: "pick_duel_opponent", target_player_id: p.id })}
                >
                  <HStack gap="3" w="100%" align="center" justify="flex-start">
                    <WhatIfPlayerFace
                      player={p}
                      viewerPlayerId={me?.id ?? null}
                      seatIndex={seatIndexFor(p.id)}
                      avatarSize="md"
                    />
                    <Text fontSize="lg" fontWeight="semibold" textAlign="left">
                      {p.display_name}
                    </Text>
                  </HStack>
                </PondButton>
              ))}
          </Stack>
        ) : null}

        {needDieSubjectPick && isActive ? (
          <Stack gap="3" w="100%" align="stretch">
            {dieDegenerate ? (
              <PondButton
                type="button"
                colorPalette="teal"
                size="lg"
                w="100%"
                minH="140px"
                disabled={busy || imPaused}
                loading={busy}
                onClick={() => void action({ type: "pick_subject_die_choice", choice: "a" })}
              >
                <Stack gap="1" align="center">
                  <Text fontSize="sm" fontWeight="bold" letterSpacing="0.15em">
                    CONFIRM
                  </Text>
                  <Text fontSize="xl" fontWeight="semibold">
                    {typeof seatA === "number"
                      ? subjectDieSeatLabelContent(
                          subjectDieSeatHandLabel(
                            subjectDieSeatMeta(playerList, npcList, seatA),
                          ),
                        )
                      : ""}
                  </Text>
                </Stack>
              </PondButton>
            ) : (
              <SimpleGrid columns={2} gap="3" w="100%">
                <PondButton
                  type="button"
                  bg={displayIsChallengeA ? "nautical.solid" : "white"}
                  color={displayIsChallengeA ? "white" : "black"}
                  borderWidth="16px"
                  borderColor="transparent"
                  borderRadius="xl"
                  minH="160px"
                  w="100%"
                  whiteSpace="normal"
                  textAlign="center"
                  disabled={busy || imPaused}
                  loading={busy}
                  _hover={{
                    bg: displayIsChallengeA ? "nautical.emphasized" : "white",
                    color: displayIsChallengeA ? "white" : "black",
                    borderColor: "teal.solid",
                    borderWidth: "16px",
                  }}
                  onClick={() => void action({ type: "pick_subject_die_choice", choice: "b" })}
                >
                  <Stack gap="2" align="center" justify="center">
                    {displayPlayerA ? (
                      <WhatIfPlayerFace
                        player={displayPlayerA}
                        viewerPlayerId={me?.id ?? null}
                        seatIndex={seatIndexFor(displayPlayerA.id)}
                        avatarSize="2xl"
                      />
                    ) : displayNpcA ? (
                      <WhatIfNpcFace npc={displayNpcA} avatarSize="2xl" />
                    ) : displayIsChallengeA ? null : (
                      <Text fontSize="4xl" lineHeight="1">
                        🎯
                      </Text>
                    )}
                    <Text
                      fontSize="xl"
                      fontWeight="semibold"
                      fontStyle={displayNpcA ? "italic" : undefined}
                    >
                      {typeof displaySeatA === "number"
                        ? subjectDieSeatLabelContent(displayLabelA)
                        : ""}
                    </Text>
                    {displayIsChallengeA ? (
                      <Text fontSize="xs" fontWeight="medium" lineHeight="snug">
                        Choose one player. If you both get the same answer, you each get 4 points. Fail and lose 2
                        points each!
                      </Text>
                    ) : null}
                  </Stack>
                </PondButton>
                <PondButton
                  type="button"
                  bg={displayIsChallengeB ? "nautical.solid" : "white"}
                  color={displayIsChallengeB ? "white" : "black"}
                  borderWidth="16px"
                  borderColor="transparent"
                  borderRadius="xl"
                  minH="160px"
                  w="100%"
                  whiteSpace="normal"
                  textAlign="center"
                  disabled={busy || imPaused}
                  loading={busy}
                  _hover={{
                    bg: displayIsChallengeB ? "nautical.emphasized" : "white",
                    color: displayIsChallengeB ? "white" : "black",
                    borderColor: "teal.solid",
                    borderWidth: "16px",
                  }}
                  onClick={() => void action({ type: "pick_subject_die_choice", choice: "a" })}
                >
                  <Stack gap="2" align="center" justify="center">
                    {displayPlayerB ? (
                      <WhatIfPlayerFace
                        player={displayPlayerB}
                        viewerPlayerId={me?.id ?? null}
                        seatIndex={seatIndexFor(displayPlayerB.id)}
                        avatarSize="2xl"
                      />
                    ) : displayNpcB ? (
                      <WhatIfNpcFace npc={displayNpcB} avatarSize="2xl" />
                    ) : displayIsChallengeB ? null : (
                      <Text fontSize="4xl" lineHeight="1">
                        🎯
                      </Text>
                    )}
                    <Text
                      fontSize="xl"
                      fontWeight="semibold"
                      fontStyle={displayNpcB ? "italic" : undefined}
                    >
                      {typeof displaySeatB === "number"
                        ? subjectDieSeatLabelContent(displayLabelB)
                        : ""}
                    </Text>
                    {displayIsChallengeB ? (
                      <Text fontSize="xs" fontWeight="medium" lineHeight="snug">
                        Choose one player. If you both get the same answer, you each get 4 points. Fail and lose 2
                        points each!
                      </Text>
                    ) : null}
                  </Stack>
                </PondButton>
              </SimpleGrid>
            )}
          </Stack>
        ) : null}

        {needNormalSubjectPick && isActive ? (
          <Stack gap="3" w="100%">
            <SimpleGrid columns={2} gap="3" w="100%">
              {subjectOptions.length > 0
                ? subjectOptions.map((opt, i) =>
                    opt.kind === "challenge" ? (
                      <PondButton
                        key={`ch-${i}`}
                        type="button"
                        bg="nautical.solid"
                        color="white"
                        borderWidth="16px"
                        borderColor="transparent"
                        borderRadius="xl"
                        minH="160px"
                        w="100%"
                        whiteSpace="normal"
                        textAlign="center"
                        disabled={busy || imPaused}
                        _hover={{
                          bg: "nautical.emphasized",
                          color: "white",
                          borderColor: "teal.solid",
                          borderWidth: "16px",
                        }}
                        onClick={() => void action({ type: "pick_subject", challenge: true })}
                      >
                        <Stack gap="2" align="center" justify="center" px="2">
                          <Text fontSize="xl" fontWeight="bold" fontStyle="italic">
                            Challenge!
                          </Text>
                          <Text fontSize="xs" fontWeight="medium" lineHeight="snug">
                            Choose one player. If you both get the same answer, you each get 4 points. Fail and lose 2 points each!
                          </Text>
                        </Stack>
                      </PondButton>
                    ) : (() => {
                      const subj = playerList.find((pl) => pl.id === opt.player_id);
                      return (
                        <PondButton
                          key={opt.player_id}
                          type="button"
                          bg="white"
                          color="black"
                          borderWidth="16px"
                          borderColor="transparent"
                          borderRadius="xl"
                          minH="160px"
                          w="100%"
                          whiteSpace="normal"
                          textAlign="center"
                          disabled={busy || imPaused}
                          _hover={{
                            bg: "white",
                            color: "black",
                            borderColor: "teal.solid",
                            borderWidth: "16px",
                          }}
                          onClick={() =>
                            void action({ type: "pick_subject", target_player_id: opt.player_id })
                          }
                        >
                          <Stack gap="2" align="center" justify="center">
                            {subj ? (
                              <WhatIfPlayerFace
                                player={subj}
                                viewerPlayerId={me?.id ?? null}
                                seatIndex={seatIndexFor(subj.id)}
                      avatarSize="2xl"
                              />
                            ) : null}
                            <Text fontSize="xl" fontWeight="semibold">
                              {subj?.display_name}
                            </Text>
                          </Stack>
                        </PondButton>
                      );
                    })(),
                  )
                : subjectCandidates.map((p) => (
                    <PondButton
                      key={p.id}
                      type="button"
                      bg="white"
                      color="black"
                      borderWidth="16px"
                      borderColor="transparent"
                      borderRadius="xl"
                      minH="160px"
                      w="100%"
                      whiteSpace="normal"
                      textAlign="center"
                      disabled={busy || imPaused}
                      _hover={{
                        bg: "white",
                        color: "black",
                        borderColor: "teal.solid",
                        borderWidth: "16px",
                      }}
                      onClick={() => void action({ type: "pick_subject", target_player_id: p.id })}
                    >
                      <Stack gap="2" align="center" justify="center">
                        <WhatIfPlayerFace
                          player={p}
                          viewerPlayerId={me?.id ?? null}
                          seatIndex={seatIndexFor(p.id)}
                      avatarSize="2xl"
                        />
                        <Text fontSize="xl" fontWeight="semibold">
                          {p.display_name}
                        </Text>
                      </Stack>
                    </PondButton>
                  ))}
            </SimpleGrid>
          </Stack>
        ) : null}

        {showVoteGrid ? (
          <Box w="75%" maxW="100%" mx="auto">
            <Grid w="100%" templateColumns="repeat(2, minmax(0, 1fr))" gap="1.5">
              {displayedVote != null ? (
                <GridItem colSpan={2} display="flex" justifyContent="center" minW={0}>
                  <Box
                    w="100%"
                    maxW="calc((100% - var(--chakra-spacing-1\\.5)) / 2)"
                    aspectRatio={1}
                    minW={0}
                  >
                    <WhatIfHandVoteOptionTile
                      idx={displayedVote}
                      answer={answers[String(displayedVote)] ?? ""}
                      isSelected
                      disabled={imPaused || votingPaused || !canUnvote}
                      allowUnvote={canUnvote}
                      onVote={(idx) => void action({ type: "vote", option_index: idx })}
                      onUnvote={() => void action({ type: "unvote" })}
                    />
                  </Box>
                </GridItem>
              ) : (
                Object.entries(answers)
                  .sort((a, b) => Number(a[0]) - Number(b[0]))
                  .map(([k, answer]) => {
                    const idx = Number(k);
                    return (
                      <GridItem key={k} minW={0} aspectRatio={1}>
                        <WhatIfHandVoteOptionTile
                          idx={idx}
                          answer={answer}
                          isSelected={false}
                          disabled={imPaused || votingPaused}
                          allowUnvote={false}
                          onVote={(optionIdx) => void action({ type: "vote", option_index: optionIdx })}
                          onUnvote={() => void action({ type: "unvote" })}
                        />
                      </GridItem>
                    );
                  })
              )}
            </Grid>
          </Box>
        ) : null}

        {state?.status === "ended" ? (
          <Stack gap="3">
            <Box
              borderWidth="1px"
              borderColor="border"
              borderRadius="xl"
              p="4"
              bg={myPlacementBoxBg}
            >
              <Stack gap="2">
                <Text fontWeight="bold" fontSize="xl">
                  {didWin
                    ? `You won with ${myPlacement?.score ?? me?.score ?? 0} points!`
                    : showTiedPlacementMessage && myPlacement != null
                      ? `You tied for ${ordinalPlace(myPlacement.rank)} with ${myPlacement.score} points!`
                      : `You came in ${myPlacement?.rank != null ? ordinalPlace(myPlacement.rank) : "?"} place with ${myPlacement?.score ?? me?.score ?? 0} points!`}
                </Text>
                <PondButton
                  type="button"
                  colorPalette="teal"
                  alignSelf="flex-start"
                  onClick={() => navigate("/whatif?tab=join")}
                >
                  Return to lobby
                </PondButton>
              </Stack>
            </Box>
            {showHandAwardsCard ? (
              <Box
                borderWidth="1px"
                borderColor="border"
                borderRadius="xl"
                p="4"
                bg="white"
              >
                <WhatIfEndgameStats
                  showGameStats={false}
                  filterAwardsToPlayerId={me?.id ?? null}
                  awards={state?.state?.endgame_awards}
                  lifetime={state?.state?.your_lifetime}
                  players={playerList}
                  viewerPlayerId={me?.id ?? null}
                />
              </Box>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </WhatIfShell>
  );
}
