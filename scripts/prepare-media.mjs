import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = path.join(root, 'media');
const manifestPath = path.join(sourceRoot, 'manifest.json');
const destinationRoot = path.join(root, 'frontend', 'public', 'media');
const generatedThemesPath = path.join(root, 'frontend', 'src', 'lib', 'generated', 'builtInThemes.ts');

// The program version and the supported pack format are read from the program's own constants, so this script and the
// program can never disagree about which packs may be built in.
const constantsPath = path.join(root, 'frontend', 'src', 'lib', 'constants.ts');
function readConstant(name, fallback) {
  try {
    const source = fs.readFileSync(constantsPath, 'utf8');
    const match = source.match(new RegExp(`export const ${name}(?::[^=]+)?\\s*=\\s*"?([0-9.]+)"?`));
    return match ? match[1] : fallback;
  } catch { return fallback; }
}
const APP_VERSION = readConstant('APP_VERSION', '0.0');
const VISUAL_PACK_FORMAT_VERSION = Number(readConstant('VISUAL_PACK_FORMAT_VERSION', '3'));
function compareVersions(a, b) {
  const parts = (value) => String(value ?? '').trim().replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const av = parts(a); const bv = parts(b);
  for (let i = 0; i < Math.max(av.length, bv.length, 3); i += 1) { const d = (av[i] ?? 0) - (bv[i] ?? 0); if (d !== 0) return d; }
  return 0;
}

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function walkReplaceAssets(value, themeFile, assetRoot) {
  if (Array.isArray(value)) return value.map((item) => walkReplaceAssets(item, themeFile, assetRoot));
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && value.startsWith('@asset:')) {
      const assetName = value.slice('@asset:'.length);
      if (!assetName || path.basename(assetName) !== assetName) throw new Error(`Unsafe theme asset reference '${value}' in ${themeFile}`);
      const assetPath = path.resolve(assetRoot, assetName);
      if (!inside(assetRoot, assetPath) || !fs.existsSync(assetPath)) throw new Error(`Missing theme SVG '${assetName}' referenced by ${themeFile}`);
      const svg = fs.readFileSync(assetPath, 'utf8');
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    }
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walkReplaceAssets(item, themeFile, assetRoot)]));
}

// ---------------------------------------------------------------------------------------------------------------
// Visual packs dropped into media/themes/*.klarkpack become built-in ("Базовые") themes of the program.
// A pack is an ordinary ZIP file (manifest.json, theme.json, assets/...) exported by the theme editor, so it is read
// here without any dependency, the same way the program imports it. A broken pack is reported and skipped; it never
// stops the build.
// ---------------------------------------------------------------------------------------------------------------
function readZip(buffer) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('это не ZIP-архив');
  const count = buffer.readUInt16LE(end + 10);
  let pos = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) throw new Error('повреждён каталог архива');
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    if (compressedSize === 0xffffffff) throw new Error('архив в формате ZIP64 (слишком большие файлы) не поддерживается');
    const nameLength = buffer.readUInt16LE(pos + 28);
    const extraLength = buffer.readUInt16LE(pos + 30);
    const commentLength = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLength);
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    if (!name.endsWith('/')) {
      if (method === 0) files[name] = Buffer.from(raw);
      else if (method === 8) files[name] = zlib.inflateRawSync(raw);
      else throw new Error(`неподдерживаемый способ сжатия ${method} у файла ${name}`);
    }
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

