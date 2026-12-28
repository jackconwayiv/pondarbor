export type PondhopStatus = "lobby" | "playing" | "ended";

export type PondhopPlayer = {
  id: number;
  display_name: string;
  avatar_emoji: string;
  avatar_url: string;
  seat_order: number;
  connected: boolean;
  is_host: boolean;
  is_computer?: boolean;
};

export type PondhopCard = {
  id: string;
  kind: "frog" | "fly";
  route?: number[];
  formation?: number[];
};

export type PondhopFrog = {
  card: PondhopCard;
  owner_id: number;
  stop_index: number;
};

export type PondhopCell =
  | { kind: "fly"; fly: PondhopCard }
  | { kind: "frog"; frog: PondhopFrog }
  | null;

export type PondhopScoreItem = {
  source: string;
  points: number;
  card: PondhopCard;
};

export type PondhopEvent = {
  seq: number;
  type: string;
  headline: string;
  at?: string;
  payload: Record<string, unknown>;
};

export type PondhopLegalAction = {
  type: string;
  card_id?: string;
  source?: "face_up" | "deck";
  index?: number;
  pad?: number;
  points?: number;
};

export type PondhopPending = {
  kind: "draw_fly" | "place_fly";
  player_id: number;
  pad?: number;
  fly?: PondhopCard;
  from_pad?: number;
} | null;

export type PondhopResult = {
  winner_id: number;
  loser_id: number;
  winner_tag: string;
  loser_tag: string;
  scores: Record<string, number>;
  exhausted_player_id: number | null;
  surrendered_player_id?: number;
};

export type PondhopGameState = {
  you?: {
    player_id: number;
    seat: number;
    hand: PondhopCard[];
    shore: PondhopFrog[];
    score: number;
    score_pile: PondhopScoreItem[];
  };
  opponent?: {
    player_id: number;
    seat: number;
    hand_count: number;
    shore: PondhopFrog[];
    score: number;
    score_pile: PondhopScoreItem[];
  };
  board?: Record<string, PondhopCell>;
  face_up?: Array<PondhopCard | null>;
  deck_count?: number;
  legal_actions?: PondhopLegalAction[];
  your_turn?: boolean;
  pending?: PondhopPending;
  events?: PondhopEvent[];
  turn_player_id?: number;
  first_player_id?: number;
  player_names?: Record<string, string>;
  seats?: Record<string, number>;
  ended?: boolean;
  result?: PondhopResult | null;
  host_player_id?: number | null;
};

export type PondhopComputerDifficulty = "easy" | "medium" | "hard";

export type PondhopSessionState = {
  short_code: string;
  status: PondhopStatus;
  state_version: number;
  ended_reason: string;
  min_players: number;
  max_players: number;
  players: PondhopPlayer[];
  state: PondhopGameState;
  created_at: string;
  updated_at: string;
  open_until?: string | null;
  is_solo?: boolean;
  computer_difficulty?: PondhopComputerDifficulty | null;
};

export type PondhopCreateResponse = PondhopSessionState & {
  host_secret: string;
  player_secret: string;
  player: PondhopPlayer;
};

export type PondhopJoinResponse = {
  player: PondhopPlayer;
  player_secret: string;
  session_code: string;
  state_version: number;
  status?: PondhopStatus;
  host_secret?: string;
};

export type PondhopResumeHostResponse = {
  short_code: string;
  host_secret: string;
  player_secret: string | null;
  status: PondhopStatus;
};

export type PondhopMySessionRow = {
  short_code: string;
  status: PondhopStatus;
  created_at: string;
  updated_at: string;
  open_until?: string | null;
  is_owner: boolean;
  player_names: string[];
  ended_reason: string;
  player_secret: string | null;
  is_solo?: boolean;
  computer_difficulty?: PondhopComputerDifficulty | null;
};

export type PondhopMySessionsResponse = {
  open_lobby: PondhopMySessionRow[];
  in_progress: PondhopMySessionRow[];
  completed: PondhopMySessionRow[];
};

export type PondhopAction = {
  type: string;
  card_id?: string;
  source?: "face_up" | "deck";
  index?: number;
  pad?: number;
};

export type PondhopLifetimeStats = {
  games_completed: number;
  wins: number;
  losses: number;
  endurance_wins: number;
  victory_wins: number;
  exhaustion_losses: number;
  defeat_losses: number;
  flies_claimed: number;
  frogs_scored: number;
  formations_scored: number;
  formations_1: number;
  formations_2: number;
  formations_3: number;
  computer_games_completed: number;
  computer_wins: number;
  computer_losses: number;
  computer_endurance_wins: number;
  computer_victory_wins: number;
  computer_exhaustion_losses: number;
  computer_defeat_losses: number;
  computer_flies_claimed: number;
  computer_frogs_scored: number;
  computer_formations_scored: number;
  computer_formations_1: number;
  computer_formations_2: number;
  computer_formations_3: number;
};
