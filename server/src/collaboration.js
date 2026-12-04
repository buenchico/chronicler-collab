import * as Y from "yjs";
import { Server } from "@hocuspocus/server";
import { config } from "./config.js";
import { readMarkdown, safeRelativePath, writeMarkdown, mayAccess } from "./vault.js";
import { authenticate, login } from "./security.js";
import fs from "node:fs/promises";
import path from "node:path";
export const activeDocs = new Map();
function documentPath(documentName) {
    const relative = safeRelativePath(documentName);
    if (!relative.toLowerCase().endsWith(".md")) {
        throw new Error("Only Markdown documents are supported");
    }
    return relative;
}
export const collaborationServer = new Server({
    name: "chronicler-collab",
    port: config.port,
    address: config.host,
    quiet: true,
    debounce: 750,
    maxDebounce: 3000,
    websocketOptions: { maxPayload: 4 * 1024 * 1024 },
    async onAuthenticate({ token, documentName }) {
        const session = authenticate(token);
        if (!session)
            throw new Error("Not authenticated");
        const relative = documentPath(documentName);
        if (!mayAccess(relative, session.user))
            throw new Error("Access denied");
        return { user: { name: session.user } };
    },
    async onLoadDocument({ documentName }) {
        const relative = documentPath(documentName);
        const content = await readMarkdown(relative).catch(async (error) => {
            if (error?.code === "ENOENT")
                return "";
            throw error;
        });
        const doc = new Y.Doc();
        doc.getText("content").insert(0, content);
        activeDocs.set(relative, doc);
        return doc;
    },
    async onStoreDocument({ documentName, document }) {
        const relative = documentPath(documentName);
        await writeMarkdown(relative, document.getText("content").toString());
    },
    async afterUnloadDocument({ documentName }) {
        activeDocs.delete(documentPath(documentName));
    },
    async onRequest({ request, response }) {
        const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
        const pathname = decodeURIComponent(url.pathname);
        if (pathname === "/api/login" && request.method === "POST") {
            let parsed;
            try {
                parsed = JSON.parse(await readBody(request));
            }
            catch {
                response.writeHead(400, { "Content-Type": "application/json" });
                response.end(JSON.stringify({ error: "Invalid JSON" }));
                return Promise.reject();
            }
            const token = login(parsed.username ?? "", parsed.password ?? "");
            if (!token) {
                response.writeHead(401, { "Content-Type": "application/json" });
                response.end(JSON.stringify({ error: "Invalid credentials" }));
                return Promise.reject();
            }
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ token }));
            return Promise.reject();
        }
        if (pathname === "/api/tree" && request.method === "GET") {
            const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
            const session = authenticate(token);
            if (!session) {
                response.writeHead(401, { "Content-Type": "application/json" });
                response.end(JSON.stringify({ error: "Not authenticated" }));
                return Promise.reject();
            }
            const { listMarkdown } = await import("./vault.js");
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ files: await listMarkdown(session.user) }));
            return Promise.reject();
        }
        if (pathname === "/" ||
            pathname === "/index.html" ||
            (pathname.startsWith("/assets/") && !pathname.includes(".."))) {
            await serveStatic(pathname, response);
            return Promise.reject();
        }
        return Promise.resolve();
    }
});
async function serveStatic(pathname, response) {
    const publicRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../public");
    const relative = pathname === "/" ? "index.html" : pathname.slice(1);
    const target = path.resolve(publicRoot, relative);
    const relativeToRoot = path.relative(publicRoot, target);
    if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
        response.writeHead(400);
        response.end("Bad path");
        return;
    }
    try {
        const data = await fs.readFile(target);
        const type = target.endsWith(".html") ? "text/html; charset=utf-8" :
            target.endsWith(".js") ? "text/javascript; charset=utf-8" :
                target.endsWith(".css") ? "text/css; charset=utf-8" :
                    target.endsWith(".svg") ? "image/svg+xml" :
                        "application/octet-stream";
        response.writeHead(200, {
            "Content-Type": type,
            "Cache-Control": "no-cache"
        });
        response.end(data);
    }
    catch {
        response.writeHead(404, { "Content-Type": "text/plain" });
        response.end("Not found");
    }
}
async function readBody(request) {
    const chunks = [];
    for await (const chunk of request)
        chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8");
}
