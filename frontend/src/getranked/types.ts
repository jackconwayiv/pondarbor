export type GetRankedStatus = "lobby" | "ranking" | "reveal" | "ended";

export type GetRankedMode = "collaborative" | "competitive" | "head_to_head";

/** Modes the host can pick for a 3+ seat table (2 seats are always head-to-head). */
export type GetRankedStandardMode = Exclude<GetRankedMode, "head_to_head">;

export type GetRankedRole = "subject" | "guesser";

export type GetRankedPlayer = {
  id: number;
  display_name: string;
  avatar_emoji: string;
  avatar_url: string;
  seat_order: number;
  host_paused: boolean;
  connected: boolean;
  paused: boolean;
  is_host: boolean;
  score: number;
};

export type GetRankedPublicPlayerState = {
  role: GetRankedRole | null;
  submitted: boolean;
  score: number;
};

export type GetRankedCard = {
  topic_id: number;
  text: string;
};

export type GetRankedGuessResult = {
  player_id: number;
  ranking: number[];
  matches: number;
  misses: number;
  distance: number;
  run_lengths?: number[];
  run_points?: number;
  earned?: number;
  delta: number;
  nailed_it?: boolean;
};

export type GetRankedRoundResult = {
  round: number;
  mode: GetRankedMode;
  subject_player_id: number | null;
  cards: GetRankedCard[];
  skipped_topic: GetRankedCard | null;
  /** Best→worst topic ids. */
  subject_ranking: number[];
  /** Collaborative only. */
  shared_ranking?: number[];
  matches?: number;
  misses?: number;
  run_lengths?: number[];
  run_points?: number;
  earned?: number;
  nailed_it?: boolean;
  distance?: number;
  group_delta?: number;
  possible?: number;
  group_points?: number;
  possible_points?: number;
  grade?: number | null;
  ranker_player_id?: number | null;
  /** Competitive / head-to-head only. */
  guesses?: GetRankedGuessResult[];
};

export type GetRankedHistoryRow = {
  round: number;
  subject_player_id: number | null;
  mode: GetRankedMode;
  matches?: number;
  group_delta?: number;
  grade?: number | null;
  deltas?: Record<string, number>;
};

export type GetRankedRosterEntry = {
  player_id: number;
  user_id: number | null;
  display_name: string;
  avatar_emoji: string;
};

export type GetRankedDecidedBy =
  | "score"
  | "rank_distance"
  | "best_round_matches"
  | "taste_head_to_head"
  | "seat_order"
  | "";

export type GetRankedStanding = {
  player_id: number;
  user_id: number | null;
  display_name: string;
  avatar_emoji: string;
  seat_order: number;
  rank: number;
  score: number;
  rank_distance: number;
  best_round_matches: number;
  taste_edge: number;
  is_winner: boolean;
  decided_by: GetRankedDecidedBy;
};

export type GetRankedFinal = {
  mode: GetRankedMode;
  rounds: number;
  recorded: boolean;
  group_points: number | null;
  possible_points?: number | null;
  grade?: number | null;
  standings: GetRankedStanding[];
  roster: GetRankedRosterEntry[];
  awards?: GetRankedAwards | null;
};

export type GetRankedAwardPlayer = {
  player_id: number;
  display_name: string;
  points_per_second?: number;
  count?: number;
};

export type GetRankedAwardRound = {
  round: number;
  subject_player_id?: number | null;
  subject_name?: string;
  distance?: number;
  points?: number;
  player_id?: number | null;
  display_name?: string;
  seconds?: number;
};

export type GetRankedAwards = {
  mode: "competitive" | "collaborative";
  best_pace?: GetRankedAwardPlayer[];
  most_nailed_it?: GetRankedAwardPlayer[];
  furthest_off?: GetRankedAwardRound[];
  nailed_it_rounds?: number[];
  fastest_subject?: GetRankedAwardRound[];
  fastest_ranker?: GetRankedAwardRound[];
};

export type GetRankedYouState = {
  player_id: number;
  role: GetRankedRole | null;
  paused: boolean;
  my_ranking: number[] | null;
  has_submitted: boolean;
  shared_ranking: number[] | null;
  is_ranker: boolean;
  waiting_for_subject?: boolean;
  can_submit_ranking: boolean;
  can_edit_shared_ranking: boolean;
  can_confirm: boolean;
  can_assume_ranker: boolean;
  can_skip_card: boolean;
  my_downvoted_topic_ids: number[];
  can_downvote: boolean;
  can_advance: boolean;
  advance_label: "Next Round" | "Finish";
};

export type GetRankedLifetimeCounters = {
  games_completed: number;
  best_collaborative_grade: number | null;
  average_collaborative_grade: number | null;
  competitive_wins: number;
  h2h_wins: number;
  points_scored: number;
  rank_distance_total: number;
  topics_proposed_approved: number;
};

