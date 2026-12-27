import { Stack, Text } from "@chakra-ui/react";

import { APP_TEXT_SIZES } from "../theme/typography";

export function PondhopHowToPlay() {
  return (
    <Stack gap="2">
      <Text fontSize={APP_TEXT_SIZES.body}>
        Pondhop is a two-player frog-and-fly card game on a 3×3 pond. The first player is chosen at
        random, then dealt 2 cards. The other player gets 3.
      </Text>
      <Text fontSize={APP_TEXT_SIZES.body}>
        On your turn, choose one legal action: play a frog to your shore (at most two frogs), hop a
        frog along its Route, score a frog that finished its Route for 2, or discard a hand card to
        score its Formation.
      </Text>
      <Text fontSize={APP_TEXT_SIZES.body}>
        Landing on a fly lets you draw, then place the fly on an empty lilypad. If the Draw Area is
        empty or the pond is full, you claim the fly for 1. Capturing the opponent’s frog scores 1.
        Landing on your own frog gives that point to your opponent.
      </Text>
      <Text fontSize={APP_TEXT_SIZES.body}>
        A Formation scores 1 point for each frog, yours or theirs, on its checkmarked pads from your
        seat. The game ends when a player has no legal action. If cards remain in the Draw Area, that
        player loses from Exhaustion. If the Draw Area is empty, the higher score wins; a tie goes
        against the player who ran out of moves.
      </Text>
    </Stack>
  );
}
