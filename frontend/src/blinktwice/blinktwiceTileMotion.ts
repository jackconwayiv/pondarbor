import { useLayoutEffect, useRef, type RefObject } from "react";

import { prefersReducedMotion } from "./blinktwiceScoreReveal";

type TileSnapshot = {
  rect: DOMRect;
  /** Position relative to the tile's pool, board, or trash, so page shifts are ignored. */
  localX: number;
  localY: number;
  width: number;
  zone: string;
  rotation: number;
  node: HTMLElement;
};

type FlightOrigin = {
  tileId: number;
  rect: DOMRect;
};

const FLIGHT_MS = 320;
const SNAP_MS = 260;
const TILT_MS = 220;

/** Layout offset of `node` from `ancestor`, ignoring transforms, rotation, and running animations. */
function offsetFrom(node: HTMLElement, stop: (el: HTMLElement) => boolean): { x: number; y: number; reached: HTMLElement | null } {
  let x = 0;
  let y = 0;
  let current: HTMLElement | null = node;
  while (current && !stop(current)) {
    x += current.offsetLeft;
    y += current.offsetTop;
    const parent: Element | null = current.offsetParent;
    current = parent instanceof HTMLElement ? parent : null;
  }
  return { x, y, reached: current };
}

/** Position of the tile relative to its zone, so page shifts do not count as movement. */
function centerWithin(node: HTMLElement, container: HTMLElement): { x: number; y: number } {
  const own = offsetFrom(node, (el) => el === container || !container.contains(el));
  let x = own.x;
  let y = own.y;
  if (own.reached !== container) {
    const zone = offsetFrom(container, (el) => el === own.reached);
    x -= zone.x;
    y -= zone.y;
  }
  return {
    x: x + node.offsetWidth / 2,
    y: y + node.offsetHeight / 2,
  };
}

function visibleTiles(root: HTMLElement): Map<number, TileSnapshot> {
  const found = new Map<number, TileSnapshot>();
  root.querySelectorAll<HTMLElement>("[data-bt-tile]").forEach((node) => {
    if (node.closest("[aria-hidden='true']")) return;
    const id = Number(node.dataset.btTile);
    if (!Number.isFinite(id)) return;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const zone = node.dataset.btZone || "";
    const container =
      node.closest<HTMLElement>(".blinktwice-board, .blinktwice-pool, .blinktwice-trash") ?? root;
    const center = centerWithin(node, container);
    found.set(id, {
      rect,
      localX: center.x,
      localY: center.y,
      width: node.offsetWidth,
      zone,
      rotation: Number(node.dataset.btRotation || 0),
      node,
    });
  });
  return found;
}

function flightKeyframes(
  dx: number,
  dy: number,
  fromRotation: number,
  toRotation: number,
  snap: boolean,
): Keyframe[] {
  const start = `translate(${dx}px, ${dy}px) rotate(${fromRotation - toRotation}deg)`;
  if (!snap) {
    return [
      { transform: start, offset: 0 },
      { transform: "translate(0, 0) rotate(0deg)", offset: 1 },
    ];
  }
  return [
    { transform: `${start} scale(1.08)`, offset: 0 },
    { transform: "translate(0, 0) rotate(0deg) scale(1.06)", offset: 0.72 },
    { transform: "translate(0, 0) rotate(0deg) scale(0.96)", offset: 0.86 },
    { transform: "translate(0, 0) rotate(0deg) scale(1)", offset: 1 },
  ];
}

/**
 * Fly magnets between the pool, board, and trash, and animate tilt changes.
 * Previous positions are read after each layout, so pool gaps stay where they are.
 */
