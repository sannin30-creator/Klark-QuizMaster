/**
 * v1.15: interactive tour ("обучение"). A tour is NOT a reference page: it highlights the real buttons of the program,
 * explains them where they are, and for "Ваш ход" steps waits until the person really does the action.
 */

/** The screens a tour step can live on. "kind" is the first slide (choice of the game), "home" is the quiz main menu. */
export type TourScreen = "kind" | "home" | "create" | "teams" | "phones" | "visuals" | "melodyCreate";

/** What a step waits for before it continues by itself. */
export type TourWait =
  /** The person clicks the highlighted element (or the element `target`). */
  | { kind: "click"; target?: string }
  /** An element with this tour id appears (a window opened, a pack loaded, ...). */
  | { kind: "appear"; target: string }
  /** An element with this tour id disappears (a window was closed). */
  | { kind: "disappear"; target: string }
  /** A condition that is checked about five times per second. */
  | { kind: "until"; test: () => boolean };

export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** `data-tour` id of the element to highlight. No target = a centered card over a blurred screen. */
  target?: string;
  placement?: "auto" | "top" | "bottom" | "left" | "right";
  /** The screen this step belongs to. Omitted = the screen of the previous step (or of the tour). */
  screen?: TourScreen;
  /** "Ваш ход": the step continues by itself when this happens. Without it the step has a "Далее" button. */
  wait?: TourWait;
  /** Text of the "Ваш ход" box. */
  hint?: string;
  /** The person may click inside the highlighted area even though the step has no `wait` (text fields, mode cards). */
  interactive?: boolean;
  /** The step does not dim or block the screen: a small card in the corner while something is happening in the program. */
  passive?: boolean;
}

export interface Tour {
  id: string;
  name: string;
  summary: string;
  /** The screen the tour starts on (the program opens it itself when the tour is started from the list). */
  screen: TourScreen;
  /** The tour that is offered at the end of this one. */
  next?: string;
  steps: TourStep[];
}

export interface TourProgress {
  /** Finished tours. */
  done: Record<string, boolean>;
  /** Tours that were already offered (so the offer is shown only once). */
  offered: Record<string, boolean>;
  /** "Больше не предлагать". */
  offersOff: boolean;
}

export const SCREEN_NAMES: Record<TourScreen, string> = {
  melodyCreate: "Редактор «Угадай мелодию»",
  kind: "Выбор игры",
  home: "Главное меню викторины",
  create: "Создать викторину",
  teams: "Командная игра",
  phones: "Игра с телефонами",
  visuals: "Создание визуала игры"
};
