# Chronicler Collab — Visual/Markdown + roles (BETA)

**Advertencia:** el editor visual Toast UI utiliza sincronización incremental
sobre Y.Text, pero **no es una integración CRDT nativa del documento visual**. No
está garantizada la fusión correcta de ediciones concurrentes en el mismo
párrafo. Para máxima seguridad colaborativa, selecciona **Markdown** mientras
varias personas editan el mismo archivo. Esta versión NO cumple todavía el
objetivo de edición visual simultánea sin pérdidas garantizadas.

## Start

## Configuración

Copia `chronicler-collab.env.example` a `chronicler-collab.env` y `.env.example`
a `.env`. Cambia las contraseñas en `.env` y ejecuta `chmod 600 .env`. Ambos
archivos reales están excluidos de Git.

- `CHRONICLER_MASTER_USER=master`: cuenta con acceso a todo el vault.
- `CHRONICLER_MASTER_ONLY_DIRS=Personajes,The Network`: rutas relativas a la
  raíz del vault, separadas por comas. Las carpetas y su contenido se ocultan a
  los demás usuarios, también en `/api/tree`, y se rechazan las conexiones
  WebSocket a documentos protegidos.
- No uses enlaces simbólicos dentro del vault que apunten a contenido sensible.

```bash
npm install
npm run build
node --env-file=chronicler-collab.env --env-file=.env server/dist/index.js
```
**Importante:** no publiques este servidor directamente en Internet; utiliza
HTTPS mediante proxy inverso y prueba primero con archivos de copia. Chronicler
y el editor web no deben utilizarse simultáneamente.

# Chronicler Collab

A small self-hosted real-time collaborative Markdown editor for an existing
Chronicler vault.

## Design

- The Chronicler vault remains the persistent data store.
- `.md` files remain ordinary Markdown.
- Hocuspocus/Yjs is the live collaboration layer.
- Chronicler can keep the same vault open while people edit it in browsers.
- The browser edits Markdown source directly.

Chronicler documents its vault as a normal folder of Markdown files and says
changes made on the computer are reflected in the app. This project relies on
that behavior.

## Current MVP

Included:

- simultaneous browser editing of the same Markdown file
- shared cursors / presence
- CodeMirror 6 Markdown editor
- recursive Markdown file list
- simple username/password authentication
- direct persistence to the existing vault
- filesystem watching for edits made outside the web editor
- one HTTP + WebSocket port
- no database
- no Docker requirement

Not yet included:

- browser page creation/deletion
- image upload
- per-user permissions
- revision history
- true three-way merge when Chronicler edits a page at the exact same time as a
  browser edit
- Markdown preview

## Synchronization caveat

Browser-to-browser editing is CRDT-based.

If someone edits the same file directly in Chronicler while people are editing
it in the browser, the MVP treats the newly observed filesystem content as
authoritative and replaces the shared text.

That is the one part I would improve next: a three-way merge based on the last
disk snapshot, external disk content, and current Yjs text.

## Windows 11

Native Windows setup is supported by `setup-windows.cmd` and
`start-windows.cmd`. See [Windows installation and testing](README-WINDOWS.md).
The Linux installation and systemd service remain available.

## Requirements

Node.js 22.12 or newer (Node.js 24 LTS recommended).

Mageia 10 currently ships Node.js 22 packages, and Hocuspocus 4 requires
Node.js 22+.

## Install

```bash
npm install
npm run build
```
Set environment variables:

```bash
export CHRONICLER_VAULT="/srv/chronicler/MyWorld"
export CHRONICLER_USERS="master:change-this-password,bob:another-password"
export HOST="0.0.0.0"
export PORT="8080"
```
Then:

```bash
npm start
```
Open:

```text
http://your-server:8080/
```
## HTTPS

For public Internet use, put the service behind nginx, Apache, Caddy, or
another TLS reverse proxy.

The browser uses `ws://` on HTTP and `wss://` on HTTPS.

Do not expose an unencrypted password-authenticated service to the public
Internet.

## systemd

An example unit is included in `systemd/chronicler-collab.service`.

Edit the paths and environment file for your machine.

## Backups

The Markdown vault is the persistent store, so ordinary filesystem backups work.

Git is also a useful optional version-history/backup layer.

## Architecture