export function useBlinkTwiceTileMotion(
  rootRef: RefObject<HTMLElement | null>,
  layoutKey: string,
  flightOriginRef: RefObject<FlightOrigin | null>,
) {
  const previousRef = useRef<Map<number, TileSnapshot>>(new Map());
  const initializedRef = useRef(false);
  const roundKeyRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const current = visibleTiles(root);
    const roundKey = layoutKey.slice(0, layoutKey.indexOf(","));
    if (roundKeyRef.current !== roundKey) {
      previousRef.current = new Map();
      roundKeyRef.current = roundKey;
    }
    const previous = previousRef.current;
    const origin = flightOriginRef.current;
    flightOriginRef.current = null;

    if (initializedRef.current && !prefersReducedMotion()) {
      for (const [id, next] of current) {
        const before = previous.get(id);
        const draggedFrom = origin && origin.tileId === id ? origin.rect : null;
        const fromRect = draggedFrom ?? before?.rect;
        if (!fromRect) continue;

        const zoneChanged = before != null && before.zone !== next.zone;
        const localDx = before ? before.localX - next.localX : 0;
        const localDy = before ? before.localY - next.localY : 0;
        // Ignore sub-pixel layout noise.
        const shifted = Math.abs(localDx) > 2 || Math.abs(localDy) > 2;
        const moved =
          draggedFrom != null
            ? Math.abs(draggedFrom.left - next.rect.left) > 1 ||
              Math.abs(draggedFrom.top - next.rect.top) > 1
            : !zoneChanged &&
              (shifted || (before != null && Math.abs(before.width - next.width) > 1));
        const tilted = before != null && Math.abs(before.rotation - next.rotation) > 0.5;
        if (!moved && !tilted && !zoneChanged) continue;
        const target = next.node;
        const fromRotation = before?.rotation ?? next.rotation;

        if (zoneChanged) {
          const clone = target.cloneNode(true) as HTMLElement;
          clone.removeAttribute("data-bt-tile");
          clone.classList.add("blinktwice-tile-flight");
          clone.style.left = `${fromRect.left}px`;
          clone.style.top = `${fromRect.top}px`;
          clone.style.width = `${fromRect.width}px`;
          clone.style.height = `${fromRect.height}px`;
          document.body.appendChild(clone);
          target.style.visibility = "hidden";
          const dx = next.rect.left - fromRect.left;
          const dy = next.rect.top - fromRect.top;
          const sx = next.rect.width / Math.max(1, fromRect.width);
          const sy = next.rect.height / Math.max(1, fromRect.height);
          const animation = clone.animate(
            [
              { transform: "translate(0, 0) scale(1)", opacity: 1 },
              {
                transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 18}px) scale(${(1 + sx) / 2}, ${(1 + sy) / 2})`,
                opacity: 1,
                offset: 0.55,
              },
              {
                transform: `translate(${dx}px, ${dy}px) scale(${sx * 1.06}, ${sy * 1.06})`,
                offset: 0.84,
              },
              { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
            ],
            { duration: FLIGHT_MS, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)", fill: "forwards" },
          );
          const finish = () => {
            clone.remove();
            target.style.visibility = "";
          };
          animation.onfinish = finish;
          animation.oncancel = finish;
          continue;
        }

        const dx = draggedFrom
          ? draggedFrom.left + draggedFrom.width / 2 - (next.rect.left + next.rect.width / 2)
          : localDx;
        const dy = draggedFrom
          ? draggedFrom.top + draggedFrom.height / 2 - (next.rect.top + next.rect.height / 2)
          : localDy;
        target.animate(
          flightKeyframes(dx, dy, fromRotation, next.rotation, moved),
          {
            duration: moved ? SNAP_MS : TILT_MS,
            easing: moved ? "cubic-bezier(0.2, 0.9, 0.3, 1.2)" : "ease-out",
          },
        );
      }
    }

    // Pool slots can fill in on the render after a tile returns from the board.
    // Keep the last position of a tile that is briefly absent so its return can still animate.
    const merged = new Map(previous);
    for (const [id, snap] of current) merged.set(id, snap);
    previousRef.current = merged;
    initializedRef.current = true;
  }, [rootRef, layoutKey, flightOriginRef]);
}

export type { FlightOrigin };
