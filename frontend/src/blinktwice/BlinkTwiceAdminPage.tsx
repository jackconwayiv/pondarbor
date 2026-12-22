import { Badge, Box, Heading, HStack, Input, Stack, Table, Tabs, Text, Textarea } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import PondNativeSelect from "../components/PondNativeSelect";
import { APP_SHELL_TAB_LIST_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import {
  APP_SHELL_TRAY_PROPS,
  APP_TEXT_SIZES,
  PANEL_ENTRY_CARD_PROPS,
  PANEL_FIELD_PROPS,
  PANEL_NESTED_BLOCK_PROPS,
} from "../theme/typography";
import { fullBleedStackProps } from "../responsive";
import {
  BLINKTWICE_LIST_FILTER_LABELS,
  BLINKTWICE_LIST_FILTERS,
  blinkTwiceReviewPatch,
  bulkImportBlinkTwicePrompts,
  bulkImportBlinkTwiceWords,
  createBlinkTwicePrompt,
  createBlinkTwiceWord,
  deleteBlinkTwicePrompt,
  deleteBlinkTwiceWord,
  fetchBlinkTwicePendingCount,
  listBlinkTwicePrompts,
  listBlinkTwiceWords,
  patchBlinkTwicePrompt,
  patchBlinkTwiceWord,
  type BlinkTwiceListFilter,
} from "./api";
import { BlinkTwiceError, BlinkTwiceShell } from "./BlinkTwiceBits";
import {
  BLINKTWICE_CATEGORIES,
  type BlinkTwiceCategory,
  type BlinkTwicePendingCount,
  type BlinkTwiceProposer,
  type BlinkTwicePromptAdmin,
  type BlinkTwiceReviewStatus,
  type BlinkTwiceWordAdmin,
} from "./types";

type SortDir = "asc" | "desc";
type SortState<K extends string> = { key: K; dir: SortDir };

/** Column sort, with pending proposals always pinned to the top. */
function sortRows<T extends { review_status: BlinkTwiceReviewStatus }, K extends string>(
  rows: T[],
  sort: SortState<K>,
  get: (row: T, key: K) => string | number,
) {
  const mul = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const pend = Number(b.review_status === "pending") - Number(a.review_status === "pending");
    if (pend !== 0) return pend;
    const va = get(a, sort.key);
    const vb = get(b, sort.key);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * mul;
    return String(va).localeCompare(String(vb)) * mul;
  });
}

function ProposedByMeta({ proposer }: { proposer: BlinkTwiceProposer | null }) {
  if (!proposer) return null;
  const label = proposer.display_name || proposer.email || `User ${proposer.id}`;
  return (
    <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
      Proposed by {label}
      {proposer.display_name && proposer.email ? ` (${proposer.email})` : ""}
    </Text>
  );
}

