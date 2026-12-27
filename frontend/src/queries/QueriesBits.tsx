import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { QueriesPlayer } from "./types";
import "./queries.css";

export function QueriesShell({
  children,
  maxW = "lg",
}: {
  children: ReactNode;
  maxW?: BoxProps["maxW"];
}) {
  return (
    <Stack flex="1" minH="full" gap="0" className="queries-bakery" {...fullBleedStackProps}>
      <Box flex="1" className="queries-bakery__canvas" px={0} py={{ base: "0", md: "2" }}>
        <Box
          {...APP_SHELL_TRAY_PROPS}
          className="queries-bakery__tray"
          maxW={maxW}
          borderRadius={{ base: "0", md: "xl" }}
          borderWidth={{ base: "0", md: "1px" }}
        >
          <Stack gap="2" p="2">
            {children}
          </Stack>
        </Box>
      </Box>
    </Stack>
  );
}

export function QueriesCard({ children, ...props }: BoxProps) {
  return (
    <Box className="queries-card" p="3" {...props}>
      {children}
    </Box>
  );
}

export function QueriesAvatar({
  player,
  size = "1.75rem",
}: {
  player: Pick<QueriesPlayer, "avatar_emoji" | "display_name"> & { avatar_url?: string };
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
        className="queries-avatar"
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
      className="queries-avatar"
      fontSize={`calc(${size} * 0.6)`}
      aria-hidden
    >
      {player.avatar_emoji}
    </Box>
  );
}

export function QueriesError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text role="alert" className="queries-error" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
      {message}
    </Text>
  );
}

export function QueriesBanner({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <HStack role="status" className="queries-banner" gap="2" px="3" py="2">
      <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="medium">
        {children}
      </Text>
    </HStack>
  );
}

export function QueriesRoomCode({ code }: { code: string }) {
  return (
    <Text as="span" className="queries-room-code">
      {code}
    </Text>
  );
}
