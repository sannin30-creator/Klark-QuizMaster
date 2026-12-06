import type z from "zod";
import type { createDataSchema } from "$api/schema/game";
import type { Question } from "./question";
import type { SessionId } from "./session";
import type { VisualTheme } from "$lib/visualTheme";
import type { ResourceMeta } from "$lib/resourceAuth";

export type CreateData = z.infer<typeof createDataSchema>;

export interface RoundSettings {
  show_correct_answers: boolean;
  background_audio: { uuid: string; volume: number } | null;
  answer_audio: { uuid: string; volume: number } | null;
  answer_time: number;
  show_intermediate_results: boolean;
  intro_text: string;
  intro_image: { uuid: string; fit: "Contain" | "Cover" | "Width" | "Height" } | null;
}

export interface ThreePlusOneGroup {
  id: string;
  name: string;
}

export interface QuizBlock {
  id: string;
  name: string;
  show_correct_answers: boolean;
  background_audio: { uuid: string; volume: number } | null;
  answer_audio: { uuid: string; volume: number } | null;
  answer_time: number;
  show_intermediate_results: boolean;
  intro_text: string;
  intro_image: { uuid: string; fit: "Contain" | "Cover" | "Width" | "Height" } | null;
  points: number;
  three_plus_one: boolean;
  blitz: boolean;
  three_plus_one_groups: ThreePlusOneGroup[];
  theme_id: string | null;
}

export type CreateDataRuntime = {
  // Replace questions typing to include the runtime data
  questions: Question[];
} & CreateData;

// Quiz configuration
export interface GameConfig {
  // Name of the quiz
  name: string;
  // Text description of the quiz
  text: string;
  organizer_comments_enabled?: boolean;
  organizer_comments?: string;
  blocks?: QuizBlock[];
  no_block_settings?: RoundSettings;
  game_audio?: { uuid: string; volume: number } | null;
  question_count?: number;
  max_players?: number;
  max_questions?: number;
  show_intermediate_results_at_end?: boolean;
  reveal_control?: "operator" | "auto";
  start_slide_enabled?: boolean;
  start_slide_text?: string;
  start_slide_image?: { uuid: string; fit: "Contain" | "Cover" | "Width" | "Height" } | null;
  animation_preset?: "none" | "smooth" | "slide" | "zoom";
  phone_game_mode?: "classic" | "speed";
  themes: VisualTheme[];
  default_theme_id: string | null;
}

// Represents a 5 character game token (e.g EAU32)
export type GameToken = string;

// Possible game states
export const enum GameState {
  Lobby = "Lobby",
  Starting = "Starting",
  PhoneRules = "PhoneRules",
  AwaitingReady = "AwaitingReady",
  Paused = "Paused",
  PreQuestion = "PreQuestion",
  AwaitingAnswers = "AwaitingAnswers",
  Marked = "Marked",
  BlockFinished = "BlockFinished",
  Finished = "Finished"
}

// Different remove reasons
export const enum RemoveReason {
  RemovedByHost = "RemovedByHost",
  HostDisconnect = "HostDisconnect",
  LostConnection = "LostConnection",
  Disconnected = "Disconnected"
}

// Messages for different removal reasons
export const removeReasonText: Record<RemoveReason, string> = {
  [RemoveReason.RemovedByHost]: "Removed by host",
  [RemoveReason.HostDisconnect]: "Quiz host left",
  [RemoveReason.LostConnection]: "Connection lost",
  [RemoveReason.Disconnected]: "Disconnected"
};

// Snapshot of the game state at completion
// to keep around the scores and players
export interface RoundSummary {
  name: string;
  scores: Scores;
}

export interface GameSummary {
  /// Summary for each of the players in the game
  players: PlayerSummary[];
  rounds: RoundSummary[];
}

// Extended player data to include score
export type PlayerSummary = PlayerData & { score: number };

// Response structure for a created quiz
export interface CreatedResponse {
  // UUID of the prepared game
  uuid: string;
}

// Basic player data
export interface PlayerData {
  // The ID of the player
  id: SessionId;
  // The name of the player
  name: string;
}

// Actions that hosts can send to the server
export const enum HostAction {
  Start = "Start",
  Next = "Next",
  Reset = "Reset",
  Jump = "Jump",
  StartQuestionTimer = "StartQuestionTimer",
  TogglePause = "TogglePause",
  SkipQuestion = "SkipQuestion",
  Finish = "Finish"
}
