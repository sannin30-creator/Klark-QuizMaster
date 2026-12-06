import type { CreateData, CreatedResponse, Question } from "$api/models";
import type { StoredImage } from "$stores/imageStore";
import type { StoredMedia } from "$stores/mediaStore";
import { recordError } from "$stores/errorLogStore";

/**
 * Obtains a server url for the provided path.
 *
 * (e.g. path = "/test" output = http://localhost/test)
 *
 * @param path The route path
 * @returns The created URL
 */
export function getServerURL(path: string): URL {
  const url = new URL(path, window.location.origin);

  if (import.meta.env.DEV) {
    // Replace the server port for dev environment
    url.port = "80";
  }

  return url;
}

/**
 * Creates a quiz image URL from the provided game
 * token and UUID to the image
 *
 * @param token The game token
 * @param uuid  The image UUID
 * @returns     The URL to the image
 */
export function formatImageUrl(token: string, uuid: string): string {
  return getServerURL(`/api/quiz/${token}/${uuid}`).toString();
}

/**
 * Calls the quiz creation endpoint uploading the quiz config
 * and all the referenced images returns a Promise to the UUID
 * of the created game or an Error
 *
 * @param config The quiz config to use
 * @param images The images from the image store
 * @param progress Progress callback for the upload progress
 * @returns Promise to the UUID of the created game
 */
export function createHttp(
  config: CreateData,
  images: StoredImage[],
  media: StoredMedia[],
  progress: (event: ProgressEvent) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    // Create the form to upload
    const form: FormData = createUploadForm(config, images, media);

    const request: XMLHttpRequest = new XMLHttpRequest();

    request.upload.onprogress = progress;
    request.responseType = "text";

    // Handle success
    request.onload = () => {
      const status: number = Math.floor(request.status / 100);

      // Handle non 2xx status codes
      if (status !== 2) {
        const serverMessage = request.responseText;
        const message = serverMessage || `Сервер вернул ошибку HTTP ${request.status}`;
        console.error("Ошибка создания викторины", request.status, message);
        recordError("Ошибка создания викторины", `HTTP ${request.status}: ${message}`);
        return reject(new Error(message));
      }

      // Okay responses
      try {
        const response: CreatedResponse = JSON.parse(request.responseText) as CreatedResponse;
        resolve(response.uuid);
      } catch (error) {
        recordError("Сервер вернул некорректный ответ при создании викторины", error);
        reject(new Error("Сервер вернул некорректный ответ при создании викторины"));
      }
    };

    // Handle all failure callbacks
    request.onerror = () => {
      const error = new Error("Не удалось подключиться к локальному серверу Klark.QuizMaster");
      console.error(error);
      recordError(error.message, `URL: ${urlForLog(request)}`);
      reject(error);
    };
    request.ontimeout = () => {
      const error = new Error("Локальный сервер Klark.QuizMaster не ответил вовремя");
      recordError(error.message);
      reject(error);
    };
    request.onabort = () => {
      const error = new Error("Запрос к локальному серверу был прерван");
      recordError(error.message);
      reject(error);
    };

    // Create the URL to the create endpoint
    const url = getServerURL("/api/quiz");

    // Set the request method and URL
    request.open("POST", url);

    // Send the multipart form body
    request.send(form);
  });
}

/**
 * Creates the upload form data for the provided quiz
 * config and images. Filters the images so that only
 * those referenced by questions are included
 *
 * @param config The quiz config to use
 * @param images The images from the image store
 * @returns The created form data
 */