/** Active cell: pending rows get a badge (toggle is meaningless until reviewed). */
function ActiveCell({
  status,
  isActive,
  busy,
  onToggle,
}: {
  status: BlinkTwiceReviewStatus;
  isActive: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  if (status === "pending") {
    return (
      <Badge bg="yellow.200" color="black">
        Pending
      </Badge>
    );
  }
  return (
    <HStack gap="1">
      <PondButton size="xs" variant="outline" colorPalette={isActive ? "lilypad" : "sky"} disabled={busy} onClick={onToggle}>
        {isActive ? "On" : "Off"}
      </PondButton>
      {status === "rejected" ? (
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          rejected
        </Text>
      ) : null}
    </HStack>
  );
}

function ReviewButtons({ busy, onReview }: { busy: boolean; onReview: (approve: boolean) => void }) {
  return (
    <>
      <PondButton size="xs" disabled={busy} onClick={() => onReview(true)}>
        Approve
      </PondButton>
      <PondButton size="xs" variant="outline" colorPalette="nautical" disabled={busy} onClick={() => onReview(false)}>
        Reject
      </PondButton>
    </>
  );
}

function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  numeric = false,
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (s: SortState<K>) => void;
  numeric?: boolean;
}) {
  const active = sort.key === sortKey;
  return (
    <Table.ColumnHeader
      textAlign={numeric ? "end" : "start"}
      cursor="pointer"
      userSelect="none"
      whiteSpace="nowrap"
      onClick={() =>
        onSort({ key: sortKey, dir: active && sort.dir === "desc" ? "asc" : active ? "desc" : numeric ? "desc" : "asc" })
      }
    >
      {label}
      {active ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
    </Table.ColumnHeader>
  );
}

/** Two-step destructive confirm: first click arms, second deletes; Escape or outside click cancels. */
function useArmedDelete() {
  const [armedId, setArmedId] = useState<number | null>(null);
  useEffect(() => {
    if (armedId == null) return;
    const cancel = (e: Event) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.(`[data-armed-delete="${armedId}"]`)) return;
      setArmedId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setArmedId(null);
    };
    document.addEventListener("mousedown", cancel);
    document.addEventListener("touchstart", cancel);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", cancel);
      document.removeEventListener("touchstart", cancel);
      document.removeEventListener("keydown", onKey);
    };
  }, [armedId]);
  return { armedId, setArmedId };
}

function DeleteButton({
  id,
  armedId,
  setArmedId,
  onConfirm,
  disabled,
}: {
  id: number;
  armedId: number | null;
  setArmedId: (id: number | null) => void;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const armed = armedId === id;
  return (
    <PondButton
      size="xs"
      variant={armed ? "solid" : "outline"}
      colorPalette="nautical"
      data-armed-delete={id}
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmedId(null);
          onConfirm();
        } else {
          setArmedId(id);
        }
      }}
    >
      {armed ? "Confirm Delete" : "Delete"}
    </PondButton>
  );
}

function Toolbar({ children }: { children: ReactNode }) {
  return (
    <HStack gap="2" align="end" flexWrap="wrap">
      {children}
    </HStack>
  );
}

function Labeled({ label, children, minW = "10rem", flex }: { label: string; children: ReactNode; minW?: string; flex?: string }) {
  return (
    <Stack gap="1" minW={minW} flex={flex}>
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        {label}
      </Text>
      {children}
    </Stack>
  );
}

