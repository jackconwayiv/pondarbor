import { HStack, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import PondNativeSelect from "../components/PondNativeSelect";
import { APP_TEXT_SIZES, PANEL_FIELD_PROPS } from "../theme/typography";
import { proposeBlinkTwicePrompt, proposeBlinkTwiceWord } from "./api";
import { BlinkTwiceError } from "./BlinkTwiceBits";
import { BLINKTWICE_CATEGORIES, type BlinkTwiceCategory } from "./types";

type ProposeKind = "word" | "prompt";

const WORD_MAX = 64;
const PROMPT_MAX = 500;

const CATEGORY_HELP: Record<BlinkTwiceCategory, string> = {
  glue: "Connecting words, such as articles, pronouns, prepositions, conjunctions, and helping verbs. Examples: the, my, of, and, is.",
  verb: "Action or state words. Examples: run, hide, remember.",
  noun: "People, places, things, and ideas. Examples: goose, kitchen, secret.",
  adjective: "Words that describe a noun. Examples: tiny, loud, suspicious.",
};

/** Member word/prompt proposal form; staff review before anything is dealt. */
export default function BlinkTwiceProposePanel() {
  const { getApiAccessToken } = useAppSession();
  const [kind, setKind] = useState<ProposeKind>("word");
  const [wordText, setWordText] = useState("");
  const [category, setCategory] = useState<BlinkTwiceCategory>("noun");
  const [promptText, setPromptText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const text = (kind === "word" ? wordText : promptText).trim();

  async function submit() {
    if (!text) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const token = await getApiAccessToken();
      if (kind === "word") {
        await proposeBlinkTwiceWord(token, { text, category });
        setWordText("");
      } else {
        await proposeBlinkTwicePrompt(token, { text });
        setPromptText("");
      }
      setSuccess("Submitted for review. Thanks!");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setBusy(false);
    }
  }

  function pickKind(next: ProposeKind) {
    setKind(next);
    setError(null);
    setSuccess(null);
  }

  return (
    <Stack gap="3">
      <Text fontSize={APP_TEXT_SIZES.body}>
        Suggest a new word magnet or round prompt. Staff review every proposal; approved ones join
        the game, and prompts credit you on screen when they come up.
      </Text>
      <HStack gap="2" role="group" aria-label="Proposal type">
        {(["word", "prompt"] as const).map((k) => (
          <PondButton
            key={k}
            size="sm"
            variant={kind === k ? "solid" : "outline"}
            colorPalette={kind === k ? undefined : "sky"}
            aria-pressed={kind === k}
            onClick={() => pickKind(k)}
          >
            {k === "word" ? "Word" : "Prompt"}
          </PondButton>
        ))}
      </HStack>
      {kind === "word" ? (
        <Stack gap="1">
          <HStack gap="2" align="end" flexWrap="wrap">
            <Stack gap="1" flex="1" minW="10rem">
              <Text fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                Word
              </Text>
              <Input
                {...PANEL_FIELD_PROPS}
                value={wordText}
                maxLength={WORD_MAX}
                placeholder="e.g. kumquat"
                onChange={(e) => setWordText(e.target.value)}
              />
            </Stack>
            <Stack gap="1" minW="9rem">
              <Text fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                Category
              </Text>
              <PondNativeSelect
                fieldProps={{
                  value: category,
                  onChange: (e) => setCategory(e.target.value as BlinkTwiceCategory),
                  "aria-describedby": "blinktwice-category-help",
                }}
              >
                {BLINKTWICE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </PondNativeSelect>
            </Stack>
          </HStack>
          <Text id="blinktwice-category-help" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            {CATEGORY_HELP[category]}
          </Text>
        </Stack>
      ) : (
        <Stack gap="1">
          <Text fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
            Prompt
          </Text>
          <Textarea
            {...PANEL_FIELD_PROPS}
            rows={3}
            value={promptText}
            maxLength={PROMPT_MAX}
            placeholder="e.g. Write a breakup text to your houseplant"
            onChange={(e) => setPromptText(e.target.value)}
          />
        </Stack>
      )}
      <BlinkTwiceError message={error} />
      {success ? (
        <Text role="status" color="#8c2f2a" fontWeight="medium" fontSize={APP_TEXT_SIZES.helper}>
          {success}
        </Text>
      ) : null}
      <PondButton alignSelf="flex-start" loading={busy} disabled={!text} onClick={() => void submit()}>
        Submit proposal
      </PondButton>
    </Stack>
  );
}
