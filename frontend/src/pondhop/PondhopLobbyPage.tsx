import { Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import PondhopLifetimeStatsPanel from "./PondhopLifetimeStatsPanel";
import {
  PondhopRoomNotFoundError,
  PondhopSeatNotFoundError,
  clearPlayerToken,
  postPondhopAction,
} from "./api";
import { usePondhopSeatTokens } from "./usePondhopSeatTokens";
import type { PondhopAction, PondhopSessionState } from "./types";
import { usePondhopSessionSync } from "./usePondhopSessionSync";
import "./pondhop.css";

export default function PondhopLobbyPage() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAppSession();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming } = usePondhopSeatTokens(roomCode);
  const [session, setSession] = useState<PondhopSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);

  usePondhopSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status === "playing" || next.status === "ended") {
        navigate(`/pondhop/play/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof PondhopSeatNotFoundError || e instanceof PondhopRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the room.");
      }
    },
  });

  async function act(action: PondhopAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postPondhopAction(roomCode, action, { playerToken, hostToken });
      skipRefetchAtVersionRef.current = next.state_version;
      setSession(next);
      return next;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (reclaiming) {
    return (
      <div className="pondhop-app">
        <div className="pondhop-shell">
          <div className="pondhop-card-panel">
            <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
          </div>
        </div>
      </div>
    );
  }

  if (!playerToken || fatal) {
    return (
      <div className="pondhop-app">
        <div className="pondhop-shell">
          <div className="pondhop-card-panel">
            <Stack gap="2">
              <Heading size="md">Room {roomCode}</Heading>
              <Text fontSize={APP_TEXT_SIZES.body}>
                {fatal ?? "This device doesn't have a seat in this room."}
              </Text>
              <PondButton alignSelf="flex-start" onClick={() => navigate("/pondhop")}>
                Back to Pondhop
              </PondButton>
            </Stack>
          </div>
        </div>
      </div>
    );
  }

  const players = session?.players ?? [];
  const isHost = !!hostToken;
  const canStart = isHost && players.length === 2 && !busy;

  return (
    <div className="pondhop-app">
      <div className="pondhop-shell">
        <Stack gap="3">
          <div className="pondhop-card-panel">
            <HStack justify="space-between" align="flex-start">
              <Stack gap="1">
                <Heading as="h1" size="lg">
                  🐸 Pondhop
                </Heading>
                <Text fontSize={APP_TEXT_SIZES.helper}>Share the code. Each player uses their own phone.</Text>
              </Stack>
              <Text className="pondhop-room-code">{roomCode}</Text>
            </HStack>
          </div>
          {isAuthenticated ? (
            <div className="pondhop-card-panel">
              <Text fontSize={APP_TEXT_SIZES.helper} mb="1">
                Your lifetime
              </Text>
              <PondhopLifetimeStatsPanel compact />
            </div>
          ) : null}
          <div className="pondhop-card-panel">
            <Text fontSize={APP_TEXT_SIZES.helper} mb="2">
              {players.length} of 2 seated
            </Text>
            <Stack gap="2">
              {players.map((p) => (
                <Text key={p.id} fontSize={APP_TEXT_SIZES.body}>
                  {p.avatar_emoji} {p.display_name}
                  {p.is_host ? " · host" : ""}
                </Text>
              ))}
            </Stack>
          </div>
          {error ? (
            <Text role="alert" fontSize={APP_TEXT_SIZES.helper}>
              {error}
            </Text>
          ) : null}
          {isHost ? (
            <PondButton disabled={!canStart} loading={busy} onClick={() => void act({ type: "start_game" })}>
              Start game
            </PondButton>
          ) : (
            <Text fontSize={APP_TEXT_SIZES.body}>Waiting for the host to start…</Text>
          )}
          {!isHost ? (
            <PondButton
              variant="outline"
              disabled={busy}
              onClick={() =>
                void act({ type: "leave_game" }).then((next) => {
                  if (next) {
                    clearPlayerToken(roomCode);
                    navigate("/pondhop");
                  }
                })
              }
            >
              Leave
            </PondButton>
          ) : null}
        </Stack>
      </div>
    </div>
  );
}
