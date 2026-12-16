import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { GetRankedPlayer } from "./types";

export function GetRankedShell({
  children,
  maxW = "lg",
}: {
  children: ReactNode;
  maxW?: BoxProps["maxW"];
}) {
  return (
    <Stack flex="1" minH="full" gap="0" {...fullBleedStackProps}>
      <Box flex="1" bg="bg" px={0} py={{ base: "0", md: "2" }}>
        <Box
          {...APP_SHELL_TRAY_PROPS}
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
    <Box bg="bg" borderWidth="1px" borderColor="border" borderRadius="xl" p="3" {...props}>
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

/** Numbered slot badge: 1 is best, the last slot is worst. */
export function GetRankedRankBadge({ rank, tone }: { rank: number; tone?: "match" | "miss" }) {
  return (
    <Box
      as="span"
      w="1.75rem"
      h="1.75rem"
      minW="1.75rem"
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      borderRadius="full"
      fontWeight="bold"
      fontSize={APP_TEXT_SIZES.helper}
      bg={tone === "match" ? "lilypad.solid" : tone === "miss" ? "nautical.subtle" : "bg.muted"}
      color={tone === "match" ? "white" : "fg"}
    >
      {rank}
    </Box>
  );
}