// Packs assembled by hand (Compress-Archive, a zipped folder, macOS) may store names with backslashes, wrap everything in
// one folder, or spell manifest.json in another case. All of these are accepted.
function normalizeEntries(files) {
  const clean = Object.entries(files)
    .filter(([name]) => !name.startsWith('__MACOSX/'))
    .map(([name, data]) => [name.replace(/\\/g, '/').replace(/^\.\//, ''), data]);
  let prefix = '';
  if (!clean.some(([name]) => name.toLowerCase() === 'manifest.json')) {
    const nested = clean.find(([name]) => /(^|\/)manifest\.json$/i.test(name));
    if (nested) prefix = nested[0].slice(0, nested[0].length - 'manifest.json'.length);
  }
  const result = {};
  for (const [name, data] of clean) result[prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name] = data;
  for (const required of ['manifest.json', 'theme.json']) {
    if (result[required]) continue;
    const key = Object.keys(result).find((candidate) => candidate.toLowerCase() === required);
    if (key) result[required] = result[key];
  }
  return result;
}

function sniffVideoMime(bytes) {
  if (bytes.length < 12) return null;
  const ascii = (from, to) => bytes.subarray(from, to).toString('latin1');
  if (ascii(4, 8) === 'ftyp') return ascii(8, 12).startsWith('qt') ? 'video/quicktime' : 'video/mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (ascii(0, 4) === 'OggS') return 'video/ogg';
  return null;
}

function sniffFontMime(bytes) {
  if (bytes.length < 4) return null;
  const tag = bytes.subarray(0, 4).toString('latin1');
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'OTTO') return 'font/otf';
  if (bytes.readUInt32BE(0) === 0x00010000 || tag === 'true') return 'font/ttf';
  return null;
}

function assetDataUrl(files, assetPath, fallbackMime = 'application/octet-stream') {
  const bytes = files[assetPath];
  if (!bytes) return '';
  const ext = assetPath.split('.').pop()?.toLowerCase() ?? '';
  const videoMime = ext === 'webm' ? 'video/webm' : ext === 'mp4' || ext === 'm4v' ? 'video/mp4' : ext === 'ogv' ? 'video/ogg' : ext === 'mov' ? 'video/quicktime' : sniffVideoMime(bytes);
  const mimeByExt = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', woff2: 'font/woff2', woff: 'font/woff', otf: 'font/otf', ttf: 'font/ttf' };
  return `data:${videoMime ?? mimeByExt[ext] ?? (fallbackMime === 'font/ttf' ? sniffFontMime(bytes) : null) ?? fallbackMime};base64,${bytes.toString('base64')}`;
}

function packSlug(fileName) {
  const base = fileName.replace(/\.klarkpack$/i, '');
  const slug = base.normalize('NFC').replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return slug || 'theme';
}

// Reads one theme file. Two kinds exist: a pack (ZIP: manifest.json, theme.json, assets/...; ".klarkpack") and the older
// single theme (JSON, ".klarktheme", the theme is under "theme"). Either may carry any of the two extensions.
function themeFromPack(file) {
  const buffer = fs.readFileSync(file);
  const isZip = buffer.length > 3 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  let theme; let files = {}; let manifest = {};
  if (isZip) {
    files = normalizeEntries(readZip(buffer));
    if (!files['manifest.json']) throw new Error('в архиве нет manifest.json (проверьте, что файлы лежат в корне архива)');
    manifest = JSON.parse(files['manifest.json'].toString('utf8'));
    const themeFile = files['theme.json'] ?? files[String(manifest.theme_file ?? '')];
    if (!themeFile) throw new Error('в архиве нет theme.json');
    const packFormat = Number(manifest.format);
    if (manifest.type !== 'klarkpack' || !Number.isInteger(packFormat) || packFormat < 1) throw new Error('неподдерживаемый формат пака (в manifest.json нет type "klarkpack" или format)');
    // The same rule as in the program: a pack made by a NEWER program must not be built into an older one.
    const needed = [manifest.minimum_app_version, manifest.created_with_version].filter((value) => value && compareVersions(value, APP_VERSION) > 0).sort(compareVersions).pop();
    if (packFormat > VISUAL_PACK_FORMAT_VERSION || needed) {
      throw new Error(`пак создан в более новой версии Klark.QuizMaster${needed ? ` (${needed})` : ''}, а программа имеет версию ${APP_VERSION}${packFormat > VISUAL_PACK_FORMAT_VERSION ? ` и читает паки формата до ${VISUAL_PACK_FORMAT_VERSION} (в файле ${packFormat})` : ''}. Обновите программу или пересоберите пак в редакторе этой версии`);
    }
    theme = JSON.parse(themeFile.toString('utf8'));
  } else {
    let data;
    try { data = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, '')); } catch { throw new Error('файл не является ни ZIP-паком, ни темой в формате JSON'); }
    const raw = data?.theme ?? data;
    theme = raw?.theme && typeof raw.theme === 'object' ? raw.theme : raw;
    manifest = { resource_meta: theme?.resource_meta ?? data?.resource_meta, name: data?.name, description: data?.description ?? raw?.description };
  }
  if (!theme || !theme.name || !theme.background || !theme.accent) throw new Error('в файле нет корректной темы (нужны name, background, accent)');
  const restore = (value) => (typeof value === 'string' && value && !value.startsWith('data:') ? assetDataUrl(files, value) || value : value);
  const restoreDecoration = (decoration) => ({ ...decoration, src: restore(decoration.src) });
  const restoreFont = (font) => (font && font.dataUrl && !String(font.dataUrl).startsWith('data:') ? { ...font, dataUrl: assetDataUrl(files, font.dataUrl, 'font/ttf') || font.dataUrl } : font);
  const screens = Object.fromEntries(Object.entries(theme.screens ?? {}).map(([kind, screen]) => [kind, {
    ...screen,
    background_image: screen.background_image ? restore(screen.background_image) : screen.background_image,
    decorations: (screen.decorations ?? []).map(restoreDecoration)
  }]));
  const result = {
    ...theme,
    screens,
    decorations: (theme.decorations ?? []).map(restoreDecoration),
    font: restoreFont(theme.font),
    fonts: Object.fromEntries(Object.entries(theme.fonts ?? {}).map(([role, font]) => [role, restoreFont(font)]))
  };
  // The name AND the description come from the file: from the theme itself, else from the pack manifest (or the outer part of an
  // older .klarktheme). A built-in theme has no author protection and no author line: only the description is shown.
  result.name = String(theme.name || manifest.name || '').trim() || result.name;
  result.description = String(theme.description || manifest.description || '').trim();
  delete result.resource_meta;
  return { theme: result, replaces: typeof manifest.replaces_builtin === 'string' ? manifest.replaces_builtin : null };
}

