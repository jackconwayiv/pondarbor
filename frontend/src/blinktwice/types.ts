export type BlinkTwiceStatus = "lobby" | "compose" | "reading" | "ranking" | "results" | "ended";

export type BlinkTwiceCategory = "glue" | "verb" | "noun" | "adjective";

export const BLINKTWICE_CATEGORIES: BlinkTwiceCategory[] = ["glue", "verb", "noun", "adjective"];

export type BlinkTwiceTile = {
  id: number;
  text: string;
  category: BlinkTwiceCategory;
};

/** Board tile: `x`/`y` are the tile center, normalized 0..1; rotation in degrees. */
export type BlinkTwiceBoardTile = BlinkTwiceTile & {
  x: number;
  y: number;
  rotation?: number;
};

export type BlinkTwiceTileZone = "pool" | "board" | "trash";

export type BlinkTwicePlayer = {
  id: number;
  display_name: string;
  avatar_emoji: string;
  avatar_url: string;
  score: number;
  seat_order: number;
  host_paused: boolean;
  /** At least one play WebSocket open for this seat. */
  connected: boolean;
  /** In-game only: host-paused or disconnected. Always false in the lobby. */
  paused: boolean;
  is_host: boolean;
};

export type BlinkTwicePublicPlayerState = {
  submitted: boolean;
  passed_reading: boolean;
  ranked: boolean;
  /** Revealed after the author passes their reading, and for everyone during ranking. */
  board: BlinkTwiceBoardTile[] | null;
};

export type BlinkTwiceLastRound = {
  round: number;
  prompt_id: number | null;
  prompt_text: string | null;
  points: Record<string, number>;
  podium_player_ids: number[];
  boards: Record<string, BlinkTwiceBoardTile[]>;
  /** True when the round ended without ranking (Casual Mode). */
  exhibition?: boolean;
  casual?: boolean;
};

export type BlinkTwiceFinalScore = {
  player_id: number;
  display_name: string;
  avatar_emoji: string;
  avatar_url: string;
  score: number;
  /** Tied scores share a rank. */
  rank: number;
  /** Sequential placement (ties broken by seat). */
  placement: number;
  lifetime_line?: string | null;
};

export type BlinkTwiceYouState = {
  player_id: number;
  pool: BlinkTwiceTile[];
  board: BlinkTwiceBoardTile[];
  trash: BlinkTwiceTile[];
  submitted: boolean;
  passed_reading: boolean;
  /** Ordered player ids (1st, 2nd, 3rd…) once submitted; null before. */
  ranking: number[] | null;
  skip_voted: boolean;
  paused: boolean;
  can_edit_board: boolean;
  can_trash: boolean;
  rank_candidates: number[];
  rank_places: number;
};

export type BlinkTwiceLifetimeSnapshot = {
  gold_medals: number;
  silver_medals: number;
  bronze_medals: number;
  total_points: number;
  personal_best_score: number;
  is_personal_best_this_session: boolean;
};

/** Public credit for a community-proposed prompt. */
export type BlinkTwicePromptCredit = {
  display_name: string;
  avatar_url: string;
};

export type BlinkTwiceGameState = {
  round: number;
  round_count: number;
  tiles_per_round: number;
  prompt_id: number | null;
  prompt_text: string | null;
  /** Set when the current prompt was proposed by a member; null for staff-seeded prompts. */
  proposed_by?: BlinkTwicePromptCredit | null;
  skip_votes: number[];
  skip_vote_count: number;
  skip_votes_needed: number;
  active_player_ids: number[];
  /** Fewer than the minimum active players; the table waits for reconnects. */
  waiting_for_players: boolean;
  reading_player_id: number | null;
  rank_places: number;
  /** Casual Mode: no ranking, scores, or lifetime/achievements. Stored as is_exhibition. */
  is_exhibition?: boolean;
  is_casual?: boolean;
  exhibition_reveal?: boolean;
  exhibition_continued?: number[];
  /** TV view only: the current reader's note while they are reading. */
  reading_board?: { player_id: number; board: BlinkTwiceBoardTile[] } | null;
  tv_hosted?: boolean;
  tv_connected?: boolean;
  players: Record<string, BlinkTwicePublicPlayerState>;
  last_round: BlinkTwiceLastRound | null;
  final_scores: BlinkTwiceFinalScore[];
  winner_player_id: number | null;
  ended_reason: string;
  host_player_id: number | null;
  prompts_skipped: number;
  /** ISO time the round results became visible; drives the score reveal animation. */
  results_revealed_at?: string | null;
  /** ISO time the server leaves the results pause. */
  results_advance_not_before?: string | null;
  /** ISO time the final standings appeared after the last round's results pause. */
  final_reveal_at?: string | null;
  /** Server clock when this state was serialized, for animation timing. */
  server_now?: string | null;
  /** Present on hand / action responses (player token sent). */
  you?: BlinkTwiceYouState;
  /** Present on ended hand views for logged-in seats. */
  your_lifetime?: BlinkTwiceLifetimeSnapshot;
};

