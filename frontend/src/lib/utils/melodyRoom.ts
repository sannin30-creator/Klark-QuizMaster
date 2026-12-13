// Connection of the phone game "Угадай мелодию": the operator window is the "host", every phone is a "player".
// The server (backend/src/http/melody_relay.rs) only passes messages between them; all rules run in the host.

import type { MelodyState } from "$lib/utils/melodyEngine";

const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";

export function makeRoomCode(): string {
  let code = "";
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  for (const byte of bytes) code += CODE_LETTERS[byte % CODE_LETTERS.length];
  return code;
}

function socketUrl(role: "host" | "player", room: string, pid?: number | null): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  const extra = pid ? `&pid=${pid}` : "";
  return `${scheme}://${window.location.host}/api/melody/socket?role=${role}&room=${encodeURIComponent(room)}${extra}`;
}

// ---- messages ------------------------------------------------------------------------------------------------------

/** phone -> host */
export type PhoneToHost = { t: "join"; name: string } | { t: "buzz" } | { t: "answer"; text: string };

export interface PhoneView {
  t: "state";
  packName: string;
  phase: MelodyState["phase"];
  round: number;
  total: number;
  remaining: number;
  paused: boolean;
  maskedTitle: string;
  artistHint: string;
  textHint: string;
  buzzedId: number | null;
  buzzedName: string | null;
  /** seconds left to type the answer (only for the player who is answering and for the others to watch) */
  answerLeft: number | null;
  players: { id: number; name: string; score: number; out: boolean }[];
  /** The game with rounds: the answer is spoken to the operator, the phone is only a button. */
  verbal?: boolean;
  reveal: { title: string; artist: string; year: string } | null;
  result: { kind: "correct" | "timeout" | "skipped"; winnerId: number | null; winnerName: string | null; points: number } | null;
}

/** host -> phone */
export type HostToPhone = PhoneView | { t: "joined" } | { t: "rejected"; reason: string } | { t: "kicked" };

// ---- host ----------------------------------------------------------------------------------------------------------

export interface RoomHostHandlers {
  onJoin: (id: number) => void;
  onLeave: (id: number) => void;
  onMessage: (id: number, data: PhoneToHost) => void;
  onStatus: (connected: boolean, message: string) => void;
}

export class MelodyRoomHost {
  private socket: WebSocket | null = null;
  private closed = false;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(private room: string, private handlers: RoomHostHandlers) {}

  connect() {
    if (this.closed) return;
    const socket = new WebSocket(socketUrl("host", this.room));
    this.socket = socket;
    socket.onopen = () => this.handlers.onStatus(true, "Комната открыта");
    socket.onmessage = (event) => {
      let data: any;
      try { data = JSON.parse(String(event.data)); } catch { return; }
      if (data.t === "player-join") this.handlers.onJoin(Number(data.id));
      else if (data.t === "player-leave") this.handlers.onLeave(Number(data.id));
      else if (data.t === "from" && data.data && typeof data.data === "object") this.handlers.onMessage(Number(data.id), data.data as PhoneToHost);
      else if (data.t === "error") this.handlers.onStatus(false, data.msg === "room-busy" ? "Эта комната уже занята другим окном оператора" : `Ошибка комнаты: ${data.msg}`);
    };
    socket.onclose = () => {
      if (this.closed) return;
      this.handlers.onStatus(false, "Связь с комнатой потеряна, подключаемся снова…");
      this.retry = setTimeout(() => this.connect(), 2000);
    };
    socket.onerror = () => { /* onclose follows */ };
  }

  send(to: number | "all", data: HostToPhone) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ to, data }));
  }

  close() {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    try { this.socket?.close(); } catch { /* already closed */ }
  }
}

// ---- phone ---------------------------------------------------------------------------------------------------------

export interface RoomPlayerHandlers {
  onHello: (id: number) => void;
  onMessage: (data: HostToPhone) => void;
  onStatus: (connected: boolean, message: string) => void;
}

export class MelodyRoomPlayer {
  private socket: WebSocket | null = null;
  private closed = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private pid: number | null;

  constructor(private room: string, pid: number | null, private handlers: RoomPlayerHandlers) {
    this.pid = pid;
  }

  connect() {
    if (this.closed) return;
    const socket = new WebSocket(socketUrl("player", this.room, this.pid));
    this.socket = socket;
    socket.onmessage = (event) => {
      let data: any;
      try { data = JSON.parse(String(event.data)); } catch { return; }
      if (data.t === "hello" && typeof data.id === "number") { this.pid = data.id; this.handlers.onStatus(true, "Подключено"); this.handlers.onHello(data.id); }
      else if (data.t === "host-gone") this.handlers.onStatus(false, "Ведущий отключился. Ждём его возвращения…");
      else if (data.t === "error") {
        if (data.msg === "room-not-found") this.handlers.onStatus(false, "Игра не найдена или уже закрыта. Проверьте код.");
        else if (data.msg === "room-full") this.handlers.onStatus(false, "В игре уже нет мест.");
        else this.handlers.onStatus(false, `Ошибка: ${data.msg}`);
      } else this.handlers.onMessage(data as HostToPhone);
    };
    socket.onclose = () => {
      if (this.closed) return;
      this.handlers.onStatus(false, "Связь потеряна, подключаемся снова…");
      this.retry = setTimeout(() => this.connect(), 2000);
    };
    socket.onerror = () => { /* onclose follows */ };
  }

  send(data: PhoneToHost) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(data));
  }

  close() {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    try { this.socket?.close(); } catch { /* already closed */ }
  }
}
