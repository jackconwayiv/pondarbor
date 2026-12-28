export type QueriesStatus = "lobby" | "playing" | "ended";

export type QueriesReviewStatus = "approved" | "pending" | "rejected";

export type QueriesPlayer = {
  id: number;
  display_name: string;
  avatar_emoji: string;
  avatar_url: string;
  seat_order: number;
  connected: boolean;
  is_host: boolean;
  is_reader: boolean;
  times_as_reader: number;
};

export type QueriesYouState = {
  player_id: number;
  is_reader: boolean;
  is_host: boolean;
  has_hearted: boolean;
  can_heart: boolean;
  has_skip_motion: boolean;
  skip_motion_count: number | null;
};

export type QueriesGameState = {
  host_player_id: number | null;
  reader_player_id: number | null;
  reader_connected: boolean;
  prompt_id: number | null;
  prompt_text: string;
  skip_motion_count: number;
  ended_reason: string;
  available_prompt_count: number;
  you?: QueriesYouState;
};

export type QueriesSessionState = {
  short_code: string;
  status: QueriesStatus;
  state_version: number;
  current_round: number;
  ended_reason: string;
  min_players: number;
  players: QueriesPlayer[];
  state: QueriesGameState;
  created_at: string;
  updated_at: string;
};

export type QueriesCreateResponse = QueriesSessionState & {
  host_secret: string;
  player_secret: string;
  player: QueriesPlayer;
};

export type QueriesJoinResponse = {
  player: QueriesPlayer;
  player_secret: string;
  session_code: string;
  state_version: number;
  status?: QueriesStatus;
  host_secret?: string;
};

export type QueriesResumeHostResponse = {
  short_code: string;
  host_secret: string;
  player_secret: string | null;
  status: QueriesStatus;
};

export type QueriesMySessionRow = {
  short_code: string;
  status: QueriesStatus;
  created_at: string;
  updated_at: string;
  current_round: number;
  is_owner: boolean;
  player_names: string[];
  ended_reason: string;
  player_secret: string | null;
};

export type QueriesMySessionsResponse = {
  open_lobby: QueriesMySessionRow[];
  in_progress: QueriesMySessionRow[];
  completed: QueriesMySessionRow[];
};

export type QueriesAction =
  | { type: "start_game" }
  | { type: "skip" }
  | { type: "next" }
  | { type: "motion_skip" }
  | { type: "resolve_skip"; approve: boolean }
  | { type: "toggle_heart" }
  | { type: "end_game" }
  | { type: "leave_game" };

export type QueriesPromptAdmin = {
  id: number;
  text: string;
  is_active: boolean;
  review_status: QueriesReviewStatus;
  proposed_by: { id: number; email: string; display_name: string } | null;
  deleted_at: string | null;
  times_used: number;
  times_skipped: number;
  created_at: string;
  updated_at: string;
};

export type QueriesPendingCount = {
  pending_prompts: number;
  pending_count: number;
};

export type QueriesHeartRow = {
  id: number;
  text: string;
  hearted_at: string;
};

export type QueriesSoloState = {
  exhausted: boolean;
  prompt: { id: number; text: string } | null;
  journal: { body: string; shared: boolean };
  has_hearted: boolean;
  available_prompt_count: number;
};
