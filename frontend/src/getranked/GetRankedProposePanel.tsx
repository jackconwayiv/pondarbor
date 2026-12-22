import { Input, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { proposeGetRankedTopic } from "./api";
import { GetRankedError } from "./GetRankedBits";
import { TOPIC_TEXT_MAX, sanitizeTopicInput } from "./getrankedUi";

export default function GetRankedProposePanel() {
  const { getApiAccessToken } = useAppSession();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function handleSubmit() {
    const topic = text.trim();
    if (!topic) {
      setError("Enter a topic.");
      return;
    }
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const token = await getApiAccessToken();
      await proposeGetRankedTopic(token, { text: topic });
      setText("");
      setOk(`Submitted “${topic}” for review.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="3">
      <Text fontSize={APP_TEXT_SIZES.body}>
        Suggest a topic card: something people have opinions about, like &ldquo;Pineapple on
        pizza&rdquo; or &ldquo;Camping in the rain.&rdquo;
      </Text>
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        Approved suggestions go live for everyone. Duplicates are rejected.
      </Text>
      <Input
        value={text}
        onChange={(e) => setText(sanitizeTopicInput(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !busy && text.trim()) void handleSubmit();
        }}
        placeholder="A topic to rank"
        maxLength={TOPIC_TEXT_MAX}
      />
      <GetRankedError message={error} />
      {ok ? (
        <Text className="getranked-success" fontSize={APP_TEXT_SIZES.helper} color="lilypad.solid" fontWeight="medium">
          {ok}
        </Text>
      ) : null}
      <PondButton alignSelf="flex-start" disabled={busy || !text.trim()} onClick={() => void handleSubmit()}>
        {busy ? "Submitting…" : "Submit suggestion"}
      </PondButton>
    </Stack>
  );
}
