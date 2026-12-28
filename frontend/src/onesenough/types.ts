export type OnesEnoughStatus =
  | "lobby"
  | "clue_writing"
  | "comparing"
  | "guessing"
  | "round_result"
  | "ended";

export type OnesEnoughRole = "guesser" | "clue_giver";

export type OnesEnoughRoundOutcome = "success" | "fail" | "skip" | "all_cancelled";

export type OnesEnoughPlayer = {
  id: number;
  display_name: string;
  avatar_emoji: string;
  avatar_url: string;
  seat_order: number;
  host_paused: boolean;
  connected: boolean;
  paused: boolean;
  is_host: boolean;
};

export type OnesEnoughPublicPlayerState = {
  role: OnesEnoughRole | null;
  clues_submitted: number;
  clues_required: number;
  confirmed: boolean;
  voted: boolean;
};

export type OnesEnoughComparingClue = {
  clue_id: number;
  player_id: number;
  text: string;
  cancelled: boolean;
  auto_duplicate: boolean;
};

export type OnesEnoughClueText = {
  clue_id: number;
  text: string;
};

export type OnesEnoughRoundResult = {
  round: number;
  guesser_player_id: number;
  secret_word: string;
  outcome: OnesEnoughRoundOutcome;
  delta: number;
};

export type OnesEnoughFinal = {
  points: number;
  rounds: number;
  percent: number;
  perfect: boolean;
};

export type OnesEnoughYouState = {
  player_id: number;
  role: OnesEnoughRole | null;
  paused: boolean;
  secret_word: string | null;
  marquee_text: string;
  my_clues: OnesEnoughClueText[];
  clues_required: number;
  can_submit_clue: boolean;
  comparing_clues: OnesEnoughComparingClue[];
  confirmed: boolean;
  can_toggle_cancel: boolean;
  can_confirm: boolean;
  can_unconfirm: boolean;
  remaining_clues: OnesEnoughClueText[];
  my_vote: "yes" | "no" | null;
  can_vote: boolean;
  can_skip: boolean;
  /** Every submitted clue, for clue givers during guessing, including cancelled clues. */
  guessing_clues: OnesEnoughComparingClue[];
  my_word_skip_vote: boolean;
  can_vote_skip_word: boolean;
  word_skip_used: boolean;
  can_advance: boolean;
  advance_label: "Next Round" | "Finish";
};

export type OnesEnoughLifetimeSnapshot = {
  games_completed: number;
  perfect_games: number;
  clues_eliminated: number;
  clue_led_successes: number;
  guesses_correct: number;
  guesses_incorrect: number;
  guesses_skipped: number;
  lowest_percent: number | null;
  highest_percent: number | null;
  is_personal_best_this_session?: boolean;
};

export type OnesEnoughRosterEntry = {
  player_id: number;
  user_id: number | null;
  display_name: string;
  avatar_emoji: string;
};

export type OnesEnoughFullLifetimeStats = {
  games_completed: number;
  perfect_games: number;
  clues_eliminated: number;
  clue_led_successes: number;
  guesses_correct: number;
  guesses_incorrect: number;
  guesses_skipped: number;
  lowest_percent: number | null;
  lowest_percent_at: string | null;
  lowest_percent_roster: OnesEnoughRosterEntry[];
  highest_percent: number | null;
  highest_percent_at: string | null;
  highest_percent_roster: OnesEnoughRosterEntry[];
};

export type OnesEnoughGameState = {
  round: number;
  round_count: number;
  projected_round_count: number | null;
  guesses_per_player: number | null;
  clues_per_giver: number;
  team_points: number;
  guesser_player_id: number | null;
  incoming_guesser_player_id: number | null;
  next_actor_player_id: number | null;
  is_final_round: boolean;
  marquee_text: string;
  clue_giver_ids: number[];
  confirmed_player_ids: number[];
  clue_count: number;
  guess_yes: number;
  guess_no: number;
  remaining_clues?: OnesEnoughClueText[];
  tv_hosted?: boolean;
  tv_connected?: boolean;
  vote_lock_threshold: number;
  word_skip_votes: number;
  word_skip_threshold: number;
  word_skip_voter_ids: number[];
  /** True for 2-player exhibition games (no comparing phase). */
  exhibition?: boolean;
  round_outcome: OnesEnoughRoundOutcome | null;
  active_player_ids: number[];
  waiting_for_players: boolean;
  players: Record<string, OnesEnoughPublicPlayerState>;
  last_round: OnesEnoughRoundResult | null;
  history: OnesEnoughRoundResult[];
  final: OnesEnoughFinal | null;
  ended_reason: string;
  host_player_id: number | null;
  you?: OnesEnoughYouState;
  your_lifetime?: OnesEnoughLifetimeSnapshot;
};

