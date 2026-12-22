import { useDroppable } from "@dnd-kit/core";
import { BLINKTWICE_CATEGORIES, type BlinkTwiceTile } from "./types";
import { DraggableMagnetTile, MagnetTile, tileRestingTilt } from "./MagnetTile";
import "./blinktwice.css";

export const POOL_DROP_ID = "zone-pool";

const CATEGORY_RANK = new Map(BLINKTWICE_CATEGORIES.map((c, i) => [c, i]));

export function sortPoolTiles(tiles: BlinkTwiceTile[]): BlinkTwiceTile[] {
  return [...tiles].sort(
    (a, b) =>
      (CATEGORY_RANK.get(a.category) ?? 9) - (CATEGORY_RANK.get(b.category) ?? 9) ||
      a.text.localeCompare(b.text),
  );
}

export type PoolSlot = {
  id: number;
  tile: BlinkTwiceTile;
  present: boolean;
};

/** Keep departed pool tiles as empty slots so the remaining tiles stay in place. */
export function reconcilePoolSlots(
  previous: PoolSlot[],
  pool: BlinkTwiceTile[],
  held: BlinkTwiceTile[],
): PoolSlot[] {
  const inPool = new Map(pool.map((tile) => [tile.id, tile]));
  const heldIds = new Set(held.map((tile) => tile.id));
  const next: PoolSlot[] = [];
  const seen = new Set<number>();

  for (const slot of previous) {
    const current = inPool.get(slot.id);
    if (current) {
      next.push({ id: slot.id, tile: current, present: true });
      seen.add(slot.id);
      continue;
    }
    // Still held on the board or in trash: reserve its old place.
    if (heldIds.has(slot.id)) {
      next.push({ ...slot, present: false });
      seen.add(slot.id);
    }
    // Gone from this player's holdings: drop the slot.
  }

  for (const tile of sortPoolTiles(pool)) {
    if (seen.has(tile.id)) continue;
    next.push({ id: tile.id, tile, present: true });
    seen.add(tile.id);
  }
  return next;
}

type PoolTrayProps = {
  tiles: BlinkTwiceTile[];
  slots: PoolSlot[];
  disabled?: boolean;
  emptyLabel?: string;
  onTileTap?: (tileId: number) => void;
};

/** Your unused word magnets, grouped by category, with gaps left where tiles were taken. */
export function PoolTray({
  tiles,
  slots,
  disabled = false,
  emptyLabel,
  onTileTap,
}: PoolTrayProps) {
  const { setNodeRef, isOver } = useDroppable({ id: POOL_DROP_ID, disabled });
  const shown =
    slots.length > 0 || tiles.length === 0
      ? slots
      : sortPoolTiles(tiles).map((tile) => ({ id: tile.id, tile, present: true }));
  const anyPresent = shown.some((slot) => slot.present);

  return (
    <div
      ref={setNodeRef}
      className={`blinktwice-pool${isOver ? " blinktwice-pool--over" : ""}`}
      aria-label="Your word pool"
    >
      {!anyPresent && shown.length === 0 ? (
        <span className="blinktwice-pool__empty">{emptyLabel ?? "No words left in your pool."}</span>
      ) : null}
      {shown.map((slot) =>
        slot.present ? (
          <DraggableMagnetTile
            key={slot.id}
            tile={slot.tile}
            zone="pool"
            showCategory
            disabled={disabled}
            rotation={tileRestingTilt(slot.id)}
            onTap={onTileTap ? () => onTileTap(slot.id) : undefined}
          />
        ) : (
          <span
            key={`gap-${slot.id}`}
            className="blinktwice-pool__gap"
            aria-hidden
            style={{ visibility: "hidden", display: "inline-block" }}
          >
            <MagnetTile
              tile={slot.tile}
              showCategory
              rotation={tileRestingTilt(slot.id)}
              className="blinktwice-tile--static"
            />
          </span>
        ),
      )}
    </div>
  );
}
