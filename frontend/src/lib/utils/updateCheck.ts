// Проверка обновлений: последний релиз на GitHub сравнивается с версией запущенной программы.
export interface UpdateInfo {
  version: string;
  notes: string;
  pageUrl: string;
  installerUrl: string | null;
}

const parts = (version: string) => version.replace(/^v/i, "").split(/[.\-+]/).map((item) => parseInt(item, 10) || 0);

export function isNewer(remote: string, local: string): boolean {
  const a = parts(remote), b = parts(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const delta = (a[i] ?? 0) - (b[i] ?? 0);
    if (delta !== 0) return delta > 0;
  }
  return false;
}

/** Returns null when the repository has no release yet. */
export async function fetchLatestRelease(repo: string): Promise<UpdateInfo | null> {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
  if (response.status === 404) return null; // no release yet (or the repository is private: GitHub then answers the same)
  if (response.status === 403) throw new Error("GitHub временно ограничил число запросов. Повторите проверку через час.");
  if (!response.ok) throw new Error(`GitHub ответил ошибкой ${response.status}.`);
  const data = await response.json();
  const assets: { name: string; browser_download_url: string }[] = Array.isArray(data.assets) ? data.assets : [];
  const installer = assets.find((asset) => /setup.*\.exe$/i.test(asset.name)) ?? assets.find((asset) => /\.exe$/i.test(asset.name));
  return { version: String(data.tag_name ?? ""), notes: String(data.body ?? ""), pageUrl: String(data.html_url ?? ""), installerUrl: installer?.browser_download_url ?? null };
}
