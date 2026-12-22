import { useDraggable } from "@dnd-kit/core";
import type { CSSProperties } from "react";

import type { BlinkTwiceTile, BlinkTwiceTileZone } from "./types";
import "./blinktwice.css";

const VARIANT_COUNT = 8;

/** Stable per-tile look so the same magnet always reads the same on every phone. */
export function tileVariant(tileId: number): number {
  return Math.abs(Math.imul(tileId, 2654435761)) % VARIANT_COUNT;
}

/** Small resting tilt for tiles sitting in the pool / trash. */
export function tileRestingTilt(tileId: number): number {
  return (Math.abs(Math.imul(tileId, 40503)) % 7) - 3;
}

export type BlinkTwiceDragData = {
  tileId: number;
  from: BlinkTwiceTileZone;
};

export function tileDragId(tileId: number): string {
  return `tile-${tileId}`;
}

type MagnetTileProps = {
  tile: BlinkTwiceTile;
  rotation?: number;
  showCategory?: boolean;
  selected?: boolean;
  className?: string;
  style?: CSSProperties;
};

/** Visual-only magnet (no drag). */
export function MagnetTile({
  tile,
  rotation,
  showCategory = false,
  selected = false,
  className = "",
  style,
}: MagnetTileProps) {
  const classes = [
    "blinktwice-tile",
    `blinktwice-tile--v${tileVariant(tile.id)}`,
    selected ? "blinktwice-tile--selected" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span
      className={classes}
      data-hint={showCategory ? tile.category : undefined}
      style={{
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
        ...style,
      }}
    >
      {tile.text}
    </span>
  );
}

type DraggableMagnetTileProps = MagnetTileProps & {
  zone: BlinkTwiceTileZone;
  disabled?: boolean;
  onTap?: () => void;
  /** Rotation applied by a parent, used only to animate tilt changes. */
  rotationForMotion?: number;
};

export function DraggableMagnetTile({
  tile,
  zone,
  disabled = false,
  onTap,
  rotation,
  showCategory,
  selected,
  style,
  rotationForMotion,
}: DraggableMagnetTileProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: tileDragId(tile.id),
    data: { tileId: tile.id, from: zone } satisfies BlinkTwiceDragData,
    disabled,
  });
  return (
    <span
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      data-bt-tile={tile.id}
      data-bt-zone={zone}
      data-bt-rotation={rotationForMotion ?? rotation ?? 0}
      role="button"
      aria-label={`${tile.text} (${tile.category})`}
      onClick={disabled ? undefined : onTap}
      style={{ display: "inline-block", outline: "none" }}
    >
      <MagnetTile
        tile={tile}
        rotation={rotation}
        showCategory={showCategory}
        selected={selected}
        className={[
          isDragging ? "blinktwice-tile--dragging" : "",
          disabled ? "blinktwice-tile--static" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={style}
      />
    </span>
  );
}
