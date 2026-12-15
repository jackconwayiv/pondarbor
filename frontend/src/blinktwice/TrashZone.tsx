import { useDroppable } from "@dnd-kit/core";

import type { BlinkTwiceTile } from "./types";
import { DraggableMagnetTile, tileRestingTilt } from "./MagnetTile";
import "./blinktwice.css";

export const TRASH_DROP_ID = "zone-trash";

type TrashZoneProps = {
  tiles: BlinkTwiceTile[];
  /** Trash freezes once every active player has submitted. */
  frozen?: boolean;
  onTileTap?: (tileId: number) => void;
};

/** Staged discards: dragged out of the pool after submitting, committed at round end. */
export function TrashZone({ tiles, frozen = false, onTileTap }: TrashZoneProps) {
  const { setNodeRef, isOver } = useDroppable({ id: TRASH_DROP_ID, disabled: frozen });
  const classes = [
    "blinktwice-trash",
    isOver ? "blinktwice-trash--over" : "",
    frozen ? "blinktwice-trash--frozen" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div ref={setNodeRef} className={classes} aria-label="Trash">
      {tiles.length === 0 ? (
        <span className="blinktwice-pool__empty">
          🗑️ Drag words you don&apos;t want here. They&apos;re swapped for fresh ones next round.
        </span>
      ) : null}
      {tiles.map((tile) => (
        <DraggableMagnetTile
          key={tile.id}
          tile={tile}
          zone="trash"
          disabled={frozen}
          rotation={tileRestingTilt(tile.id)}
          onTap={onTileTap ? () => onTileTap(tile.id) : undefined}
        />
      ))}
    </div>
  );
}
