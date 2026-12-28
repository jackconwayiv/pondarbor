import { Box, HStack, Image, Stack, Text, type BoxProps } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { fullBleedStackProps } from "../responsive";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES } from "../theme/typography";
import type { OnesEnoughPlayer } from "./types";
import "./onesenough.css";

export function OnesEnoughShell({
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
      className={`onesenough-court${tv ? " onesenough-court--tv" : ""}`}
      {...fullBleedStackProps}
    >
      <Box
        flex="1"
        className="onesenough-court__canvas"
        px={{ base: "6px", md: "10px" }}
        py={{ base: "6px", md: "10px" }}
      >
        <Box
          {...APP_SHELL_TRAY_PROPS}
          className="onesenough-court__tray"
          maxW={maxW}
        >
          <Stack gap="3" p={{ base: "3", md: "4" }}>
            {children}
          </Stack>
        </Box>
      </Box>
    </Stack>
  );
}

export function OnesEnoughCard({ children, className, ...props }: BoxProps) {
  return (
    <Box
      className={["onesenough-card", className].filter(Boolean).join(" ")}
      bg="bg"
      borderWidth="1px"
      borderColor="border"
      borderRadius="xl"
      p="4"
      {...props}
    >
      {children}
    </Box>
  );
}

export function OnesEnoughAvatar({
  player,
  size = "1.75rem",
}: {
  player: Pick<OnesEnoughPlayer, "avatar_emoji" | "avatar_url" | "display_name">;
  size?: string;
}) {
  if (player.avatar_url) {
    return (
      <Image
        className="onesenough-avatar"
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
      className="onesenough-avatar"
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

export function OnesEnoughError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text role="alert" color="nautical.solid" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
      {message}
    </Text>
  );
}

export function OnesEnoughBanner({
  tone = "info",
  outcome = false,
  children,
}: {
  tone?: "info" | "warning" | "success";
  /** Full-width inverted treatment for round outcomes. */
  outcome?: boolean;
  children: ReactNode;
}) {
  const classes = [
    "onesenough-banner",
    tone === "warning" ? "onesenough-banner--warning" : "",
    tone === "success" ? "onesenough-banner--success" : "",
    outcome ? "onesenough-banner--outcome" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <HStack
      role="status"
      className={classes}
      gap="2"
      px="3"
      py="2"
      borderRadius="lg"
      borderWidth="1px"
    >
      <Text fontSize={outcome ? "inherit" : APP_TEXT_SIZES.helper} fontWeight={outcome ? undefined : "medium"}>
        {children}
      </Text>
    </HStack>
  );
}

export function OnesEnoughRoomCode({ code }: { code: string }) {
  return (
    <Text as="span" className="onesenough-room-code" aria-label={`Room code ${code}`}>
      {code}
    </Text>
  );
}
