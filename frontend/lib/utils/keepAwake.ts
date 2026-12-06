/**
 * Keeps the display from going to sleep while a window of the program is open
 * (operator, projector or a phone). A sleeping screen or a screen saver on the
 * projector computer would freeze the presentation in the middle of a game.
 *
 * The Screen Wake Lock API is only available in secure contexts (localhost or
 * https) and may be refused by the browser; every failure is silently ignored,
 * because this is a comfort feature and must never affect the game.
 */
export function installScreenWakeLock(): void {
  if (typeof navigator === "undefined" || typeof document === "undefined" || !("wakeLock" in navigator)) return;

  let sentinel: WakeLockSentinel | null = null;
  let requesting = false;

  const request = async () => {
    if (sentinel || requesting || document.visibilityState !== "visible") return;
    requesting = true;
    try {
      const lock = await navigator.wakeLock.request("screen");
      sentinel = lock;
      lock.addEventListener("release", () => {
        if (sentinel === lock) sentinel = null;
      });
    } catch {
      sentinel = null;
    } finally {
      requesting = false;
    }
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void request();
  });
  // Some browsers only grant the lock after a user gesture.
  window.addEventListener("pointerdown", () => void request(), { passive: true });
  void request();
}