```text
 Browser A ─┐
 Browser B ─┼── WebSocket ── Hocuspocus/Yjs
 Browser C ─┘                     │
                                  ▼
                           Y.Text "content"
                                  │
                               debounce
                                  │
                                  ▼
                             Alice.md
                                  │
                         filesystem watcher
                                  │
                                  ▼
                             Chronicler
```
The server is independent of Chronicler source code.

## Security

For a public deployment use HTTPS/WSS, strong passwords, a reverse proxy,
firewall rules, backups, and a dedicated non-root OS account.

## License

This project is separate from Chronicler and contains no Chronicler source code.

## Visual editor (v2)

The browser now opens documents in **Visual** mode by default, using Toast UI
Editor (WYSIWYG). The **Markdown** button switches to the existing CodeMirror
editor, which remains bound directly to Yjs. Switching modes does not change
which `.md` file is edited. Long Markdown lines wrap inside the window.

**Collaboration caveat:** The visual editor synchronizes its serialized Markdown
through the shared Y.Text and updates other browsers, but it is not a native
ProseMirror/Yjs collaborative binding. Simultaneous edits to the same paragraph
in Visual mode can overwrite or reposition each other, and switching from
Visual to Markdown can normalize some Markdown syntax. Make backups and test on
a copy of the vault before using it for important work. Markdown mode provides
finer character-level collaborative merging.

To load configuration and secrets separately on Node 22:

```sh
node --env-file=chronicler-collab.env --env-file=.env server/dist/index.js
```
Keep `.env` out of Git and restrict it with `chmod 600 .env`.

## Explorador de carpetas y creación de páginas

El panel lateral presenta las carpetas y páginas `.md` como árbol plegable.
Pulsa una carpeta para expandirla y seleccionarla; `＋ Nueva página` crea un `.md`
en esa carpeta y `＋ Carpeta` crea una subcarpeta. Usa `⌂ Raíz del wiki` para
crear elementos en la raíz. El filtro busca por ruta y despliega temporalmente
las coincidencias. Las carpetas vacías también se muestran.

`POST /api/create` requiere token y valida permisos en el servidor. Los
jugadores no pueden ver ni crear elementos en las carpetas restringidas por `
CHRONICLER_MASTER_ONLY_DIRS`. El servidor rechaza nombres no válidos y rutas ya
existentes.

Esta versión mantiene el editor visual Toast UI del prototipo anterior: **no
garantiza la fusión correcta de ediciones visuales simultáneas**. Para trabajo
concurrente sensible, usa el modo Markdown hasta sustituir el editor visual por
una integración Yjs nativa.

La ejecución requiere `chronicler-collab.env` y `.env` en la raíz del proyecto.
El comando `npm start` carga ambos mediante Node 22. No sobrescribas tus
archivos de configuración al actualizar.

## Vistas de edición (nueva versión)

- **Texto:** CodeMirror + Yjs, edición simultánea de Markdown original.
- **Visual:** representación de solo lectura de Markdown y YAML frontmatter como
  infobox.
- **Dividida (predeterminada):** editor a la izquierda y previsualización
  actualizada al escribir a la derecha.

Las tres vistas comparten un único documento Yjs; cambiar de vista no convierte
ni reescribe el Markdown. La infobox interpreta campos YAML arbitrarios,
incluyendo listas, pero el formato visual puede diferir del CSS original de
Chronicler. La vista visual no permite editar. El frontmatter se edita en texto
plano.

### Actualizar desde una versión anterior

Haz una copia del proyecto y de tu vault antes de actualizar. No sustituyas tus
archivos `.env` ni `chronicler-collab.env`. Ejecuta `npm install`, `npm run build`
y `npm start` desde la nueva carpeta. La carpeta `.env` debe existir y contener `
CHRONICLER_USERS`.

**Nota:** esta compilación no ha sido probada extremo a extremo en Mageia. Prueba
primero con una copia del vault.

## Wikilinks and embedded images

The read-only Visual and Split previews render `\[[Page]]`
and `\[[Page|Alias]]` as internal links, and `
\![[image.png]]` / `
\![[images/image.png]]` as images. The
plain-text editor remains unchanged. Page links resolve only if there is
exactly one accessible matching Markdown page. Ambiguous or restricted pages
are not linked. Images are fetched through an authenticated endpoint; hidden
folders are not searched for ordinary users. Ambiguous image basenames are not
rendered: use an explicit relative path. Supported images: PNG, JPEG, GIF, WebP
(SVG intentionally excluded).

**Security:** Do not expose this MVP directly to the public Internet. Use HTTPS
and test access permissions with a separate player account before relying on it
for private game notes.

