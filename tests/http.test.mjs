import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('built HTTP server, static assets, login, creation and permissions', { timeout: 30000 }, async () => {
  const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'Chronicler vault '));
  let child;
  let exited;
  let logs = '';
  try {
    await fs.mkdir(path.join(vault, 'Private Notes'));
    await fs.writeFile(path.join(vault, 'Private Notes', 'Secret.md'), 'private');
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
    const base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['server/dist/index.js'], {
      cwd: root, env: { ...process.env, CHRONICLER_VAULT: vault, CHRONICLER_USERS: 'master:test,player:test', CHRONICLER_MASTER_USER: 'master', CHRONICLER_MASTER_ONLY_DIRS: 'Private Notes', HOST: '127.0.0.1', PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    exited = once(child, 'exit');
    child.stdout.on('data', chunk => { logs += chunk; });
    child.stderr.on('data', chunk => { logs += chunk; });
    let page;
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      try { page = await fetch(base, { signal: AbortSignal.timeout(500) }); break; }
      catch { await delay(100); }
    }
    assert.equal(page?.status, 200, logs);
    const html = await page.text();
    const script = html.match(/src="([^"\s]+\.js)"/)?.[1];
    assert.ok(script, 'built frontend script must exist');
    const asset = await fetch(new URL(script, base));
    assert.equal(asset.status, 200);
    await asset.text();
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'player', password: 'test' }) });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    assert.ok(token);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const create = (name) => fetch(`${base}/api/create`, { method: 'POST', headers, body: JSON.stringify({ path: name, type: 'file' }) });
    const created = await create('Public page.md');
    assert.equal(created.status, 201);
    await created.text();
    assert.equal(await fs.readFile(path.join(vault, 'Public page.md'), 'utf8'), '');
    const forbidden = await create('Private Notes/Other.md');
    assert.equal(forbidden.status, 403);
    await forbidden.text();
    if (process.platform === 'win32') {
      const alias = await create('private notes/Other.md');
      assert.equal(alias.status, 403);
      await alias.text();
    }
    const tree = await fetch(`${base}/api/tree`, { headers });
    assert.equal(tree.status, 200);
    assert.deepEqual((await tree.json()).entries, [{ path: 'Public page.md', type: 'file' }]);
    await fs.writeFile(path.join(vault, 'Public page.md'), '# External edit');
    await delay(500);
    assert.equal(child.exitCode, null, logs);
    assert.doesNotMatch(logs, /Vault watcher:|Path outside vault/);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    if (exited) await exited;
    await fs.rm(vault, { recursive: true, force: true });
  }
});
