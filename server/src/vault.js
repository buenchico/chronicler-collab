import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
export function safeRelativePath(value) {
    const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
    if (normalized === "." ||
        normalized.startsWith("../") ||
        normalized.includes("/../") ||
        normalized.startsWith("/"))
        throw new Error("Invalid path");
    return normalized;
}
export function absolutePath(relative) {
    const safe = safeRelativePath(relative);
    const absolute = path.resolve(config.vault, safe);
    const relativeToVault = path.relative(config.vault, absolute);
    if (relativeToVault.startsWith("..") || path.isAbsolute(relativeToVault)) {
        throw new Error("Path escapes vault");
    }
    return absolute;
}
export async function readMarkdown(relative) {
    const absolute = absolutePath(relative);
    if (!absolute.toLowerCase().endsWith(".md"))
        throw new Error("Only Markdown files are supported");
    return fs.readFile(absolute, "utf8");
}
export async function writeMarkdown(relative, content) {
    const absolute = absolutePath(relative);
    if (!absolute.toLowerCase().endsWith(".md"))
        throw new Error("Only Markdown files are writable");
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    const temp = `${absolute}.chronicler-collab-${process.pid}-${Date.now()}.tmp`;
    await fs.writeFile(temp, content, "utf8");
    await fs.rename(temp, absolute);
}
export function mayAccess(relative, username) {
    if (username === config.masterUser)
        return true;
    const safe = safeRelativePath(relative);
    return !config.masterOnlyDirs.some(dir => safe === dir || safe.startsWith(dir + "/"));
}
export async function listMarkdown(username) {
    const result = [];
    async function walk(dir) {
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
            if (entry.name === ".chronicler-collab" || entry.name === ".chronicler" || entry.name === ".chronicler-cache" || entry.name === ".git")
                continue;
            const absolute = path.join(dir, entry.name);
            const relative = path.relative(config.vault, absolute).split(path.sep).join("/");
            if (!mayAccess(relative, username))
                continue;
            if (entry.isSymbolicLink())
                continue;
            if (entry.isDirectory())
                await walk(absolute);
            else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
                result.push(path.relative(config.vault, absolute).split(path.sep).join("/"));
            }
        }
    }
    await walk(config.vault);
    return result.sort((a, b) => a.localeCompare(b));
}
