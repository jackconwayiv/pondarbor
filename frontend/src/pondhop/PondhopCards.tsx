import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { PondhopCard, PondhopFrog } from "./types";

function padCenter(pad: number, width: number, height: number): { x: number; y: number } {
  const idx = pad - 1;
  return {
    x: ((idx % 3) + 0.5) * (width / 3),
    y: (Math.floor(idx / 3) + 0.5) * (height / 3),
  };
}

function routeSegments(route: number[], width: number, height: number) {
  const arrow = Math.max(5, Math.min(width, height) * 0.16);
  return route.slice(0, -1).map((pad, index) => {
    const from = padCenter(pad, width, height);
    const to = padCenter(route[index + 1], width, height);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const tip = to;
    const base = { x: tip.x - ux * arrow, y: tip.y - uy * arrow };
    const wing = arrow * 0.48;
    const left = { x: base.x - uy * wing, y: base.y + ux * wing };
    const right = { x: base.x + uy * wing, y: base.y - ux * wing };
    return {
      key: `${pad}-${route[index + 1]}-${index}`,
      line: { x1: from.x, y1: from.y, x2: base.x, y2: base.y },
      head: `${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`,
    };
  });
}

function MiniGrid({
  route,
  formation,
}: {
  route?: number[];
  formation?: number[];
}) {
  const routeRef = useRef<HTMLDivElement>(null);
  const [routeSize, setRouteSize] = useState({ w: 0, h: 0 });
  const start = route?.[0];
  const segments =
    route && route.length > 1 && routeSize.w > 0 && routeSize.h > 0
      ? routeSegments(route, routeSize.w, routeSize.h)
      : [];

  useLayoutEffect(() => {
    const el = routeRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setRouteSize({ w: Math.max(0, rect.width - padX), h: Math.max(0, rect.height - padY) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div className="pondhop-frog__route" aria-hidden ref={routeRef}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((pad) => (
          <span
            key={`r-${pad}`}
            className={[
              "pondhop-node",
              route?.includes(pad) && pad !== start ? "pondhop-node--stop" : "",
              pad === start ? "pondhop-node--start" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {pad === start ? "🐸" : null}
          </span>
        ))}
        {segments.length ? (
          <svg
            className="pondhop-route-line"
            viewBox={`0 0 ${routeSize.w} ${routeSize.h}`}
            preserveAspectRatio="none"
          >
            {segments.map((segment) => (
              <g key={segment.key}>
                <line
                  x1={segment.line.x1}
                  y1={segment.line.y1}
                  x2={segment.line.x2}
                  y2={segment.line.y2}
                  stroke="#2f6b1f"
                  strokeWidth={Math.max(1.6, Math.min(routeSize.w, routeSize.h) * 0.045)}
                  strokeLinecap="round"
                />
                <polygon points={segment.head} fill="#2f6b1f" />
              </g>
            ))}
          </svg>
        ) : null}
      </div>
      <div className="pondhop-frog__mid">
        <span>🐸</span>
      </div>
      <div className="pondhop-frog__form" aria-hidden>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((pad) => (
          <span key={`f-${pad}`} className="pondhop-oval">
            {formation?.includes(pad) ? "✓" : ""}
          </span>
        ))}
      </div>
    </>
  );
}

export function FrogCardView({
  card,
  mine,
  large,
}: {
  card: PondhopCard;
  mine: boolean;
  large?: boolean;
}) {
  return (
    <div
      className={["pondhop-frog", mine ? "" : "pondhop-frog--opp", large ? "pondhop-frog--lg" : ""]
        .filter(Boolean)
        .join(" ")}
    >
      <MiniGrid route={card.route} formation={card.formation} />
    </div>
  );
}

export function FlyCardView({ mine, large }: { mine?: boolean; large?: boolean }) {
  return (
    <div
      className={["pondhop-fly", mine === false ? "pondhop-fly--opp" : "", large ? "pondhop-fly--lg" : ""]
        .filter(Boolean)
        .join(" ")}
    >
      🪰
    </div>
  );
}

export function ScoreBackView({ points, mine }: { points: number; mine: boolean }) {
  return <div className={["pondhop-back", mine ? "" : "pondhop-back--opp"].join(" ")}>{points}</div>;
}

export function ShoreFrogButton({
  frog,
  mine,
  selected,
  flying,
  dragId,
  onClick,
}: {
  frog: PondhopFrog;
  mine: boolean;
  selected?: boolean;
  flying?: boolean;
  dragId?: string;
  onClick?: () => void;
}) {
  const drag = useDraggable({
    id: dragId ?? `shore-static-${frog.card.id}`,
    disabled: !dragId,
  });
  const style: CSSProperties | undefined = drag.transform
    ? { transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`, zIndex: 4 }
    : undefined;
  return (
    <button
      ref={dragId ? drag.setNodeRef : undefined}
      type="button"
      data-ph-card={frog.card.id}
      className={[
        "pondhop-shore-card",
        selected ? "pondhop-shore-card--selected" : "",
        flying ? "pondhop-card--flying" : "",
        drag.isDragging ? "pondhop-card--dragging" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={style}
      onClick={onClick}
      {...(dragId ? drag.listeners : {})}
      {...(dragId ? drag.attributes : {})}
    >
      <FrogCardView card={frog.card} mine={mine} />
    </button>
  );
}

export function PondhopHandCard({
  card,
  selected,
  blocked,
  flying,
  dragId,
  onClick,
}: {
  card: PondhopCard;
  selected?: boolean;
  blocked?: boolean;
  flying?: boolean;
  dragId?: string;
  onClick?: () => void;
}) {
  const drag = useDraggable({
    id: dragId ?? `hand-static-${card.id}`,
    disabled: !dragId,
  });
  const style: CSSProperties | undefined = drag.transform
    ? { transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`, zIndex: 4 }
    : undefined;
  return (
    <button
      ref={dragId ? drag.setNodeRef : undefined}
      type="button"
      data-ph-card={card.id}
      className={[
        "pondhop-hand-card",
        selected ? "pondhop-hand-card--selected" : "",
        blocked ? "pondhop-hand-card--blocked" : "",
        flying ? "pondhop-card--flying" : "",
        drag.isDragging ? "pondhop-card--dragging" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={style}
      onClick={onClick}
      {...(dragId ? drag.listeners : {})}
      {...(dragId ? drag.attributes : {})}
    >
      <FrogCardView card={card} mine />
    </button>
  );
}

export function PondhopDropZone({
  id,
  zone,
  className,
  children,
}: {
  id: string;
  zone: string;
  className?: string;
  children: ReactNode;
}) {
  const drop = useDroppable({ id });
  return (
    <div
      ref={drop.setNodeRef}
      data-ph-zone={zone}
      className={[className, drop.isOver ? "pondhop-drop--over" : ""].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}
