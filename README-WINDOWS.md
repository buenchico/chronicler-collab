# Chronicler Collab — Windows 11

Native Windows support for the same TypeScript codebase used on Linux. No WSL,
Docker, patch utility or additional npm dependencies are required.

## First-time setup

1. Install Node.js 24 LTS from https://nodejs.org/ (Node.js 22.12 or newer
   is also supported). Open a new terminal after installation if necessary.
2. Open the repository folder in File Explorer. Double-click
   `setup-windows.cmd`. It runs `npm ci` and `npm run build`, then creates
   missing configuration files from examples. It does not modify source code
   or overwrite existing configuration files. Internet access is needed for
   npm dependencies.
3. Open `chronicler-collab.env` in Notepad. Set the vault to an existing **copy**
   of your Chronicler vault for testing. Example:

   ```dotenv
   CHRONICLER_VAULT="C:/Users/Alex/Documents/Dracula Dossier"
   CHRONICLER_MASTER_USER="master"
   CHRONICLER_MASTER_ONLY_DIRS="Personajes,The Network"
   HOST="127.0.0.1"
   PORT="8080"
   SESSION_HOURS="720"
   ```

   Forward slashes and quotes are recommended for Windows paths with spaces.
   Use actual vault folder names for restricted directories, including exact
   nested paths where applicable. Do not use Windows short-name aliases in the
   configuration. Avoid symbolic links/junctions in the vault.
4. Edit `.env` and replace the sample passwords with unique, strong passwords.
   Example format (do not use these example passwords):

   ```dotenv
   CHRONICLER_USERS="master:REPLACE_ME,player:REPLACE_ME"
   ```

   The existing parser uses comma-separated username:password pairs, so do not
   use commas or newlines in passwords. Both real configuration files are
   ignored by Git; keep them private with Windows file permissions.
5. Double-click `start-windows.cmd`. Open http://localhost:8080/ in your browser
   (use the configured port if different). Keep the command window open and
   press Ctrl+C to stop the server.

Alternatively, from Command Prompt or PowerShell in the repository root:

```bat
npm.cmd ci
npm.cmd run build
npm.cmd start
```

The last command assumes both configuration files have already been created
and edited. Use `npm.cmd` rather than `npm` if PowerShell script execution
policy prevents `npm.ps1` from running.

## Local network access

For trusted LAN players, change `HOST` to `0.0.0.0`, restart and connect to
`http://YOUR-PC-LAN-IP:8080/`. If necessary allow inbound TCP on the configured
port in Windows Firewall for the Private network profile only. Plain HTTP
transmits credentials without encryption. Do not expose the port directly to
Internet users. Use a suitable HTTPS reverse proxy for public access.

## Testing before merging

Run the following from the repository root (after installing dependencies):

```bat
npm.cmd run typecheck
npm.cmd run build
node --test tests/vault.test.mjs tests/http.test.mjs
```

The tests use temporary vaults, not your actual notes. The GitHub Actions
workflow runs the same checks on Windows and Linux using Node 22 and 24.
Push to a separate branch if you want to run CI before merging into master.

Manual Windows checks on a backup vault:

- Install into a directory containing spaces. Start the server and confirm
  that the login page and frontend assets load.
- Log in as master and as a player. Confirm that restricted folders and
  their content are inaccessible to the player, including differently cased
  paths. Create folders and Markdown pages with spaces and accented letters.
- Open the same page in two independent browser sessions. Edit in Text mode
  and confirm that both sessions update. Restart the server and verify that
  the edits remain saved on disk.
- Check the read-only Visual/Split previews, wikilinks and embedded images.
- On a test page, check that external changes appear in an open browser and
  that the watcher does not report path errors. Do not make concurrent external
  and browser edits: the existing watcher design treats disk changes as
  authoritative and does not merge them safely.
- Repeat the build and smoke tests on Linux before merging.

## Source changes and limits

`server/src/collaboration.ts` converts module URLs using `fileURLToPath`, so
static assets work with drive letters and encoded spaces. Windows WebSocket
connections use the exact existing document names returned by the tree; create
new pages through the UI before opening them. `server/src/watcher.ts` uses native
`path.relative` and forward-slash document identifiers and logs callback errors.
`server/src/vault.ts` checks Windows filenames, rejects alternate casing and
short-name aliases on document connections and parent-folder creation, and
matches private folders case-insensitively on Windows. Linux keeps its original
case-sensitive behavior. These are targeted compatibility improvements, not a
complete security or synchronization audit.

The repository also contains older JavaScript files under `server/src`. The
supported production commands compile the TypeScript into `server/dist` and
run that output. Do not launch the stale `server/src/index.js` directly.

The replacement archive does not include real configuration files, `.git`,
`node_modules`, generated files or any vault data. The source replacements
were based on the supplied repository at commit 6cdd499. Local Linux tests
of the transpiled vault module passed; a complete build and real Windows run
were not possible in the preparation environment because dependencies could
not be downloaded and Windows was unavailable. Run the checks above before
using this with important notes.
