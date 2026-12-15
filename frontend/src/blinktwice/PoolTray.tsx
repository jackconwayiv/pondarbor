import { useDroppable } from "@dnd-kit/core";

import { BLINKTWICE_CATEGORIES, type BlinkTwiceTile } from "./types";
import { DraggableMagnetTile, tileRestingTilt } from "./MagnetTile";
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

type PoolTrayProps = {
  tiles: BlinkTwiceTile[];
  disabled?: boolean;
  emptyLabel?: string;
  onTileTap?: (tileId: number) => void;
};

/** Your unused word magnets, grouped by category. */
export function PoolTray({ tiles, disabled = false, emptyLabel, onTileTap }: PoolTrayProps) {
  const { setNodeRef, isOver } = useDroppable({ id: POOL_DROP_ID, disabled });
  const sorted = sortPoolTiles(tiles);
  return (
    <div
      ref={setNodeRef}
      className={`blinktwice-pool${isOver ? " blinktwice-pool--over" : ""}`}
      aria-label="Your word pool"
    >
      {sorted.length === 0 ? (
        <span className="blinktwice-pool__empty">{emptyLabel ?? "No words left in your pool."}</span>
      ) : null}
      {sorted.map((tile) => (
        <DraggableMagnetTile
          key={tile.id}
          tile={tile}
          zone="pool"
          showCategory
          disabled={disabled}
          rotation={tileRestingTilt(tile.id)}
          onTap={onTileTap ? () => onTileTap(tile.id) : undefined}
        />
      ))}
    </div>
  );
}
