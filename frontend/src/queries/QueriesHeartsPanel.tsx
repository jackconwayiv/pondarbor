import { Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import { APP_TEXT_SIZES } from "../theme/typography";
import { fetchQueriesHearts } from "./api";
import { QueriesCard, QueriesError } from "./QueriesBits";
import type { QueriesHeartRow } from "./types";

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function QueriesHeartsPanel() {
  const { getApiAccessToken } = useAppSession();
  const [rows, setRows] = useState<QueriesHeartRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const data = await fetchQueriesHearts(token);
        if (!cancelled) setRows(data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load hearts.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken]);

  return (
    <Stack gap="3">
      <Text fontSize={APP_TEXT_SIZES.body}>
        Questions you hearted at the table or in solo mode. They stay here for later.
      </Text>
      <QueriesError message={error} />
      {!rows && !error ? (
        <Text className="queries-muted" fontSize={APP_TEXT_SIZES.body}>
          Loading hearts…
        </Text>
      ) : null}
      {rows && rows.length === 0 ? (
        <Text className="queries-muted" fontSize={APP_TEXT_SIZES.body}>
          No hearts yet. Tap the heart on a question you want to keep.
        </Text>
      ) : null}
      {rows?.map((row) => (
        <QueriesCard key={row.id}>
          <Text className="queries-prompt" fontSize={APP_TEXT_SIZES.body}>
            {row.text}
          </Text>
          <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper} mt="1">
            Hearted {formatDate(row.hearted_at)}
          </Text>
        </QueriesCard>
      ))}
    </Stack>
  );
}
