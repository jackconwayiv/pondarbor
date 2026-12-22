import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Box, HStack, Stack, Text } from "@chakra-ui/react";
import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from "react";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { GetRankedRankBadge, rankSlotStyle } from "./GetRankedBits";
import {
  PAIR_HIGHLIGHT_MS,
  PAIR_START_MS,
  SUBJECT_SLOT_IN_MS,
  SUBJECT_SLOT_STAGGER_MS,
  GUESS_IN_MS,
  GUESS_START_MS,
  TONE_IN_MS,
  TONE_STAGGER_MS,
  TONE_START_MS,
  useFlipMotion,
  type RevealMotion,
  type RevealTone,
} from "./getrankedRevealAnimation";
import type { GetRankedCard } from "./types";

const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 });

type RowProps = {
  card: GetRankedCard;
  index: number;
  count: number;
  disabled: boolean;
  actions?: ReactNode;
  deal: boolean;
  onMove: (from: number, to: number) => void;
};

function SortableRow({ card, index, count, disabled, actions, deal, onMove }: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: card.topic_id, disabled });

  const slot = rankSlotStyle(index, count);

  return (
    <HStack
      ref={setNodeRef}
      data-gr-flip={card.topic_id}
      className={`getranked-slot${isDragging ? " getranked-slot--dragging" : ""}${deal ? " getranked-slot--deal" : ""}`}
      style={
        {
          transform: CSS.Transform.toString(transform),
          transition,
          "--gr-delay": `${index * 70}ms`,
        } as CSSProperties
      }
      gap="2"
      px="2"
      py="2"
      minH="3.25rem"
      bg={slot.bg}
      borderWidth="1px"
      borderColor={isDragging ? "lilypad.solid" : slot.border}
      borderRadius="lg"
      color="gray.900"
      boxShadow={isDragging ? "md" : "none"}
      position="relative"
      zIndex={isDragging ? 1 : undefined}
    >
      <GetRankedRankBadge rank={index + 1} count={count} />
      <Text flex="1" minW={0} fontSize={APP_TEXT_SIZES.body} fontWeight="semibold" lineHeight="short">
        {card.text}
      </Text>
      {actions}
      {disabled ? null : (
        <>
          <Stack gap="0.5">
            <PondButton
              size="2xs"
              variant="ghost"
              className="getranked-button-ghost"
              aria-label={`Move ${card.text} up`}
              disabled={index === 0}
              onClick={() => onMove(index, index - 1)}
            >
              ▲
            </PondButton>
            <PondButton
              size="2xs"
              variant="ghost"
              className="getranked-button-ghost"
              aria-label={`Move ${card.text} down`}
              disabled={index === count - 1}
              onClick={() => onMove(index, index + 1)}
            >
              ▼
            </PondButton>
          </Stack>
          <Box
            ref={setActivatorNodeRef}
            as="button"
            aria-label={`Drag ${card.text}`}
            px="2"
            py="2"
            fontSize="lg"
            lineHeight="1"
            color="fg.muted"
            cursor={isDragging ? "grabbing" : "grab"}
            touchAction="none"
            userSelect="none"
            {...attributes}
            {...listeners}
            className="getranked-drag"
          >
            ⠿
          </Box>
        </>
      )}
    </HStack>
  );
}

