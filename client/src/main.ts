import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { yCollab } from "y-codemirror.next";
import { EditorView, basicSetup } from "codemirror";
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import MarkdownIt from "markdown-it";
import yaml from "js-yaml";
import "./style.css";

type VaultEntry = { path: string; type: "file" | "directory" };
type TreeResponse = { entries: VaultEntry[] };
type LoginResponse = { token: string };
type Mode = "text" | "visual" | "split";
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
// Recognize Chronicler/Obsidian-style wiki links without changing the shared Markdown.
md.inline.ruler.before("link", "chronicler_wikilink", (state, silent) => {
  const start = state.pos;
  const image = state.src.startsWith("![[", start);
  if (!image && !state.src.startsWith("[[", start)) return false;
  const begin = start + (image ? 3 : 2);
  const end = state.src.indexOf("]]", begin);
  if (end < 0 || end - begin > 1024) return false;
  const content = state.src.slice(begin, end);
  if (!content.trim() || content.includes("\n")) return false;
  if (!silent) {
    const token = state.push(image ? "chronicler_image" : "chronicler_link", "", 0);
    token.content = content;
  }
  state.pos = end + 2;
  return true;
});

function wikiTarget(raw: string): { target: string; label: string } {
  const separator = raw.indexOf("|");
  return { target: (separator < 0 ? raw : raw.slice(0, separator)).trim(), label: (separator < 0 ? raw : raw.slice(separator + 1)).trim() };
}
function resolveWikiPage(target: string): string | null {
  const name = target.replaceAll("\\", "/").replace(/\.md$/i, "");
  const matches = treeEntries.filter(e => e.type === "file" && (e.path.replace(/\.md$/i, "") === name || (!name.includes("/") && e.path.split("/").pop()?.replace(/\.md$/i, "") === name)));
  return matches.length === 1 ? matches[0].path : null;
}
md.renderer.rules.chronicler_link = (tokens, idx) => {
  const { target, label } = wikiTarget(tokens[idx].content);
  const path = resolveWikiPage(target);
  return path ? `<a href="#" class="wiki-link" data-wiki-page="${escapeHtml(path)}">${escapeHtml(label)}</a>` : `<span class="wiki-missing" title="Página no encontrada o sin permiso">${escapeHtml(label)}</span>`;
};
md.renderer.rules.chronicler_image = (tokens, idx) => {
  const { target, label } = wikiTarget(tokens[idx].content);
  if (!/\.(png|jpe?g|gif|webp)$/i.test(target)) return `<span class="wiki-missing">${escapeHtml(label)}</span>`;
  return `<span class="wiki-image-container"><img class="wiki-image" data-wiki-image="${escapeHtml(target)}" alt="${escapeHtml(label)}" loading="lazy"/><span class="wiki-image-error" hidden>Imagen no disponible</span></span>`;
};

const app = document.querySelector<HTMLDivElement>("#app")!;
let token = localStorage.getItem("chronicler-token");
let username = localStorage.getItem("chronicler-user") ?? "";
let provider: HocuspocusProvider | null = null;
let ydoc: Y.Doc | null = null;
let editor: EditorView | null = null;
let observedText: Y.Text | null = null;
let textObserver: ((event: Y.YTextEvent) => void) | null = null;
let mode: Mode = (localStorage.getItem("chronicler-view") as Mode) || "split";
if (!["text", "visual", "split"].includes(mode)) mode = "split";
let documentGeneration = 0;
let suppressVisualChange = false;
let treeEntries: VaultEntry[] = [];
let selectedFile = "";
let imageLoadGeneration = 0;
let imageUrls: string[] = [];
let selectedFolder = "";
const expandedFolders = new Set<string>();

