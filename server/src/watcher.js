import chokidar from "chokidar";
import { config } from "./config.js";
import { readMarkdown, safeRelativePath } from "./vault.js";
import { activeDocs } from "./collaboration.js";
const lastSeen = new Map();
export async function startWatcher() {
    const watcher = chokidar.watch(config.vault, {
        ignoreInitial: false,
        persistent: true,
        atomic: true,
        awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
        ignored: [
            /(^|[\\/])\.chronicler-collab([\\/]|$)/,
            /(^|[\\/])\.git([\\/]|$)/,
            /(^|[\\/])node_modules([\\/]|$)/
        ]
    });
    watcher.on("add", file => void handleFile(file));
    watcher.on("change", file => void handleFile(file));
    watcher.on("unlink", file => handleUnlink(file));
    watcher.on("error", error => console.error("Vault watcher:", error));
    console.log(`Watching vault: ${config.vault}`);
}
async function handleFile(file) {
    if (!file.toLowerCase().endsWith(".md"))
        return;
    const relative = toRelative(file);
    const content = await readMarkdown(relative).catch(() => null);
    if (content === null)
        return;
    const previous = lastSeen.get(relative);
    lastSeen.set(relative, content);
    if (previous === content)
        return;
    const doc = activeDocs.get(relative);
    if (!doc)
        return;
    const ytext = doc.getText("content");
    if (ytext.toString() === content)
        return;
    console.warn(`External Markdown change imported: ${relative}`);
    // Browser-to-browser edits are CRDT based. For a direct Chronicler/file
    // edit, v1 treats the new file as authoritative. A future v2 can add a
    // three-way text merge against the previous disk snapshot.
    doc.transact(() => {
        ytext.delete(0, ytext.length);
        ytext.insert(0, content);
    }, { source: "filesystem" });
}
function handleUnlink(file) {
    if (file.toLowerCase().endsWith(".md")) {
        console.warn(`Markdown file disappeared: ${toRelative(file)}`);
    }
}
function toRelative(file) {
    const root = config.vault.endsWith("/") ? config.vault : `${config.vault}/`;
    if (!file.startsWith(root))
        throw new Error(`Path outside vault: ${file}`);
    return safeRelativePath(file.slice(root.length).split("\\").join("/"));
}