export default function RankingList({
  cards,
  onReorder,
  disabled = false,
  renderActions,
  dealKey,
}: {
  /** Cards in their current best→worst order. */
  cards: GetRankedCard[];
  onReorder?: (ids: number[]) => void;
  disabled?: boolean;
  renderActions?: (card: GetRankedCard, index: number) => ReactNode;
  /** Changes when a new round is dealt, so the cards settle in again. */
  dealKey?: string;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = cards.map((c) => c.topic_id);
  const locked = disabled || !onReorder;
  const listRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [deal, setDeal] = useState(() => dealKey != null);
  const dealKeyRef = useRef(dealKey);
  if (dealKeyRef.current !== dealKey) {
    dealKeyRef.current = dealKey;
    setDeal(dealKey != null);
  }
  const skipFlip = useCallback(
    () => draggingRef.current || !!listRef.current?.querySelector(".getranked-slot--dragging"),
    [],
  );
  useFlipMotion(listRef, `${dealKey ?? ""}|${ids.join(",")}`, true, skipFlip);

  function move(from: number, to: number) {
    if (locked || to < 0 || to >= ids.length || from === to) return;
    onReorder?.(arrayMove(ids, from, to));
  }

  function handleDragEnd(event: DragEndEvent) {
    draggingRef.current = false;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    move(ids.indexOf(Number(active.id)), ids.indexOf(Number(over.id)));
  }

  return (
    <Stack gap="1">
      <Text className="getranked-slot-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted" fontWeight="medium">
        🙂 1 · Best
      </Text>
      <DndContext
        key={dealKey}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragStart={() => {
          draggingRef.current = true;
          setDeal(false);
        }}
        onDragCancel={() => {
          draggingRef.current = false;
        }}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <Stack
            ref={listRef}
            gap="2"
            onAnimationEnd={(event) => {
              const rows = listRef.current?.querySelectorAll(".getranked-slot--deal");
              if (
                event.animationName === "getranked-deal" &&
                rows &&
                event.target === rows[rows.length - 1]
              ) {
                setDeal(false);
              }
            }}
          >
            {cards.map((card, index) => (
              <SortableRow
                key={card.topic_id}
                card={card}
                index={index}
                count={cards.length}
                disabled={locked}
                actions={renderActions?.(card, index)}
                deal={deal}
                onMove={move}
              />
            ))}
          </Stack>
        </SortableContext>
      </DndContext>
      <Text className="getranked-slot-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted" fontWeight="medium">
        ☹️ {cards.length} · Worst
      </Text>
    </Stack>
  );
}

const REVEAL_TONE_STYLES: Record<RevealTone, { bg: string; border: string }> = {
  match: { bg: "#cfe3c4", border: "#4f7046" },
  run: { bg: "#f3e3a6", border: "#b08d2e" },
  miss: { bg: "#ecc5bd", border: "#9a4a40" },
};

const REVEAL_NEUTRAL = { bg: "#eeeae1", border: "#b9b6ad" };

function RevealIcon({ tone }: { tone: RevealTone }) {
  if (tone === "run") return null;
  if (tone === "match") {
    return (
      <Box
        as="span"
        className="getranked-result-icon getranked-result-icon--match"
        role="img"
        aria-label="Correct"
        title="Correct"
      >
        <svg viewBox="0 0 24 24" width="1.35rem" height="1.35rem" aria-hidden>
          <path
            d="M5 12.5l4.5 4.5L19 7.5"
            fill="none"
            stroke="#2f6b32"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </Box>
    );
  }
  return (
    <Box
      as="span"
      className="getranked-result-icon getranked-result-icon--miss"
      role="img"
      aria-label="Incorrect"
      title="Incorrect"
    >
      <svg viewBox="0 0 24 24" width="1.35rem" height="1.35rem" aria-hidden>
        <circle cx="12" cy="12" r="8.5" fill="none" stroke="#a3342b" strokeWidth="2.5" />
        <path d="M6.2 17.8L17.8 6.2" stroke="#a3342b" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </Box>
  );
}

/** Read-only ranked list for the reveal, with optional result colors and a note under each row. */
export function RankedReadout({
  cards,
  tones,
  notes,
  motion,
  role = "guess",
  pairStarts,
}: {
  cards: GetRankedCard[];
  tones?: (RevealTone | undefined)[];
  notes?: (ReactNode | null)[];
  /** Reveal sequence state. Omit to show the list without animation. */
  motion?: RevealMotion;
  /** The Subject's ranking settles first; guesses follow and show their result colors. */
  role?: "subject" | "guess";
  /** For each slot, whether it and the next slot belong to a correct sequential run. */
  pairStarts?: boolean[];
}) {
  const animate = !!motion?.animate;
  const listHidden = animate && role === "guess" && !motion.guessesVisible;
  return (
    <Stack
      gap="1.5"
      className={`getranked-readout-list${animate ? " getranked-readout-list--animate" : ""}${listHidden ? " getranked-readout-list--pending" : ""}`}
    >
      {cards.map((card, index) => {
        const tone = role === "guess" ? tones?.[index] : undefined;
        const toneShown = !tone || !animate || motion.toneVisible(index);
        const shownTone = toneShown ? tone : undefined;
        const slot = shownTone ? REVEAL_TONE_STYLES[shownTone] : REVEAL_NEUTRAL;
        const rowHidden = animate && role === "subject" && !motion.subjectVisible(index);
        const pair = !!pairStarts?.[index];
        const classes = [
          "getranked-slot",
          animate && role === "subject" ? "getranked-slot--settle" : "",
          rowHidden ? "getranked-slot--pending" : "",
          animate && tone && toneShown ? "getranked-slot--tone-in" : "",
          pair ? "getranked-slot--pair" : "",
          pair && animate && motion.pairVisible ? "getranked-slot--pair-flash" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const delays = {
          "--gr-delay":
            role === "subject"
              ? `${index * SUBJECT_SLOT_STAGGER_MS}ms`
              : `${GUESS_START_MS}ms`,
          "--gr-duration": `${role === "subject" ? SUBJECT_SLOT_IN_MS : GUESS_IN_MS}ms`,
          "--gr-tone-delay": `${TONE_START_MS + index * TONE_STAGGER_MS}ms`,
          "--gr-tone-duration": `${TONE_IN_MS}ms`,
          "--gr-pair-delay": `${PAIR_START_MS}ms`,
          "--gr-pair-duration": `${PAIR_HIGHLIGHT_MS}ms`,
        } as CSSProperties;
        return (
        <HStack
          key={card.topic_id}
          className={classes}
          style={delays}
          gap="2"
          px="2"
          py="1.5"
          bg={slot.bg}
          color="gray.900"
          borderWidth={shownTone ? "2px" : "1px"}
          borderColor={slot.border}
          borderRadius="lg"
          align="center"
          position="relative"
          data-tone={shownTone}
        >
          <GetRankedRankBadge rank={index + 1} count={cards.length} neutral />
          <Stack gap="0" flex="1" minW={0}>
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {card.text}
            </Text>
            {notes?.[index] && toneShown ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="gray.700">
                {notes[index]}
              </Text>
            ) : null}
          </Stack>
          {shownTone && shownTone !== "run" ? (
            <Box className={animate ? "getranked-tone--in" : ""} display="inline-flex" flexShrink={0}>
              <RevealIcon tone={shownTone} />
            </Box>
          ) : null}
        </HStack>
        );
      })}
    </Stack>
  );
}