function renderLogin(message = "") {
  app.innerHTML = `
    <main class="login">
      <form id="login-form" class="card">
        <h1>Chronicler Collab</h1>
        <p>Edición colaborativa de Markdown.</p>
        <label>Usuario <input id="username" autocomplete="username" value="${escapeHtml(username)}" required></label>
        <label>Contraseña <input id="password" type="password" autocomplete="current-password" required></label>
        <button>Entrar</button>
        <div class="error">${escapeHtml(message)}</div>
      </form>
    </main>`;
  document.querySelector<HTMLFormElement>("#login-form")!.onsubmit = async e => {
    e.preventDefault();
    const user = document.querySelector<HTMLInputElement>("#username")!.value;
    const password = document.querySelector<HTMLInputElement>("#password")!.value;
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: user, password })
    });
    if (!response.ok) {
      renderLogin("Usuario o contraseña incorrectos.");
      return;
    }
    const data = await response.json() as LoginResponse;
    token = data.token;
    username = user;
    localStorage.setItem("chronicler-token", token);
    localStorage.setItem("chronicler-user", username);
    renderApp();
  };
}

async function renderApp() {
  app.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="sidebar-head">
          <strong>Chronicler</strong>
          <button id="logout" class="small">Salir</button>
        </div>
        <button id="root-folder" type="button" class="root-folder">⌂ Raíz del wiki</button>
        <div class="create-actions">
          <button id="new-page" type="button">＋ Nueva página</button>
          <button id="new-folder" type="button">＋ Carpeta</button>
        </div>
        <input id="filter" class="filter" placeholder="Buscar páginas…" />
        <div id="files" class="files" role="tree">Cargando…</div>
      </aside>
      <main class="main">
        <header class="toolbar">
          <span id="current">Selecciona una página</span>
          <div class="mode-switch" aria-label="Vista">
            <button id="mode-text" class="mode-button" type="button">Texto</button>
            <button id="mode-visual" class="mode-button" type="button">Visual</button>
            <button id="mode-split" class="mode-button" type="button">Dividida</button>
          </div>
          <span id="status">Sin conexión</span>
          <span id="users"></span>
        </header>
        <div id="editor" class="editor workspace">
          <section id="source-pane" class="source-pane"><div class="pane-title">Texto plano · editable</div><div id="source-editor" class="source-editor"></div></section>
          <section id="preview-pane" class="preview-pane"><div class="pane-title">Vista renderizada · solo lectura</div><div id="preview-content" class="preview-content"></div></section>
        </div>
      </main>
    </div>`;

  document.querySelector<HTMLButtonElement>("#logout")!.onclick = () => {
    localStorage.removeItem("chronicler-token");
    localStorage.removeItem("chronicler-user");
    location.reload();
  };
  document.querySelector<HTMLButtonElement>("#mode-text")!.onclick = () => setMode("text");
  document.querySelector<HTMLButtonElement>("#mode-visual")!.onclick = () => setMode("visual");
  document.querySelector<HTMLButtonElement>("#mode-split")!.onclick = () => setMode("split");
  applyMode();

  document.querySelector<HTMLButtonElement>("#root-folder")!.onclick = () => { selectedFolder = ""; renderFiles(); };
  document.querySelector<HTMLButtonElement>("#new-page")!.onclick = () => promptCreate("file");
  document.querySelector<HTMLButtonElement>("#new-folder")!.onclick = () => promptCreate("directory");
  document.querySelector<HTMLInputElement>("#filter")!.oninput = renderFiles;
  await refreshTree();
}

async function refreshTree(): Promise<void> {
  const response = await fetch("/api/tree", { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 401) {
    localStorage.removeItem("chronicler-token");
    token = null;
    renderLogin("La sesión ha caducado.");
    throw new Error("Unauthenticated");
  }
  if (!response.ok) throw new Error(`No se pudo cargar el árbol: ${response.status}`);
  treeEntries = (await response.json() as TreeResponse).entries;
  renderFiles();
}


function documentUrl(name: string): string {
  const withoutExtension = name.replace(/\.md$/i, "");
  return "/" + withoutExtension
    .split("/")
    .map(segment => encodeURIComponent(segment))
    .join("/");
}

function documentFromLocation(): string | null {
  let pathname: string;

  try {
    pathname = location.pathname
      .split("/")
      .filter(Boolean)
      .map(segment => decodeURIComponent(segment))
      .join("/");
  } catch {
    return null;
  }

  if (!pathname || pathname.startsWith("api/")) return null;

  // Support both /partidas/dracula and /partidas/dracula.md
  const requested = pathname.toLowerCase().endsWith(".md")
    ? pathname
    : `${pathname}.md`;

  // Only open files present in the authenticated user's tree.
  const exists = treeEntries.some(
    entry => entry.type === "file" && entry.path === requested
  );

  return exists ? requested : null;
}


function openLocationDocument(): void {
  const name = documentFromLocation();

  if (!name) {
    documentGeneration++;
    destroyEditors();

    provider?.destroy();
    provider = null;

    ydoc?.destroy();
    ydoc = null;

    selectedFile = "";
    renderFiles();

    document.querySelector("#current")!.textContent =
      location.pathname === "/"
        ? "Selecciona una página"
        : "Página no encontrada o sin permiso";

    document.querySelector("#status")!.textContent = "Sin conexión";
    document.querySelector("#users")!.textContent = "";
    return;
  }

  selectedFile = name;
  selectedFolder = name.includes("/")
    ? name.slice(0, name.lastIndexOf("/"))
    : "";

  const parts = selectedFolder.split("/");
  for (let i = 1; i <= parts.length; i++) {
    expandedFolders.add(parts.slice(0, i).join("/"));
  }

  renderFiles();
  openDocument(name, false);
}



type TreeNode = { name: string; path: string; type: "file" | "directory"; children: TreeNode[] };
function renderFiles() {
  const container = document.querySelector<HTMLDivElement>("#files");
  if (!container) return;
  const filter = document.querySelector<HTMLInputElement>("#filter")!.value.trim().toLocaleLowerCase();
  const root: TreeNode = { name: "", path: "", type: "directory", children: [] };
  const folders = new Map<string, TreeNode>([["", root]]);
  for (const entry of treeEntries) {
    const parts = entry.path.split("/");
    let parent = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const path = parts.slice(0, i + 1).join("/");
      const isLast = i === parts.length - 1;
      const type = isLast ? entry.type : "directory";
      let node = parent.children.find(child => child.name === part && child.type === type);
      if (!node) {
        node = { name: part, path, type, children: [] };
        parent.children.push(node);
      }
      if (type === "directory") folders.set(path, node);
      parent = node;
    }
  }
  const sort = (node: TreeNode) => {
    node.children.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, "es") : a.type === "directory" ? -1 : 1);
    node.children.forEach(sort);
  };
  sort(root);
  const matches = (node: TreeNode): boolean => !filter || node.path.toLocaleLowerCase().includes(filter) || node.children.some(matches);
  const render = (node: TreeNode, depth: number): string => {
    if (!matches(node)) return "";
    const isFolder = node.type === "directory";
    const expanded = filter ? true : expandedFolders.has(node.path);
    const selected = (isFolder ? selectedFolder : selectedFile) === node.path;
    return `<div class="tree-item">
      <button type="button" class="tree-row ${selected ? "selected" : ""}" style="--depth:${depth}" data-path="${escapeHtml(node.path)}" data-type="${node.type}" aria-expanded="${isFolder ? expanded : ""}" title="${escapeHtml(node.path)}">
        <span class="tree-chevron">${isFolder ? (expanded ? "▾" : "▸") : ""}</span>
        <span class="tree-icon">${isFolder ? (expanded ? "📂" : "📁") : "📄"}</span>
        <span class="tree-name">${escapeHtml(node.name)}</span>
      </button>
      ${isFolder && expanded ? `<div role="group">${node.children.map(child => render(child, depth + 1)).join("")}</div>` : ""}
    </div>`;
  };
  container.innerHTML = root.children.map(child => render(child, 0)).join("") || `<p class="empty-tree">No hay páginas.</p>`;
  container.querySelectorAll<HTMLButtonElement>(".tree-row").forEach(button => {
    button.onclick = () => {
      const path = button.dataset.path!;
      if (button.dataset.type === "directory") {
        selectedFolder = path;
        if (expandedFolders.has(path)) expandedFolders.delete(path);
        else expandedFolders.add(path);
        renderFiles();
      } else {
        selectedFile = path;
        selectedFolder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
        renderFiles();
        openDocument(path);
      }
    };
  });
}

async function promptCreate(type: "file" | "directory") {
  const parent = selectedFolder;
  const name = window.prompt(type === "file" ? `Nombre de la página en ${parent || "/"}:` : `Nombre de la carpeta en ${parent || "/"}:`);
  if (name === null) return;
  let trimmed = name.trim();
  if (type === "file" && trimmed && !trimmed.toLowerCase().endsWith(".md")) trimmed += ".md";
  if (!trimmed || trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\") || trimmed.startsWith(".")) {
    alert("Nombre no válido. Introduce un nombre sin barras ni puntos iniciales.");
    return;
  }
  const path = parent ? `${parent}/${trimmed}` : trimmed;
  const response = await fetch("/api/create", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path, type })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: `HTTP ${response.status}` })) as { error: string };
    alert(`No se pudo crear: ${error.error}`);
    return;
  }
  if (type === "directory") {
    expandedFolders.add(path);
    selectedFolder = path;
  } else {
    selectedFile = path;
    if (parent) expandedFolders.add(parent);
  }
  await refreshTree();

  // Support direct links and browser Back / Forward.
  window.onpopstate = () => openLocationDocument();

  // Open the requested document after authentication and tree loading.
  openLocationDocument();
  if (type === "file") openDocument(path);
}

function destroyEditors() {
  imageLoadGeneration++;
  imageUrls.forEach(url => URL.revokeObjectURL(url));
  imageUrls = [];
  editor?.destroy();
  editor = null;
  if (observedText && textObserver) observedText.unobserve(textObserver);
  observedText = null;
  textObserver = null;
  document.querySelector("#source-editor")?.replaceChildren();
  const preview = document.querySelector("#preview-content");
  if (preview) preview.replaceChildren();
}

function applyMode() {
  for (const view of ["text", "visual", "split"] as const) {
    document.querySelector(`#mode-${view}`)?.classList.toggle("active", mode === view);
  }
  document.querySelector("#editor")?.setAttribute("data-view", mode);
}

