import type { PondhopCard, PondhopEvent, PondhopFrog, PondhopGameState, PondhopScoreItem } from "./types";

export const FLIGHT_MS = 720;

export type FlightKind = "frog" | "fly" | "back";

export type FlightPlan = {
  cardId?: string;
  fromSelector: string;
  toSelector: string;
  kind: FlightKind;
  mine: boolean;
  card?: PondhopCard;
  points?: number;
};

function cloneGame(game: PondhopGameState): PondhopGameState {
  return structuredClone(game);
}

function isYou(game: PondhopGameState, playerId: number): boolean {
  return Number(game.you?.player_id) === Number(playerId);
}

function actorShore(game: PondhopGameState, playerId: number) {
  return isYou(game, playerId) ? game.you : game.opponent;
}

export function findCard(game: PondhopGameState, cardId: string): PondhopCard | null {
  for (const card of game.you?.hand ?? []) {
    if (card.id === cardId) return card;
  }
  for (const frog of [...(game.you?.shore ?? []), ...(game.opponent?.shore ?? [])]) {
    if (frog.card.id === cardId) return frog.card;
  }
  for (const item of [...(game.you?.score_pile ?? []), ...(game.opponent?.score_pile ?? [])]) {
    if (item.card.id === cardId) return item.card;
  }
  for (const cell of Object.values(game.board ?? {})) {
    if (cell?.kind === "frog" && cell.frog.card.id === cardId) return cell.frog.card;
    if (cell?.kind === "fly" && cell.fly.id === cardId) return cell.fly;
  }
  for (const card of game.face_up ?? []) {
    if (card?.id === cardId) return card;
  }
  return null;
}

function findFrog(game: PondhopGameState, cardId: string): PondhopFrog | null {
  for (const frog of [...(game.you?.shore ?? []), ...(game.opponent?.shore ?? [])]) {
    if (frog.card.id === cardId) return frog;
  }
  for (const cell of Object.values(game.board ?? {})) {
    if (cell?.kind === "frog" && cell.frog.card.id === cardId) return cell.frog;
  }
  return null;
}

function removeFrog(game: PondhopGameState, cardId: string): PondhopFrog | null {
  const fromYou = game.you?.shore ?? [];
  const youIdx = fromYou.findIndex((frog) => frog.card.id === cardId);
  if (youIdx >= 0 && game.you) {
    const [frog] = game.you.shore.splice(youIdx, 1);
    return frog ?? null;
  }
  const fromOpp = game.opponent?.shore ?? [];
  const oppIdx = fromOpp.findIndex((frog) => frog.card.id === cardId);
  if (oppIdx >= 0 && game.opponent) {
    const [frog] = game.opponent.shore.splice(oppIdx, 1);
    return frog ?? null;
  }
  for (const [pad, cell] of Object.entries(game.board ?? {})) {
    if (cell?.kind === "frog" && cell.frog.card.id === cardId) {
      game.board![pad] = null;
      return cell.frog;
    }
  }
  return null;
}

function addScore(
  game: PondhopGameState,
  playerId: number,
  item: PondhopScoreItem,
): void {
  const side = actorShore(game, playerId);
  if (!side) return;
  if (side.score_pile.some((entry) => entry.card.id === item.card.id && entry.source === item.source)) {
    return;
  }
  side.score_pile = [...side.score_pile, item];
  side.score = Number(side.score) + Number(item.points);
}

export function applyVisualEvent(
  game: PondhopGameState,
  event: PondhopEvent,
  lookup: PondhopGameState,
): PondhopGameState {
  const next = cloneGame(game);
  const payload = event.payload ?? {};
  const playerId = Number(payload.player_id || 0);
  const cardId = String(payload.card_id || "");

  if (event.type === "play_shore" && cardId) {
    const card = findCard(next, cardId) ?? findCard(lookup, cardId);
    if (!card) return next;
    if (isYou(next, playerId) && next.you) {
      next.you.hand = next.you.hand.filter((entry) => entry.id !== cardId);
      next.you.shore = [...next.you.shore, { card, owner_id: playerId, stop_index: -1 }];
    } else if (next.opponent) {
      next.opponent.hand_count = Math.max(0, next.opponent.hand_count - 1);
      next.opponent.shore = [...next.opponent.shore, { card, owner_id: playerId, stop_index: -1 }];
    }
    return next;
  }

  if (event.type === "advance" && cardId) {
    const frog = removeFrog(next, cardId) ?? findFrog(lookup, cardId);
    const toPad = Number(payload.to_pad || 0);
    if (!frog || !toPad || !next.board) return next;
    frog.stop_index = Number(payload.stop_index ?? frog.stop_index);
    next.board[String(toPad)] = { kind: "frog", frog };
    return next;
  }

  if (event.type === "land_fly") {
    const pad = Number(payload.pad || 0);
    if (pad && next.board?.[String(pad)]?.kind === "fly") {
      next.board[String(pad)] = null;
    }
    return next;
  }

  if (event.type === "score") {
    const scorerId = Number(payload.player_id || 0);
    const points = Number(payload.points || 0);
    const source = String(payload.source || "");
    const scoredId = String(payload.card_id || "");
    const card =
      findCard(next, scoredId) ??
      findCard(lookup, scoredId) ??
      ({ id: scoredId || `score-${event.seq}`, kind: source === "fly" ? "fly" : "frog" } as PondhopCard);
    if (source === "fly" && next.board) {
      for (const [pad, cell] of Object.entries(next.board)) {
        if (cell?.kind === "fly" && (!scoredId || cell.fly.id === scoredId)) {
          next.board[pad] = null;
        }
      }
    }
    if (scoredId) removeFrog(next, scoredId);
    if (isYou(next, scorerId) && next.you) {
      next.you.hand = next.you.hand.filter((entry) => entry.id !== scoredId);
    }
    addScore(next, scorerId, { source, points, card });
    return next;
  }

  if (event.type === "score_frog" && cardId) {
    removeFrog(next, cardId);
    return next;
  }

  if (event.type === "score_formation" && cardId) {
    if (isYou(next, playerId) && next.you) {
      next.you.hand = next.you.hand.filter((entry) => entry.id !== cardId);
    } else if (next.opponent) {
      next.opponent.hand_count = Math.max(0, next.opponent.hand_count - 1);
    }
    return next;
  }

  if (event.type === "draw") {
    const source = String(payload.source || "");
    const index = payload.index == null ? null : Number(payload.index);
    let drawn: PondhopCard | null = cardId ? findCard(lookup, cardId) : null;
    if (source === "face_up" && index != null && next.face_up) {
      drawn = next.face_up[index] ?? drawn;
      next.face_up[index] = null;
    } else if (source === "deck") {
      next.deck_count = Math.max(0, Number(next.deck_count ?? 0) - 1);
    }
    if (isYou(next, playerId) && next.you && drawn) {
      next.you.hand = [...next.you.hand, drawn];
    } else if (next.opponent) {
      next.opponent.hand_count += 1;
    }
    return next;
  }

  if (event.type === "place_fly") {
    const pad = Number(payload.pad || 0);
    const flyId = String(payload.fly_id || "");
    const fly =
      (lookup.pending?.kind === "place_fly" ? lookup.pending.fly : null) ??
      findCard(lookup, flyId) ??
      ({ id: flyId || `fly-${pad}`, kind: "fly" } as PondhopCard);
    if (pad && next.board) next.board[String(pad)] = { kind: "fly", fly };
    next.pending = null;
    return next;
  }

  return next;
}

