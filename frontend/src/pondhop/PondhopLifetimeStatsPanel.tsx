import { SimpleGrid, Stack, Tabs, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import { APP_SHELL_TAB_LIST_INSET_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import { APP_TEXT_SIZES } from "../theme/typography";
import { fetchPondhopLifetimeStats } from "./api";
import type { PondhopLifetimeStats } from "./types";

type StatsSide = "human" | "computer";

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

function sideValue(stats: PondhopLifetimeStats, side: StatsSide, key: keyof PondhopLifetimeStats): number {
  if (side === "computer") {
    const computerKey = `computer_${String(key)}` as keyof PondhopLifetimeStats;
    return Number(stats[computerKey] ?? 0);
  }
  return Number(stats[key] ?? 0);
}

function winRateLabel(games: number, wins: number): string {
  if (games <= 0) return "—";
  return `${Math.round((wins / games) * 100)}%`;
}

export function PondhopLifetimeStatsGrid({
  stats,
  compact = false,
}: {
  stats: PondhopLifetimeStats;
  compact?: boolean;
}) {
  const humanGames = stats.games_completed;
  const computerGames = stats.computer_games_completed ?? 0;
  if (compact) {
    if (humanGames > 0) {
      return (
        <Text fontSize={APP_TEXT_SIZES.body}>
          Games {humanGames.toLocaleString()} · Wins {stats.wins.toLocaleString()} ·{" "}
          {winRateLabel(humanGames, stats.wins)}
        </Text>
      );
    }
    if (computerGames > 0) {
      return (
        <Text fontSize={APP_TEXT_SIZES.body}>
          Computer games {computerGames.toLocaleString()} · Wins {stats.computer_wins.toLocaleString()} ·{" "}
          {winRateLabel(computerGames, stats.computer_wins)}
        </Text>
      );
    }
    return (
      <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
        No completed games yet.
      </Text>
    );
  }

  const sides: StatsSide[] = [];
  if (humanGames > 0) sides.push("human");
  if (computerGames > 0) sides.push("computer");
  if (!sides.length) {
    return (
      <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
        No completed games yet.
      </Text>
    );
  }

  return <LifetimeSides stats={stats} sides={sides} />;
}

function LifetimeSides({ stats, sides }: { stats: PondhopLifetimeStats; sides: StatsSide[] }) {
  const [tab, setTab] = useState<StatsSide>(sides[0]);
  const active = sides.includes(tab) ? tab : sides[0];
  return (
    <Stack gap="3">
      {sides.length > 1 ? (
        <Tabs.Root value={active} onValueChange={(e) => setTab(e.value as StatsSide)}>
          <Tabs.List {...APP_SHELL_TAB_LIST_INSET_PROPS}>
            <Tabs.Trigger value="human" {...APP_SHELL_TAB_TRIGGER_PROPS}>
              Human
            </Tabs.Trigger>
            <Tabs.Trigger value="computer" {...APP_SHELL_TAB_TRIGGER_PROPS}>
              Computer
            </Tabs.Trigger>
          </Tabs.List>
        </Tabs.Root>
      ) : null}
      <LifetimeSideGrid stats={stats} side={active} />
    </Stack>
  );
}

function LifetimeSideGrid({ stats, side }: { stats: PondhopLifetimeStats; side: StatsSide }) {
  const games = sideValue(stats, side, "games_completed");
  const wins = sideValue(stats, side, "wins");
  const rows = useMemo(() => {
    const gameRows: Array<[string, string | number]> = [];
    const scoringRows: Array<[string, string | number]> = [];
    const add = (list: Array<[string, string | number]>, label: string, value: number) => {
      if (value > 0) list.push([label, value]);
    };
    add(gameRows, "Games completed", games);
    add(gameRows, "Wins", wins);
    add(gameRows, "Wins by Endurance", sideValue(stats, side, "endurance_wins"));
    add(gameRows, "Wins by Victory", sideValue(stats, side, "victory_wins"));
    add(gameRows, "Losses", sideValue(stats, side, "losses"));
    add(gameRows, "Losses by Exhaustion", sideValue(stats, side, "exhaustion_losses"));
    add(gameRows, "Losses by Defeat", sideValue(stats, side, "defeat_losses"));
    if (games > 0) gameRows.push(["Win rate", winRateLabel(games, wins)]);
    if (side === "human" && games > 0) {
      gameRows.push(["Pondhopper", `${Math.min(games, 5)} / 5`]);
    }
    add(scoringRows, "Flies claimed", sideValue(stats, side, "flies_claimed"));
    add(scoringRows, "Finished frogs", sideValue(stats, side, "frogs_scored"));
    add(scoringRows, "Formations", sideValue(stats, side, "formations_scored"));
    add(scoringRows, "1-formations formed", sideValue(stats, side, "formations_1"));
    add(scoringRows, "2-formations formed", sideValue(stats, side, "formations_2"));
    add(scoringRows, "3-formations formed", sideValue(stats, side, "formations_3"));
    return { gameRows, scoringRows };
  }, [games, side, stats, wins]);

  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
      <Stack gap="1">
        <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="bold" letterSpacing="0.12em" textTransform="uppercase">
          Games
        </Text>
        {rows.gameRows.map(([label, value]) => (
          <StatRow key={label} label={label} value={value} />
        ))}
      </Stack>
      {rows.scoringRows.length ? (
        <Stack gap="1">
          <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="bold" letterSpacing="0.12em" textTransform="uppercase">
            Scoring
          </Text>
          {rows.scoringRows.map(([label, value]) => (
            <StatRow key={label} label={label} value={value} />
          ))}
        </Stack>
      ) : null}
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