const packThemesFolder = path.join(sourceRoot, 'themes');
const packThemes = [];
// Ids of the built-in themes that come from media/themes/<folder>/theme.json. A file whose name matches one of them
// (space.klarktheme / space.klarkpack -> builtin-space) REPLACES that theme and keeps its id, so games and settings that
// refer to it show the new look. Any other file becomes an additional theme.
const builtinThemeIds = new Set((fs.existsSync(manifestPath) ? (readJson(manifestPath).themes ?? []) : []).map((entry) => entry.id));
const packReport = [];
function findPackFiles(dir, depth = 0) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (depth < 3) found.push(...findPackFiles(full, depth + 1)); continue; }
    // ".klarkpack" is the pack, ".klarktheme" the older single theme; "xxx.klarkpack.zip" is what some browsers and archivers produce.
    if (/\.(klarkpack|klarktheme)(\.zip)?$/i.test(entry.name)) found.push(full);
  }
  return found.sort((a, b) => a.localeCompare(b));
}
if (fs.existsSync(packThemesFolder)) {
  const usedIds = new Set();
  for (const file of findPackFiles(packThemesFolder)) {
    const fileName = path.relative(packThemesFolder, file).split(path.sep).join('/');
    try {
      const { theme, replaces } = themeFromPack(file);
      const slug = packSlug(path.basename(file).replace(/\.zip$/i, '').replace(/\.(klarkpack|klarktheme)$/i, ''));
      const target = replaces && builtinThemeIds.has(replaces) ? replaces : (builtinThemeIds.has(`builtin-${slug}`) ? `builtin-${slug}` : null);
      if (target) {
        theme.id = target;
        packThemes.push({ theme, replaces: target });
        packReport.push({ fileName, ok: true, detail: `заменяет базовую тему ${target}: новое название «${theme.name}»` });
        console.log(`[themes] Visual theme ${fileName} REPLACES the built-in theme ${target} -> "${theme.name}" (${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);
      } else {
        let id = `builtin-pack-${slug}`;
        while (usedIds.has(id)) id += '-2';
        usedIds.add(id);
        theme.id = id;
        packThemes.push({ theme, replaces: null });
        packReport.push({ fileName, ok: true, detail: `тема «${theme.name}» (${id})` });
        console.log(`[themes] Visual pack ${fileName} -> built-in theme "${theme.name}" (${id}, ${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      packReport.push({ fileName, ok: false, detail: reason });
      console.warn(`[themes] WARNING: the visual pack ${fileName} was skipped: ${reason}`);
    }
  }
}
console.log(`[themes] Visual packs in ${path.relative(root, packThemesFolder)}: found ${packReport.length}, built in ${packReport.filter((item) => item.ok).length}, skipped ${packReport.filter((item) => !item.ok).length}.`);
for (const item of packReport.filter((entry) => !entry.ok)) console.warn(`[themes]   NOT BUILT IN: ${item.fileName}: ${item.detail}`);

if (!fs.existsSync(manifestPath)) throw new Error(`Manifest not found: ${manifestPath}`);
const manifest = readJson(manifestPath);
if (!Array.isArray(manifest.assets) || !Array.isArray(manifest.themes)) throw new Error('media/manifest.json must contain assets and themes arrays');

const ids = new Set();
const outputs = new Set();
for (const asset of manifest.assets) {
  if (!asset.id || !asset.file || !asset.output) throw new Error('Every media asset needs id, file and output');
  if (ids.has(asset.id)) throw new Error(`Duplicate media id: ${asset.id}`);
  if (outputs.has(asset.output)) throw new Error(`Duplicate media output filename: ${asset.output}`);
  ids.add(asset.id); outputs.add(asset.output);
  const source = path.resolve(sourceRoot, asset.file);
  const destination = path.resolve(destinationRoot, asset.output);
  if (!inside(sourceRoot, source) || !inside(destinationRoot, destination)) throw new Error(`Unsafe media path in manifest: ${asset.id}`);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`Missing media file for '${asset.id}': ${path.relative(root, source)}`);
}

const themeIds = new Set();
const generatedThemes = [];
for (const themeEntry of manifest.themes) {
  if (!themeEntry.id || !themeEntry.file || !themeEntry.folder) throw new Error('Every theme needs id, file and folder');
  if (themeIds.has(themeEntry.id)) throw new Error(`Duplicate built-in theme id: ${themeEntry.id}`);
  themeIds.add(themeEntry.id);
  const themePath = path.resolve(sourceRoot, themeEntry.file);
  const folderPath = path.resolve(sourceRoot, themeEntry.folder);
  if (!inside(sourceRoot, themePath) || !inside(sourceRoot, folderPath) || !fs.existsSync(themePath)) throw new Error(`Invalid or missing theme file: ${themeEntry.file}`);
  const theme = readJson(themePath);
  if (theme.id !== themeEntry.id) throw new Error(`Theme ID mismatch in ${themeEntry.file}: ${theme.id}`);
  if (!theme.name || !theme.screens || !theme.background) throw new Error(`Theme is missing required fields: ${themeEntry.file}`);
  generatedThemes.push(walkReplaceAssets(theme, themePath, path.resolve(sourceRoot, manifest.theme_assets_folder)));
}

for (const { theme: packTheme, replaces } of packThemes) {
  if (replaces) {
    const index = generatedThemes.findIndex((theme) => theme.id === replaces);
    if (index >= 0) {
      console.log(`[themes] Built-in theme "${generatedThemes[index].name}" (${replaces}) is replaced by "${packTheme.name}".`);
      generatedThemes[index] = packTheme;
      continue;
    }
  }
  if (themeIds.has(packTheme.id)) { console.warn(`[themes] WARNING: id ${packTheme.id} is already used, the pack theme "${packTheme.name}" was skipped`); continue; }
  themeIds.add(packTheme.id);
  generatedThemes.push(packTheme);
}

fs.rmSync(destinationRoot, { recursive: true, force: true });
fs.mkdirSync(destinationRoot, { recursive: true });
for (const asset of manifest.assets) {
  const source = path.resolve(sourceRoot, asset.file);
  const destination = path.resolve(destinationRoot, asset.output);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
  console.log(`[media] ${asset.id}: ${path.relative(root, source)} -> ${path.relative(root, destination)}`);
}
const themeAssetsSource = path.resolve(sourceRoot, manifest.theme_assets_folder);
const themeAssetsDestination = path.resolve(destinationRoot, manifest.theme_assets_folder);
if (!inside(sourceRoot, themeAssetsSource) || !fs.existsSync(themeAssetsSource)) throw new Error(`Missing theme asset directory: ${manifest.theme_assets_folder}`);
fs.cpSync(themeAssetsSource, themeAssetsDestination, { recursive: true });
console.log(`[themes] Copied SVG source assets: ${path.relative(root, themeAssetsSource)} -> ${path.relative(root, themeAssetsDestination)}`);

fs.mkdirSync(path.dirname(generatedThemesPath), { recursive: true });
const generatedSource = `/* AUTO-GENERATED by scripts/prepare-media.mjs from media/themes/<theme-id>/theme.json. Do not edit this file directly. */\nimport type { VisualTheme } from "../visualTheme";\n\nexport const BUILTIN_THEME_DATA: VisualTheme[] = ${JSON.stringify(generatedThemes)};\n`;
fs.writeFileSync(generatedThemesPath, generatedSource, 'utf8');
console.log(`[themes] Generated ${path.relative(root, generatedThemesPath)} from ${generatedThemes.length} external theme definition(s).`);
const reportLines = [`Klark.QuizMaster ${APP_VERSION}: visual packs from ${path.relative(root, packThemesFolder)}`, ...packReport.map((item) => `${item.ok ? 'OK     ' : 'SKIPPED'}  ${item.fileName}  -  ${item.detail}`)];
if (packReport.length === 0) reportLines.push('(no .klarkpack files found: put them into media/themes/ and run the build again)');
fs.writeFileSync(path.join(path.dirname(generatedThemesPath), 'builtInThemes.report.txt'), `${reportLines.join('\n')}\n`, 'utf8');
console.log(`[media] Prepared ${manifest.assets.length} media asset(s) and ${generatedThemes.length} built-in theme(s).`);