export type GetRankedLifetimeSnapshot = GetRankedLifetimeCounters & {
  total_wins: number;
};

export type GetRankedGameState = {
  mode: GetRankedMode;
  rounds_per_player: number;
  round: number;
  round_count: number;
  projected_round_count: number | null;
  cards_per_round: number;
  subject_player_id: number | null;
  ranker_player_id: number | null;
  ranker_away: boolean;
  incoming_subject_player_id: number | null;
  next_actor_player_id: number | null;
  is_final_round: boolean;
  cards: GetRankedCard[];
  skip_used: boolean;
  skipped_topic: GetRankedCard | null;
  guesser_ids: number[];
  submitted_player_ids: number[];
  group_points: number | null;
  possible_points: number | null;
  grade: number | null;
  active_player_ids: number[];
  waiting_for_players: boolean;
  waiting_for_subject?: boolean;
  min_active_players: number;
  players: Record<string, GetRankedPublicPlayerState>;
  last_round: GetRankedRoundResult | null;
  history: GetRankedHistoryRow[];
  final: GetRankedFinal | null;
  ended_reason: string;
  host_player_id: number | null;
  tv_hosted?: boolean;
  tv_connected?: boolean;
  round_started_at?: string | null;
  ranker_confirmed?: boolean;
  you?: GetRankedYouState;
  your_lifetime?: GetRankedLifetimeSnapshot;
};

export type GetRankedSessionState = {
  short_code: string;
  status: GetRankedStatus;
  state_version: number;
  mode: GetRankedMode;
  rounds_per_player: number;
  round_count: number;
  current_round: number;
  ended_reason: string;
  min_players: number;
  standard_min_players: number;
  max_players: number;
  mode_choices: GetRankedStandardMode[];
  rounds_per_player_choices: number[];
  players: GetRankedPlayer[];
  state: GetRankedGameState;
  created_at: string;
  updated_at: string;
  tv_hosted?: boolean;
  tv_connected?: boolean;
  viewer_is_owner?: boolean;
};

export type GetRankedCreateResponse = GetRankedSessionState & {
  host_secret: string;
  player_secret: string | null;
  player: GetRankedPlayer | null;
};

export type GetRankedJoinResponse = {
  player: GetRankedPlayer;
  player_secret: string;
  session_code: string;
  state_version: number;
  host_secret?: string;
  status?: GetRankedStatus;
};

export type GetRankedResumeHostResponse = {
  short_code: string;
  host_secret: string;
  player_secret: string | null;
  status: GetRankedStatus;
  tv_hosted?: boolean;
};

export type GetRankedMySessionResult = {
  mode: GetRankedMode;
  group_points: number;
  possible_points: number;
  grade: number | null;
  rounds: number;
  winner_names: string[];
};

export type GetRankedMySessionRow = {
  short_code: string;
  status: GetRankedStatus;
  mode: GetRankedMode;
  created_at: string;
  updated_at: string;
  current_round: number;
  round_count: number;
  is_owner: boolean;
  player_names: string[];
  result: GetRankedMySessionResult | null;
  player_secret: string | null;
  tv_hosted?: boolean;
  tv_connected?: boolean;
};

export type GetRankedMySessionsResponse = {
  open_lobby: GetRankedMySessionRow[];
  in_progress: GetRankedMySessionRow[];
  completed: GetRankedMySessionRow[];
};

export type GetRankedReviewStatus = "approved" | "pending" | "rejected";

export type GetRankedProposer = {
  id: number;
  email: string;
  display_name: string;
};

export type GetRankedPendingCount = {
  pending_topics: number;
  pending_count: number;
};

export type GetRankedTopicAdmin = {
  id: number;
  text: string;
  is_active: boolean;
  review_status: GetRankedReviewStatus;
  proposed_by: GetRankedProposer | null;
  deleted_at: string | null;
  times_shown: number;
  times_skipped: number;
  downvote_count: number;
  points_total: number;
  match_count: number;
  miss_count: number;
  match_percent: number | null;
  created_at: string;
  updated_at: string;
};

export type GetRankedAction =
  | { type: "start_game"; mode?: GetRankedStandardMode; rounds_per_player?: number }
  | { type: "set_options"; mode?: GetRankedStandardMode; rounds_per_player?: number }
  | { type: "submit_ranking"; ranking: number[] }
  | { type: "update_shared_ranking"; ranking: number[] }
  | { type: "confirm_shared_ranking" }
  | { type: "assume_ranker" }
  | { type: "skip_card"; topic_id: number }
  | { type: "downvote_card"; topic_id: number }
  | { type: "next_round" }
  | { type: "set_player_paused"; target_player_id: number; paused: boolean }
  | { type: "remove_player"; target_player_id: number }
  | { type: "leave_game" };
