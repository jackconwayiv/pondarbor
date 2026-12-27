import { SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import { APP_TEXT_SIZES } from "../theme/typography";
import { fetchPondhopLifetimeStats } from "./api";
import type { PondhopLifetimeStats } from "./types";

function StatRow({ label, value }: { label: string; value: string | number }) {
  return (
    <Text fontSize={APP_TEXT_SIZES.body} lineHeight="1.4">
      <Text as="span" fontWeight="semibold">
        {label}:
      </Text>{" "}
      <Text as="span">{typeof value === "number" ? value.toLocaleString() : value}</Text>
    </Text>
  );
}

function winRateLabel(stats: PondhopLifetimeStats): string {
  if (stats.games_completed <= 0) return "—";
  return `${Math.round((stats.wins / stats.games_completed) * 100)}%`;
}

export function PondhopLifetimeStatsGrid({
  stats,
  compact = false,
}: {
  stats: PondhopLifetimeStats;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <Text fontSize={APP_TEXT_SIZES.body}>
        Games {stats.games_completed.toLocaleString()} · Wins {stats.wins.toLocaleString()} ·{" "}
        {winRateLabel(stats)}
      </Text>
    );
  }
  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
      <Stack gap="1">
        <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="bold" letterSpacing="0.12em" textTransform="uppercase">
          Games
        </Text>
        <StatRow label="Games completed" value={stats.games_completed} />
        <StatRow label="Wins" value={stats.wins} />
        <StatRow label="Wins by Endurance" value={stats.endurance_wins} />
        <StatRow label="Wins by Victory" value={stats.victory_wins} />
        <StatRow label="Losses" value={stats.losses} />
        <StatRow label="Losses by Exhaustion" value={stats.exhaustion_losses} />
        <StatRow label="Losses by Defeat" value={stats.defeat_losses} />
        <StatRow label="Win rate" value={winRateLabel(stats)} />
        <StatRow label="Pondhopper" value={`${Math.min(stats.games_completed, 5)} / 5`} />
      </Stack>
      <Stack gap="1">
        <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="bold" letterSpacing="0.12em" textTransform="uppercase">
          Scoring
        </Text>
        <StatRow label="Flies claimed" value={stats.flies_claimed} />
        <StatRow label="Finished frogs" value={stats.frogs_scored} />
        <StatRow label="Formations" value={stats.formations_scored} />
        <StatRow label="1-formations formed" value={stats.formations_1} />
        <StatRow label="2-formations formed" value={stats.formations_2} />
        <StatRow label="3-formations formed" value={stats.formations_3} />
      </Stack>
    </SimpleGrid>
  );
}

export default function PondhopLifetimeStatsPanel({ compact = false }: { compact?: boolean }) {
  const { isAuthenticated, getApiAccessToken } = useAppSession();
  const [stats, setStats] = useState<PondhopLifetimeStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const data = await fetchPondhopLifetimeStats(token);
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

  return <PondhopLifetimeStatsGrid stats={stats} compact={compact} />;
}