function CategorySelect({
  value,
  onChange,
  allowAll = false,
  allLabel = "All categories",
}: {
  value: BlinkTwiceCategory | "";
  onChange: (v: BlinkTwiceCategory | "") => void;
  allowAll?: boolean;
  allLabel?: string;
}) {
  return (
    <PondNativeSelect
      rootProps={{ size: "sm" }}
      fieldProps={{ value, onChange: (e) => onChange(e.target.value as BlinkTwiceCategory | "") }}
    >
      {allowAll ? <option value="">{allLabel}</option> : null}
      {BLINKTWICE_CATEGORIES.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </PondNativeSelect>
  );
}

function ListFilterSelect({
  value,
  onChange,
}: {
  value: BlinkTwiceListFilter;
  onChange: (v: BlinkTwiceListFilter) => void;
}) {
  return (
    <PondNativeSelect
      rootProps={{ size: "sm" }}
      fieldProps={{ value, onChange: (e) => onChange(e.target.value as BlinkTwiceListFilter) }}
    >
      {BLINKTWICE_LIST_FILTERS.map((f) => (
        <option key={f} value={f}>
          {BLINKTWICE_LIST_FILTER_LABELS[f]}
        </option>
      ))}
    </PondNativeSelect>
  );
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

type WordSortKey = "text" | "category" | "times_dealt" | "times_submitted" | "times_trashed" | "avg_points";

function WordsAdmin({ onChanged }: { onChanged: () => void }) {
  const { getApiAccessToken } = useAppSession();
  const [words, setWords] = useState<BlinkTwiceWordAdmin[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<BlinkTwiceCategory | "">("");
  const [listFilter, setListFilter] = useState<BlinkTwiceListFilter>("all");
  const [sort, setSort] = useState<SortState<WordSortKey>>({ key: "category", dir: "asc" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newText, setNewText] = useState("");
  const [newCategory, setNewCategory] = useState<BlinkTwiceCategory>("noun");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [editCategory, setEditCategory] = useState<BlinkTwiceCategory>("noun");
  const [bulkText, setBulkText] = useState("");
  const [bulkCategory, setBulkCategory] = useState<BlinkTwiceCategory | "">("");
  const { armedId, setArmedId } = useArmedDelete();

  const run = useCallback(
    async (fn: (token: string) => Promise<void>) => {
      setBusy(true);
      setError(null);
      try {
        await fn(await getApiAccessToken());
        onChanged();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [getApiAccessToken, onChanged],
  );

  const load = useCallback(
    () =>
      run(async (token) => {
        setWords(await listBlinkTwiceWords(token, { q: query, category, listFilter }));
      }),
    [category, listFilter, query, run],
  );

  useEffect(() => {
    void load();
    // Reload on filter changes; search runs on Enter / Refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, listFilter]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const replaceWord = (w: BlinkTwiceWordAdmin) => setWords((cur) => cur.map((x) => (x.id === w.id ? w : x)));

  const sorted = useMemo(() => sortRows(words, sort, (w, k) => w[k]), [words, sort]);

  return (
    <Stack gap="3">
      <Box {...PANEL_NESTED_BLOCK_PROPS}>
        <Toolbar>
          <Labeled label="New word" flex="1">
            <Input
              {...PANEL_FIELD_PROPS}
              size="sm"
              value={newText}
              maxLength={64}
              placeholder="e.g. banana"
              onChange={(e) => setNewText(e.target.value)}
            />
          </Labeled>
          <Labeled label="Category" minW="8rem">
            <CategorySelect value={newCategory} onChange={(v) => v && setNewCategory(v)} />
          </Labeled>
          <PondButton
            size="sm"
            disabled={busy || !newText.trim()}
            onClick={() =>
              void run(async (token) => {
                const created = await createBlinkTwiceWord(token, { text: newText.trim(), category: newCategory });
                setWords((cur) => [created, ...cur]);
                setNewText("");
                setNotice(`Added “${created.text}”.`);
              })
            }
          >
            Add
          </PondButton>
        </Toolbar>
      </Box>

      <Toolbar>
        <Labeled label="Search" flex="1">
          <Input
            {...PANEL_FIELD_PROPS}
            size="sm"
            value={query}
            placeholder="Filter words…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void load();
            }}
          />
        </Labeled>
        <Labeled label="Category" minW="9rem">
          <CategorySelect value={category} onChange={setCategory} allowAll />
        </Labeled>
        <Labeled label="List" minW="9rem">
          <ListFilterSelect value={listFilter} onChange={setListFilter} />
        </Labeled>
        <PondButton size="sm" colorPalette="sky" loading={busy} onClick={() => void load()}>
          Refresh
        </PondButton>
      </Toolbar>

      <BlinkTwiceError message={error} />
      {notice ? (
        <Text role="status" color="lilypad.solid" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
          {notice}
        </Text>
      ) : null}
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        {words.length} words · avg pts = points earned ÷ times played on a submitted note
      </Text>

      <Table.ScrollArea borderWidth="1px" borderColor="border" borderRadius="md" maxH="70vh">
        <Table.Root size="sm" stickyHeader interactive>
          <Table.Header>
            <Table.Row>
              <SortHeader label="Word" sortKey="text" sort={sort} onSort={setSort} />
              <SortHeader label="Category" sortKey="category" sort={sort} onSort={setSort} />
              <SortHeader label="Dealt" sortKey="times_dealt" sort={sort} onSort={setSort} numeric />
              <SortHeader label="Played" sortKey="times_submitted" sort={sort} onSort={setSort} numeric />
              <SortHeader label="Trashed" sortKey="times_trashed" sort={sort} onSort={setSort} numeric />
              <SortHeader label="Avg pts" sortKey="avg_points" sort={sort} onSort={setSort} numeric />
              <Table.ColumnHeader>Active</Table.ColumnHeader>
              <Table.ColumnHeader />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {sorted.map((w) => {
              const editing = editingId === w.id;
              return (
                <Table.Row key={w.id} opacity={w.is_active || w.review_status === "pending" ? 1 : 0.55}>
                  <Table.Cell>
                    {editing ? (
                      <Input {...PANEL_FIELD_PROPS} size="xs" value={editText} onChange={(e) => setEditText(e.target.value)} />
                    ) : (
                      <Text fontWeight="medium">{w.text}</Text>
                    )}
                    <ProposedByMeta proposer={w.proposed_by} />
                  </Table.Cell>
                  <Table.Cell>
                    {editing ? (
                      <CategorySelect value={editCategory} onChange={(v) => v && setEditCategory(v)} />
                    ) : (
                      w.category
                    )}
                  </Table.Cell>
                  <Table.Cell textAlign="end">{w.times_dealt}</Table.Cell>
                  <Table.Cell textAlign="end">{w.times_submitted}</Table.Cell>
                  <Table.Cell textAlign="end">{w.times_trashed}</Table.Cell>
                  <Table.Cell textAlign="end">{w.avg_points.toFixed(2)}</Table.Cell>
                  <Table.Cell>
                    <ActiveCell
                      status={w.review_status}
                      isActive={w.is_active}
                      busy={busy}
                      onToggle={() =>
                        void run(async (token) => {
                          replaceWord(await patchBlinkTwiceWord(token, w.id, { is_active: !w.is_active }));
                        })
                      }
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <HStack gap="1" justify="flex-end">
                      {w.review_status === "pending" && !editing ? (
                        <ReviewButtons
                          busy={busy}
                          onReview={(approve) =>
                            void run(async (token) => {
                              replaceWord(await patchBlinkTwiceWord(token, w.id, blinkTwiceReviewPatch(approve)));
                              setNotice(`${approve ? "Approved" : "Rejected"} “${w.text}”.`);
                            })
                          }
                        />
                      ) : null}
                      {editing ? (
                        <>
                          <PondButton
                            size="xs"
                            disabled={busy || !editText.trim()}
                            onClick={() =>
                              void run(async (token) => {
                                replaceWord(
                                  await patchBlinkTwiceWord(token, w.id, { text: editText.trim(), category: editCategory }),
                                );
                                setEditingId(null);
                              })
                            }
                          >
                            Save
                          </PondButton>
                          <PondButton size="xs" variant="outline" colorPalette="sky" onClick={() => setEditingId(null)}>
                            Cancel
                          </PondButton>
                        </>
                      ) : (
                        <>
                          <PondButton
                            size="xs"
                            variant="outline"
                            colorPalette="sky"
                            onClick={() => {
                              setEditingId(w.id);
                              setEditText(w.text);
                              setEditCategory(w.category);
                            }}
                          >
                            Edit
                          </PondButton>
                          <DeleteButton
                            id={w.id}
                            armedId={armedId}
                            setArmedId={setArmedId}
                            disabled={busy}
                            onConfirm={() =>
                              void run(async (token) => {
                                await deleteBlinkTwiceWord(token, w.id);
                                setWords((cur) => cur.filter((x) => x.id !== w.id));
                              })
                            }
                          />
                        </>
                      )}
                    </HStack>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      <Box {...PANEL_NESTED_BLOCK_PROPS}>
        <Stack gap="2">
          <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
            Bulk import
          </Text>
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            One word per line. Prefix a line with <code>noun: </code>, <code>verb: </code>,{" "}
            <code>adjective: </code> or <code>glue: </code>, or choose a default category. Existing
            words are skipped.
          </Text>
          <Textarea
            {...PANEL_FIELD_PROPS}
            rows={6}
            value={bulkText}
            placeholder={"noun: pickle\nverb: whisper\nthe"}
            onChange={(e) => setBulkText(e.target.value)}
          />
          <Toolbar>
            <Labeled label="Default category" minW="10rem">
              <CategorySelect value={bulkCategory} onChange={setBulkCategory} allowAll allLabel="(per-line prefix)" />
            </Labeled>
            <PondButton
              size="sm"
              disabled={busy || !bulkText.trim()}
              onClick={() =>
                void run(async (token) => {
                  const res = await bulkImportBlinkTwiceWords(token, bulkText, bulkCategory);
                  setWords((cur) => [...res.words, ...cur]);
                  setBulkText("");
                  setNotice(
                    `Imported ${res.created_count} word${res.created_count === 1 ? "" : "s"}` +
                      (res.skipped.length ? `; skipped ${res.skipped.length} duplicate(s).` : "."),
                  );
                })
              }
            >
              Import
            </PondButton>
          </Toolbar>
        </Stack>
      </Box>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

type PromptSortKey = "text" | "times_used" | "times_skipped";

function PromptsAdmin({ onChanged }: { onChanged: () => void }) {
  const { getApiAccessToken } = useAppSession();
  const [prompts, setPrompts] = useState<BlinkTwicePromptAdmin[]>([]);
  const [query, setQuery] = useState("");
  const [listFilter, setListFilter] = useState<BlinkTwiceListFilter>("all");
  const [sort, setSort] = useState<SortState<PromptSortKey>>({ key: "times_used", dir: "desc" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newText, setNewText] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [bulkText, setBulkText] = useState("");
  const { armedId, setArmedId } = useArmedDelete();

  const run = useCallback(
    async (fn: (token: string) => Promise<void>) => {
      setBusy(true);
      setError(null);
      try {
        await fn(await getApiAccessToken());
        onChanged();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [getApiAccessToken, onChanged],
  );

  const load = useCallback(
    () =>
      run(async (token) => {
        setPrompts(await listBlinkTwicePrompts(token, { q: query, listFilter }));
      }),
    [listFilter, query, run],
  );

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listFilter]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const replacePrompt = (p: BlinkTwicePromptAdmin) =>
    setPrompts((cur) => cur.map((x) => (x.id === p.id ? p : x)));

  const sorted = useMemo(() => sortRows(prompts, sort, (p, k) => p[k]), [prompts, sort]);

  return (
    <Stack gap="3">
      <Box {...PANEL_NESTED_BLOCK_PROPS}>
        <Toolbar>
          <Labeled label="New prompt" flex="1" minW="14rem">
            <Input
              {...PANEL_FIELD_PROPS}
              size="sm"
              value={newText}
              maxLength={500}
              placeholder="e.g. Describe your ideal Sunday"
              onChange={(e) => setNewText(e.target.value)}
            />
          </Labeled>
          <PondButton
            size="sm"
            disabled={busy || !newText.trim()}
            onClick={() =>
              void run(async (token) => {
                const created = await createBlinkTwicePrompt(token, { text: newText.trim() });
                setPrompts((cur) => [created, ...cur]);
                setNewText("");
                setNotice("Prompt added.");
              })
            }
          >
            Add
          </PondButton>
        </Toolbar>
      </Box>

      <Toolbar>
        <Labeled label="Search" flex="1">
          <Input
            {...PANEL_FIELD_PROPS}
            size="sm"
            value={query}
            placeholder="Filter prompts…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void load();
            }}
          />
        </Labeled>
        <Labeled label="List" minW="9rem">
          <ListFilterSelect value={listFilter} onChange={setListFilter} />
        </Labeled>
        <PondButton size="sm" colorPalette="sky" loading={busy} onClick={() => void load()}>
          Refresh
        </PondButton>
      </Toolbar>

      <BlinkTwiceError message={error} />
      {notice ? (
        <Text role="status" color="lilypad.solid" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
          {notice}
        </Text>
      ) : null}
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        {prompts.length} prompts · “used” counts every draw, including ones later skipped
      </Text>

      <Table.ScrollArea borderWidth="1px" borderColor="border" borderRadius="md" maxH="70vh">
        <Table.Root size="sm" stickyHeader interactive>
          <Table.Header>
            <Table.Row>
              <SortHeader label="Prompt" sortKey="text" sort={sort} onSort={setSort} />
              <SortHeader label="Used" sortKey="times_used" sort={sort} onSort={setSort} numeric />
              <SortHeader label="Skipped" sortKey="times_skipped" sort={sort} onSort={setSort} numeric />
              <Table.ColumnHeader>Active</Table.ColumnHeader>
              <Table.ColumnHeader />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {sorted.map((p) => {
              const editing = editingId === p.id;
              return (
                <Table.Row key={p.id} opacity={p.is_active || p.review_status === "pending" ? 1 : 0.55}>
                  <Table.Cell minW="16rem">
                    {editing ? (
                      <Textarea
                        {...PANEL_FIELD_PROPS}
                        size="xs"
                        rows={2}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                      />
                    ) : (
                      p.text
                    )}
                    <ProposedByMeta proposer={p.proposed_by} />
                  </Table.Cell>
                  <Table.Cell textAlign="end">{p.times_used}</Table.Cell>
                  <Table.Cell textAlign="end">{p.times_skipped}</Table.Cell>
                  <Table.Cell>
                    <ActiveCell
                      status={p.review_status}
                      isActive={p.is_active}
                      busy={busy}
                      onToggle={() =>
                        void run(async (token) => {
                          replacePrompt(await patchBlinkTwicePrompt(token, p.id, { is_active: !p.is_active }));
                        })
                      }
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <HStack gap="1" justify="flex-end">
                      {p.review_status === "pending" && !editing ? (
                        <ReviewButtons
                          busy={busy}
                          onReview={(approve) =>
                            void run(async (token) => {
                              replacePrompt(await patchBlinkTwicePrompt(token, p.id, blinkTwiceReviewPatch(approve)));
                              setNotice(approve ? "Prompt approved." : "Prompt rejected.");
                            })
                          }
                        />
                      ) : null}
                      {editing ? (
                        <>
                          <PondButton
                            size="xs"
                            disabled={busy || !editText.trim()}
                            onClick={() =>
                              void run(async (token) => {
                                replacePrompt(await patchBlinkTwicePrompt(token, p.id, { text: editText.trim() }));
                                setEditingId(null);
                              })
                            }
                          >
                            Save
                          </PondButton>
                          <PondButton size="xs" variant="outline" colorPalette="sky" onClick={() => setEditingId(null)}>
                            Cancel
                          </PondButton>
                        </>
                      ) : (
                        <>
                          <PondButton
                            size="xs"
                            variant="outline"
                            colorPalette="sky"
                            onClick={() => {
                              setEditingId(p.id);
                              setEditText(p.text);
                            }}
                          >
                            Edit
                          </PondButton>
                          <DeleteButton
                            id={p.id}
                            armedId={armedId}
                            setArmedId={setArmedId}
                            disabled={busy}
                            onConfirm={() =>
                              void run(async (token) => {
                                await deleteBlinkTwicePrompt(token, p.id);
                                setPrompts((cur) => cur.filter((x) => x.id !== p.id));
                              })
                            }
                          />
                        </>
                      )}
                    </HStack>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      <Box {...PANEL_NESTED_BLOCK_PROPS}>
        <Stack gap="2">
          <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
            Bulk import
          </Text>
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            One prompt per line. Exact duplicates are skipped.
          </Text>
          <Textarea
            {...PANEL_FIELD_PROPS}
            rows={6}
            value={bulkText}
            placeholder={"Write a breakup text to your houseplant\nPitch a new national holiday"}
            onChange={(e) => setBulkText(e.target.value)}
          />
          <PondButton
            size="sm"
            alignSelf="flex-start"
            disabled={busy || !bulkText.trim()}
            onClick={() =>
              void run(async (token) => {
                const res = await bulkImportBlinkTwicePrompts(token, bulkText);
                setPrompts((cur) => [...res.prompts, ...cur]);
                setBulkText("");
                setNotice(
                  `Imported ${res.created_count} prompt${res.created_count === 1 ? "" : "s"}` +
                    (res.skipped.length ? `; skipped ${res.skipped.length} duplicate(s).` : "."),
                );
              })
            }
          >
            Import
          </PondButton>
        </Stack>
      </Box>
    </Stack>
  );
}

export default function BlinkTwiceAdminPage() {
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const [tab, setTab] = useState<"words" | "prompts">("words");
  const [pending, setPending] = useState<BlinkTwicePendingCount | null>(null);
  const isStaff = isAuthenticated && !!sessionUser?.user?.is_staff;

  const refreshPending = useCallback(() => {
    void (async () => {
      try {
        setPending(await fetchBlinkTwicePendingCount(await getApiAccessToken()));
      } catch {
        /* count is informational; list errors surface in each tab */
      }
    })();
  }, [getApiAccessToken]);

  useEffect(() => {
    if (isStaff) refreshPending();
  }, [isStaff, refreshPending]);

  if (!isStaff) {
    return (
      <BlinkTwiceShell noir={false}>
        <Text fontSize={APP_TEXT_SIZES.body} p="2">
          {isAuthenticated ? "Staff access required." : "Sign in required."}
        </Text>
      </BlinkTwiceShell>
    );
  }

  return (
    <Stack flex="1" minH="full" gap="0" {...fullBleedStackProps}>
      <Box flex="1" bg="bg" px={0} py="2">
        <Box {...APP_SHELL_TRAY_PROPS}>
          <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as "words" | "prompts")} variant="plain" lazyMount>
            <Stack gap="2" px="2" pt="2" pb="2">
              <Box {...PANEL_ENTRY_CARD_PROPS}>
                <Heading as="h1" size="lg">
                  👀 Blink Twice admin
                </Heading>
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  Word magnets and round prompts. Inactive, pending, or deleted content is never dealt.
                </Text>
                {pending ? (
                  <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold" pt="1">
                    Unreviewed: {pending.pending_count}
                    {pending.pending_count > 0 ? (
                      <Text as="span" fontWeight="normal" color="fg.muted">
                        {" "}
                        ({pending.pending_words} word{pending.pending_words === 1 ? "" : "s"} ·{" "}
                        {pending.pending_prompts} prompt{pending.pending_prompts === 1 ? "" : "s"})
                      </Text>
                    ) : null}
                  </Text>
                ) : null}
              </Box>
            </Stack>
            <Tabs.List {...APP_SHELL_TAB_LIST_PROPS}>
              <Tabs.Trigger value="words" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Words{pending?.pending_words ? ` (${pending.pending_words})` : ""}
              </Tabs.Trigger>
              <Tabs.Trigger value="prompts" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Prompts{pending?.pending_prompts ? ` (${pending.pending_prompts})` : ""}
              </Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="words" p="2">
              <WordsAdmin onChanged={refreshPending} />
            </Tabs.Content>
            <Tabs.Content value="prompts" p="2">
              <PromptsAdmin onChanged={refreshPending} />
            </Tabs.Content>
          </Tabs.Root>
        </Box>
      </Box>
    </Stack>
  );
}
