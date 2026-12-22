import { SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import { APP_TEXT_SIZES } from "../theme/typography";
import { fetchOnesEnoughLifetimeStats } from "./api";
import type { OnesEnoughFullLifetimeStats, OnesEnoughRosterEntry } from "./types";

function StatRow({ label, value }: { label: string; value: string | number }) {
  return (
    <Text fontSize={APP_TEXT_SIZES.body} lineHeight="1.4">
      <Text as="span" fontWeight="semibold">
        {label}:
      </Text>{" "}
      {typeof value === "number" ? value.toLocaleString() : value}
    </Text>
  );
}

function SectionHeading({ children }: { children: string }) {
  return (
    <Text
      className="onesenough-label"
      fontSize={APP_TEXT_SIZES.helper}
      fontWeight="bold"
      letterSpacing="0.12em"
      textTransform="uppercase"
    >
      {children}
    </Text>
  );
}

function formatPercent(value: number | null): string {
  if (value == null) return "—";
  return `${value}%`;
}

function formatRoster(roster: OnesEnoughRosterEntry[]): string {
  if (!roster.length) return "—";
  return roster.map((r) => r.display_name).join(", ");
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function OnesEnoughLifetimeStatsPanel() {
  const { isAuthenticated, getApiAccessToken } = useAppSession();
  const [stats, setStats] = useState<OnesEnoughFullLifetimeStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const data = await fetchOnesEnoughLifetimeStats(token);
        if (!cancelled) setStats(data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load lifetime stats.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated]);

  if (!isAuthenticated) {
    return (
      <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
        Sign in to view lifetime stats.
      </Text>
    );
  }
  if (error) {
    return (
      <Text role="alert" color="nautical.solid" fontSize={APP_TEXT_SIZES.helper} fontWeight="medium">
        {error}
      </Text>
    );
  }
  if (!stats) {
    return (
      <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
        Loading lifetime stats…
      </Text>
    );
  }

  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
      <Stack gap="1">
        <SectionHeading>Games</SectionHeading>
        <StatRow label="Games completed" value={stats.games_completed} />
        <StatRow label="Perfect games" value={stats.perfect_games} />
        <StatRow
          label="Highest %"
          value={`${formatPercent(stats.highest_percent)} · ${formatDate(stats.highest_percent_at)}`}
        />
        <StatRow label="Highest roster" value={formatRoster(stats.highest_percent_roster)} />
        <StatRow
          label="Lowest %"
          value={`${formatPercent(stats.lowest_percent)} · ${formatDate(stats.lowest_percent_at)}`}
        />
        <StatRow label="Lowest roster" value={formatRoster(stats.lowest_percent_roster)} />
      </Stack>
      <Stack gap="1">
        <SectionHeading>You</SectionHeading>
        <StatRow label="Clues eliminated" value={stats.clues_eliminated} />
        <StatRow label="Clues that led to a correct guess" value={stats.clue_led_successes} />
        <StatRow label="Guessed correctly" value={stats.guesses_correct} />
        <StatRow label="Guessed incorrectly" value={stats.guesses_incorrect} />
        <StatRow label="Skipped" value={stats.guesses_skipped} />
      </Stack>
    </SimpleGrid>
  );
}
