import { Box, Heading, HStack, Input, Stack, Tabs, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink, Navigate } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import PondNativeSelect from "../components/PondNativeSelect";
import { APP_SHELL_TAB_LIST_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import { APP_SHELL_TRAY_PROPS, APP_TEXT_SIZES, PANEL_FIELD_PROPS } from "../theme/typography";
import { fullBleedStackProps } from "../responsive";
import {
  GETRANKED_LIST_FILTER_LABELS,
  GETRANKED_LIST_FILTERS,
  bulkImportGetRankedTopics,
  createGetRankedTopic,
  deleteGetRankedTopic,
  getRankedReviewPatch,
  listGetRankedTopics,
  patchGetRankedTopic,
  type GetRankedListFilter,
} from "./api";
import { GetRankedError } from "./GetRankedBits";
import "./getranked.css";
import { TOPIC_TEXT_MAX } from "./getrankedUi";
import type { GetRankedTopicAdmin } from "./types";

type AdminTab = "topics" | "pending";

function topicStatsLine(t: GetRankedTopicAdmin): string {
  const match = t.match_percent == null ? "—" : `${Math.round(t.match_percent)}%`;
  return [
    t.review_status,
    t.is_active ? null : "inactive",
    `shown ${t.times_shown}`,
    `skipped ${t.times_skipped}`,
    `⚠️ ${t.downvote_count}`,
    `match ${match}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function GetRankedAdminPage() {
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;

  const [tab, setTab] = useState<AdminTab>("topics");
  const [filter, setFilter] = useState<GetRankedListFilter>("all");
  const [q, setQ] = useState("");
  const [topics, setTopics] = useState<GetRankedTopicAdmin[]>([]);
  const [pendingTopics, setPendingTopics] = useState<GetRankedTopicAdmin[]>([]);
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
        listGetRankedTopics(token, { q, listFilter: filter }),
        listGetRankedTopics(token, { listFilter: "pending" }),
      ]);
      setTopics(list);
      setPendingTopics(pending);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load admin data.");
    }
  }, [filter, getApiAccessToken, isStaff, q]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (!isAuthenticated) return <Navigate to="/getranked" replace />;
  if (!isStaff) {
    return (
      <Box p="4">
        <Text>Staff only.</Text>
        <PondButton asChild mt="2">
          <RouterLink to="/getranked">Back</RouterLink>
        </PondButton>
      </Box>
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

  function reviewButtons(t: GetRankedTopicAdmin) {
    return (
      <HStack gap="2">
        <PondButton
          size="sm"
          disabled={busy}
          onClick={() =>
            void withBusy(async () => {
              const token = await getApiAccessToken();
              await patchGetRankedTopic(token, t.id, getRankedReviewPatch(true));
            })
          }
        >
          Approve
        </PondButton>
        <PondButton
          size="sm"
          variant="outline"
          className="getranked-button-outline"
          disabled={busy}
          onClick={() =>
            void withBusy(async () => {
              const token = await getApiAccessToken();
              await patchGetRankedTopic(token, t.id, getRankedReviewPatch(false));
            })
          }
        >
          Reject
        </PondButton>
      </HStack>
    );
  }

  return (
    <Stack flex="1" minH="full" gap="0" className="getranked-lab" {...fullBleedStackProps}>
      <Box flex="1" className="getranked-lab__canvas" bg="bg" px={0} py="2">
        <Box {...APP_SHELL_TRAY_PROPS} className="getranked-lab__tray" maxW="4xl">
          <Stack gap="3" p="2">
            <HStack justify="space-between" flexWrap="wrap" gap="2">
              <Heading size="lg">Get Ranked! admin</Heading>
              <PondButton asChild size="sm" variant="outline"
          className="getranked-button-outline">
                <RouterLink to="/getranked">Back to game</RouterLink>
              </PondButton>
            </HStack>
            <GetRankedError message={error} />
            {info ? (
              <Text className="getranked-success" fontSize={APP_TEXT_SIZES.helper} color="lilypad.solid">
                {info}
              </Text>
            ) : null}

            <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as AdminTab)} variant="plain">
              <Tabs.List {...APP_SHELL_TAB_LIST_PROPS}>
                <Tabs.Trigger value="topics" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Topics
                </Tabs.Trigger>
                <Tabs.Trigger value="pending" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Pending{pendingTopics.length ? ` (${pendingTopics.length})` : ""}
                </Tabs.Trigger>
              </Tabs.List>

              <Tabs.Content value="topics" p="2">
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
                        onChange: (e) => setFilter(e.target.value as GetRankedListFilter),
                      }}
                    >
                      {GETRANKED_LIST_FILTERS.map((f) => (
                        <option key={f} value={f}>
                          {GETRANKED_LIST_FILTER_LABELS[f]}
                        </option>
                      ))}
                    </PondNativeSelect>
                    <PondButton size="sm" variant="outline"
          className="getranked-button-outline" onClick={() => void reload()}>
                      Refresh
                    </PondButton>
                  </HStack>
                  <HStack gap="2" align="flex-end">
                    <Input
                      {...PANEL_FIELD_PROPS}
                      value={newText}
                      maxLength={TOPIC_TEXT_MAX}
                      placeholder="New topic"
                      onChange={(e) => setNewText(e.target.value)}
                    />
                    <PondButton
                      disabled={busy || !newText.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          await createGetRankedTopic(token, { text: newText.trim() });
                          setNewText("");
                          setInfo("Added topic.");
                        })
                      }
                    >
                      Add
                    </PondButton>
                  </HStack>
                  <Stack gap="1">
                    <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.helper}>
                      Bulk import (one topic per line)
                    </Text>
                    <Textarea
                      value={bulkText}
                      onChange={(e) => setBulkText(e.target.value)}
                      minH="5rem"
                      placeholder={"Pineapple on pizza\nCamping in the rain\nKaraoke night"}
                    />
                    <PondButton
                      alignSelf="flex-start"
                      disabled={busy || !bulkText.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          const res = await bulkImportGetRankedTopics(token, bulkText);
                          setBulkText("");
                          setInfo(`Imported ${res.created_count}, skipped ${res.skipped_count}.`);
                        })
                      }
                    >
                      Import
                    </PondButton>
                  </Stack>
                  <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                    {topics.length} topic{topics.length === 1 ? "" : "s"}
                  </Text>
                  <Stack gap="1" divideY="1px">
                    {topics.map((t) => (
                      <HStack key={t.id} py="2" gap="2" flexWrap="wrap" justify="space-between">
                        <Stack gap="0" flex="1" minW="10rem">
                          <Text fontWeight="semibold">{t.text}</Text>
                          <Text className="getranked-score" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                            {topicStatsLine(t)}
                          </Text>
                        </Stack>
                        {t.review_status === "pending" ? (
                          reviewButtons(t)
                        ) : (
                          <PondButton
                            size="xs"
                            variant="outline"
          className="getranked-button-outline"
                            disabled={busy}
                            onClick={() =>
                              void withBusy(async () => {
                                const token = await getApiAccessToken();
                                await patchGetRankedTopic(token, t.id, { is_active: !t.is_active });
                              })
                            }
                          >
                            {t.is_active ? "Deactivate" : "Activate"}
                          </PondButton>
                        )}
                        <PondButton
                          size="xs"
                          variant="outline"
          className="getranked-button-outline"
                          disabled={busy}
                          onClick={() =>
                            void withBusy(async () => {
                              const token = await getApiAccessToken();
                              await deleteGetRankedTopic(token, t.id);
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
                  {pendingTopics.length === 0 ? (
                    <Text color="fg.muted">No pending suggestions.</Text>
                  ) : null}
                  {pendingTopics.map((t) => (
                    <HStack key={t.id} justify="space-between" gap="2" flexWrap="wrap" py="2">
                      <Stack gap="0">
                        <Text fontWeight="semibold">{t.text}</Text>
                        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                          {t.proposed_by?.display_name || t.proposed_by?.email || "Unknown"}
                        </Text>
                      </Stack>
                      {reviewButtons(t)}
                    </HStack>
                  ))}
                </Stack>
              </Tabs.Content>
            </Tabs.Root>
          </Stack>
        </Box>
      </Box>
    </Stack>
  );
}
