export const enum DialogType {
  Error,
  Success,
  Confirm
}

type DialogCallback = (result: boolean) => void;

export type DialogState = { title: string; message: string } & (
  | { ty: DialogType.Error }
  | { ty: DialogType.Success }
  | { ty: DialogType.Confirm; callback: DialogCallback }
);

// Global dialog state implemented with Svelte 5 runes.
// No legacy svelte/store subscription is needed during startup.
export const currentDialog = $state<{ value: DialogState | null }>({ value: null });

export function consumeDialog(value: boolean) {
  const state = currentDialog.value;
  if (state !== null && state.ty === DialogType.Confirm) {
    state.callback(value);
  }
  currentDialog.value = null;
}

export function confirmDialog(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    currentDialog.value = { ty: DialogType.Confirm, title, message, callback: resolve };
  });
}

export function errorDialog(title: string, message: string) {
  currentDialog.value = { ty: DialogType.Error, title, message };
}

export function successDialog(title: string, message: string) {
  currentDialog.value = { ty: DialogType.Success, title, message };
}
