import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { HStack, Stack, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useBlinkTwiceTileMotion, type FlightOrigin } from "./blinktwiceTileMotion";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { BlinkTwiceCard } from "./BlinkTwiceBits";
import {
  autoBoardPosition,
  clampBoardCoord,
  randomTilt,
} from "./blinktwiceUi";
import { BOARD_DROP_ID, MagnetBoard, MagnetBoardView } from "./MagnetBoard";
import { MagnetTile, type BlinkTwiceDragData } from "./MagnetTile";
import { POOL_DROP_ID, PoolTray, reconcilePoolSlots, sortPoolTiles, type PoolSlot } from "./PoolTray";
import { TRASH_DROP_ID, TrashZone } from "./TrashZone";
import type {
  BlinkTwiceGameState,
  BlinkTwicePlayer,
  BlinkTwiceTile,
  BlinkTwiceTileZone,
  BlinkTwiceYouState,
} from "./types";

const ROTATE_STEP = 10;
const ROTATE_MAX = 45;

const DROP_ZONES: Record<string, BlinkTwiceTileZone> = {
  [BOARD_DROP_ID]: "board",
  [POOL_DROP_ID]: "pool",
  [TRASH_DROP_ID]: "trash",
};

const collisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : rectIntersection(args);
};

export type TilePlacement = { x: number; y: number; rotation: number };

type ComposePhaseProps = {
  game: BlinkTwiceGameState;
  you: BlinkTwiceYouState;
  players: BlinkTwicePlayer[];
  busy: boolean;
  onMove: (tileId: number, destination: BlinkTwiceTileZone, placement?: TilePlacement) => void;
  onSubmit: () => void;
  onToggleSkip: () => void;
};