export type OnesEnoughSessionState = {
  short_code: string;
  status: OnesEnoughStatus;
  state_version: number;
  round_count: number;
  current_round: number;
  ended_reason: string;
  min_players: number;
  standard_min_players?: number;
  max_players: number;
  is_exhibition?: boolean;
  tv_hosted?: boolean;
  tv_connected?: boolean;
  players: OnesEnoughPlayer[];
  state: OnesEnoughGameState;
  created_at: string;
  updated_at: string;
};

export type OnesEnoughCreateResponse = OnesEnoughSessionState & {
  host_secret: string;
  player_secret: string | null;
  player: OnesEnoughPlayer | null;
  tv_hosted?: boolean;
};

export type OnesEnoughJoinResponse = {
  player: OnesEnoughPlayer;
  player_secret: string;
  session_code: string;
  state_version: number;
  host_secret?: string;
  status?: OnesEnoughStatus;
};

export type OnesEnoughResumeHostResponse = {
  short_code: string;
  host_secret: string;
  player_secret: string | null;
  status: OnesEnoughStatus;
  tv_hosted?: boolean;
};

export type OnesEnoughMySessionRow = {
  short_code: string;
  status: OnesEnoughStatus;
  created_at: string;
  updated_at: string;
  current_round: number;
  round_count: number;
  is_owner: boolean;
  player_names: string[];
  player_secret: string | null;
  tv_hosted?: boolean;
  tv_connected?: boolean;
};

export type OnesEnoughMySessionsResponse = {
  open_lobby: OnesEnoughMySessionRow[];
  in_progress: OnesEnoughMySessionRow[];
  completed: OnesEnoughMySessionRow[];
};

export type OnesEnoughReviewStatus = "approved" | "pending" | "rejected";

export type OnesEnoughProposer = {
  id: number;
  email: string;
  display_name: string;
};

export type OnesEnoughPendingCount = {
  pending_words: number;
  pending_marquees: number;
  pending_count: number;
};

export type OnesEnoughSecretWordAdmin = {
  id: number;
  text: string;
  is_active: boolean;
  review_status: OnesEnoughReviewStatus;
  proposed_by: OnesEnoughProposer | null;
  deleted_at: string | null;
  times_dealt: number;
  times_guessed: number;
  times_skipped: number;
  clues_cancelled_sum: number;
  clues_shown_sum: number;
  success_count: number;
  resolved_count: number;
  cancel_percent: number | null;
  success_percent: number | null;
  created_at: string;
  updated_at: string;
};

export type OnesEnoughMarqueeAdmin = {
  id: number;
  text: string;
  is_active: boolean;
  review_status: OnesEnoughReviewStatus;
  deleted_at: string | null;
  times_revealed: number;
  created_at: string;
  updated_at: string;
};

export type OnesEnoughSuggestAxis = {
  id: number;
  axis: "a" | "b";
  label: string;
  times_shown: number;
  created_at: string;
  updated_at: string;
};

export type OnesEnoughSuggestPair = {
  a: OnesEnoughSuggestAxis;
  b: OnesEnoughSuggestAxis;
};

export type OnesEnoughAction =
  | { type: "start_game" }
  | { type: "submit_clue"; text: string }
  | { type: "toggle_cancel"; clue_id: number }
  | { type: "confirm_comparing" }
  | { type: "unconfirm_comparing" }
  | { type: "vote_guess"; vote: "yes" | "no" }
  | { type: "skip_guess" }
  | { type: "vote_skip_word" }
  | { type: "next_round" }
  | { type: "set_player_paused"; target_player_id: number; paused: boolean }
  | { type: "leave_game" };
