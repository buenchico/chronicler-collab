import * as Y from "yjs";
import { Server } from "@hocuspocus/server";
import { config } from "./config.js";
import { readMarkdown, safeRelativePath, writeMarkdown, mayAccess, listTree, createEntry, resolveMedia, assertWindowsDocumentPath } from "./vault.js";
import { authenticate, login } from "./security.js";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const activeDocs = new Map<string, Y.Doc>();

function documentPath(documentName: string): string {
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
    if (!session) throw new Error("Not authenticated");
    const relative = documentPath(documentName);
    if (!mayAccess(relative, session.user)) throw new Error("Access denied");
    if (process.platform === "win32") {
      if (documentName !== relative) throw new Error("Use the listed document path");
      await assertWindowsDocumentPath(relative);
    }
    return { user: { name: session.user } };
  },

  async onLoadDocument({ documentName }) {
    const relative = documentPath(documentName);
    const content = await readMarkdown(relative).catch(async (error: any) => {
      if (error?.code === "ENOENT") return "";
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
    const url = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "localhost"}`
    );
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === "/api/login" && request.method === "POST") {
      let parsed: { username?: string; password?: string };
      try {
        parsed = JSON.parse(await readBody(request));
      } catch {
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
      response.end(JSON.stringify({ entries: await listTree(session.user) }));
      return Promise.reject();
    }

    if (pathname === "/api/media" && request.method === "GET") {
      const session = authenticate(request.headers.authorization?.replace(/^Bearer\s+/i, ""));
      if (!session) {
        response.writeHead(401); response.end("Not authenticated"); return Promise.reject();
      }
      try {
        const requested = url.searchParams.get("path") ?? "";
        const media = await resolveMedia(requested, session.user);
        if (!media) { response.writeHead(404); response.end("Not found"); return Promise.reject(); }
        response.writeHead(200, {
          "Content-Type": media.type,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        });
        response.end(media.data);
      } catch {
        response.writeHead(404); response.end("Not found");
      }
      return Promise.reject();
    }

    if (pathname === "/api/create" && request.method === "POST") {
      const session = authenticate(request.headers.authorization?.replace(/^Bearer\s+/i, ""));
      if (!session) {
        response.writeHead(401, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "Not authenticated" }));
        return Promise.reject();
      }
      try {
        const body = await readBody(request);
        if (body.length > 4096) throw new Error("Request too large");
        const data = JSON.parse(body) as { path?: string; type?: string };
        if ((data.type !== "file" && data.type !== "directory") || typeof data.path !== "string") throw new Error("Invalid entry");
        const created = await createEntry(data.path, data.type, session.user);
        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ path: created, type: data.type }));
      } catch (error: any) {
        const status = error?.code === "EEXIST" ? 409 : error?.code === "ENOENT" ? 404 : error?.message === "Access denied" ? 403 : 400;
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: status === 403 ? "Access denied" : status === 409 ? "Already exists" : status === 404 ? "Parent folder not found" : "Invalid name or path" }));
      }
      return Promise.reject();
    }


    if (
      pathname === "/" ||
      pathname === "/index.html" ||
      (pathname.startsWith("/assets/") && !pathname.includes(".."))
    ) {
      await serveStatic(pathname, response);
      return Promise.reject();
    }

    // SPA fallback: serve the frontend for nested application routes.
    if (request.method === "GET" && !pathname.startsWith("/api/")) {
      await serveStatic("/", response);
      return Promise.reject();
    }

    return Promise.resolve();
  }
});

async function serveStatic(
  pathname: string,
  response: import("node:http").ServerResponse
) {
  const publicRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../public"
  );
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const target = path.resolve(publicRoot, relative);
  const relativeToRoot = path.relative(publicRoot, target);

  if (relativeToRoot === ".." || relativeToRoot.startsWith(".." + path.sep) || path.isAbsolute(relativeToRoot)) {
    response.writeHead(400);
    response.end("Bad path");
    return;
  }

  try {
    const data = await fs.readFile(target);
    const type =
      target.endsWith(".html") ? "text/html; charset=utf-8" :
      target.endsWith(".js") ? "text/javascript; charset=utf-8" :
      target.endsWith(".css") ? "text/css; charset=utf-8" :
      target.endsWith(".svg") ? "image/svg+xml" :
      "application/octet-stream";

    response.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-cache"
    });
    response.end(data);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain" });
    response.end("Not found");
  }
}

async function readBody(request: import("node:http").IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
