import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { HStack, Stack, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { AppModal } from "../components/AppModal";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  PondhopRoomNotFoundError,
  PondhopSeatNotFoundError,
  clearPlayerToken,
  postPondhopAction,
} from "./api";
import { usePondhopSeatTokens } from "./usePondhopSeatTokens";
import {
  FlyCardView,
  FrogCardView,
  PondhopDropZone,
  PondhopHandCard,
  ScoreBackView,
  ShoreFrogButton,
} from "./PondhopCards";
import { PondhopHowToPlay } from "./PondhopHowToPlay";
import {
  applyVisualEvent,
  flightForEvent,
  FLIGHT_MS,
  readRect,
  type FlightPlan,
} from "./pondhopMotion";
import { ACTION_BEAT_MS, formatLogTime, resultHeadline, turnHeadline, viewerPads } from "./pondhopUi";
import type {
  PondhopAction,
  PondhopCard,
  PondhopEvent,
  PondhopFrog,
  PondhopGameState,
  PondhopLegalAction,
  PondhopSessionState,
} from "./types";
import { usePondhopSessionSync } from "./usePondhopSessionSync";
import "./pondhop.css";

type PickMode = "play_shore" | "advance" | "score_frog" | "score_formation" | null;

type FlightView = FlightPlan & {
  from: DOMRect;
  to: DOMRect;
  moving: boolean;
};

function lastSeq(events: PondhopEvent[] | undefined): number {
  if (!events?.length) return 0;
  return events[events.length - 1]?.seq ?? 0;
}

function parseDragId(id: string | number): { zone: "hand" | "shore"; cardId: string } | null {
  const raw = String(id);
  if (raw.startsWith("hand:")) return { zone: "hand", cardId: raw.slice(5) };
  if (raw.startsWith("shore:")) return { zone: "shore", cardId: raw.slice(6) };
  return null;
}