export default function BlinkTwiceComposePhase({
  game,
  you,
  players,
  busy,
  onMove,
  onSubmit,
  onToggleSkip,
}: ComposePhaseProps) {
  const [activeTile, setActiveTile] = useState<BlinkTwiceTile | null>(null);
  const [selectedTileId, setSelectedTileId] = useState<number | null>(null);
  const [poolSlots, setPoolSlots] = useState<PoolSlot[]>([]);
  const poolRoundRef = useRef(game.round);
  const motionRootRef = useRef<HTMLDivElement>(null);
  const flightOriginRef = useRef<FlightOrigin | null>(null);
  const heldTiles = useMemo(
    () => [...you.pool, ...you.board, ...you.trash],
    [you.pool, you.board, you.trash],
  );

  useEffect(() => {
    if (poolRoundRef.current !== game.round) {
      poolRoundRef.current = game.round;
      setPoolSlots(sortPoolTiles(you.pool).map((tile) => ({ id: tile.id, tile, present: true })));
      return;
    }
    setPoolSlots((previous) => {
      const next = reconcilePoolSlots(previous, you.pool, heldTiles);
      if (
        next.length === previous.length &&
        next.every(
          (slot, i) =>
            slot.id === previous[i].id &&
            slot.present === previous[i].present &&
            slot.tile.text === previous[i].tile.text,
        )
      ) {
        return previous;
      }
      return next;
    });
  }, [you.pool, heldTiles, game.round]);
  const canEdit = you.can_edit_board && !you.paused;
  const canTrash = you.can_trash && !you.paused;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
  );

  const selectedTile = you.board.find((t) => t.id === selectedTileId) ?? null;

  useEffect(() => {
    if (selectedTileId != null && !selectedTile) setSelectedTileId(null);
  }, [selectedTile, selectedTileId]);

  function findTile(tileId: number): BlinkTwiceTile | undefined {
    return (
      you.pool.find((t) => t.id === tileId) ??
      you.board.find((t) => t.id === tileId) ??
      you.trash.find((t) => t.id === tileId)
    );
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current as BlinkTwiceDragData | undefined;
    setActiveTile(data ? findTile(data.tileId) ?? null : null);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveTile(null);
    const data = event.active.data.current as BlinkTwiceDragData | undefined;
    const destination = event.over ? DROP_ZONES[String(event.over.id)] : undefined;
    if (!data || !destination || !event.over) return;
    const overlay = document.querySelector<HTMLElement>(".blinktwice-tile--overlay");
    const rememberDropOrigin = () => {
      if (overlay) flightOriginRef.current = { tileId: data.tileId, rect: overlay.getBoundingClientRect() };
    };

    if (destination === "board") {
      if (!canEdit) return;
      const dragged = event.active.rect.current.translated;
      const board = event.over.rect;
      if (!dragged || board.width === 0 || board.height === 0) return;
      const x = (dragged.left + dragged.width / 2 - board.left) / board.width;
      const y = (dragged.top + dragged.height / 2 - board.top) / board.height;
      const existing = you.board.find((t) => t.id === data.tileId);
      rememberDropOrigin();
      onMove(data.tileId, "board", {
        x: clampBoardCoord(x),
        y: clampBoardCoord(y),
        rotation: existing ? existing.rotation ?? 0 : randomTilt(),
      });
      setSelectedTileId(data.tileId);
      return;
    }
    if (destination === data.from) return;
    if (destination === "trash" && !canTrash) return;
    rememberDropOrigin();
    onMove(data.tileId, destination);
  }

  function handlePoolTap(tileId: number) {
    if (canEdit) {
      onMove(tileId, "board", { ...autoBoardPosition(you.board), rotation: randomTilt() });
      setSelectedTileId(tileId);
    } else if (canTrash) {
      onMove(tileId, "trash");
    }
  }

  function rotateSelected(delta: number) {
    if (!selectedTile) return;
    const rotation = Math.max(-ROTATE_MAX, Math.min(ROTATE_MAX, (selectedTile.rotation ?? 0) + delta));
    onMove(selectedTile.id, "board", { x: selectedTile.x, y: selectedTile.y, rotation });
  }

  const layoutKey = JSON.stringify([
    game.round,
    you.submitted,
    you.pool.map((t) => t.id),
    you.board.map((t) => [t.id, t.x, t.y, t.rotation]),
    you.trash.map((t) => t.id),
    poolSlots.map((slot) => [slot.id, slot.present]),
  ]);
  useBlinkTwiceTileMotion(motionRootRef, layoutKey, flightOriginRef);

  const activeIds = new Set(game.active_player_ids);
  const stillComposing = players.filter(
    (p) => activeIds.has(p.id) && !game.players[String(p.id)]?.submitted,
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveTile(null)}
    >
      <div ref={motionRootRef}>
      <Stack gap="2">
        {you.submitted ? (
          <>
            <BlinkTwiceCard>
              <Stack gap="1">
                <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
                  <span className="blinktwice-stamp" aria-hidden>
                    ✅
                  </span>{" "}
                  Note submitted
                </Text>
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  {stillComposing.length > 0
                    ? `Waiting for ${stillComposing.map((p) => p.display_name).join(", ")}…`
                    : "Everyone's in — reading starts shortly."}
                </Text>
              </Stack>
            </BlinkTwiceCard>
            <MagnetBoardView tiles={you.board} />
            <Stack gap="1">
              <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
                Trash
              </Text>
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                While you wait, drag words you&apos;ll never use into the trash. Trashed words
                are swapped for new ones next round. You can drag them back until everyone
                has submitted.
              </Text>
              <TrashZone
                tiles={you.trash}
                frozen={!canTrash}
                onTileTap={canTrash ? (id) => onMove(id, "pool") : undefined}
              />
            </Stack>
            <PoolTray
              tiles={you.pool}
              slots={poolSlots}
              disabled={!canTrash}
              onTileTap={canTrash ? handlePoolTap : undefined}
            />
          </>
        ) : (
          <>
            <MagnetBoard
              tiles={you.board}
              selectedTileId={selectedTileId}
              disabled={!canEdit}
              onTileTap={(id) => setSelectedTileId((cur) => (cur === id ? null : id))}
            />
            {selectedTile && canEdit ? (
              <HStack gap="2" justify="center" flexWrap="wrap">
                <PondButton size="sm" variant="outline" colorPalette="sky" onClick={() => rotateSelected(-ROTATE_STEP)}>
                  ⟲ Tilt
                </PondButton>
                <PondButton size="sm" variant="outline" colorPalette="sky" onClick={() => rotateSelected(ROTATE_STEP)}>
                  Tilt ⟳
                </PondButton>
                <PondButton
                  size="sm"
                  variant="outline"
                  colorPalette="nautical"
                  onClick={() => {
                    onMove(selectedTile.id, "pool");
                    setSelectedTileId(null);
                  }}
                >
                  Back to pool
                </PondButton>
              </HStack>
            ) : null}
            <PoolTray
              tiles={you.pool}
              slots={poolSlots}
              disabled={!canEdit}
              onTileTap={canEdit ? handlePoolTap : undefined}
              emptyLabel="Every word is on your board!"
            />
            <HStack gap="2" justify="space-between" flexWrap="wrap">
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Drag or tap words to place them. Tap a placed word to tilt or remove it.
              </Text>
              <PondButton
                loading={busy}
                disabled={!canEdit || you.board.length === 0}
                onClick={onSubmit}
              >
                Submit note
              </PondButton>
            </HStack>
          </>
        )}

        <HStack
          gap="2"
          justify="space-between"
          px="2"
          py="2"
          borderWidth="1px"
          bg="#f7f0dc"
          borderColor="#6b5d48"
          borderRadius="2px"
        >
          <Text fontSize={APP_TEXT_SIZES.helper}>
            Skip this prompt? <b>{game.skip_vote_count}</b> / {game.skip_votes_needed} votes
          </Text>
          <PondButton
            size="sm"
            variant="outline"
            colorPalette={you.skip_voted ? "nautical" : "sky"}
            disabled={busy || you.submitted || you.paused}
            onClick={onToggleSkip}
          >
            {you.skip_voted ? "Undo skip vote" : "Vote to skip"}
          </PondButton>
        </HStack>
      </Stack>
      </div>

      <DragOverlay
        dropAnimation={null}
        className="blinktwice-drag-overlay"
      >
        {activeTile ? (
          <MagnetTile
            tile={activeTile}
            className="blinktwice-tile--overlay"
            rotation={
              activeTile && you.board.some((t) => t.id === activeTile.id)
                ? (you.board.find((t) => t.id === activeTile.id) as { rotation?: number }).rotation ?? 0
                : undefined
            }
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
