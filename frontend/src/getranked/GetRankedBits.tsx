import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { GetRankedPlayer } from "./types";
import "./getranked.css";

export function GetRankedShell({
  children,
  maxW = "lg",
}: {
  children: ReactNode;
  maxW?: BoxProps["maxW"];
}) {
  return (
    <Stack flex="1" minH="full" gap="0" className="getranked-lab" {...fullBleedStackProps}>
      <Box flex="1" className="getranked-lab__canvas" bg="bg" px={0} py={{ base: "0", md: "2" }}>
        <Box
          {...APP_SHELL_TRAY_PROPS}
          className="getranked-lab__tray"
          maxW={maxW}
          borderRadius={{ base: "0", md: "xl" }}
          borderWidth={{ base: "0", md: "1px" }}
          boxShadow={{ base: "none", md: "sm" }}
        >
          <Stack gap="2" p="2">
            {children}
          </Stack>
        </Box>
      </Box>
    </Stack>
  );
}

export function GetRankedCard({ children, ...props }: BoxProps) {
  return (
    <Box
      className="getranked-panel"
      bg="bg"
      borderWidth="1px"
      borderColor="border"
      borderRadius="xl"
      p="3"
      {...props}
    >
      {children}
    </Box>
  );
}

export function GetRankedAvatar({
  player,
  size = "1.75rem",
}: {
  player: Pick<GetRankedPlayer, "avatar_emoji" | "display_name"> & { avatar_url?: string };
  size?: string;
}) {
  if (player.avatar_url) {
    return (
      <Image
        src={player.avatar_url}
        alt=""
        w={size}
        h={size}
        minW={size}
        borderRadius="full"
        className="getranked-avatar"
        objectFit="cover"
      />
    );
  }
  return (
    <Box
      as="span"
      w={size}
      h={size}
      minW={size}
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      borderRadius="full"
      className="getranked-avatar"
      bg="gray.100"
      fontSize={`calc(${size} * 0.6)`}
      aria-hidden
    >
      {player.avatar_emoji}
    </Box>
  );
}

export function GetRankedError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text role="alert" color="nautical.solid" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
      {message}
    </Text>
  );
}

export function GetRankedBanner({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning" | "success";
  children: ReactNode;
}) {
  const warning = tone === "warning";
  const success = tone === "success";
  return (
    <HStack
      role="status"
      className={`getranked-status getranked-status--${tone}`}
      gap="2"
      px="3"
      py="2"
      borderRadius="lg"
      borderWidth="1px"
      borderColor={warning ? "nautical.solid" : success ? "lilypad.solid" : "sky.border"}
      bg={warning ? "nautical.subtle" : success ? "lilypad.subtle" : "sky.subtle"}
    >
      <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="medium" color="fg">
        {children}
      </Text>
    </HStack>
  );
}

export function GetRankedRoomCode({ code }: { code: string }) {
  return (
    <Text
      as="span"
      className="getranked-readout"
      fontFamily="mono"
      fontWeight="bold"
      fontSize="xl"
      letterSpacing="0.15em"
      px="2"
      py="1"
      borderRadius="md"
      bg="bg.muted"
    >
      {code}
    </Text>
  );
}

/** Slot colors from best (green) to worst (red), muted to sage, olive, ochre, copper, and brick. */
export const RANK_SLOT_STYLES = [
  { bg: "#d5dfcb", border: "#6f8068", badge: "#536348" },
  { bg: "#e0e3c2", border: "#8a9448", badge: "#65702d" },
  { bg: "#eadfbd", border: "#b08d45", badge: "#86672b" },
  { bg: "#e8d0bc", border: "#b47750", badge: "#8b5535" },
  { bg: "#e4c8c0", border: "#a4655b", badge: "#7e443d" },
] as const;

export function rankSlotStyle(index: number, count = 5) {
  if (count <= 1) return RANK_SLOT_STYLES[0];
  const slot = Math.round((index / (count - 1)) * (RANK_SLOT_STYLES.length - 1));
  return RANK_SLOT_STYLES[Math.min(RANK_SLOT_STYLES.length - 1, Math.max(0, slot))];
}

export function rankSlotEmoji(index: number, count = 5): string {
  if (index === 0) return "🙂";
  if (index === count - 1) return "☹️";
  return "";
}

/** Numbered slot badge: 1 is best, the last slot is worst. */
export function GetRankedRankBadge({
  rank,
  tone,
  count = 5,
}: {
  rank: number;
  tone?: "match" | "miss";
  count?: number;
}) {
  const slot = rankSlotStyle(rank - 1, count);
  const emoji = rankSlotEmoji(rank - 1, count);
  return (
    <HStack gap="1" flexShrink={0}>
      <Box
        as="span"
        className={`getranked-rank-badge${tone ? ` getranked-rank-badge--${tone}` : ""}`}
        w="1.75rem"
        h="1.75rem"
        minW="1.75rem"
        display="inline-flex"
        alignItems="center"
        justifyContent="center"
        borderRadius="full"
        fontWeight="bold"
        fontSize={APP_TEXT_SIZES.helper}
        bg={slot.badge}
        color="white"
        borderWidth={tone ? "2px" : "0"}
        borderColor={tone === "match" ? "green.800" : tone === "miss" ? "red.800" : "transparent"}
      >
        {rank}
      </Box>
      {emoji ? (
        <Text as="span" aria-label={rank === 1 ? "Best" : "Worst"} fontSize="md" lineHeight="1">
          {emoji}
        </Text>
      ) : null}
    </HStack>
  );
}
