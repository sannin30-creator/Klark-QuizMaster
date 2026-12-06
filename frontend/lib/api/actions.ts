import { ClientMessage, HostAction } from "$api/models";
import type { SocketStore } from "$lib/stores/socket.svelte";
import type { GameData } from "$pages/Game.svelte";
import { confirmDialog } from "$stores/dialogStore.svelte.ts";
import { type AppStateStore } from "$stores/state.svelte";
import { shutdownQuizMaster } from "$lib/api/http";

export async function doKick(socket: SocketStore, id: string) {
  try {
    await socket.send({
      ty: ClientMessage.Kick,
      id
    });
  } catch (e) {
    console.error("Error while attempting to kick", e);
  }
}

export async function doHostAction(
  socket: SocketStore,
  action: HostAction,
  extra?: Record<string, unknown>
): Promise<void> {
  try {
    await socket.send({
      ty: ClientMessage.HostAction,
      action,
      ...extra
    } as any);
  } catch (e) {
    console.error("Error while attempting host action", action, e);
  }
}

export async function leave(
  socket: SocketStore,
  state: AppStateStore,
  gameData: GameData
) {
  const message = gameData.host
    ? "Вы уверены, что хотите выйти? Ведущий завершит свою сессию, а остальные участники будут отключены."
    : "Вы уверены, что хотите выйти из игры?";

  const result = await confirmDialog("Выйти из игры", message);

  if (!result) return;

  // Close both kinds of auxiliary windows before leaving a game. A team game
  // uses a different BroadcastChannel from a phone-hosted game; sending only
  // to the online-game channel left the team projector open.
  for (const channelName of ["klark-quizmaster-online-game", "klark-quizmaster-team-game"]) {
    try {
      const projectorChannel = new BroadcastChannel(channelName);
      projectorChannel.postMessage({ type: "close" });
      projectorChannel.close();
    } catch {}
  }

  // Take back to the home screen
  state.setHome();

  // Kick self from game to leave
  doKick(socket, gameData.id);
}


export async function exitProgram(): Promise<void> {
  const result = await confirmDialog("Выход из Klark.QuizMaster", "Остановить локальный сервер и закрыть программу? Участники будут отключены.");
  if (!result) return;
  await shutdownQuizMaster();
  setTimeout(() => { try { window.close(); } catch {} }, 300);
}
