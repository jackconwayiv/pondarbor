import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { BlinkTwicePlayer } from "./types";
import "./blinktwice.css";

/** Phone-first page tray (Closet shell pattern, narrower column). */
export function BlinkTwiceShell({
  children,
  maxW = "lg",
  noir = true,
}: {
  children: ReactNode;
  maxW?: BoxProps["maxW"];
  /** Detective dossier styling. Turn off for standard admin surfaces. */
  noir?: boolean;
}) {
  return (
    <Stack
      flex="1"
      minH="full"
      gap="0"
      className={noir ? "blinktwice-noir" : undefined}
      {...fullBleedStackProps}
    >
      <Box flex="1" bg={noir ? "#d8ccb0" : "bg"} px={0} py={{ base: "0", md: "2" }}>
        <Box
          {...APP_SHELL_TRAY_PROPS}
          className={noir ? "blinktwice-noir__sheet" : undefined}
          maxW={maxW}
          bg={noir ? "#efe6cf" : undefined}
          borderRadius={{ base: "0", md: noir ? "sm" : "xl" }}
          borderWidth={{ base: "0", md: "1px" }}
          borderColor={noir ? "#5c5040" : undefined}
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
    <Box
      className="blinktwice-card"
      bg="#f7f0dc"
      borderWidth="1px"
      borderColor="#6b5d48"
      borderRadius="2px"
      boxShadow="0 1px 2px rgba(60, 45, 25, 0.18)"
      p="2"
      {...props}
    >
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
      bg="#e4d7b8"
      border="1px solid #6b5d48"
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
      className={warning ? "blinktwice-banner blinktwice-banner--warning" : "blinktwice-banner"}
      gap="2"
      px="3"
      py="2"
      borderRadius="2px"
      borderWidth="1px"
      borderStyle={warning ? "dashed" : "solid"}
      borderColor={warning ? "#8c2f2a" : "#6b5d48"}
      bg={warning ? "#f3dfd0" : "#f4ead2"}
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
      className="blinktwice-room-code"
      fontFamily='"Special Elite", "Courier New", Courier, monospace'
      fontWeight="bold"
      letterSpacing="0.18em"
      fontSize="lg"
      px="2"
      py="0.5"
      borderRadius="2px"
      border="3px double #8c2f2a"
      color="#8c2f2a"
      bg="#f7f0dc"
      transform="rotate(-2deg)"
      aria-label={`Room code ${code}`}
    >
      {code}
    </Text>
  );
}
