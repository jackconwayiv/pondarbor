import { HStack, Stack, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { AppModal } from "../components/AppModal";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  PondhopRoomNotFoundError,
  PondhopSeatNotFoundError,
  clearPlayerToken,
  loadHostToken,
  loadPlayerToken,
  postPondhopAction,
} from "./api";
import { FlyCardView, FrogCardView, ScoreBackView, ShoreFrogButton } from "./PondhopCards";
import { PondhopHowToPlay } from "./PondhopHowToPlay";
import { ACTION_BEAT_MS, formatLogTime, resultHeadline, turnHeadline, viewerPads } from "./pondhopUi";
import type {
  PondhopAction,
  PondhopCard,
  PondhopEvent,
  PondhopFrog,
  PondhopLegalAction,
  PondhopSessionState,
} from "./types";
import { usePondhopSessionSync } from "./usePondhopSessionSync";
import "./pondhop.css";

type PickMode = "play_shore" | "advance" | "score_frog" | "score_formation" | null;

function lastSeq(events: PondhopEvent[] | undefined): number {
  if (!events?.length) return 0;
  return events[events.length - 1]?.seq ?? 0;
}

export default function PondhopPlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const playerToken = useMemo(() => loadPlayerToken(roomCode), [roomCode]);
  const hostToken = useMemo(() => loadHostToken(roomCode), [roomCode]);
  const [session, setSession] = useState<PondhopSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<PickMode>(null);
  const [inspect, setInspect] = useState<PondhopCard | PondhopFrog | null>(null);
  const [inspectMine, setInspectMine] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [drawOpen, setDrawOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [headline, setHeadline] = useState("Waiting for the pond…");
  const logTopRef = useRef<HTMLDivElement | null>(null);
  const [playingBeat, setPlayingBeat] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);
  const seenSeqRef = useRef<number | null>(null);
  const queueRef = useRef<PondhopEvent[]>([]);
  const beatTimerRef = useRef<number | null>(null);
  const pendingDraw =
    session?.state.pending?.kind === "draw_fly" &&
    !!session.state.your_turn &&
    !session.state.ended &&
    !busy &&
    !playingBeat;

  useEffect(() => {
    if (pendingDraw) setDrawOpen(true);
  }, [pendingDraw]);

  useEffect(() => {
    if (logOpen) logTopRef.current?.scrollIntoView({ block: "start" });
  }, [logOpen, session?.state.events?.length]);

  usePondhopSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      const events = next.state.events ?? [];
      if (seenSeqRef.current == null) {
        seenSeqRef.current = lastSeq(events);
        const latest = events[events.length - 1];
        if (latest) setHeadline(latest.headline);
        return;
      }
      const fresh = events.filter((event) => event.seq > (seenSeqRef.current ?? 0));
      if (fresh.length) {
        queueRef.current.push(...fresh);
        seenSeqRef.current = lastSeq(events);
        pumpQueue();
      }
    },
    onError: (e) => {
      if (e instanceof PondhopSeatNotFoundError || e instanceof PondhopRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the table.");
      }
    },
  });

  function pumpQueue() {
    if (beatTimerRef.current != null) return;
    const next = queueRef.current.shift();
    if (!next) {
      setPlayingBeat(false);
      return;
    }
    setPlayingBeat(true);
    setHeadline(next.headline);
    beatTimerRef.current = window.setTimeout(() => {
      beatTimerRef.current = null;
      pumpQueue();
    }, ACTION_BEAT_MS);
  }

  useEffect(() => {
    return () => {
      if (beatTimerRef.current != null) window.clearTimeout(beatTimerRef.current);
    };
  }, []);

  async function act(action: PondhopAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postPondhopAction(roomCode, action, { playerToken, hostToken });
      skipRefetchAtVersionRef.current = next.state_version;
      setSession(next);
      const events = next.state.events ?? [];
      const fresh = events.filter((event) => event.seq > (seenSeqRef.current ?? 0));
      if (fresh.length) {
        queueRef.current.push(...fresh);
        seenSeqRef.current = lastSeq(events);
        pumpQueue();
      }
      setPick(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That move failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!playerToken || fatal) {
    return (
      <div className="pondhop-app pondhop-play">
        <div className="pondhop-shell">
          <Text>{fatal ?? "This device doesn't have a seat in this room."}</Text>
          <PondButton mt="2" onClick={() => navigate("/pondhop")}>
            Back to Pondhop
          </PondButton>
        </div>
      </div>
    );
  }

  const game = session?.state;
  const you = game?.you;
  const opponent = game?.opponent;
  const seat = you?.seat ?? 0;
  const pads = viewerPads(seat);
  const legal = game?.legal_actions ?? [];
  const locked = busy || playingBeat;
  const pending = game?.pending;
  const myTurn = !!game?.your_turn && !game?.ended;

  const can = (type: string) => legal.some((action) => action.type === type);
  const cardLegal = (type: string, cardId: string) =>
    legal.some((action) => action.type === type && action.card_id === cardId);

  function onHandCard(card: PondhopCard) {
    if (locked || !myTurn) {
      setInspect(card);
      setInspectMine(true);
      return;
    }
    if (pick === "play_shore" && cardLegal("play_shore", card.id)) {
      void act({ type: "play_shore", card_id: card.id });
      return;
    }
    if (pick === "score_formation" && cardLegal("score_formation", card.id)) {
      void act({ type: "score_formation", card_id: card.id });
      return;
    }
    setInspect(card);
    setInspectMine(true);
  }

  function onShoreFrog(frog: PondhopFrog) {
    if (locked || !myTurn) {
      setInspect(frog.card);
      setInspectMine(true);
      return;
    }
    if (pick === "advance" && cardLegal("advance", frog.card.id)) {
      void act({ type: "advance", card_id: frog.card.id });
      return;
    }
    setInspect(frog.card);
    setInspectMine(true);
  }

  function onBoardPad(absolutePad: number) {
    const cell = game?.board?.[String(absolutePad)] ?? null;
    if (pending?.kind === "place_fly" && myTurn && !locked) {
      if (legal.some((action) => action.type === "place_fly" && action.pad === absolutePad)) {
        void act({ type: "place_fly", pad: absolutePad });
      }
      return;
    }
    if (cell?.kind === "frog") {
      if (pick === "advance" && cardLegal("advance", cell.frog.card.id) && !locked) {
        void act({ type: "advance", card_id: cell.frog.card.id });
        return;
      }
      if (pick === "score_frog" && cardLegal("score_frog", cell.frog.card.id) && !locked) {
        void act({ type: "score_frog", card_id: cell.frog.card.id });
        return;
      }
      setInspect(cell.frog.card);
      setInspectMine(cell.frog.owner_id === you?.player_id);
      return;
    }
    if (cell?.kind === "fly") {
      setInspect(cell.fly);
      setInspectMine(true);
    }
  }

  const inspectCard: PondhopCard | null =
    inspect && "card" in inspect ? inspect.card : inspect;

  const ended = session?.status === "ended" || !!game?.ended;
  const resultText = ended ? resultHeadline(game?.result, you?.player_id) : null;
  const mustDraw = pending?.kind === "draw_fly" && myTurn && !locked;
  const yourShore = you?.shore ?? [];
  const opponentShore = opponent?.shore ?? [];
  const opponentName =
    session?.players.find((p) => p.id === opponent?.player_id)?.display_name ?? "Opponent";
  const idleHeadline = game ? turnHeadline(myTurn, opponentName) : "Waiting for the pond…";
  const promptHeadline =
    !playingBeat && pending?.kind === "draw_fly" && myTurn
      ? "Draw a card from the Draw Area."
      : !playingBeat && pending?.kind === "place_fly" && myTurn
        ? "Tap an empty lilypad to place the fly."
        : !locked && pick && myTurn
          ? "Tap the card or frog for that action."
          : null;
  const statusText = resultText ?? (playingBeat ? headline : promptHeadline ?? idleHeadline);
  const actionLog = [...(game?.events ?? [])].reverse();

  function onDrawFaceUp(card: PondhopCard | null, index: number) {
    if (mustDraw && card) {
      void act({ type: "draw_card", source: "face_up", index });
      setDrawOpen(false);
      return;
    }
    if (card) {
      setInspect(card);
      setInspectMine(true);
    }
  }

  function onDrawDeck() {
    if (mustDraw && (game?.deck_count ?? 0) > 0) {
      void act({ type: "draw_card", source: "deck" });
      setDrawOpen(false);
    }
  }

  return (
    <div className={["pondhop-app", "pondhop-play", playingBeat ? "pondhop-beat" : ""].join(" ")}>
      <div className="pondhop-heading">
        <HStack justify="space-between">
          <Text fontWeight="700">🐸 Pondhop</Text>
          <HStack>
            <PondButton size="sm" variant="outline" onClick={() => setHelpOpen(true)}>
              Help
            </PondButton>
            <Text fontSize={APP_TEXT_SIZES.helper}>{roomCode}</Text>
          </HStack>
        </HStack>

        <div className="pondhop-headline" role="status">
          {statusText}
        </div>

        <div className="pondhop-scores">
          <span className="pondhop-scores__opp">
            {opponentName}: {opponent?.score ?? 0}
          </span>
          <div className="pondhop-toggles">
            <PondButton className="pondhop-draw-toggle" onClick={() => setDrawOpen(true)}>
              Draw Area
            </PondButton>
            <PondButton className="pondhop-draw-toggle" onClick={() => setLogOpen(true)}>
              Action Log
            </PondButton>
          </div>
          <span className="pondhop-scores__you">You: {you?.score ?? 0}</span>
        </div>

        {error ? (
          <Text role="alert" fontSize={APP_TEXT_SIZES.helper}>
            {error}
          </Text>
        ) : null}
      </div>

        <div className="pondhop-shore pondhop-shore--opp" aria-label="Opponent shore">
          {opponentShore.map((frog) => (
            <ShoreFrogButton
              key={frog.card.id}
              frog={frog}
              mine={false}
              onClick={() => {
                setInspect(frog.card);
                setInspectMine(false);
              }}
            />
          ))}
          {(opponent?.score_pile ?? []).map((item, idx) => (
            <div key={`os-${idx}`} className="pondhop-shore-card">
              <ScoreBackView points={item.points} mine={false} />
            </div>
          ))}
        </div>

        <div className="pondhop-pond">
          <div className="pondhop-pond__grid">
            {pads.map((absolutePad) => {
              const cell = game?.board?.[String(absolutePad)] ?? null;
              const placeTarget =
                pending?.kind === "place_fly" &&
                legal.some((action: PondhopLegalAction) => action.type === "place_fly" && action.pad === absolutePad);
              return (
                <button
                  key={absolutePad}
                  type="button"
                  className={["pondhop-lilypad", placeTarget ? "pondhop-lilypad--target" : ""].join(" ")}
                  onClick={() => onBoardPad(absolutePad)}
                >
                  <span className="pondhop-lilypad__pad" />
                  {cell?.kind === "fly" ? (
                    <span className="pondhop-overlay">
                      <FlyCardView />
                    </span>
                  ) : null}
                  {cell?.kind === "frog" ? (
                    <span className="pondhop-overlay">
                      <FrogCardView card={cell.frog.card} mine={cell.frog.owner_id === you?.player_id} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pondhop-shore" aria-label="Your shore">
          {yourShore.map((frog) => (
            <ShoreFrogButton
              key={frog.card.id}
              frog={frog}
              mine
              selected={pick === "advance"}
              onClick={() => onShoreFrog(frog)}
            />
          ))}
          {Array.from({ length: Math.max(0, 2 - yourShore.length) }).map((_, idx) => (
            <div key={`ys-slot-${idx}`} className="pondhop-shore-slot" aria-hidden />
          ))}
          {(you?.score_pile ?? []).map((item, idx) => (
            <div key={`ys-${idx}`} className="pondhop-shore-card">
              <ScoreBackView points={item.points} mine />
            </div>
          ))}
        </div>

      <div className="pondhop-actions">
        {ended ? (
          <PondButton onClick={() => navigate("/pondhop")}>Back to Pondhop</PondButton>
        ) : myTurn && !locked && !pending ? (
          <div className="pondhop-actions__row">
            {can("play_shore") ? (
              <PondButton onClick={() => setPick(pick === "play_shore" ? null : "play_shore")}>
                Play a frog to shore
              </PondButton>
            ) : null}
            {can("advance") ? (
              <PondButton onClick={() => setPick(pick === "advance" ? null : "advance")}>
                Advance a frog
              </PondButton>
            ) : null}
            {can("score_frog") ? (
              <PondButton onClick={() => setPick(pick === "score_frog" ? null : "score_frog")}>
                Score a finished frog
              </PondButton>
            ) : null}
            {can("score_formation") ? (
              <PondButton onClick={() => setPick(pick === "score_formation" ? null : "score_formation")}>
                Score a Formation
              </PondButton>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="pondhop-hand" aria-label="Your hand">
        {(you?.hand ?? []).map((card) => (
          <button
            key={card.id}
            type="button"
            className={[
              "pondhop-hand-card",
              pick === "play_shore" || pick === "score_formation" ? "pondhop-hand-card--selected" : "",
            ].join(" ")}
            onClick={() => onHandCard(card)}
          >
            <FrogCardView card={card} mine />
          </button>
        ))}
      </div>

      <AppModal open={logOpen} onOpenChange={setLogOpen} title="Action Log">
        <div className="pondhop-log">
          <div ref={logTopRef} />
          {actionLog.length ? (
            actionLog.map((event) => {
              const time = formatLogTime(event.at);
              return (
                <div key={event.seq} className="pondhop-log__line">
                  {time ? <span className="pondhop-log__time">{time}</span> : null}
                  <span>{event.headline}</span>
                </div>
              );
            })
          ) : (
            <p className="pondhop-log__empty">No actions yet.</p>
          )}
        </div>
      </AppModal>

      <AppModal open={drawOpen} onOpenChange={setDrawOpen} title="Draw Area">
        <div className="pondhop-draw">
          {(game?.face_up ?? []).map((card, index) => (
            <button
              key={`fu-${index}`}
              type="button"
              className="pondhop-draw-card"
              disabled={!card}
              onClick={() => onDrawFaceUp(card, index)}
            >
              {card ? <FrogCardView card={card} mine /> : <div className="pondhop-back"> </div>}
            </button>
          ))}
          <button type="button" className="pondhop-draw-card" onClick={onDrawDeck}>
            <div className="pondhop-back">{game?.deck_count ?? 0}</div>
          </button>
        </div>
      </AppModal>

      <AppModal open={!!inspectCard} onOpenChange={(open) => !open && setInspect(null)} title="Card">
        <Stack align="center" gap="2">
          {inspectCard?.kind === "fly" ? (
            <FlyCardView large />
          ) : inspectCard ? (
            <FrogCardView card={inspectCard} mine={inspectMine} large />
          ) : null}
        </Stack>
      </AppModal>

      <AppModal open={helpOpen} onOpenChange={setHelpOpen} title="How to play Pondhop">
        <PondhopHowToPlay />
      </AppModal>
    </div>
  );
}