function createUploadForm(config: CreateData, images: StoredImage[], media: StoredMedia[]): FormData {
  // Create the form to upload
  const form = new FormData();
  // Append the config
  form.append("config", JSON.stringify(config));

  // Append the images to the form
  for (const image of images) {
    // Images require at least 1 reference to be included
    const usage = config.questions.find(
      (question) => question.image?.uuid === image.uuid || question.reveal_image?.uuid === image.uuid || config.start_slide_image?.uuid === image.uuid || config.blocks.some((block) => block.intro_image?.uuid === image.uuid)
    );
    if (usage === undefined) continue;

    form.append(image.uuid, image.blob);
  }

  // Append only media files referenced by a question or a round.
  for (const item of media) {
    const usedInQuestion = config.questions.some((q) => q.audio?.uuid === item.uuid || q.video?.uuid === item.uuid);
    const usedInBlock = config.blocks.some((b) => b.background_audio?.uuid === item.uuid || b.answer_audio?.uuid === item.uuid);
    const usedInNoTour = config.no_block_settings.background_audio?.uuid === item.uuid || config.no_block_settings.answer_audio?.uuid === item.uuid || config.game_audio?.uuid === item.uuid;
    const usedInReveal = config.questions.some((q) => q.reveal_image?.uuid === item.uuid || q.reveal_audio?.uuid === item.uuid || q.reveal_video?.uuid === item.uuid);
    if (!usedInQuestion && !usedInBlock && !usedInNoTour && !usedInReveal) continue;
    form.append(item.uuid, item.blob, item.name);
  }

  return form;
}

/**
 * Attempts to preload the image for the provided
 * question using the game token
 *
 * Will attempt 5 times before failing and will
 * continue to ready state regardless of failure
 *
 * @param token    The question game token
 * @param question The question itself
 * @returns        Promise to the preloaded image element
 */
export async function preloadImage(
  token: string,
  question: Question
): Promise<HTMLImageElement | null> {
  const imageRef = question.image;

  // Question didn't have any images to load
  if (imageRef === null) return null;

  const MAX_ATTEMPTS = 6;

  let attempts: number = 0;

  let url: string = formatImageUrl(token, imageRef.uuid);
  let img: HTMLImageElement | null = null;

  while (attempts < MAX_ATTEMPTS) {
    try {
      // Attempt to load the image
      await new Promise((resolve, reject) => {
        img = new Image();
        img.src = url;
        img.onload = resolve;
        img.onerror = reject;
      });

      console.debug("Preloaded question image", url);

      break;
    } catch (e) {
      console.error("Failed to preload image trying again", url, e);
      attempts += 1;

      img = null;

      // Append attempt query
      url = formatImageUrl(token, imageRef.uuid) + `?attempt=${attempts}`;
    }
  }

  return img;
}


/** URL for any uploaded quiz media (image/audio/video). */
export function formatMediaUrl(token: string, uuid: string): string {
  return getServerURL(`/api/quiz/${token}/media/${uuid}`).toString();
}

export type NetworkStep = {
  step: string; ok: boolean; title: string; detail: string;
  addresses: string[]; wifi_name: string | null; wifi_direct: boolean; hosted_network: boolean;
};

export type NetworkDetect = {
  windows: boolean;
  interfaces: { name: string; description: string; address: string; connection: string; usable: boolean }[];
  addresses: string[];
  connection: string | null;
  address: string | null;
  local_network: boolean;
  wifi_adapter: boolean;
  wifi_direct: boolean;
  detail: string;
};

export async function detectNetwork(): Promise<NetworkDetect> {
  const response = await fetch("/api/network-detect");
  const text = await response.text();
  if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
  return JSON.parse(text) as NetworkDetect;
}

export async function getNetworkStep(step: string): Promise<NetworkStep> {
  const response = await fetch(`/api/network-step?step=${encodeURIComponent(step)}`);
  const text = await response.text();
  if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
  return JSON.parse(text) as NetworkStep;
}

