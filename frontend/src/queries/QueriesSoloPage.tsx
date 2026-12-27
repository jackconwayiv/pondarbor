import { Heading, HStack, Stack, Text, Textarea } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { Link as RouterLink, Navigate, useNavigate } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES, PANEL_FIELD_PROPS } from "../theme/typography";
import { fetchQueriesSolo, postQueriesSoloAction, startQueriesSolo } from "./api";
import { QueriesCard, QueriesError, QueriesShell } from "./QueriesBits";
import { JOURNAL_BODY_MAX } from "./queriesUi";
import type { QueriesSoloState } from "./types";

export default function QueriesSoloPage() {
  const navigate = useNavigate();
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const canPlay = isAuthenticated && !!sessionUser?.user?.is_approved;

  const [solo, setSolo] = useState<QueriesSoloState | null>(null);
  const [body, setBody] = useState("");
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function applySolo(next: QueriesSoloState) {
    setSolo(next);
    setBody(next.journal.body);
    setShared(next.journal.shared);
  }

  useEffect(() => {
    if (!canPlay) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const current = await fetchQueriesSolo(token);
        const next = current.prompt || current.exhausted ? current : await startQueriesSolo(token);
        if (!cancelled) applySolo(next);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not open solo mode.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canPlay, getApiAccessToken]);

  if (!isAuthenticated) return <Navigate to="/queries" replace />;
  if (!canPlay) {
    return (
      <QueriesShell>
        <QueriesCard>
          <Text fontSize={APP_TEXT_SIZES.body}>
            Sign in with an approved account to journal in solo mode.
          </Text>
          <PondButton asChild mt="2">
            <RouterLink to="/queries">Back</RouterLink>
          </PondButton>
        </QueriesCard>
      </QueriesShell>
    );
  }

  async function withToken(fn: (token: string) => Promise<QueriesSoloState>) {
    setBusy(true);
    setError(null);
    try {
      const token = await getApiAccessToken();
      applySolo(await fn(token));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const exhausted = !!solo?.exhausted || (!!solo && !solo.prompt);

  return (
    <QueriesShell>
      <QueriesCard>
        <HStack justify="space-between" align="flex-start" gap="2">
          <Stack gap="1" flex="1">
            <Text className="queries-kicker">Solo journal</Text>
            <Heading as="h1" size="lg">
              🥐 Comfy Queries
            </Heading>
            <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
              Write for yourself. Sharing stays off unless you turn it on.
            </Text>
          </Stack>
          {solo?.prompt ? (
            <PondButton
              size="sm"
              variant="outline"
              disabled={busy}
              aria-pressed={solo.has_hearted}
              onClick={() => void withToken((token) => postQueriesSoloAction(token, { type: "heart" }))}
            >
              <span className="queries-heart">{solo.has_hearted ? "♥" : "♡"}</span>
            </PondButton>
          ) : null}
        </HStack>
      </QueriesCard>

      {!solo && !error ? (
        <QueriesCard>
          <Text className="queries-muted">Setting the kettle on…</Text>
        </QueriesCard>
      ) : null}

      {exhausted ? (
        <QueriesCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>
              The prompt tin is empty. Time for another pot of tea.
            </Text>
            <PondButton
              alignSelf="flex-start"
              disabled={busy}
              onClick={() => void withToken((token) => startQueriesSolo(token))}
            >
              Start a fresh tin
            </PondButton>
          </Stack>
        </QueriesCard>
      ) : null}

      {solo?.prompt ? (
        <>
          <QueriesCard>
            <Text className="queries-prompt">{solo.prompt.text}</Text>
          </QueriesCard>
          <QueriesCard>
            <Stack gap="2">
              <Text fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                Your answer
              </Text>
              <Textarea
                {...PANEL_FIELD_PROPS}
                value={body}
                minH="8rem"
                maxLength={JOURNAL_BODY_MAX}
                placeholder="A few private sentences…"
                onChange={(e) => setBody(e.target.value.slice(0, JOURNAL_BODY_MAX))}
              />
              <HStack as="label" gap="2" cursor="pointer">
                <input
                  type="checkbox"
                  checked={shared}
                  onChange={(e) => setShared(e.target.checked)}
                />
                <Text fontSize={APP_TEXT_SIZES.helper}>Share my answer</Text>
              </HStack>
              <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
                Sharing is stored for later. Other players cannot see it yet.
              </Text>
            </Stack>
          </QueriesCard>
        </>
      ) : null}

      <QueriesError message={error} />

      {solo?.prompt ? (
        <HStack gap="2" flexWrap="wrap">
          <PondButton
            disabled={busy}
            loading={busy}
            onClick={() =>
              void withToken((token) =>
                postQueriesSoloAction(token, { type: "save", body, shared }),
              )
            }
          >
            Save
          </PondButton>
          <PondButton
            variant="outline"
            disabled={busy}
            onClick={() =>
              void withToken((token) =>
                postQueriesSoloAction(token, { type: "next", body, shared }),
              )
            }
          >
            Next
          </PondButton>
          <PondButton
            variant="outline"
            disabled={busy}
            onClick={() =>
              void withToken((token) =>
                postQueriesSoloAction(token, { type: "skip", body, shared }),
              )
            }
          >
            Skip
          </PondButton>
        </HStack>
      ) : null}

      <PondButton alignSelf="flex-start" variant="outline" onClick={() => navigate("/queries")}>
        Back to Comfy Queries
      </PondButton>
    </QueriesShell>
  );
}
