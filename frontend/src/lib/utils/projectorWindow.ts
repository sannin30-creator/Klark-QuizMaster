import { recordError, recordInfo, recordWarning } from "$lib/stores/errorLogStore";
// One projector window for the whole game.
//
// `window.open("", name)` returns the already open window with that name WITHOUT reloading it, or creates an empty one.
// So pressing "Включить экран" when the projector is already open only brings it to the front, and a closed or
// accidentally closed projector is opened again. An empty new window (about:blank) is sent to the projector address.

export const PROJECTOR_WINDOW_NAME = "klark-quizmaster-online-projector";
const FEATURES = "popup=yes,width=1600,height=900";

export interface ProjectorOpenResult {
  win: Window;
  /** true when a new window was created, false when the open one was only focused */
  created: boolean;
}

export function projectorUrl(extra = ""): string {
  return `${window.location.origin}${window.location.pathname}?projector=game${extra}`;
}

// The window opened by this page. A reference is enough while the operator page stays open.
let projectorWin: Window | null = null;

type TauriInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
const tauriInvoke = (): TauriInvoke | undefined => (window as any).__TAURI__?.core?.invoke;

/** True in the installed desktop program (Tauri): there window.open() is rejected by WebView2, so a native window is used. */
export const isTauriDesktop = (): boolean => !!tauriInvoke();

// What the callers get in the desktop program instead of a browser Window: it has the few members they use.
function nativeProjectorHandle(invoke: TauriInvoke): Window {
  const handle = {
    closed: false,
    location: { href: "" },
    focus() {},
    moveTo() {},
    resizeTo() {},
    close() { void invoke("close_projector_window").catch(() => {}); }
  };
  return handle as unknown as Window;
}

let nativeHandle: Window | null = null;

/** v1.14.7: before, only the team game opened the native window; the phone game, the lobby and the melody game called
 *  window.open(), which the installed program (build-desktop.bat) does not allow - the projector did not open at all. */
export function openOrFocusProjector(url: string, options: { reload?: boolean } = {}): ProjectorOpenResult | null {
  const invoke = tauriInvoke();
  if (invoke) {
    nativeHandle ??= nativeProjectorHandle(invoke);
    recordInfo("Проектор: открытие родного окна Tauri", url, { reload: options.reload ?? false });
    void invoke("open_projector_window", { url, reload: options.reload ?? false })
      .then((created) => {
        recordInfo("Проектор: родное окно открыто", String(created));
        if (created === true) return invoke("move_projector_to_secondary_monitor").catch((cause) => { recordWarning("Проектор: не удалось перенести на второй монитор", String(cause)); });
      })
      .catch((cause) => { recordError("Проектор: не удалось открыть окно", String(cause)); console.error("Не удалось открыть окно проектора", cause); });
    // The move to the second monitor is made above, once the window exists, so the callers need not do it
    return { win: nativeHandle, created: false };
  }

  // Already open: only bring it to the front, do not open or reload anything.
  if (projectorWin && !projectorWin.closed) {
    try { projectorWin.focus(); } catch {}
    return { win: projectorWin, created: false };
  }

  // A new window is opened DIRECTLY at the projector address. Opening an empty window and navigating it afterwards
  // left Firefox on "about:blank" (the navigation was lost while the empty page was still loading).
  let win: Window | null = null;
  try { win = window.open(url, PROJECTOR_WINDOW_NAME, FEATURES); } catch { win = null; }
  if (!win) { recordWarning("Проектор: браузер не открыл окно (всплывающие окна запрещены?)", url); return null; }
  recordInfo("Проектор: окно браузера открыто", url);
  projectorWin = win;
  try { win.focus(); } catch {}
  return { win, created: true };
}

/** Moves a newly created projector window to the second monitor when the browser allows it. */
export async function moveToSecondScreen(win: Window): Promise<void> {
  try {
    const getScreenDetails = (window as any).getScreenDetails as (() => Promise<any>) | undefined;
    if (!getScreenDetails || win.closed) return;
    const details = await getScreenDetails();
    const current = details.currentScreen;
    const target = details.screens.find((screen: any) => screen !== current) ?? details.screens.find((screen: any) => !screen.isPrimary);
    if (target && !win.closed) {
      win.moveTo(Math.round(target.left), Math.round(target.top));
      win.resizeTo(Math.round(target.width), Math.round(target.height));
      win.focus();
    }
  } catch (error) {
    console.debug("Автоматическое определение второго экрана недоступно", error);
  }
}
