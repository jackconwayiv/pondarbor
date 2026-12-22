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

/** Read-only ranked list with optional per-slot match/miss tones and a note under each row. */
export function RankedReadout({
  cards,
  tones,
  notes,
  motion,
  role = "guess",
  pairStarts,
}: {
  cards: GetRankedCard[];
  tones?: ("match" | "miss" | undefined)[];
  notes?: (ReactNode | null)[];
  /** Reveal sequence state. Omit to show the list without animation. */
  motion?: RevealMotion;
  /** The Subject's ranking settles first; guesses follow and show Match and Miss. */
  role?: "subject" | "guess";
  /** For each slot, whether it and the next slot form a matching neighboring pair. */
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
        const slot = rankSlotStyle(index, cards.length);
        const tone = tones?.[index];
        const toneShown = !tone || !animate || motion.toneVisible(index);
        const shownTone = toneShown ? tone : undefined;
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
          borderColor={
            shownTone === "match"
              ? "green.700"
              : shownTone === "miss"
                ? "red.600"
                : slot.border
          }
          borderRadius="lg"
          align="flex-start"
        >
          <GetRankedRankBadge rank={index + 1} tone={shownTone} count={cards.length} />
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
          {shownTone ? (
            <Text
              className={`getranked-tone${animate ? " getranked-tone--in" : ""}`}
              fontSize={APP_TEXT_SIZES.helper}
              fontWeight="semibold"
            >
              {shownTone === "match" ? "Match" : "Miss"}
            </Text>
          ) : null}
        </HStack>
        );
      })}
    </Stack>
  );
}
