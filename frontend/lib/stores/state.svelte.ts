import type { GameConfig, GameToken, SessionId } from "$api/models";

export const enum AppStateType {
  /// Home screen
  Home = 0,
  // Join Game Screen
  Connect,
  // Create game screen
  Create,
  Visuals,
  Analytics,
  // Host screen for phone games
  PhoneHost,
  // Local team game screen
  Teams,
  // App is in a game
  Game,
  // Pack editor of the game "Угадай мелодию"
  MelodyCreate,
  // Team game "Угадай мелодию"
  MelodyTeams,
  // Phone game "Угадай мелодию"
  MelodyPhones
}

export interface GameData {
  // ID of the current player
  id: SessionId;
  // Current game token
  token: GameToken;
  // Current game config
  config: GameConfig;
  // Whether we are the host
  host: boolean;
  // The current player name
  name?: string | undefined;
}

export type AppState =
  | { ty: AppStateType.Home }
  | { ty: AppStateType.Connect }
  | { ty: AppStateType.Create }
  | { ty: AppStateType.Visuals }
  | { ty: AppStateType.Analytics }
  | { ty: AppStateType.PhoneHost }
  | { ty: AppStateType.Teams }
  | { ty: AppStateType.Game; gameData: GameData }
  | { ty: AppStateType.MelodyCreate }
  | { ty: AppStateType.MelodyTeams }
  | { ty: AppStateType.MelodyPhones };

export interface AppStateStore {
  current: AppState;
  setHome: VoidFunction;
  setCreate: VoidFunction;
  setVisuals: VoidFunction;
  setAnalytics: VoidFunction;
  setPhoneHost: VoidFunction;
  setConnect: VoidFunction;
  setTeams: VoidFunction;
  setGame: (gameData: GameData) => void;
  setMelodyCreate: VoidFunction;
  setMelodyTeams: VoidFunction;
  setMelodyPhones: VoidFunction;
}

export function createAppState(): AppStateStore {
  let currentState = $state.raw<AppState>({ ty: AppStateType.Home });

  return {
    get current() {
      return currentState;
    },

    setHome() {
      currentState = { ty: AppStateType.Home };
    },

    setCreate() {
      currentState = { ty: AppStateType.Create };
    },

    setVisuals() {
      currentState = { ty: AppStateType.Visuals };
    },

    setAnalytics() {
      currentState = { ty: AppStateType.Analytics };
    },

    setPhoneHost() {
      currentState = { ty: AppStateType.PhoneHost };
    },

    setConnect() {
      currentState = { ty: AppStateType.Connect };
    },

    setTeams() {
      currentState = { ty: AppStateType.Teams };
    },

    setMelodyPhones() {
      currentState = { ty: AppStateType.MelodyPhones };
    },

    setMelodyTeams() {
      currentState = { ty: AppStateType.MelodyTeams };
    },

    setMelodyCreate() {
      currentState = { ty: AppStateType.MelodyCreate };
    },

    setGame(gameData: GameData) {
      currentState = { ty: AppStateType.Game, gameData };
    }
  };
}
