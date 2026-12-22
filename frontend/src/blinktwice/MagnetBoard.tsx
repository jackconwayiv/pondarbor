import { useDroppable } from "@dnd-kit/core";

import { DraggableMagnetTile, MagnetTile } from "./MagnetTile";
import type { BlinkTwiceBoardTile } from "./types";
import "./blinktwice.css";

export const BOARD_DROP_ID = "zone-board";

function slotStyle(tile: BlinkTwiceBoardTile) {
  return {
    left: `${tile.x * 100}%`,
    top: `${tile.y * 100}%`,
    transform: `translate(-50%, -50%) rotate(${tile.rotation ?? 0}deg)`,
  };
}

type MagnetBoardViewProps = {
  tiles: BlinkTwiceBoardTile[];
  emptyLabel?: string;
};

/** Read-only board (reading, ranking, results). */
export function MagnetBoardView({ tiles, emptyLabel }: MagnetBoardViewProps) {
  return (
    <div className="blinktwice-board blinktwice-board--locked">
      {tiles.length === 0 && emptyLabel ? (
        <div className="blinktwice-board__empty">{emptyLabel}</div>
      ) : null}
      {tiles.map((tile) => (
        <div
          key={tile.id}
          className="blinktwice-board__slot"
          style={slotStyle(tile)}
          data-bt-tile={tile.id}
          data-bt-zone="board"
          data-bt-rotation={tile.rotation ?? 0}
        >
          <MagnetTile tile={tile} className="blinktwice-tile--static" />
        </div>
      ))}
    </div>
  );
}

type MagnetBoardProps = {
  tiles: BlinkTwiceBoardTile[];
  selectedTileId: number | null;
  onTileTap: (tileId: number) => void;
  disabled?: boolean;
};

/** Droppable compose board; tiles are free-positioned by their normalized centers. */
export function MagnetBoard({ tiles, selectedTileId, onTileTap, disabled = false }: MagnetBoardProps) {
  const { setNodeRef, isOver } = useDroppable({ id: BOARD_DROP_ID, disabled });
  return (
    <div
      ref={setNodeRef}
      className={`blinktwice-board${isOver ? " blinktwice-board--over" : ""}`}
      aria-label="Your magnet board"
    >
      {tiles.length === 0 ? (
        <div className="blinktwice-board__empty">Drag words here to write your note</div>
      ) : null}
      {tiles.map((tile) => (
        <div
          key={tile.id}
          className="blinktwice-board__slot"
          style={{ ...slotStyle(tile), zIndex: tile.id === selectedTileId ? 2 : 1 }}
        >
          <DraggableMagnetTile
            tile={tile}
            zone="board"
            rotationForMotion={tile.rotation ?? 0}
            disabled={disabled}
            selected={tile.id === selectedTileId}
            onTap={() => onTileTap(tile.id)}
          />
        </div>
      ))}
    </div>
  );
}