function setMode(next: Mode) {
  mode = next;
  localStorage.setItem("chronicler-view", mode);
  applyMode();
  // Keep CodeMirror mounted even in visual-only mode, preserving Yjs bindings.
  if (mode !== "text" && observedText) updatePreview(observedText.toString());
}

function updatePreview(source: string) {
  const preview = document.querySelector<HTMLDivElement>("#preview-content");
  if (!preview) return;
  let body = source;
  let info = "";
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (match) {
    try {
      const data = yaml.load(match[1]);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const entries = Object.entries(data as Record<string, unknown>);
        const subtitle = entries.find(([key]) => key.toLowerCase() === "subtitle");
        const format = (value: unknown): string => {
          if (Array.isArray(value)) return value.map(item => escapeHtml(String(item))).join(", ");
          if (value && typeof value === "object") return escapeHtml(JSON.stringify(value));
          return escapeHtml(value == null ? "" : String(value));
        };
        info = `<aside class="infobox"><h2>Infobox</h2>${subtitle ? `<p class="infobox-subtitle">${format(subtitle[1])}</p>` : ""}<dl>${entries.filter(([key]) => key.toLowerCase() !== "subtitle").map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${format(value)}</dd>`).join("")}</dl></aside>`;
        body = source.slice(match[0].length);
      }
    } catch {
      info = `<p class="yaml-warning">Frontmatter YAML no válido: se muestra como texto.</p>`;
    }
  }
  imageLoadGeneration++;
  const generation = imageLoadGeneration;
  imageUrls.forEach(url => URL.revokeObjectURL(url));
  imageUrls = [];
  preview.innerHTML = info + `<article class="markdown-body">${md.render(body)}</article>`;
  preview.querySelectorAll<HTMLAnchorElement>("a[data-wiki-page]").forEach(link => {
    link.onclick = event => {
      event.preventDefault();
      const page = link.dataset.wikiPage!;
      selectedFile = page;
      selectedFolder = page.includes("/") ? page.slice(0, page.lastIndexOf("/")) : "";
      if (selectedFolder) expandedFolders.add(selectedFolder);
      renderFiles();
      openDocument(page);
    };
  });
  preview.querySelectorAll<HTMLImageElement>("img[data-wiki-image]").forEach(async img => {
    try {
      const response = await fetch(`/api/media?path=${encodeURIComponent(img.dataset.wikiImage!)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error("Image not found");
      const blob = await response.blob();
      if (generation !== imageLoadGeneration || !img.isConnected) return;
      const url = URL.createObjectURL(blob);
      imageUrls.push(url);
      img.src = url;
    } catch {
      if (generation === imageLoadGeneration && img.isConnected) {
        img.hidden = true;
        const error = img.parentElement?.querySelector<HTMLElement>(".wiki-image-error");
        if (error) error.hidden = false;
      }
    }
  });
  // Only open http(s) links; markdown-it disables raw HTML, but reject other URL schemes too.
  preview.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(a => {
    if (!/^https?:$/i.test(new URL(a.href, location.href).protocol)) a.removeAttribute("href");
    else { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  });
}

