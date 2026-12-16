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
  ONESENOUGH_LIST_FILTER_LABELS,
  ONESENOUGH_LIST_FILTERS,
  bulkImportOnesEnoughMarquees,
  bulkImportOnesEnoughSecretWords,
  createOnesEnoughMarquee,
  createOnesEnoughSecretWord,
  createOnesEnoughSuggestAxis,
  deleteOnesEnoughMarquee,
  deleteOnesEnoughSecretWord,
  deleteOnesEnoughSuggestAxis,
  fetchOnesEnoughPendingCount,
  listOnesEnoughMarquees,
  listOnesEnoughSecretWords,
  listOnesEnoughSuggestAxes,
  onesEnoughReviewPatch,
  patchOnesEnoughMarquee,
  patchOnesEnoughSecretWord,
  type OnesEnoughListFilter,
} from "./api";
import { OnesEnoughError } from "./OnesEnoughBits";
import type {
  OnesEnoughMarqueeAdmin,
  OnesEnoughSecretWordAdmin,
  OnesEnoughSuggestAxis,
} from "./types";

type AdminTab = "words" | "marquees" | "axes" | "pending";

export default function OnesEnoughAdminPage() {
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;

  const [tab, setTab] = useState<AdminTab>("words");
  const [wordFilter, setWordFilter] = useState<OnesEnoughListFilter>("all");
  const [marqueeFilter, setMarqueeFilter] = useState<OnesEnoughListFilter>("all");
  const [wordQ, setWordQ] = useState("");
  const [marqueeQ, setMarqueeQ] = useState("");
  const [words, setWords] = useState<OnesEnoughSecretWordAdmin[]>([]);
  const [marquees, setMarquees] = useState<OnesEnoughMarqueeAdmin[]>([]);
  const [axes, setAxes] = useState<OnesEnoughSuggestAxis[]>([]);
  const [pending, setPending] = useState(0);
  const [newText, setNewText] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [axisLabel, setAxisLabel] = useState("");
  const [axisSide, setAxisSide] = useState<"a" | "b">("a");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!isStaff) return;
    setError(null);
    try {
      const token = await getApiAccessToken();
      const [w, m, a, p] = await Promise.all([
        listOnesEnoughSecretWords(token, { q: wordQ, listFilter: wordFilter }),
        listOnesEnoughMarquees(token, { q: marqueeQ, listFilter: marqueeFilter }),
        listOnesEnoughSuggestAxes(token),
        fetchOnesEnoughPendingCount(token),
      ]);
      setWords(w);
      setMarquees(m);
      setAxes(a);
      setPending(p.pending_count);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load admin data.");
    }
  }, [getApiAccessToken, isStaff, marqueeFilter, marqueeQ, wordFilter, wordQ]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (!isAuthenticated) return <Navigate to="/onesenough" replace />;
  if (!isStaff) {
    return (
      <Box p="4">
        <Text>Staff only.</Text>
        <PondButton asChild mt="2">
          <RouterLink to="/onesenough">Back</RouterLink>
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

  function filterSelect(
    value: OnesEnoughListFilter,
    onChange: (next: OnesEnoughListFilter) => void,
  ) {
    return (
      <PondNativeSelect
        rootProps={{ size: "sm" }}
        fieldProps={{
          value,
          "aria-label": "List filter",
          onChange: (e) => onChange(e.target.value as OnesEnoughListFilter),
        }}
      >
        {ONESENOUGH_LIST_FILTERS.map((f) => (
          <option key={f} value={f}>
            {ONESENOUGH_LIST_FILTER_LABELS[f]}
          </option>
        ))}
      </PondNativeSelect>
    );
  }

  return (
    <Stack flex="1" minH="full" gap="0" {...fullBleedStackProps}>
      <Box flex="1" bg="bg" px={0} py="2">
        <Box {...APP_SHELL_TRAY_PROPS} maxW="4xl">
          <Stack gap="3" p="2">
            <HStack justify="space-between" flexWrap="wrap" gap="2">
              <Heading size="lg">One&apos;s Enough admin</Heading>
              <PondButton asChild size="sm" variant="outline">
                <RouterLink to="/onesenough">Back to game</RouterLink>
              </PondButton>
            </HStack>
            <OnesEnoughError message={error} />
            {info ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="lilypad.solid">
                {info}
              </Text>
            ) : null}

            <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as AdminTab)} variant="plain">
              <Tabs.List {...APP_SHELL_TAB_LIST_PROPS}>
                <Tabs.Trigger value="words" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Secret words
                </Tabs.Trigger>
                <Tabs.Trigger value="marquees" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Marquees
                </Tabs.Trigger>
                <Tabs.Trigger value="axes" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Suggest categories
                </Tabs.Trigger>
                <Tabs.Trigger value="pending" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Pending{pending ? ` (${pending})` : ""}
                </Tabs.Trigger>
              </Tabs.List>

              <Tabs.Content value="words" p="2">
                <Stack gap="3">
                  <HStack gap="2" flexWrap="wrap">
                    <Input
                      {...PANEL_FIELD_PROPS}
                      value={wordQ}
                      placeholder="Search"
                      onChange={(e) => setWordQ(e.target.value)}
                      maxW="16rem"
                    />
                    {filterSelect(wordFilter, setWordFilter)}
                    <PondButton size="sm" variant="outline" onClick={() => void reload()}>
                      Refresh
                    </PondButton>
                  </HStack>
                  <HStack gap="2" align="flex-end">
                    <Input
                      {...PANEL_FIELD_PROPS}
                      value={newText}
                      placeholder="New secret word"
                      onChange={(e) => setNewText(e.target.value)}
                    />
                    <PondButton
                      disabled={busy || !newText.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          await createOnesEnoughSecretWord(token, { text: newText.trim() });
                          setNewText("");
                          setInfo("Added word.");
                        })
                      }
                    >
                      Add
                    </PondButton>
                  </HStack>
                  <Stack gap="1">
                    <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.helper}>
                      Bulk import (comma or newline separated)
                    </Text>
                    <Textarea
                      value={bulkText}
                      onChange={(e) => setBulkText(e.target.value)}
                      minH="5rem"
                      placeholder="Hammer, Chile, Gumbo…"
                    />
                    <PondButton
                      alignSelf="flex-start"
                      disabled={busy || !bulkText.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          const res = await bulkImportOnesEnoughSecretWords(token, bulkText);
                          setBulkText("");
                          setInfo(
                            `Imported ${res.created_count}, skipped ${res.skipped_count}.`,
                          );
                        })
                      }
                    >
                      Import
                    </PondButton>
                  </Stack>
                  <Stack gap="1" divideY="1px">
                    {words.map((w) => (
                      <HStack key={w.id} py="2" gap="2" flexWrap="wrap" justify="space-between">
                        <Stack gap="0" flex="1" minW="10rem">
                          <Text fontWeight="semibold">{w.text}</Text>
                          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                            {w.review_status}
                            {w.is_active ? "" : " · inactive"} · dealt {w.times_dealt} · success{" "}
                            {w.success_percent ?? "—"}% · cancel {w.cancel_percent ?? "—"}%
                          </Text>
                        </Stack>
                        <PondButton
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void withBusy(async () => {
                              const token = await getApiAccessToken();
                              await patchOnesEnoughSecretWord(token, w.id, {
                                is_active: !w.is_active,
                              });
                            })
                          }
                        >
                          {w.is_active ? "Deactivate" : "Activate"}
                        </PondButton>
                        <PondButton
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void withBusy(async () => {
                              const token = await getApiAccessToken();
                              await deleteOnesEnoughSecretWord(token, w.id);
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

              <Tabs.Content value="marquees" p="2">
                <Stack gap="3">
                  <HStack gap="2" flexWrap="wrap">
                    <Input
                      {...PANEL_FIELD_PROPS}
                      value={marqueeQ}
                      placeholder="Search"
                      onChange={(e) => setMarqueeQ(e.target.value)}
                      maxW="16rem"
                    />
                    {filterSelect(marqueeFilter, setMarqueeFilter)}
                    <PondButton size="sm" variant="outline" onClick={() => void reload()}>
                      Refresh
                    </PondButton>
                  </HStack>
                  <HStack gap="2" align="flex-end">
                    <Input
                      {...PANEL_FIELD_PROPS}
                      value={newText}
                      placeholder="New waiting suggestion"
                      onChange={(e) => setNewText(e.target.value)}
                    />
                    <PondButton
                      disabled={busy || !newText.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          await createOnesEnoughMarquee(token, { text: newText.trim() });
                          setNewText("");
                        })
                      }
                    >
                      Add
                    </PondButton>
                  </HStack>
                  <Stack gap="1">
                    <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.helper}>
                      Bulk import
                    </Text>
                    <Textarea
                      value={bulkText}
                      onChange={(e) => setBulkText(e.target.value)}
                      minH="5rem"
                    />
                    <PondButton
                      alignSelf="flex-start"
                      disabled={busy || !bulkText.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          const res = await bulkImportOnesEnoughMarquees(token, bulkText);
                          setBulkText("");
                          setInfo(
                            `Imported ${res.created_count}, skipped ${res.skipped_count}.`,
                          );
                        })
                      }
                    >
                      Import
                    </PondButton>
                  </Stack>
                  <Stack gap="1">
                    {marquees.map((m) => (
                      <HStack key={m.id} py="2" gap="2" justify="space-between" flexWrap="wrap">
                        <Stack gap="0" flex="1">
                          <Text>{m.text}</Text>
                          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                            shown {m.times_revealed} · {m.review_status}
                          </Text>
                        </Stack>
                        <PondButton
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void withBusy(async () => {
                              const token = await getApiAccessToken();
                              await patchOnesEnoughMarquee(token, m.id, {
                                is_active: !m.is_active,
                              });
                            })
                          }
                        >
                          {m.is_active ? "Deactivate" : "Activate"}
                        </PondButton>
                        <PondButton
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void withBusy(async () => {
                              const token = await getApiAccessToken();
                              await deleteOnesEnoughMarquee(token, m.id);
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

              <Tabs.Content value="axes" p="2">
                <Stack gap="3">
                  <HStack gap="2" align="flex-end" flexWrap="wrap">
                    <PondNativeSelect
                      rootProps={{ size: "sm" }}
                      fieldProps={{
                        value: axisSide,
                        onChange: (e) => setAxisSide(e.target.value as "a" | "b"),
                      }}
                    >
                      <option value="a">Axis A (adjective)</option>
                      <option value="b">Axis B (noun)</option>
                    </PondNativeSelect>
                    <Input
                      {...PANEL_FIELD_PROPS}
                      value={axisLabel}
                      placeholder="Label"
                      onChange={(e) => setAxisLabel(e.target.value)}
                    />
                    <PondButton
                      disabled={busy || !axisLabel.trim()}
                      onClick={() =>
                        void withBusy(async () => {
                          const token = await getApiAccessToken();
                          await createOnesEnoughSuggestAxis(token, {
                            axis: axisSide,
                            label: axisLabel.trim(),
                          });
                          setAxisLabel("");
                        })
                      }
                    >
                      Add
                    </PondButton>
                  </HStack>
                  <Stack gap="1">
                    {axes.map((a) => (
                      <HStack key={a.id} justify="space-between" py="1">
                        <Text>
                          <Text as="span" fontWeight="semibold">
                            {a.axis.toUpperCase()}
                          </Text>{" "}
                          {a.label}{" "}
                          <Text as="span" color="fg.muted" fontSize={APP_TEXT_SIZES.helper}>
                            (shown {a.times_shown})
                          </Text>
                        </Text>
                        <PondButton
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void withBusy(async () => {
                              const token = await getApiAccessToken();
                              await deleteOnesEnoughSuggestAxis(token, a.id);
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
                  {words.filter((w) => w.review_status === "pending").length === 0 ? (
                    <Text color="fg.muted">No pending suggestions.</Text>
                  ) : null}
                  {words
                    .filter((w) => w.review_status === "pending")
                    .map((w) => (
                      <HStack key={w.id} justify="space-between" gap="2" flexWrap="wrap" py="2">
                        <Stack gap="0">
                          <Text fontWeight="semibold">{w.text}</Text>
                          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                            {w.proposed_by?.display_name || w.proposed_by?.email || "Unknown"}
                          </Text>
                        </Stack>
                        <HStack gap="2">
                          <PondButton
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void withBusy(async () => {
                                const token = await getApiAccessToken();
                                await patchOnesEnoughSecretWord(
                                  token,
                                  w.id,
                                  onesEnoughReviewPatch(true),
                                );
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
                                await patchOnesEnoughSecretWord(
                                  token,
                                  w.id,
                                  onesEnoughReviewPatch(false),
                                );
                              })
                            }
                          >
                            Reject
                          </PondButton>
                        </HStack>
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
