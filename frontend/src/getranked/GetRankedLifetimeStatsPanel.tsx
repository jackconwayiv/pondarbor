import { SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import { APP_TEXT_SIZES } from "../theme/typography";
import { fetchGetRankedLifetimeStats } from "./api";
import { formatGrade } from "./getrankedUi";
import type { GetRankedLifetimeCounters } from "./types";

function StatRow({ label, value }: { label: string; value: string | number }) {
  return (
    <Text fontSize={APP_TEXT_SIZES.body} lineHeight="1.4">
      <Text as="span" fontWeight="semibold">
        {label}:
      </Text>{" "}
      <Text as="span" className="getranked-stat-value">
        {typeof value === "number" ? value.toLocaleString() : value}
      </Text>
    </Text>
  );
}

function SectionHeading({ children }: { children: string }) {
  return (
    <Text
      className="getranked-label"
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

export function GetRankedLifetimeStatsGrid({ stats }: { stats: GetRankedLifetimeCounters }) {
  const totalWins = stats.competitive_wins + stats.h2h_wins;
  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
      <Stack gap="1">
        <SectionHeading>Games</SectionHeading>
        <StatRow label="Games completed" value={stats.games_completed} />
        <StatRow label="Total wins" value={totalWins} />
        <StatRow label="Best collaborative grade" value={formatGrade(stats.best_collaborative_grade)} />
        <StatRow
          label="Average collaborative grade"
          value={formatGrade(stats.average_collaborative_grade)}
        />
        <StatRow label="Competitive wins" value={stats.competitive_wins} />
        <StatRow label="Head-to-Head wins" value={stats.h2h_wins} />
      </Stack>
      <Stack gap="1">
        <SectionHeading>You</SectionHeading>
        <StatRow label="Points scored" value={stats.points_scored} />
        <StatRow label="Total rank distance" value={stats.rank_distance_total} />
        <StatRow label="Approved Topic Proposals" value={stats.topics_proposed_approved} />
      </Stack>
    </SimpleGrid>
  );
}

export default function GetRankedLifetimeStatsPanel() {
  const { isAuthenticated, getApiAccessToken } = useAppSession();
  const [stats, setStats] = useState<GetRankedLifetimeCounters | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const data = await fetchGetRankedLifetimeStats(token);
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

  return <GetRankedLifetimeStatsGrid stats={stats} />;
}
