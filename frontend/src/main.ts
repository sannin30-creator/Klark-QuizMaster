import "./lib/utils/bootstrap";
import App from "./App.svelte";
import "./assets/app.css";
import { mount } from "svelte";
import { recordDiagnostic, recordError, recordInfo, recordWarning } from "$stores/errorLogStore";

function isAbortError(reason: unknown): boolean {
  // Errors can originate in another browser realm, so instanceof checks alone
  // are not reliable for DOMException/Error objects.
  if (!reason || typeof reason !== "object") return false;
  const candidate = reason as { name?: unknown; message?: unknown };
  return candidate.name === "AbortError"
    || (typeof candidate.message === "string" && /^AbortError:/i.test(candidate.message));
}

function isMediaElement(target: EventTarget | null): target is HTMLMediaElement {
  return target instanceof HTMLMediaElement;
}

window.addEventListener("error", (event) => {
  if (isMediaElement(event.target)) {
    const media = event.target;
    const mediaError = media.error;
    const mediaType = media instanceof HTMLVideoElement ? "video" : "audio";
    recordDiagnostic("media", "ERROR",
      "Ошибка медиаресурса",
      mediaError ? `code=${mediaError.code}; message=${mediaError.message || "не указано"}; src=${media.currentSrc || media.src || "не указан"}` : `src=${media.currentSrc || media.src || "не указан"}`,
      {
        mediaType,
        mediaReadyState: media.readyState,
        mediaNetworkState: media.networkState,
        mediaDuration: Number.isFinite(media.duration) ? media.duration : null,
        mediaCurrentTime: Number.isFinite(media.currentTime) ? media.currentTime : null,
        mediaErrorCode: mediaError?.code ?? null,
        mediaErrorMessage: mediaError?.message ?? null,
        mediaUuid: (media as HTMLElement).dataset.mediaUuid || null,
        mediaName: (media as HTMLElement).dataset.mediaName || null,
        mediaMime: (media as HTMLElement).dataset.mediaMime || null,
        mediaSize: Number((media as HTMLElement).dataset.mediaSize) || null
      }
    );
    return;
  }
  recordError("Необработанная ошибка JavaScript", event.error ?? `${event.message} (${event.filename}:${event.lineno}:${event.colno})`);
}, true);

window.addEventListener("unhandledrejection", (event) => {
  if (isAbortError(event.reason)) return;
  const reason = event.reason as { name?: string; message?: string } | undefined;
  if (reason?.name === "NotAllowedError") {
    recordWarning("Браузер заблокировал автоматический запуск медиа", event.reason, { mediaAutoplay: true });
    return;
  }
  recordError("Необработанное отклонение Promise", event.reason);
});

window.addEventListener("offline", () => recordWarning("Сетевое соединение устройства потеряно", "navigator.onLine=false", { network: "offline" }));
window.addEventListener("online", () => recordInfo("Сетевое соединение устройства восстановлено", "navigator.onLine=true", { network: "online" }));

document.addEventListener("visibilitychange", () => {
  recordInfo(document.visibilityState === "hidden" ? "Страница скрыта или браузер заблокировал экран" : "Страница снова активна", undefined, { visibility: document.visibilityState });
});

recordInfo("Приложение запущено");

const app = mount(App, {
  target: document.getElementById("app") as Element
});

export default app;
