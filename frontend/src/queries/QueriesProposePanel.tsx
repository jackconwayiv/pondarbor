import { Input, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { proposeQueriesPrompt } from "./api";
import { QueriesError } from "./QueriesBits";
import { PROMPT_TEXT_MAX, sanitizePromptInput } from "./queriesUi";

export default function QueriesProposePanel() {
  const { getApiAccessToken } = useAppSession();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function handleSubmit() {
    const prompt = text.trim();
    if (!prompt) {
      setError("Enter a question.");
      return;
    }
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const token = await getApiAccessToken();
      await proposeQueriesPrompt(token, { text: prompt });
      setText("");
      setOk(`Submitted “${prompt}” for review.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="3">
      <Text fontSize={APP_TEXT_SIZES.body}>
        Suggest a question for the table: something worth lingering over with coffee, like
        “What small kindness stayed with you?”
      </Text>
      <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
        Approved suggestions go live for everyone. Duplicates are rejected.
      </Text>
      <Input
        value={text}
        onChange={(e) => setText(sanitizePromptInput(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !busy && text.trim()) void handleSubmit();
        }}
        placeholder="A question for the table"
        maxLength={PROMPT_TEXT_MAX}
      />
      <QueriesError message={error} />
      {ok ? (
        <Text fontSize={APP_TEXT_SIZES.helper} fontWeight="medium" className="queries-kicker">
          {ok}
        </Text>
      ) : null}
      <PondButton alignSelf="flex-start" disabled={busy || !text.trim()} onClick={() => void handleSubmit()}>
        {busy ? "Submitting…" : "Submit suggestion"}
      </PondButton>
    </Stack>
  );
}