export function flightForEvent(
  event: PondhopEvent,
  visual: PondhopGameState,
  lookup: PondhopGameState,
  youId: number | undefined,
): FlightPlan | null {
  const payload = event.payload ?? {};
  const playerId = Number(payload.player_id || 0);
  const mine = youId != null && playerId === youId;
  const cardId = String(payload.card_id || "");
  const card = cardId ? findCard(visual, cardId) ?? findCard(lookup, cardId) ?? undefined : undefined;

  if (event.type === "play_shore" && cardId) {
    return {
      cardId,
      fromSelector: mine ? `[data-ph-card="${cardId}"]` : `[data-ph-zone="opp-shore"]`,
      toSelector: mine ? `[data-ph-zone="your-shore"]` : `[data-ph-zone="opp-shore"]`,
      kind: "frog",
      mine,
      card,
    };
  }

  if (event.type === "advance" && cardId) {
    const toPad = Number(payload.to_pad || 0);
    return {
      cardId,
      fromSelector: `[data-ph-card="${cardId}"]`,
      toSelector: `[data-ph-pad="${toPad}"]`,
      kind: "frog",
      mine,
      card,
    };
  }

  if (event.type === "score") {
    const scorerId = Number(payload.player_id || 0);
    const scorerMine = youId != null && scorerId === youId;
    const source = String(payload.source || "");
    const scoredId = String(payload.card_id || "");
    const scored = scoredId ? findCard(visual, scoredId) ?? findCard(lookup, scoredId) ?? undefined : undefined;
    return {
      cardId: scoredId || undefined,
      fromSelector: scoredId ? `[data-ph-card="${scoredId}"]` : `[data-ph-zone="pond"]`,
      toSelector: scorerMine ? `[data-ph-zone="your-score"]` : `[data-ph-zone="opp-score"]`,
      kind: source === "fly" ? "fly" : "frog",
      mine: scored?.kind === "frog" ? (findFrog(visual, scoredId)?.owner_id === youId) : true,
      card: scored,
      points: Number(payload.points || 0),
    };
  }

  if (event.type === "draw") {
    const source = String(payload.source || "");
    const index = payload.index == null ? "deck" : String(payload.index);
    return {
      cardId: cardId || undefined,
      fromSelector: source === "deck" ? `[data-ph-zone="draw-deck"]` : `[data-ph-draw="${index}"]`,
      toSelector: mine ? `[data-ph-zone="hand"]` : `[data-ph-zone="opp-shore"]`,
      kind: mine || card ? "frog" : "back",
      mine,
      card,
    };
  }

  if (event.type === "place_fly") {
    const fromPad = Number(visual.pending?.from_pad || payload.from_pad || 0);
    const toPad = Number(payload.pad || 0);
    return {
      fromSelector: fromPad ? `[data-ph-pad="${fromPad}"]` : `[data-ph-zone="pond"]`,
      toSelector: `[data-ph-pad="${toPad}"]`,
      kind: "fly",
      mine: true,
    };
  }

  return null;
}

export function readRect(selector: string): DOMRect | null {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width >= 8 && rect.height >= 8) return rect;
  if (selector.includes("your-score")) {
    return document.querySelector('[data-ph-zone="your-shore"]')?.getBoundingClientRect() ?? rect;
  }
  if (selector.includes("opp-score")) {
    return document.querySelector('[data-ph-zone="opp-shore"]')?.getBoundingClientRect() ?? rect;
  }
  if (selector.includes("draw")) {
    return document.querySelector('[data-ph-zone="hand"]')?.getBoundingClientRect() ?? rect;
  }
  return rect;
}
