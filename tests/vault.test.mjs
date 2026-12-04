import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'Chronicler vault '));
after(() => fs.rm(vault, { recursive: true, force: true }));
Object.assign(process.env, {
  CHRONICLER_VAULT: vault, CHRONICLER_USERS: 'master:test,player:test',
  CHRONICLER_MASTER_USER: 'master', CHRONICLER_MASTER_ONLY_DIRS: 'Private Notes',
});
const { safeRelativePath, absolutePath, mayAccess, createEntry, listTree, readMarkdown, writeMarkdown, assertWindowsDocumentPath } = await import('../server/dist/vault.js');

test('native paths, spaces, Unicode, folder creation and Markdown persistence', async () => {
  await createEntry('Public notes', 'directory', 'player');
  const page = 'Public notes/Crónica.md';
  await createEntry(page, 'file', 'player');
  await writeMarkdown(page, '# First\n');
  await writeMarkdown(page, '# Updated\n');
  assert.equal(await readMarkdown(page), '# Updated\n');
  assert.equal(absolutePath(page), path.join(vault, 'Public notes', 'Crónica.md'));
  assert.equal(safeRelativePath('Public notes\\Crónica.md'), page);
  assert.ok((await listTree('player')).some(entry => entry.path === page));
  await assert.rejects(createEntry(page, 'file', 'player'), { code: 'EEXIST' });
});

test('private folders and path traversal', async () => {
  await createEntry('Private Notes', 'directory', 'master');
  await createEntry('Private Notes/Secret.md', 'file', 'master');
  assert.equal(mayAccess('Private Notes/Secret.md', 'player'), false);
  assert.equal(mayAccess('Private Notes/Secret.md', 'master'), true);
  assert.ok(!(await listTree('player')).some(entry => entry.path.startsWith('Private Notes')));
  await assert.rejects(createEntry('Private Notes/Other.md', 'file', 'player'), /Access denied/);
  for (const value of ['../outside.md', '..', '/outside.md']) {
    assert.throws(() => absolutePath(value));
  }
});

test('Windows aliases, protected folders and device names', { skip: process.platform !== 'win32' }, async () => {
  assert.equal(mayAccess('private notes/Secret.md', 'player'), false);
  await assert.rejects(createEntry('private notes/Other.md', 'file', 'player'), /Access denied/);
  await assertWindowsDocumentPath('Public notes/Crónica.md');
  await assert.rejects(assertWindowsDocumentPath('public notes/Crónica.md'));
  await assert.rejects(assertWindowsDocumentPath('Public notes/CRÓNICA.md'));
  await assert.rejects(assertWindowsDocumentPath('Public notes/Missing.md'));
  for (const value of ['NUL.md', 'COM1.md', 'AUX .md', 'C:/outside.md', 'Public notes./File.md', 'File.md:stream', 'bad?.md']) {
    assert.throws(() => safeRelativePath(value), /Invalid Windows path/);
  }
});
