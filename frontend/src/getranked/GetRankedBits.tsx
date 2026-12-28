import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { GetRankedPlayer } from "./types";
import "./getranked.css";

export function GetRankedShell({
  children,
  maxW = "lg",
  tv = false,
}: {
  children: ReactNode;
  maxW?: BoxProps["maxW"];
  tv?: boolean;
}) {
  return (
    <Stack
      flex="1"
      minH="full"
      gap="0"
      className={`getranked-lab${tv ? " getranked-lab--tv" : ""}`}
      {...fullBleedStackProps}
    >
      <Box flex="1" className="getranked-lab__canvas" bg="bg" px={0} py={{ base: "0", md: "2" }}>
        <Box
          {...APP_SHELL_TRAY_PROPS}
          className="getranked-lab__tray"
          maxW={maxW}
          borderRadius={{ base: "0", md: "xl" }}
          borderWidth={{ base: "0", md: "1px" }}
          boxShadow={{ base: "none", md: "sm" }}
        >
          <Stack gap="1.5" p="2">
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
      px="3"
      py="2"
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

/** Ranking scale from best to worst: sage, olive, ochre, copper, and brick. */
export const RANK_SCALE_COLORS = ["#6f8068", "#8a9448", "#b08d45", "#b47750", "#a4655b"] as const;

export const RANK_SCALE_GRADIENT = `linear-gradient(180deg, ${RANK_SCALE_COLORS.map(
  (color, i) => `${color} ${((i + 0.5) / RANK_SCALE_COLORS.length) * 100}%`,
).join(", ")})`;

/** Numbered slot badge: 1 is best, the last slot is worst. */
export function GetRankedRankBadge({
  rank,
  neutral = false,
}: {
  rank: number;
  /** Reveal readouts use a neutral grey badge. */
  neutral?: boolean;
}) {
  return (
    <Box
      as="span"
      className={`getranked-rank-badge${neutral ? " getranked-rank-badge--neutral" : ""}`}
      flexShrink={0}
      w="1.75rem"
      h="1.75rem"
      minW="1.75rem"
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      borderRadius="full"
      fontWeight="bold"
      fontSize={APP_TEXT_SIZES.helper}
      bg={neutral ? "#7d827b" : "#3d4258"}
      color="white"
    >
      {rank}
    </Box>
  );
}

/** Reveal accolade, styled like the WhatIf reveal flairs. */
export function GetRankedFlair({ children }: { children: ReactNode }) {
  return (
    <Box
      as="span"
      className="getranked-flair"
      px="3"
      py="1"
      borderRadius="full"
      bg="black"
      color="white"
      fontSize={APP_TEXT_SIZES.body}
      fontWeight="bold"
      lineHeight="1.2"
      flexShrink={0}
    >
      {children}
    </Box>
  );
}
