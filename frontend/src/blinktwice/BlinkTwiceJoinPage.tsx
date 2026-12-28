import { Heading, Input, Stack, Text } from "@chakra-ui/react";
import { useAuth0 } from "@auth0/auth0-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import { auth0LoginWithReturnTo } from "../auth/auth0LoginParams";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES, PANEL_FIELD_PROPS } from "../theme/typography";
import {
  BlinkTwiceRoomNotFoundError,
  fetchBlinkTwiceSession,
  joinBlinkTwiceSession,
  loadPlayerToken,
  rejoinBlinkTwiceSession,
  saveHostToken,
  savePlayerToken,
} from "./api";
import { BlinkTwiceCard, BlinkTwiceError, BlinkTwiceRoomCode, BlinkTwiceShell } from "./BlinkTwiceBits";
import { sanitizeDisplayNameInput, usableSeatName } from "./blinktwiceUi";
import type { BlinkTwiceSessionState, BlinkTwiceStatus } from "./types";

function roomPath(code: string, status: BlinkTwiceStatus): string {
  return status === "lobby" ? `/blinktwice/lobby/${code}` : `/blinktwice/play/${code}`;
}

export default function BlinkTwiceJoinPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { isAuthenticated, isLoading, getApiAccessToken, sessionUser } = useAppSession();
  const { loginWithRedirect } = useAuth0();
  const [session, setSession] = useState<BlinkTwiceSessionState | null>(null);
  const [name, setName] = useState("");
  const [needsName, setNeedsName] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (roomCode.length !== 4) return;
    if (isLoading) return;
    if (loadPlayerToken(roomCode)) {
      void fetchBlinkTwiceSession(roomCode)
        .then((next) => {
          if (next) navigate(roomPath(roomCode, next.status), { replace: true });
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Could not open this room."));
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        if (isAuthenticated) {
          try {
            const token = await getApiAccessToken();
            const rejoined = await rejoinBlinkTwiceSession(roomCode, token);
            if (cancelled) return;
            if (rejoined) {
              savePlayerToken(rejoined.session_code, rejoined.player_secret);
              if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
              const status = rejoined.status ?? "lobby";
              navigate(roomPath(rejoined.session_code, status), { replace: true });
              return;
            }
          } catch {
            /* fall through to the public join flow */
          }
        }
        const next = await fetchBlinkTwiceSession(roomCode);
        if (cancelled || !next) return;
        setSession(next);
        if (next.status !== "lobby") {
          setError(
            isAuthenticated
              ? "This game has already started. New players cannot join. If you were already playing, go back to Blink Twice and tap Resume."
              : "This game has already started. New players cannot join. If you were already playing, sign in with the same account, or go back to Blink Twice and tap Resume.",
          );
          return;
        }
        if (next.players.length >= next.max_players) {
          setError(`This room is full (${next.max_players} players).`);
          return;
        }
        const profileName = usableSeatName(sessionUser?.profile?.display_name ?? "");
        const taken =
          !!profileName &&
          next.players.some((p) => p.display_name.toLowerCase() === profileName.toLowerCase());
        if (isAuthenticated && profileName && !taken) {
          setBusy(true);
          try {
            const token = await getApiAccessToken();
            const joined = await joinBlinkTwiceSession(roomCode, profileName, token);
            savePlayerToken(joined.session_code, joined.player_secret);
            if (joined.host_secret) saveHostToken(joined.session_code, joined.host_secret);
            navigate(`/blinktwice/lobby/${joined.session_code}`, { replace: true });
            return;
          } catch (joinError) {
            if (!cancelled) {
              setNeedsName(true);
              setName(profileName);
              setError(joinError instanceof Error ? joinError.message : "Unable to join.");
            }
            return;
          }
        }
        setNeedsName(true);
        if (profileName) setName(profileName);
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof BlinkTwiceRoomNotFoundError
              ? e.message
              : e instanceof Error
                ? e.message
                : "Could not open this room.",
          );
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated, isLoading, navigate, roomCode, sessionUser?.profile?.display_name]);

  async function handleJoin() {
    const displayName = name.trim();
    if (!displayName) return;
    setBusy(true);
    setError(null);
    try {
      const token = isAuthenticated ? await getApiAccessToken() : null;
      const joined = await joinBlinkTwiceSession(roomCode, displayName, token);
      savePlayerToken(joined.session_code, joined.player_secret);
      if (joined.host_secret) saveHostToken(joined.session_code, joined.host_secret);
      navigate(`/blinktwice/lobby/${joined.session_code}`, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to join.");
    } finally {
      setBusy(false);
    }
  }

  const blocked = !!error && !needsName;

  return (
    <BlinkTwiceShell>
      <BlinkTwiceCard>
        <Stack gap="3">
          <Heading size="lg">Join Blink Twice</Heading>
          <BlinkTwiceRoomCode code={roomCode} />
          {isLoading || (!session && !needsName && !error) ? (
            <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
          ) : session && !needsName && !error ? (
            <Text fontSize={APP_TEXT_SIZES.body}>Joining this room…</Text>
          ) : null}
          {needsName ? (
            <Stack gap="2">
              <Text fontSize={APP_TEXT_SIZES.body}>
                Choose the name others will see. You can join as a guest, or sign in first.
              </Text>
              <Input
                {...PANEL_FIELD_PROPS}
                value={name}
                placeholder="Seat name"
                onChange={(e) => setName(sanitizeDisplayNameInput(e.target.value))}
              />
              <PondButton
                alignSelf="flex-start"
                loading={busy}
                disabled={!name.trim()}
                onClick={() => void handleJoin()}
              >
                Join game
              </PondButton>
              {!isAuthenticated ? (
                <PondButton
                  alignSelf="flex-start"
                  variant="outline"
                  onClick={() =>
                    void loginWithRedirect(auth0LoginWithReturnTo(`/blinktwice/join/${roomCode}`))
                  }
                >
                  Sign in
                </PondButton>
              ) : null}
            </Stack>
          ) : null}
          <BlinkTwiceError message={error} />
          {blocked ? (
            <Stack gap="2">
              {!isAuthenticated ? (
                <PondButton
                  alignSelf="flex-start"
                  variant="outline"
                  onClick={() =>
                    void loginWithRedirect(auth0LoginWithReturnTo(`/blinktwice/join/${roomCode}`))
                  }
                >
                  Sign in
                </PondButton>
              ) : null}
              <PondButton alignSelf="flex-start" onClick={() => navigate("/blinktwice")}>
                Back to Blink Twice
              </PondButton>
            </Stack>
          ) : null}
        </Stack>
      </BlinkTwiceCard>
    </BlinkTwiceShell>
  );
}
