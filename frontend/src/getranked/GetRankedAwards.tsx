import { Stack, Text } from "@chakra-ui/react";

import { APP_TEXT_SIZES } from "../theme/typography";
import type { GetRankedAwards, GetRankedAwardPlayer, GetRankedAwardRound } from "./types";

function names(rows: GetRankedAwardPlayer[] | undefined): string {
  return (rows ?? []).map((row) => row.display_name).filter(Boolean).join(", ");
}

function roundList(rows: GetRankedAwardRound[] | undefined): string {
  return (rows ?? []).map((row) => `Round ${row.round}`).join(", ");
}

export function GetRankedAwardsList({ awards }: { awards: GetRankedAwards | null | undefined }) {
  if (!awards) return null;

  const lines: string[] = [];
  if (awards.mode === "collaborative") {
    if (awards.nailed_it_rounds?.length) {
      lines.push(`Nailed It: ${awards.nailed_it_rounds.map((n) => `Round ${n}`).join(", ")}`);
    }
    if (awards.furthest_off?.length) {
      lines.push(`Furthest off: ${roundList(awards.furthest_off)}`);
    }
    if (awards.fastest_subject?.length) {
      lines.push(
        `Fastest Subject lock-in: ${awards.fastest_subject
          .map((row) => `${row.display_name} (${row.seconds}s, Round ${row.round})`)
          .join(", ")}`,
      );
    }
    if (awards.fastest_ranker?.length) {
      lines.push(
        `Fastest Ranker confirm: ${awards.fastest_ranker
          .map((row) => `${row.display_name} (${row.seconds}s, Round ${row.round})`)
          .join(", ")}`,
      );
    }
  } else {
    if (awards.best_pace?.length) {
      lines.push(`Best pace: ${names(awards.best_pace)}`);
    }
    if (awards.most_nailed_it?.length) {
      lines.push(`Most Nailed It: ${names(awards.most_nailed_it)}`);
    }
    if (awards.furthest_off?.length) {
      lines.push(
        `Furthest off: ${awards.furthest_off
          .map((row) => `Round ${row.round}${row.subject_name ? ` · ${row.subject_name}` : ""}`)
          .join(", ")}`,
      );
    }
  }

  if (lines.length === 0) return null;

  return (
    <Stack gap="1">
      <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
        Awards
      </Text>
      {lines.map((line) => (
        <Text key={line} fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          {line}
        </Text>
      ))}
    </Stack>
  );
}
