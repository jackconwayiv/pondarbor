import { Text } from "@chakra-ui/react";

import { APP_TEXT_SIZES } from "../theme/typography";
import { useChangePulse } from "./getrankedRevealAnimation";

export function GetRankedProgressStatus({ done, label }: { done: boolean; label: string }) {
  const pulse = useChangePulse(done);
  return (
    <Text
      className={`getranked-status-text${done ? " getranked-status-text--done" : ""}${pulse ? " getranked-status-text--pulse" : ""}`}
      fontSize={APP_TEXT_SIZES.helper}
      color={done ? "lilypad.solid" : "fg.muted"}
    >
      {label}
    </Text>
  );
}
