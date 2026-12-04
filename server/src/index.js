import { config } from "./config.js";
import { collaborationServer } from "./collaboration.js";
import { startWatcher } from "./watcher.js";
import { listMarkdown } from "./vault.js";
import fs from "node:fs/promises";
async function main() {
    await fs.mkdir(config.vault, { recursive: true });
    console.log(`Chronicler vault: ${config.vault}`);
    console.log(`Markdown files: ${(await listMarkdown(process.env.CHRONICLER_MASTER_USER || "master")).length}`);
    await startWatcher();
    await collaborationServer.listen();
    console.log(`Chronicler Collab listening on http://${config.host}:${config.port}`);
}
main().catch(error => {
    console.error(error);
    process.exit(1);
});
