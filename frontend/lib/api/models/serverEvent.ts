import type { GameConfig, GameState, RemoveReason } from "./game";
import type { Question } from "./question";
import type { Score, Scores } from "./score";
import type { SessionId } from "./session";

// Server message types
export const enum ServerEvent {
  PlayerData = "PlayerData",
  GameState = "GameState",
  Timer = "Timer",
  Question = "Question",
  BlockFinished = "BlockFinished",
  HostRoundReveal = "HostRoundReveal",
  CurrentCorrectAnswer = "CurrentCorrectAnswer",
  OperatorAnswer = "OperatorAnswer",
  Scores = "Scores",
  Score = "Score",
  Kicked = "Kicked",
  ResumptionToken = "ResumptionToken",
  ResumedGame = "ResumedGame"
}

// Server message schema based on each message type
export type ServerEventSchema = { ret: undefined } & (
  | { ty: ServerEvent.PlayerData; id: SessionId; name: string }
  | { ty: ServerEvent.GameState; state: GameState }
  | {
      ty: ServerEvent.Timer;
      value: number;
    }
  | { ty: ServerEvent.Question; question: Question }
  | { ty: ServerEvent.BlockFinished; name: string; show_correct_answers: boolean; show_intermediate_results: boolean; answers: string[]; reveal_items: { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_audio_uuid: string | null; reveal_video_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; reveal_comment_duration: number; options: string[]; correct_answers: string[] }[]; scores: Scores }
  | { ty: ServerEvent.HostRoundReveal; name: string; items: { question_text: string; question_image_uuid: string | null; reveal_image_uuid: string | null; reveal_audio_uuid: string | null; reveal_video_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string; reveal_comment_duration: number; options: string[]; correct_answers: string[] }[] }
  | { ty: ServerEvent.CurrentCorrectAnswer; question_text: string; correct_answers: string[]; reveal_image_uuid: string | null; reveal_comment_enabled: boolean; reveal_comment: string }
  | { ty: ServerEvent.OperatorAnswer; id: SessionId; name: string; question_index: number; answer: string; elapsed_ms: number }
  | { ty: ServerEvent.Scores; scores: Scores }
  | { ty: ServerEvent.Score; score: Score }
  | { ty: ServerEvent.Kicked; id: SessionId; reason: RemoveReason }
  | { ty: ServerEvent.ResumptionToken; token: string }
  | {
      ty: ServerEvent.ResumedGame;
      id: SessionId;
      host: boolean;
      name: string | null;
      token: string;
      config: GameConfig;
    }
);

// Server message type extractor
export type ServerEventOf<T> = Extract<ServerEventSchema, { ty: T }>;
