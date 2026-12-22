import { Input, Stack, Text } from "@chakra-ui/react";
import { useCallback, useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  fetchOnesEnoughSuggestPair,
  proposeOnesEnoughSecretWord,
  proposeOnesEnoughSecretWordInGame,
} from "./api";
import { OnesEnoughError } from "./OnesEnoughBits";
import { sanitizeClueInput } from "./onesenoughUi";
import type { OnesEnoughSuggestPair } from "./types";

export default function OnesEnoughProposePanel({
  inGame = false,
}: {
  /** Waiting-screen mode: any signed-in player may suggest, without a completed game. */
  inGame?: boolean;
}) {
  const { getApiAccessToken } = useAppSession();
  const [pair, setPair] = useState<OnesEnoughSuggestPair | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const loadPair = useCallback(async () => {
    try {
      const token = await getApiAccessToken();
      const next = await fetchOnesEnoughSuggestPair(token);
      setPair(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load suggest prompt.");
    }
  }, [getApiAccessToken]);

  useEffect(() => {
    void loadPair();
  }, [loadPair]);

  async function handleSubmit() {
    const word = sanitizeClueInput(text).trim();
    if (!word) {
      setError("Enter a single-word secret word.");
      return;
    }
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const token = await getApiAccessToken();
      const propose = inGame ? proposeOnesEnoughSecretWordInGame : proposeOnesEnoughSecretWord;
      await propose(token, { text: word });
      setText("");
      setOk(`Submitted “${word}” for review.`);
      await loadPair();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="3">
      <Text fontSize={APP_TEXT_SIZES.body}>
        Suggest a one-word secret word
        {pair ? (
          <>
            {" "}
            in the category of{" "}
            <Text as="span" className="onesenough-section-title">
              {pair.a.label} {pair.b.label}
            </Text>
          </>
        ) : (
          "."
        )}
      </Text>
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        Approved suggestions go live for everyone. Duplicates are rejected.
      </Text>
      <Input
        value={text}
        onChange={(e) => setText(sanitizeClueInput(e.target.value))}
        placeholder="One word"
        maxLength={64}
        autoCapitalize="off"
        autoCorrect="off"
      />
      <OnesEnoughError message={error} />
      {ok ? (
        <Text fontSize={APP_TEXT_SIZES.helper} color="lilypad.solid" fontWeight="medium">
          {ok}
        </Text>
      ) : null}
      <PondButton alignSelf="flex-start" disabled={busy || !text.trim()} onClick={() => void handleSubmit()}>
        {busy ? "Submitting…" : "Submit suggestion"}
      </PondButton>
    </Stack>
  );
}
