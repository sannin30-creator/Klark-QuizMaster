export type ResourceKind = "quiz" | "visual-pack" | "visual-theme";
/** Stable identifier of the game family this resource belongs to. */
export type GameType = "quiz" | (string & {});
export const CURRENT_GAME_TYPE: GameType = "quiz";

export interface ResourceMeta {
  resource_id: string;
  kind: ResourceKind;
  /** Game family identifier. Older resources may omit it and are treated as quiz during migration. */
  game_type?: GameType;
  author_nick: string;
  /** Hash of the password ("second name"). Empty when the author did not set a password: the resource is open to everybody. */
  author_second_name_hash: string;
  version: string;
  created_at: string;
  updated_at: string;
  /** true only when a password is set. */
  protected: boolean;
}

const OWNED_KEY = "klark-resource-owned-v1";
// Only the hash is stored in source. The developer secret itself is intentionally absent.
const DEVELOPER_SECRET_HASH = "f368575acfea731b45b8afe630b2b685c6d01ffead1e6f0c3f2f229f6b483bd7";

function normalizeSecret(value: string): string {
  return value.trim().toLocaleLowerCase("ru-RU");
}

export async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(normalizeSecret(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isDeveloperSecret(value: string): Promise<boolean> {
  return (await sha256(value)) === DEVELOPER_SECRET_HASH;
}

function readOwned(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(OWNED_KEY) || "{}"); } catch { return {}; }
}

function writeOwned(value: Record<string, string>) {
  localStorage.setItem(OWNED_KEY, JSON.stringify(value));
}

export function ownsResource(resourceId: string): boolean {
  return Boolean(readOwned()[resourceId]);
}

/** True when the author protected the resource with a password (second name). */
export function hasPassword(meta?: ResourceMeta | null): boolean {
  return Boolean(meta?.protected && meta.author_second_name_hash);
}

export function rememberOwnedResource(meta: ResourceMeta) {
  const owned = readOwned();
  owned[meta.resource_id] = meta.author_second_name_hash || "open";
  writeOwned(owned);
}

export function resourceVersionBump(previous?: string): string {
  if (!previous) return "1.0";
  const [major, minor] = previous.split(".").map((n) => Number.parseInt(n, 10) || 0);
  return `${major}.${minor + 1}`;
}

export async function createResourceMeta(kind: ResourceKind, authorNick: string, secondName: string, previous?: ResourceMeta): Promise<ResourceMeta> {
  const now = new Date().toISOString();
  const resourceId = previous?.resource_id || crypto.randomUUID();
  // v1.5: the password is optional. Without it the resource is open: anybody may add it to "My themes" or open it for editing.
  const password = secondName.trim();
  const meta: ResourceMeta = {
    resource_id: resourceId,
    kind,
    game_type: CURRENT_GAME_TYPE,
    author_nick: authorNick.trim(),
    author_second_name_hash: password ? await sha256(password) : "",
    version: resourceVersionBump(previous?.version),
    created_at: previous?.created_at || now,
    updated_at: now,
    protected: Boolean(password)
  };
  rememberOwnedResource(meta);
  return meta;
}

export async function verifySecondName(meta: ResourceMeta, secondName: string): Promise<boolean> {
  if (!hasPassword(meta)) return true;
  return (await sha256(secondName)) === meta.author_second_name_hash;
}


export function bumpOwnedResource(meta: ResourceMeta): ResourceMeta {
  const next: ResourceMeta = { ...meta, game_type: meta.game_type ?? CURRENT_GAME_TYPE, version: resourceVersionBump(meta.version), updated_at: new Date().toISOString() };
  rememberOwnedResource(next);
  return next;
}

export function sanitizePublicMeta(meta?: ResourceMeta | null) {
  if (!meta) return null;
  return { kind: meta.kind, game_type: meta.game_type ?? CURRENT_GAME_TYPE, author_nick: meta.author_nick, version: meta.version, protected: hasPassword(meta) };
}

export function isProtectedForeign(meta?: ResourceMeta | null, developer = false): boolean {
  if (!hasPassword(meta)) return false;
  return !developer && !ownsResource(meta!.resource_id);
}
