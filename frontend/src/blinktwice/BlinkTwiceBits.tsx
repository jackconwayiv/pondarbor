import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { BlinkTwicePlayer } from "./types";

/** Phone-first page tray (Closet shell pattern, narrower column). */
export function BlinkTwiceShell({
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

export function BlinkTwiceCard({ children, ...props }: BoxProps) {
  return (
    <Box bg="bg" borderWidth="1px" borderColor="border" borderRadius="xl" p="2" {...props}>
      {children}
    </Box>
  );
}

export function BlinkTwiceAvatar({
  player,
  size = "1.75rem",
}: {
  player: Pick<BlinkTwicePlayer, "avatar_emoji" | "avatar_url" | "display_name">;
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

export function BlinkTwiceError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text role="alert" color="nautical.solid" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
      {message}
    </Text>
  );
}

export function BlinkTwiceBanner({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning";
  children: ReactNode;
}) {
  const warning = tone === "warning";
  return (
    <HStack
      role="status"
      gap="2"
      px="3"
      py="2"
      borderRadius="lg"
      borderWidth="1px"
      borderColor={warning ? "nautical.solid" : "sky.border"}
      bg={warning ? "nautical.subtle" : "sky.subtle"}
    >
      <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="medium" color="fg">
        {children}
      </Text>
    </HStack>
  );
}

export function BlinkTwiceRoomCode({ code }: { code: string }) {
  return (
    <Text
      as="span"
      fontFamily="mono"
      fontWeight="bold"
      letterSpacing="0.12em"
      fontSize="lg"
      px="2"
      py="0.5"
      borderRadius="md"
      bg="gray.100"
      aria-label={`Room code ${code}`}
    >
      {code}
    </Text>
  );
}
