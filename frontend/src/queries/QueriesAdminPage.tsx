import { Heading, HStack, Input, Stack, Tabs, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, Navigate } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import PondNativeSelect from "../components/PondNativeSelect";
import { APP_SHELL_TAB_LIST_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import { APP_TEXT_SIZES, PANEL_FIELD_PROPS } from "../theme/typography";
import {
  QUERIES_LIST_FILTER_LABELS,
  QUERIES_LIST_FILTERS,
  bulkImportQueriesPrompts,
  createQueriesPrompt,
  deleteQueriesPrompt,
  listQueriesPrompts,
  patchQueriesPrompt,
  queriesReviewPatch,
  type QueriesListFilter,
} from "./api";
import { QueriesError, QueriesShell } from "./QueriesBits";
import { PROMPT_TEXT_MAX } from "./queriesUi";
import type { QueriesPromptAdmin } from "./types";

type AdminTab = "prompts" | "pending";

function promptStatsLine(t: QueriesPromptAdmin): string {
  return [
    t.review_status,
    t.is_active ? null : "inactive",
    `used ${t.times_used}`,
    `skipped ${t.times_skipped}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function QueriesAdminPage() {
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;

  const [tab, setTab] = useState<AdminTab>("prompts");
  const [filter, setFilter] = useState<QueriesListFilter>("all");
  const [q, setQ] = useState("");
  const [prompts, setPrompts] = useState<QueriesPromptAdmin[]>([]);
  const [pendingPrompts, setPendingPrompts] = useState<QueriesPromptAdmin[]>([]);
  const [newText, setNewText] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!isStaff) return;
    setError(null);
    try {
      const token = await getApiAccessToken();
      const [list, pending] = await Promise.all([
        listQueriesPrompts(token, { q, listFilter: filter }),
        listQueriesPrompts(token, { listFilter: "pending" }),
      ]);
      setPrompts(list);
      setPendingPrompts(pending);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load admin data.");
    }
  }, [filter, getApiAccessToken, isStaff, q]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (!isAuthenticated) return <Navigate to="/queries" replace />;
  if (!isStaff) {
    return (
      <QueriesShell>
        <Text>Staff only.</Text>
        <PondButton asChild mt="2">
          <RouterLink to="/queries">Back</RouterLink>
        </PondButton>
      </QueriesShell>
    );
  }

  async function withBusy(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  function reviewButtons(t: QueriesPromptAdmin) {
    return (
      <HStack gap="2">
        <PondButton
          size="sm"
          disabled={busy}
          onClick={() =>
            void withBusy(async () => {
              const token = await getApiAccessToken();
              await patchQueriesPrompt(token, t.id, queriesReviewPatch(true));
            })
          }
        >
          Approve
        </PondButton>
        <PondButton
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void withBusy(async () => {
              const token = await getApiAccessToken();
              await patchQueriesPrompt(token, t.id, queriesReviewPatch(false));
            })
          }
        >
          Reject
        </PondButton>
      </HStack>
    );
  }

  return (
    <QueriesShell maxW="4xl">
      <HStack justify="space-between" flexWrap="wrap" gap="2">
        <Heading size="lg">Comfy Queries admin</Heading>
        <PondButton asChild size="sm" variant="outline">
          <RouterLink to="/queries">Back to game</RouterLink>
        </PondButton>
      </HStack>
      <QueriesError message={error} />
      {info ? (
        <Text fontSize={APP_TEXT_SIZES.helper} className="queries-kicker">
          {info}
        </Text>
      ) : null}

      <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as AdminTab)} variant="plain">
        <Tabs.List {...APP_SHELL_TAB_LIST_PROPS} className="queries-tabs">
          <Tabs.Trigger value="prompts" {...APP_SHELL_TAB_TRIGGER_PROPS}>
            Prompts
          </Tabs.Trigger>
          <Tabs.Trigger value="pending" {...APP_SHELL_TAB_TRIGGER_PROPS}>
            Pending{pendingPrompts.length ? ` (${pendingPrompts.length})` : ""}
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="prompts" p="2">
          <Stack gap="3">
            <HStack gap="2" flexWrap="wrap">
              <Input
                {...PANEL_FIELD_PROPS}
                value={q}
                placeholder="Search"
                onChange={(e) => setQ(e.target.value)}
                maxW="16rem"
              />
              <PondNativeSelect
                rootProps={{ size: "sm" }}
                fieldProps={{
                  value: filter,
                  "aria-label": "List filter",
                  onChange: (e) => setFilter(e.target.value as QueriesListFilter),
                }}
              >
                {QUERIES_LIST_FILTERS.map((f) => (
                  <option key={f} value={f}>
                    {QUERIES_LIST_FILTER_LABELS[f]}
                  </option>
                ))}
              </PondNativeSelect>
              <PondButton size="sm" variant="outline" onClick={() => void reload()}>
                Refresh
              </PondButton>
            </HStack>
            <HStack gap="2" align="flex-end">
              <Input
                {...PANEL_FIELD_PROPS}
                value={newText}
                maxLength={PROMPT_TEXT_MAX}
                placeholder="New question"
                onChange={(e) => setNewText(e.target.value)}
              />
              <PondButton
                disabled={busy || !newText.trim()}
                onClick={() =>
                  void withBusy(async () => {
                    const token = await getApiAccessToken();
                    await createQueriesPrompt(token, { text: newText.trim() });
                    setNewText("");
                    setInfo("Added question.");
                  })
                }
              >
                Add
              </PondButton>
            </HStack>
            <Stack gap="1">
              <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.helper}>
                Bulk import (one question per line)
              </Text>
              <Textarea
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                minH="5rem"
                placeholder={"What made you smile today?\nA favorite rainy-day ritual?"}
              />
              <PondButton
                alignSelf="flex-start"
                disabled={busy || !bulkText.trim()}
                onClick={() =>
                  void withBusy(async () => {
                    const token = await getApiAccessToken();
                    const res = await bulkImportQueriesPrompts(token, bulkText);
                    setBulkText("");
                    setInfo(`Imported ${res.created_count}, skipped ${res.skipped_count}.`);
                  })
                }
              >
                Import
              </PondButton>
            </Stack>
            <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
              {prompts.length} question{prompts.length === 1 ? "" : "s"}
            </Text>
            <Stack gap="1" divideY="1px">
              {prompts.map((t) => (
                <HStack key={t.id} py="2" gap="2" flexWrap="wrap" justify="space-between">
                  <Stack gap="0" flex="1" minW="10rem">
                    <Text fontWeight="semibold">{t.text}</Text>
                    <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
                      {promptStatsLine(t)}
                    </Text>
                  </Stack>
                  {t.review_status === "pending" ? (
                    reviewButtons(t)
                  ) : (
                    <PondButton
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          await patchQueriesPrompt(token, t.id, { is_active: !t.is_active });
                        })
                      }
                    >
                      {t.is_active ? "Deactivate" : "Activate"}
                    </PondButton>
                  )}
                  <PondButton
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void withBusy(async () => {
                        const token = await getApiAccessToken();
                        await deleteQueriesPrompt(token, t.id);
                      })
                    }
                  >
                    Delete
                  </PondButton>
                </HStack>
              ))}
            </Stack>
          </Stack>
        </Tabs.Content>

        <Tabs.Content value="pending" p="2">
          <Stack gap="2">
            {pendingPrompts.length === 0 ? (
              <Text className="queries-muted">No pending suggestions.</Text>
            ) : null}
            {pendingPrompts.map((t) => (
              <HStack key={t.id} justify="space-between" gap="2" flexWrap="wrap" py="2">
                <Stack gap="0">
                  <Text fontWeight="semibold">{t.text}</Text>
                  <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
                    {t.proposed_by?.display_name || t.proposed_by?.email || "Unknown"}
                  </Text>
                </Stack>
                {reviewButtons(t)}
              </HStack>
            ))}
          </Stack>
        </Tabs.Content>
      </Tabs.Root>
    </QueriesShell>
  );
}
