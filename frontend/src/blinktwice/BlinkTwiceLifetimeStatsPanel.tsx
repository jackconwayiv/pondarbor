import { SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import { APP_TEXT_SIZES } from "../theme/typography";
import { fetchBlinkTwiceLifetimeStats } from "./api";
import type { BlinkTwiceFullLifetimeStats } from "./types";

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
      fontSize={APP_TEXT_SIZES.helper}
      fontWeight="bold"
      letterSpacing="0.12em"
      textTransform="uppercase"
      color="fg.muted"
    >
      {children}
    </Text>
  );
}

/** Signed-in lifetime counters from GET /blinktwice/lifetime-stats/. */
export default function BlinkTwiceLifetimeStatsPanel() {
  const { isAuthenticated, getApiAccessToken } = useAppSession();
  const [stats, setStats] = useState<BlinkTwiceFullLifetimeStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const data = await fetchBlinkTwiceLifetimeStats(token);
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

  const avg = Number.isInteger(stats.avg_points_per_game)
    ? String(stats.avg_points_per_game)
    : stats.avg_points_per_game.toFixed(1);

  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
      <Stack gap="1">
        <SectionHeading>Games</SectionHeading>
        <StatRow label="Games completed" value={stats.games_completed} />
        <StatRow
          label="Medals"
          value={`🥇 ${stats.gold_medals} · 🥈 ${stats.silver_medals} · 🥉 ${stats.bronze_medals}`}
        />
        <StatRow label="Total points" value={stats.total_points} />
        <StatRow label="Personal best" value={`${stats.personal_best_score} pts`} />
        <StatRow label="Avg points per game" value={avg} />
      </Stack>
      <Stack gap="1">
        <SectionHeading>Rounds</SectionHeading>
        <StatRow
          label="Round podiums"
          value={`🥇 ${stats.round_golds} · 🥈 ${stats.round_silvers} · 🥉 ${stats.round_bronzes}`}
        />
        <StatRow label="Notes submitted" value={stats.notes_submitted} />
        <StatRow label="Words played" value={stats.words_played} />
        <StatRow label="Words trashed" value={stats.words_trashed} />
        <StatRow label="Skip votes cast" value={stats.prompts_skip_voted} />
      </Stack>
    </SimpleGrid>
  );
}