export async function startLocalNetwork(): Promise<{ ok: boolean; detail: string; ssid: string | null; password: string | null; addresses: string[] }> {
  const response = await fetch("/api/network-start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const text = await response.text();
  if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
  return JSON.parse(text) as { ok: boolean; detail: string; ssid: string | null; password: string | null; addresses: string[] };
}

export async function stopLocalNetwork(): Promise<void> {
  try { await fetch("/api/network-stop", { method: "POST", keepalive: true }); } catch {}
}

export async function getNetworkInfo(): Promise<{ addresses: string[]; port: number }> {
  const response = await fetch("/api/network-info");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<{ addresses: string[]; port: number }>;
}


function urlForLog(request: XMLHttpRequest): string {
  try { return request.responseURL || getServerURL("/api/quiz").toString(); }
  catch { return "/api/quiz"; }
}

export async function pickQuizFolder(): Promise<string | null> {
  try {
    const response = await fetch("/api/pick-folder");
    if (response.status === 204) return null;
    const text = await response.text();
    if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
    return (JSON.parse(text) as { path: string }).path;
  } catch (error) {
    recordError("Не удалось открыть выбор папки", error);
    throw error;
  }
}

export function saveQuizFile(
  blob: Blob,
  folder: string,
  fileName: string,
  onProgress?: (percent: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({ folder, file_name: fileName });
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/export?${params.toString()}`);
    // Media-heavy quizzes can be large, but a stalled local server should not
    // leave the export dialog spinning forever.
    xhr.timeout = 5 * 60 * 1000;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total * 100);
    };
    xhr.onerror = () => {
      const error = new Error("Не удалось сохранить файл: соединение с Klark.QuizMaster прервано. Проверьте, что программа запущена, и повторите сохранение.");
      recordError("Ошибка сохранения файла викторины", error, { requestUrl: urlForLog(xhr), requestStatus: xhr.status, requestState: xhr.readyState, requestBodySize: blob.size });
      reject(error);
    };
    xhr.ontimeout = () => {
      const error = new Error("Сохранение заняло слишком много времени. Проверьте работу Klark.QuizMaster и повторите попытку.");
      recordError("Истекло время ожидания при сохранении викторины", error, { requestUrl: urlForLog(xhr), requestStatus: xhr.status, requestState: xhr.readyState, requestBodySize: blob.size });
      reject(error);
    };
    xhr.onabort = () => {
      const error = new Error("Запрос сохранения был прерван. Файл не подтверждён сервером; проверьте папку назначения перед повторной попыткой.");
      recordError("Запрос сохранения викторины прерван", error, { requestUrl: urlForLog(xhr), requestStatus: xhr.status, requestState: xhr.readyState, requestBodySize: blob.size });
      reject(error);
    };
    xhr.onload = () => {
      const text = xhr.responseText;
      if (xhr.status < 200 || xhr.status >= 300) {
        const error = new Error(text || `HTTP ${xhr.status}`);
        recordError("Ошибка сохранения файла викторины", error, {
          requestUrl: urlForLog(xhr), requestStatus: xhr.status,
          requestState: xhr.readyState, requestBodySize: blob.size,
          folder, fileName
        });
        reject(error);
        return;
      }
      try {
        const response = JSON.parse(text) as { path?: string };
        if (!response.path) throw new Error("Сервер не вернул путь сохранённого файла");
        resolve(response.path);
      } catch (error) {
        recordError("Некорректный ответ сервера при сохранении викторины", error, {
          requestUrl: urlForLog(xhr), requestStatus: xhr.status,
          requestState: xhr.readyState, requestBodySize: blob.size,
          responsePreview: text.slice(0, 500)
        });
        reject(error);
      }
    };
    xhr.send(blob);
  });
}

export async function shutdownQuizMaster(): Promise<void> {
  try {
    await fetch("/api/shutdown", { method: "POST", keepalive: true });
  } catch (error) {
    recordError("Не удалось отправить команду завершения Klark.QuizMaster", error);
  }
}

export function saveLocalFile(blob: Blob, folder: string, fileName: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({ folder, file_name: fileName });
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/save-file?${params.toString()}`);
    xhr.setRequestHeader("Content-Type", blob.type || "application/octet-stream");
    xhr.onerror = () => reject(new Error("Не удалось сохранить документ"));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) { reject(new Error(xhr.responseText || `HTTP ${xhr.status}`)); return; }
      try { resolve((JSON.parse(xhr.responseText) as { path: string }).path); } catch { reject(new Error("Сервер вернул некорректный путь сохранения")); }
    };
    xhr.send(blob);
  });
}
