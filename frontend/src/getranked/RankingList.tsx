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
import type { ReactNode } from "react";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { GetRankedRankBadge, rankSlotStyle } from "./GetRankedBits";
import type { GetRankedCard } from "./types";

const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 });

type RowProps = {
  card: GetRankedCard;
  index: number;
  count: number;
  disabled: boolean;
  actions?: ReactNode;
  onMove: (from: number, to: number) => void;
};

function SortableRow({ card, index, count, disabled, actions, onMove }: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: card.topic_id, disabled });

  const slot = rankSlotStyle(index, count);

  return (
    <HStack
      ref={setNodeRef}
      className={`getranked-slot${isDragging ? " getranked-slot--dragging" : ""}`}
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
      style={{ transform: CSS.Transform.toString(transform), transition }}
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
}: {
  /** Cards in their current best→worst order. */
  cards: GetRankedCard[];
  onReorder?: (ids: number[]) => void;
  disabled?: boolean;
  renderActions?: (card: GetRankedCard, index: number) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = cards.map((c) => c.topic_id);
  const locked = disabled || !onReorder;

  function move(from: number, to: number) {
    if (locked || to < 0 || to >= ids.length || from === to) return;
    onReorder?.(arrayMove(ids, from, to));
  }

  function handleDragEnd(event: DragEndEvent) {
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
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <Stack gap="2">
            {cards.map((card, index) => (
              <SortableRow
                key={card.topic_id}
                card={card}
                index={index}
                count={cards.length}
                disabled={locked}
                actions={renderActions?.(card, index)}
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
}: {
  cards: GetRankedCard[];
  tones?: ("match" | "miss" | undefined)[];
  notes?: (ReactNode | null)[];
}) {
  return (
    <Stack gap="1.5">
      {cards.map((card, index) => {
        const slot = rankSlotStyle(index, cards.length);
        return (
        <HStack
          key={card.topic_id}
          className="getranked-slot"
          gap="2"
          px="2"
          py="1.5"
          bg={slot.bg}
          color="gray.900"
          borderWidth={tones?.[index] ? "2px" : "1px"}
          borderColor={
            tones?.[index] === "match"
              ? "green.700"
              : tones?.[index] === "miss"
                ? "red.600"
                : slot.border
          }
          borderRadius="lg"
          align="flex-start"
        >
          <GetRankedRankBadge rank={index + 1} tone={tones?.[index]} count={cards.length} />
          <Stack gap="0" flex="1" minW={0}>
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {card.text}
            </Text>
            {notes?.[index] ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="gray.700">
                {notes[index]}
              </Text>
            ) : null}
          </Stack>
          {tones?.[index] ? (
            <Text className="getranked-tone" fontSize={APP_TEXT_SIZES.helper} fontWeight="semibold">
              {tones[index] === "match" ? "Match" : "Miss"}
            </Text>
          ) : null}
        </HStack>
        );
      })}
    </Stack>
  );
}
