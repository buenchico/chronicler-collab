import fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { config } from "./config.js";

export function safeRelativePath(value: string): string {
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  if (
    value.includes("\0") ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.startsWith("/")
  ) throw new Error("Invalid path");
  if (process.platform === "win32") {
    for (const segment of normalized.split("/")) {
      if (/[<>:"|?*\x00-\x1f]/.test(segment) || /[. ]$/.test(segment) ||
          /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?: *\.|$)/i.test(segment)) {
        throw new Error("Invalid Windows path");
      }
    }
  }
  return normalized;
}

export function absolutePath(relative: string): string {
  const safe = safeRelativePath(relative);
  const absolute = path.resolve(config.vault, safe);
  const relativeToVault = path.relative(config.vault, absolute);
  if (relativeToVault === ".." || relativeToVault.startsWith(".." + path.sep) || path.isAbsolute(relativeToVault)) {
    throw new Error("Path escapes vault");
  }
  return absolute;
}

export async function readMarkdown(relative: string): Promise<string> {
  const absolute = absolutePath(relative);
  if (!absolute.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files are supported");
  return fs.readFile(absolute, "utf8");
}

export async function writeMarkdown(relative: string, content: string): Promise<void> {
  const absolute = absolutePath(relative);
  if (!absolute.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files are writable");
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  const temp = `${absolute}.chronicler-collab-${process.pid}-${Date.now()}.tmp`;
  await fs.writeFile(temp, content, "utf8");
  await fs.rename(temp, absolute);
}

export function mayAccess(relative: string, username: string): boolean {
  const safe = safeRelativePath(relative);
  if (username === config.masterUser) return true;
  const compare = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  const candidate = compare(safe);
  return !config.masterOnlyDirs.some(dir => {
    const restricted = compare(dir);
    return candidate === restricted || candidate.startsWith(restricted + "/");
  });
}

export async function listMarkdown(username: string): Promise<string[]> {
  const result: string[] = [];

  async function walk(dir: string): Promise<void> {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name === ".chronicler-collab" || entry.name === ".chronicler" || entry.name === ".chronicler-cache" || entry.name === ".git") continue;
      const absolute = path.join(dir, entry.name);
      const relative = path.relative(config.vault, absolute).split(path.sep).join("/");
      if (!mayAccess(relative, username)) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        result.push(path.relative(config.vault, absolute).split(path.sep).join("/"));
      }
    }
  }

  await walk(config.vault);
  return result.sort((a, b) => a.localeCompare(b));
}


export type VaultEntry = { path: string; type: "file" | "directory" };
const hiddenNames = new Set([".chronicler", ".chronicler-cache", ".chronicler-collab", ".git", "node_modules"]);

// Includes empty folders, while excluding private folders before traversing them.
export async function listTree(username: string): Promise<VaultEntry[]> {
  const entries: VaultEntry[] = [];
  async function walk(folder: string): Promise<void> {
    for (const item of await fs.readdir(folder, { withFileTypes: true })) {
      if (hiddenNames.has(item.name) || item.name.startsWith(".chronicler-collab-")) continue;
      if (item.isSymbolicLink()) continue;
      const relative = path.relative(config.vault, path.join(folder, item.name)).split(path.sep).join("/");
      if (!mayAccess(relative, username)) continue;
      if (item.isDirectory()) {
        entries.push({ path: relative, type: "directory" });
        await walk(path.join(folder, item.name));
      } else if (item.isFile() && item.name.toLowerCase().endsWith(".md")) {
        entries.push({ path: relative, type: "file" });
      }
    }
  }
  await walk(config.vault);
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function validateNewPath(relative: string, type: "file" | "directory"): string {
  if (typeof relative !== "string" || !relative.trim() || relative !== relative.trim()) throw new Error("Invalid path");
  const segments = relative.replaceAll("\\", "/").split("/");
  if (segments.some(part => !part || part === "." || part === ".." || part.startsWith(".") || /[\x00-\x1f]/.test(part))) throw new Error("Invalid path");
  const safe = safeRelativePath(relative);
  if (type === "file" && !safe.toLowerCase().endsWith(".md")) throw new Error("Markdown files must end in .md");
  if (type === "directory" && safe.toLowerCase().endsWith(".md")) throw new Error("Folder name cannot end in .md");
  return safe;
}

// Prevent following symlinks in any parent component, including ones created after listing.
async function checkParents(relative: string): Promise<void> {
  const segments = relative.split("/");
  let current = config.vault;
  for (const part of segments.slice(0, -1)) {
    if (process.platform === "win32" && !(await fs.readdir(current)).includes(part)) {
      throw new Error("Use the exact listed folder name");
    }
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Parent is not a normal directory");
  }
}

export async function assertWindowsDocumentPath(relative: string): Promise<void> {
  if (process.platform !== "win32") return;
  if (relative !== safeRelativePath(relative)) throw new Error("Use the listed document path");
  await checkParents(relative);
  const target = absolutePath(relative);
  if (!(await fs.readdir(path.dirname(target))).includes(path.basename(target))) {
    throw new Error("Select an existing Markdown file using its exact listed name");
  }
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Not a regular Markdown file");
}

export async function createEntry(relative: string, type: "file" | "directory", username: string): Promise<string> {
  const safe = validateNewPath(relative, type);
  if (!mayAccess(safe, username)) throw new Error("Access denied");
  const target = absolutePath(safe);
  await checkParents(safe); // Parent must already exist; no implicit private directories.
  if (type === "directory") await fs.mkdir(target);
  else {
    const handle = await fs.open(target, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o644);
    await handle.close();
  }
  return safe;
}


const mediaExtensions = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);

// Resolve media only within the vault, never through symlinks or master-only directories.
export async function resolveMedia(requested: string, username: string): Promise<{ data: Buffer; type: string } | null> {
  if (typeof requested !== "string" || requested.length > 1024 || !requested.trim()) return null;
  const normalized = safeRelativePath(requested);
  const extension = path.posix.extname(normalized).toLowerCase();
  if (!mediaExtensions.has(extension)) return null;
  const matches: string[] = [];
  async function visit(folder: string): Promise<void> {
    for (const item of await fs.readdir(folder, { withFileTypes: true })) {
      if (hiddenNames.has(item.name) || item.name.startsWith(".chronicler-collab-") || item.isSymbolicLink()) continue;
      const relative = path.relative(config.vault, path.join(folder, item.name)).split(path.sep).join("/");
      if (!mayAccess(relative, username)) continue;
      if (item.isDirectory()) await visit(path.join(folder, item.name));
      else if (item.isFile() && mediaExtensions.has(path.posix.extname(relative).toLowerCase()) &&
        (relative === normalized || (!normalized.includes("/") && path.posix.basename(relative) === normalized))) matches.push(relative);
    }
  }
  await visit(config.vault);
  // An explicit path must match exactly; ambiguous basename references are rejected.
  if (matches.length !== 1) return null;
  const types: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };
  // SVG is intentionally excluded from rendering to avoid active content.
  if (extension === ".svg") return null;
  return { data: await fs.readFile(absolutePath(matches[0])), type: types[extension] };
}