export default function PondhopPlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming } = usePondhopSeatTokens(roomCode);
  const [session, setSession] = useState<PondhopSessionState | null>(null);
  const [visual, setVisual] = useState<PondhopGameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<PickMode>(null);
  const [inspect, setInspect] = useState<PondhopCard | PondhopFrog | null>(null);
  const [inspectMine, setInspectMine] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [drawOpen, setDrawOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [surrenderOpen, setSurrenderOpen] = useState(false);
  const [headline, setHeadline] = useState("Waiting for the pond…");
  const logTopRef = useRef<HTMLDivElement | null>(null);
  const [playingBeat, setPlayingBeat] = useState(false);
  const [flight, setFlight] = useState<FlightView | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [dragCard, setDragCard] = useState<PondhopCard | null>(null);
  const skipRefetchAtVersionRef = useRef(0);
  const tableReadyRef = useRef(false);
  const seenSeqRef = useRef<number | null>(null);
  const queueRef = useRef<PondhopEvent[]>([]);
  const beatTimerRef = useRef<number | null>(null);
  const flightTimerRef = useRef<number | null>(null);
  const sessionRef = useRef<PondhopSessionState | null>(null);
  const visualRef = useRef<PondhopGameState | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  sessionRef.current = session;
  visualRef.current = visual;

  const pendingDraw =
    (visual ?? session?.state)?.pending?.kind === "draw_fly" &&
    !!(visual ?? session?.state)?.your_turn &&
    !(visual ?? session?.state)?.ended &&
    !busy &&
    !playingBeat;

  useEffect(() => {
    if (pendingDraw) setDrawOpen(true);
  }, [pendingDraw]);

  useEffect(() => {
    if (logOpen) logTopRef.current?.scrollIntoView({ block: "start" });
  }, [logOpen, session?.state.events?.length]);

  function ingestSession(next: PondhopSessionState) {
    setSession(next);
    sessionRef.current = next;
    const events = next.state.events ?? [];
    if (seenSeqRef.current == null) {
      seenSeqRef.current = lastSeq(events);
      setVisual(next.state);
      visualRef.current = next.state;
      const latest = events[events.length - 1];
      if (latest) setHeadline(latest.headline);
    } else {
      const fresh = events.filter((event) => event.seq > (seenSeqRef.current ?? 0));
      if (fresh.length) {
        if (!visualRef.current) {
          setVisual(next.state);
          visualRef.current = next.state;
        }
        queueRef.current.push(...fresh);
        seenSeqRef.current = lastSeq(events);
        pumpQueue();
      } else if (!queueRef.current.length && beatTimerRef.current == null) {
        setVisual(next.state);
        visualRef.current = next.state;
      }
    }
    if (next.is_solo && next.status === "playing" && !tableReadyRef.current) {
      tableReadyRef.current = true;
      void postPondhopAction(roomCode, { type: "table_ready" }, { playerToken, hostToken })
        .then((ready) => {
          skipRefetchAtVersionRef.current = ready.state_version;
          ingestSession(ready);
        })
        .catch((e) => {
          tableReadyRef.current = false;
          setError(e instanceof Error ? e.message : "Could not start the computer turn.");
        });
    }
  }

  usePondhopSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: ingestSession,
    onError: (e) => {
      if (e instanceof PondhopSeatNotFoundError || e instanceof PondhopRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the table.");
      }
    },
  });

  function startFlight(plan: FlightPlan | null) {
    if (!plan) {
      setFlight(null);
      return;
    }
    const from = readRect(plan.fromSelector) ?? readRect(`[data-ph-zone="pond"]`);
    const to = readRect(plan.toSelector) ?? readRect(`[data-ph-zone="pond"]`);
    if (!from || !to) {
      setFlight(null);
      return;
    }
    setActingId(plan.cardId ?? null);
    setFlight({ ...plan, from, to, moving: false });
    window.requestAnimationFrame(() => {
      setFlight((current) => (current ? { ...current, moving: true } : current));
    });
  }

  function pumpQueue() {
    if (beatTimerRef.current != null) return;
    const next = queueRef.current.shift();
    if (!next) {
      const latest = sessionRef.current?.state ?? visualRef.current;
      if (latest) {
        setVisual(latest);
        visualRef.current = latest;
      }
      setPlayingBeat(false);
      setFlight(null);
      setActingId(null);
      return;
    }
    setPlayingBeat(true);
    setHeadline(next.headline);
    const currentVisual = visualRef.current ?? sessionRef.current?.state;
    const lookup = sessionRef.current?.state ?? currentVisual;
    if (currentVisual && lookup) {
      startFlight(flightForEvent(next, currentVisual, lookup, currentVisual.you?.player_id));
    }
    if (flightTimerRef.current != null) window.clearTimeout(flightTimerRef.current);
    flightTimerRef.current = window.setTimeout(() => {
      flightTimerRef.current = null;
      const base = visualRef.current ?? sessionRef.current?.state;
      const server = sessionRef.current?.state ?? base;
      if (base && server) {
        const applied = applyVisualEvent(base, next, server);
        setVisual(applied);
        visualRef.current = applied;
      }
      setFlight(null);
    }, FLIGHT_MS);
    beatTimerRef.current = window.setTimeout(() => {
      beatTimerRef.current = null;
      pumpQueue();
    }, ACTION_BEAT_MS);
  }

  useEffect(() => {
    return () => {
      if (beatTimerRef.current != null) window.clearTimeout(beatTimerRef.current);
      if (flightTimerRef.current != null) window.clearTimeout(flightTimerRef.current);
    };
  }, []);

  async function act(action: PondhopAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postPondhopAction(roomCode, action, { playerToken, hostToken });
      skipRefetchAtVersionRef.current = next.state_version;
      ingestSession(next);
      setPick(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That move failed.");
    } finally {
      setBusy(false);
    }
  }

  if (reclaiming) {
    return (
      <div className="pondhop-app pondhop-play">
        <div className="pondhop-shell">
          <Text>Looking for your seat…</Text>
        </div>
      </div>
    );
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

  const game = visual ?? session?.state;
  const you = game?.you;
  const opponent = game?.opponent;
  const seat = you?.seat ?? 0;
  const pads = viewerPads(seat);
  const legal = session?.state.legal_actions ?? [];
  const locked = busy || playingBeat;
  const pending = game?.pending;
  const myTurn = !!session?.state.your_turn && !session.state.ended;
  const canDrag = myTurn && !locked && !pending;

  const can = (type: string) => legal.some((action) => action.type === type);
  const cardLegal = (type: string, cardId: string) =>
    legal.some((action) => action.type === type && action.card_id === cardId);
  const formationIds = legal
    .filter((action) => action.type === "score_formation" && action.card_id)
    .map((action) => String(action.card_id));

  function inspectCardOrFrog(card: PondhopCard, mine: boolean) {
    setInspect(card);
    setInspectMine(mine);
  }

  function onHandCard(card: PondhopCard) {
    if (locked || !myTurn) {
      inspectCardOrFrog(card, true);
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
    inspectCardOrFrog(card, true);
  }

  function promptActive() {
    return !!pick && myTurn && !locked;
  }

  function onShoreFrog(frog: PondhopFrog) {
    if (locked || !myTurn) {
      inspectCardOrFrog(frog.card, true);
      return;
    }
    if (promptActive() && cardLegal("advance", frog.card.id)) {
      void act({ type: "advance", card_id: frog.card.id });
      return;
    }
    inspectCardOrFrog(frog.card, true);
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
      const mine = cell.frog.owner_id === you?.player_id;
      if (mine && promptActive() && !locked) {
        if (cardLegal("advance", cell.frog.card.id)) {
          void act({ type: "advance", card_id: cell.frog.card.id });
          return;
        }
        if (cardLegal("score_frog", cell.frog.card.id)) {
          void act({ type: "score_frog", card_id: cell.frog.card.id });
          return;
        }
      }
      inspectCardOrFrog(cell.frog.card, mine);
      return;
    }
    if (cell?.kind === "fly") {
      inspectCardOrFrog(cell.fly, true);
    }
  }

  function onFormationPress() {
    if (formationIds.length === 1) {
      void act({ type: "score_formation", card_id: formationIds[0] });
      return;
    }
    setPick(pick === "score_formation" ? null : "score_formation");
  }

  function onDragStart(event: DragStartEvent) {
    const parsed = parseDragId(event.active.id);
    if (!parsed) return;
    if (parsed.zone === "hand") {
      setDragCard(you?.hand.find((card) => card.id === parsed.cardId) ?? null);
      return;
    }
    setDragCard(you?.shore.find((frog) => frog.card.id === parsed.cardId)?.card ?? null);
  }

  function onDragEnd(event: DragEndEvent) {
    setDragCard(null);
    const parsed = parseDragId(event.active.id);
    const over = event.over ? String(event.over.id) : "";
    if (!parsed || !canDrag) return;
    if (parsed.zone === "hand" && over === "drop-shore" && cardLegal("play_shore", parsed.cardId)) {
      void act({ type: "play_shore", card_id: parsed.cardId });
      return;
    }
    if (parsed.zone === "shore" && over === "drop-pond" && cardLegal("advance", parsed.cardId)) {
      void act({ type: "advance", card_id: parsed.cardId });
    }
  }

  const inspectCard: PondhopCard | null =
    inspect && "card" in inspect ? inspect.card : inspect;

  const ended = session?.status === "ended" || !!session?.state.ended;
  const mustDraw = pending?.kind === "draw_fly" && myTurn && !locked;
  const yourShore = you?.shore ?? [];
  const opponentShore = opponent?.shore ?? [];
  const opponentName =
    session?.players.find((p) => p.id === opponent?.player_id)?.display_name ?? "Opponent";
  const resultText = ended ? resultHeadline(session?.state.result, you?.player_id, opponentName) : null;
  const canSurrender = session?.status === "playing" && !ended;
  const idleHeadline = game ? turnHeadline(myTurn, opponentName) : "Waiting for the pond…";
  const promptHeadline =
    !playingBeat && pending?.kind === "draw_fly" && myTurn
      ? "Draw a card from the Draw Area."
      : !playingBeat && pending?.kind === "place_fly" && myTurn
        ? "Tap an empty lilypad to place the fly."
        : !locked && pick === "score_formation" && myTurn
          ? "Tap a Formation card that can score."
          : !locked && pick && myTurn
            ? "Tap the card or frog for that action."
            : null;
  const statusText = resultText ?? (playingBeat ? headline : promptHeadline ?? idleHeadline);
  const actionLog = [...(session?.state.events ?? [])].reverse();
  const flyingId = flight?.cardId ?? null;

  function onDrawFaceUp(card: PondhopCard | null, index: number) {
    if (mustDraw && card) {
      void act({ type: "draw_card", source: "face_up", index });
      setDrawOpen(false);
      return;
    }
    if (card) inspectCardOrFrog(card, true);
  }

  function onDrawDeck() {
    if (mustDraw && (session?.state.deck_count ?? 0) > 0) {
      void act({ type: "draw_card", source: "deck" });
      setDrawOpen(false);
    }
  }

  const flightBox = flight
    ? {
        left: flight.moving ? flight.to.left : flight.from.left,
        top: flight.moving ? flight.to.top : flight.from.top,
        width: flight.moving ? flight.to.width : flight.from.width,
        height: flight.moving ? flight.to.height : flight.from.height,
      }
    : null;

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragCard(null)}>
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
              <span className="pondhop-scores__name">{opponentName}</span>
              <span className="pondhop-scores__value">: {opponent?.score ?? 0}</span>
            </span>
            <div className="pondhop-toggles">
              <PondButton className="pondhop-draw-toggle" onClick={() => setDrawOpen(true)}>
                Draw Area
              </PondButton>
              <PondButton className="pondhop-draw-toggle" onClick={() => setLogOpen(true)}>
                Action Log
              </PondButton>
              {canSurrender ? (
                <PondButton
                  className="pondhop-draw-toggle"
                  colorPalette="nautical"
                  disabled={busy}
                  onClick={() => setSurrenderOpen(true)}
                >
                  Surrender
                </PondButton>
              ) : null}
            </div>
            <span className="pondhop-scores__you">You: {you?.score ?? 0}</span>
          </div>

          {error ? (
            <Text role="alert" fontSize={APP_TEXT_SIZES.helper}>
              {error}
            </Text>
          ) : null}
        </div>

        <PondhopDropZone
          id="drop-opp-shore"
          zone="opp-shore"
          className="pondhop-shore pondhop-shore--opp"
        >
          {opponentShore.map((frog) => (
            <ShoreFrogButton
              key={frog.card.id}
              frog={frog}
              mine={false}
              flying={flyingId === frog.card.id}
              onClick={() => inspectCardOrFrog(frog.card, false)}
            />
          ))}
          <span data-ph-zone="opp-score" className="pondhop-score-anchor" />
          {(opponent?.score_pile ?? []).map((item, idx) => (
            <div
              key={`os-${idx}`}
              className={["pondhop-shore-card", flyingId === item.card.id ? "pondhop-card--flying" : ""].join(" ")}
              data-ph-card={item.card.id}
            >
              <ScoreBackView points={item.points} mine={false} />
            </div>
          ))}
        </PondhopDropZone>

        <PondhopDropZone id="drop-pond" zone="pond" className="pondhop-pond">
          <div className="pondhop-pond__grid">
            {pads.map((absolutePad) => {
              const cell = game?.board?.[String(absolutePad)] ?? null;
              const placeTarget =
                pending?.kind === "place_fly" &&
                legal.some((action: PondhopLegalAction) => action.type === "place_fly" && action.pad === absolutePad);
              const acting =
                (cell?.kind === "frog" && actingId === cell.frog.card.id) ||
                (cell?.kind === "fly" && actingId === cell.fly.id);
              return (
                <button
                  key={absolutePad}
                  type="button"
                  data-ph-pad={absolutePad}
                  className={[
                    "pondhop-lilypad",
                    placeTarget ? "pondhop-lilypad--target" : "",
                    acting ? "pondhop-acting" : "",
                  ].join(" ")}
                  onClick={() => onBoardPad(absolutePad)}
                >
                  <span className="pondhop-lilypad__pad" />
                  {cell?.kind === "fly" ? (
                    <span
                      className={["pondhop-overlay", flyingId === cell.fly.id ? "pondhop-card--flying" : ""].join(" ")}
                      data-ph-card={cell.fly.id}
                    >
                      <FlyCardView />
                    </span>
                  ) : null}
                  {cell?.kind === "frog" ? (
                    <span
                      className={[
                        "pondhop-overlay",
                        flyingId === cell.frog.card.id ? "pondhop-card--flying" : "",
                      ].join(" ")}
                      data-ph-card={cell.frog.card.id}
                    >
                      <FrogCardView card={cell.frog.card} mine={cell.frog.owner_id === you?.player_id} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </PondhopDropZone>

        <PondhopDropZone id="drop-shore" zone="your-shore" className="pondhop-shore">
          {yourShore.map((frog) => (
            <ShoreFrogButton
              key={frog.card.id}
              frog={frog}
              mine
              selected={!!pick}
              flying={flyingId === frog.card.id}
              dragId={canDrag && cardLegal("advance", frog.card.id) ? `shore:${frog.card.id}` : undefined}
              onClick={() => onShoreFrog(frog)}
            />
          ))}
          {Array.from({ length: Math.max(0, 2 - yourShore.length) }).map((_, idx) => (
            <div key={`ys-slot-${idx}`} className="pondhop-shore-slot" aria-hidden />
          ))}
          <span data-ph-zone="your-score" className="pondhop-score-anchor" />
          {(you?.score_pile ?? []).map((item, idx) => (
            <div
              key={`ys-${idx}`}
              className={["pondhop-shore-card", flyingId === item.card.id ? "pondhop-card--flying" : ""].join(" ")}
              data-ph-card={item.card.id}
            >
              <ScoreBackView points={item.points} mine />
            </div>
          ))}
        </PondhopDropZone>

        <div className="pondhop-actions">
          {ended ? (
            <PondButton onClick={() => navigate("/pondhop")}>Back to Pondhop</PondButton>
          ) : myTurn && !locked && !pending ? (
            <div className="pondhop-actions__row">
              {can("play_shore") ? (
                <PondButton onClick={() => setPick(pick === "play_shore" ? null : "play_shore")}>
                  Shore
                </PondButton>
              ) : null}
              {can("advance") ? (
                <PondButton onClick={() => setPick(pick === "advance" ? null : "advance")}>
                  Advance
                </PondButton>
              ) : null}
              {can("score_frog") ? (
                <PondButton onClick={() => setPick(pick === "score_frog" ? null : "score_frog")}>
                  Score frog
                </PondButton>
              ) : null}
              {can("score_formation") ? (
                <PondButton onClick={onFormationPress}>Formation</PondButton>
              ) : null}
            </div>
          ) : null}
        </div>

        <PondhopDropZone id="drop-hand" zone="hand" className="pondhop-hand">
          {(you?.hand ?? []).map((card) => (
            <PondhopHandCard
              key={card.id}
              card={card}
              selected={pick === "play_shore" || pick === "score_formation"}
              blocked={pick === "score_formation" && !cardLegal("score_formation", card.id)}
              flying={flyingId === card.id}
              dragId={canDrag && cardLegal("play_shore", card.id) ? `hand:${card.id}` : undefined}
              onClick={() => onHandCard(card)}
            />
          ))}
        </PondhopDropZone>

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
            {(session?.state.face_up ?? game?.face_up ?? []).map((card, index) => (
              <button
                key={`fu-${index}`}
                type="button"
                data-ph-draw={index}
                className="pondhop-draw-card"
                disabled={!card}
                onClick={() => onDrawFaceUp(card, index)}
              >
                {card ? <FrogCardView card={card} mine /> : <div className="pondhop-back"> </div>}
              </button>
            ))}
            <button type="button" className="pondhop-draw-card" data-ph-zone="draw-deck" onClick={onDrawDeck}>
              <div className="pondhop-back">{session?.state.deck_count ?? game?.deck_count ?? 0}</div>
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

        <AppModal
          open={surrenderOpen && canSurrender}
          onOpenChange={setSurrenderOpen}
          title="Surrender?"
          size="sm"
        >
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>
              This ends the game. You take a Defeat and {opponentName} gets a Victory.
            </Text>
            <HStack justify="flex-end" gap="2">
              <PondButton colorPalette="sky" disabled={busy} onClick={() => setSurrenderOpen(false)}>
                Cancel
              </PondButton>
              <PondButton
                colorPalette="nautical"
                disabled={busy}
                loading={busy}
                onClick={() =>
                  void act({ type: "surrender" }).then(() => {
                    setSurrenderOpen(false);
                    setDrawOpen(false);
                  })
                }
              >
                Surrender
              </PondButton>
            </HStack>
          </Stack>
        </AppModal>

        <AppModal open={helpOpen} onOpenChange={setHelpOpen} title="How to play Pondhop">
          <PondhopHowToPlay />
        </AppModal>
      </div>

      <DragOverlay>
        {dragCard ? (
          <div className="pondhop-drag-preview">
            <FrogCardView card={dragCard} mine />
          </div>
        ) : null}
      </DragOverlay>

      {flight && flightBox ? (
        <div className="pondhop-flight" style={flightBox}>
          {flight.kind === "fly" ? (
            <FlyCardView />
          ) : flight.card ? (
            <FrogCardView card={flight.card} mine={flight.mine} />
          ) : (
            <ScoreBackView points={flight.points ?? 1} mine={flight.mine} />
          )}
        </div>
      ) : null}
    </DndContext>
  );
}