export type BlinkTwiceSessionState = {
  short_code: string;
  status: BlinkTwiceStatus;
  state_version: number;
  round_count: number;
  tiles_per_round: number;
  current_round: number;
  /** Casual Mode (unscored). Competitive Mode is the scored game. */
  is_exhibition?: boolean;
  is_casual?: boolean;
  tv_hosted?: boolean;
  tv_connected?: boolean;
  ended_reason: string;
  min_players: number;
  max_players: number;
  players: BlinkTwicePlayer[];
  state: BlinkTwiceGameState;
  created_at: string;
  updated_at: string;
};

export type BlinkTwiceCreateResponse = BlinkTwiceSessionState & {
  host_secret: string;
  player_secret: string | null;
  player: BlinkTwicePlayer | null;
};

export type BlinkTwiceJoinResponse = {
  player: BlinkTwicePlayer;
  player_secret: string;
  session_code: string;
  state_version: number;
  status?: BlinkTwiceStatus;
  host_secret?: string;
};

export type BlinkTwiceResumeHostResponse = {
  short_code: string;
  host_secret: string;
  player_secret: string | null;
  status: BlinkTwiceStatus;
  tv_hosted?: boolean;
};

export type BlinkTwiceMySessionRow = {
  short_code: string;
  status: BlinkTwiceStatus;
  created_at: string;
  updated_at: string;
  current_round: number;
  round_count: number;
  is_owner: boolean;
  player_names: string[];
  winner_display_name: string | null;
  you_won: boolean;
  player_secret: string | null;
  tv_hosted?: boolean;
  tv_connected?: boolean;
};

export type BlinkTwiceMySessionsResponse = {
  open_lobby: BlinkTwiceMySessionRow[];
  in_progress: BlinkTwiceMySessionRow[];
  completed: BlinkTwiceMySessionRow[];
};

/** GET /api/v1/blinktwice/lifetime-stats/ */
export type BlinkTwiceFullLifetimeStats = {
  games_completed: number;
  gold_medals: number;
  silver_medals: number;
  bronze_medals: number;
  total_points: number;
  personal_best_score: number;
  round_golds: number;
  round_silvers: number;
  round_bronzes: number;
  notes_submitted: number;
  prompts_skip_voted: number;
  words_played: number;
  words_trashed: number;
  wins: number;
  avg_points_per_game: number;
};

export type BlinkTwiceReviewStatus = "approved" | "pending" | "rejected";

export type BlinkTwiceProposer = {
  id: number;
  email: string;
  display_name: string;
};

export type BlinkTwicePendingCount = {
  pending_words: number;
  pending_prompts: number;
  pending_count: number;
};

export type BlinkTwiceWordAdmin = {
  id: number;
  text: string;
  category: BlinkTwiceCategory;
  is_active: boolean;
  review_status: BlinkTwiceReviewStatus;
  proposed_by: BlinkTwiceProposer | null;
  deleted_at: string | null;
  times_dealt: number;
  times_submitted: number;
  times_trashed: number;
  points_total: number;
  avg_points: number;
  created_at: string;
  updated_at: string;
};

export type BlinkTwicePromptAdmin = {
  id: number;
  text: string;
  is_active: boolean;
  review_status: BlinkTwiceReviewStatus;
  proposed_by: BlinkTwiceProposer | null;
  deleted_at: string | null;
  times_used: number;
  times_skipped: number;
  created_at: string;
  updated_at: string;
};

export type BlinkTwiceAction =
  | { type: "update_settings"; round_count?: number; tiles_per_round?: number; is_exhibition?: boolean }
  | { type: "start_game" }
  | {
      type: "move_tile";
      tile_id: number;
      destination: BlinkTwiceTileZone;
      x?: number;
      y?: number;
      rotation?: number;
    }
  | { type: "vote_skip_prompt" }
  | { type: "unvote_skip_prompt" }
  | { type: "submit_note" }
  | { type: "pass_reading" }
  | { type: "continue_exhibition" }
  | { type: "submit_ranking"; places: number[] }
  | { type: "set_player_paused"; target_player_id: number; paused: boolean }
  | { type: "leave_game" };