function mountEditor() {
  if (!ydoc || !provider) return;
  destroyEditors();
  const container = document.querySelector<HTMLDivElement>("#source-editor")!;
  const ytext = ydoc.getText("content");
  editor = new EditorView({
    state: EditorState.create({
      doc: ytext.toString(),
      extensions: [basicSetup, markdown(), EditorView.lineWrapping, yCollab(ytext, provider.awareness)]
    }),
    parent: container
  });
  observedText = ytext;
  textObserver = () => updatePreview(ytext.toString());
  ytext.observe(textObserver);
  updatePreview(ytext.toString());
  applyMode();
}

function openDocument(name: string, updateUrl = true) {
  if (updateUrl) {
    const nextUrl = documentUrl(name);

    if (location.pathname !== nextUrl) {
      history.pushState({ document: name }, "", nextUrl);
    }
  }  
  documentGeneration++;
  const generation = documentGeneration;
  destroyEditors();
  provider?.destroy();
  ydoc?.destroy();

  ydoc = new Y.Doc();
  const websocketUrl = location.protocol === "https:" ? `wss://${location.host}` : `ws://${location.host}`;
  provider = new HocuspocusProvider({
    url: websocketUrl,
    name,
    document: ydoc,
    token: token!
  });

  provider.awareness.setLocalStateField("user", {
    name: username || "Usuario",
    color: "#3b82f6",
    colorLight: "#3b82f633"
  });

  provider.on("status", ({ status }) => {
    if (generation !== documentGeneration) return;
    document.querySelector("#status")!.textContent =
      status === "connected" ? "Conectado" :
      status === "connecting" ? "Conectando…" : "Desconectado";
  });

  provider.on("awarenessChange", ({ states }) => {
    if (generation !== documentGeneration) return;
    const names = Array.from(states.values())
      .map((state: any) => state?.user?.name)
      .filter(Boolean);
    document.querySelector("#users")!.textContent = names.length ? names.join(" · ") : "";
  });

  document.querySelector("#current")!.textContent = name;
  document.querySelector("#source-editor")!.textContent = "Cargando documento…";
  provider.on("synced", ({ state }) => {
    if (generation !== documentGeneration || !state) return;
    // Do not remount on reconnect: that would discard the user's cursor.
    if (!editor) mountEditor();
  });
  if (provider.isSynced) mountEditor();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

if (token) renderApp().catch(() => renderLogin());
else renderLogin();
