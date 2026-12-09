import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import Settings from './Settings_file.js';
import Workers from './childProcess/ChildProcessManagerRED.js';
import Logger from './Logger.js';

const run = promisify(execFile);
const ensureActive = signal => { if (signal?.aborted) throw new Error('Transfer canceled.'); };
async function runArchive(args, options, signal, onProgress) {
  ensureActive(signal);
  await new Promise((resolve, reject) => {
    const child = execFile(binary(), [...args, '-bsp1', '-bb0'], { ...options, windowsHide: true }, error => error ? reject(error) : resolve());
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer = (buffer + chunk.toString()).slice(-256);
      const matches = [...buffer.matchAll(/(\d{1,3})%/g)];
      if (matches.length) { onProgress?.(Math.min(100, Number(matches.at(-1)[1]))); buffer = buffer.slice(matches.at(-1).index + matches.at(-1)[0].length); }
    });
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
    child.once('close', () => signal?.removeEventListener('abort', abort));
    if (signal?.aborted) abort();
  });
  ensureActive(signal);
}
const groups = ['redundancy', 'service', 'startupProjectWindow'];
const root = () => path.dirname(app.getPath('exe'));
const binary = () => path.join(app.isPackaged ? root() : app.getAppPath(), 'bin', '7zip', '7za.exe');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const groupValue = (s, key) => key === 'redundancy' ? s.redundancy : s.app?.[key];
const safeName = name => typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' && !/[\\/:*?"<>|\x00-\x1f]/.test(name) && !/[. ]$/.test(name);
const equalName = (a, b) => a.toLowerCase() === b.toLowerCase();

async function resolveDirectory(source, ancestors) {
  const resolved = await fs.realpath(source);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  if (ancestors.has(key)) return null;
  const next = new Set(ancestors);
  next.add(key);
  return next;
}

async function copyDirectory(source, destination, signal, onFile, ancestors = new Set(), skippedLinks = []) {
  ensureActive(signal);
  const info = await fs.stat(source);
  if (!info.isDirectory()) throw new Error(`Invalid project directory: ${source}`);
  const next = await resolveDirectory(source, ancestors);
  if (!next) { skippedLinks.push(source); return; }
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    ensureActive(signal);
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    const type = entry.isSymbolicLink() ? await fs.stat(from) : entry;
    if (type.isDirectory()) await copyDirectory(from, to, signal, onFile, next, skippedLinks);
    else if (type.isFile()) { await pipeline(createReadStream(from), createWriteStream(to), { signal }); onFile?.(); }
    else throw new Error(`Unsupported project file: ${from}`);
  }
}

async function countFiles(directory, signal, ancestors = new Set()) {
  ensureActive(signal);
  const next = await resolveDirectory(directory, ancestors);
  if (!next) return 0;
  let count = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    ensureActive(signal);
    const source = path.join(directory, entry.name);
    const type = entry.isSymbolicLink() ? await fs.stat(source) : entry;
    if (type.isDirectory()) count += await countFiles(source, signal, next);
    else if (type.isFile()) count++;
    else throw new Error(`Unsupported project file: ${source}`);
  }
  return count;
}

function validateSettings(data) {
  if (!data || !Array.isArray(data.projects) || !data.app || typeof data.app !== 'object') throw new Error('Invalid archive settings.json.');
  const ids = new Set(), names = new Set();
  for (const p of data.projects) {
    if (!p || typeof p.id !== 'string' || !p.id || !safeName(p.name) || !p.settings || typeof p.settings !== 'object') throw new Error('Invalid project in archive.');
    if (ids.has(p.id) || names.has(p.name.toLowerCase())) throw new Error('Duplicate projects in archive.');
    ids.add(p.id); names.add(p.name.toLowerCase());
  }
}

async function extract(archive, dir, signal, report = () => {}) {
  if (process.platform !== 'win32') throw new Error('The bundled 7-Zip is available on Windows only.');
  ensureActive(signal);
  const { stdout } = await run(binary(), ['l', '-slt', '-ba', '-tzip', archive], { maxBuffer: 32 * 1024 * 1024, windowsHide: true, signal });
  ensureActive(signal);
  for (const block of stdout.split(/\r?\n\r?\n/)) {
    const entry = block.match(/^Path = (.*)$/m)?.[1]?.trim();
    if (!entry) continue;
    const parts = entry.replaceAll('\\', '/').split('/');
    if (entry.startsWith('/') || /^[a-z]:/i.test(entry) || parts.some(p => p === '..' || p === '.') || /^(Symbolic Link|Hard Link) =/m.test(block) || /^Attributes = .*\bL/m.test(block)) throw new Error('Unsafe path or link in archive.');
    if (!(entry === 'settings.json' || entry === 'projects' || entry.startsWith('projects/') || entry.startsWith('projects\\'))) throw new Error('Unexpected archive content.');
  }
  await runArchive(['x', '-tzip', '-y', `-o${dir}`, archive], { maxBuffer: 4 * 1024 * 1024 }, signal, report);
  const data = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'));
  validateSettings(data);
  for (const project of data.projects) {
    const folder = path.join(dir, 'projects', project.id);
    if (!/^[a-zA-Z0-9_-]+$/.test(project.id)) throw new Error('Invalid project ID.');
    const stat = await fs.lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Missing project files: ${project.name}`);
  }
  return data;
}

function compare(incoming, current) {
  return {
    projects: incoming.projects.map(project => {
      const matches = current.projects.filter(p => p.id === project.id || equalName(p.name, project.name));
      return { id: project.id, name: project.name, incoming: project, existing: matches, conflict: matches.length > 0 };
    }),
    groups: groups.filter(key => groupValue(incoming, key) !== undefined).map(key => ({ key, incoming: groupValue(incoming, key), existing: groupValue(current, key) ?? null, conflict: JSON.stringify(groupValue(incoming, key)) !== JSON.stringify(groupValue(current, key)) }))
  };
}

class ProjectTransfer {
  #operations = new Set();
  #shuttingDown = false;

  async runOperation(callback) {
    if (this.#shuttingDown) return { status: false, message: 'Application is shutting down.' };
    if (this.#operations.size) return { status: false, message: 'A transfer is already in progress.' };
    const controller = new AbortController();
    const operation = { controller, done: null };
    this.#operations.add(operation);
    operation.done = Promise.resolve().then(() => callback(controller.signal));
    try { return await operation.done; } finally { this.#operations.delete(operation); }
  }

  async shutdown() {
    this.#shuttingDown = true;
    const operations = [...this.#operations];
    for (const operation of operations) operation.controller.abort();
    await Promise.allSettled(operations.map(operation => operation.done));
  }

  async export(file, selection, signal, report = () => {}) {
    let temp;
    let partial;
    try {
      report(0, 'Preparing export');
      if (process.platform !== 'win32') throw new Error('The bundled 7-Zip is available on Windows only.');
      const current = await Settings.getFile();
      const selected = current.projects.filter(p => selection.projects?.includes(p.id));
      if (!selected.length && !groups.some(k => selection.groups?.includes(k))) throw new Error('Select at least one item.');
      temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nrd-export-'));
      const data = { format: 'Node-RED-Desktop', version: 1, app: {}, projects: selected };
      for (const key of groups) if (selection.groups?.includes(key) && groupValue(current, key) !== undefined) {
        if (key === 'redundancy') data.redundancy = current.redundancy; else data.app[key] = current.app[key];
      }
      validateSettings(data);
      let total = 0, copied = 0;
      const skippedLinks = [];
      for (const p of selected) total += await countFiles(path.join(root(), 'Node-RED', p.name), signal);
      for (const p of selected) {
        if (!/^[a-zA-Z0-9_-]+$/.test(p.id)) throw new Error('Invalid project ID.');
        await copyDirectory(path.join(root(), 'Node-RED', p.name), path.join(temp, 'projects', p.id), signal, () => report(Math.round(30 * ++copied / total), 'Copying project files'), new Set(), skippedLinks);
      }
      ensureActive(signal);
      report(30, 'Compressing archive');
      await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify(data, null, 2));
      const output = path.join(temp, 'archive.zip');
      await runArchive(['a', '-tzip', output, 'settings.json', ...(selected.length ? ['projects'] : [])], { cwd: temp }, signal, percent => report(30 + Math.round(percent * 0.6), 'Compressing archive'));
      report(90, 'Saving archive');
      partial = path.join(path.dirname(file), `.${randomUUID()}.nrd.tmp`);
      await pipeline(createReadStream(output), createWriteStream(partial, { flags: 'wx' }), { signal });
      ensureActive(signal);
      await fs.rename(partial, file);
      partial = null;
      report(100, 'Export complete');
      return { status: true, skippedLinks };
    } catch (error) { Logger.error(error); return { status: false, message: error.message }; }
    finally { if (partial) await fs.rm(partial, { force: true }); if (temp) await fs.rm(temp, { recursive: true, force: true }); }
  }

  async inspect(file, signal, report = () => {}) {
    let temp;
    try {
      temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nrd-inspect-'));
      report(0, 'Checking archive');
      const incoming = await extract(file, temp, signal, percent => report(Math.round(percent * 0.9), 'Reading archive')), current = await Settings.getFile();
      ensureActive(signal);
      report(95, 'Comparing settings');
      const archiveHash = createHash('sha256').update(await fs.readFile(file, { signal })).digest('hex');
      report(100, 'Review ready');
      return { status: true, ...compare(incoming, current), token: hash(current), archiveHash };
    } catch (error) { Logger.error(error); return { status: false, message: error.message }; }
    finally { if (temp) await fs.rm(temp, { recursive: true, force: true }); }
  }

  async apply(file, selection, token, archiveHash, signal, report = () => {}) {
    let temp; const moved = []; let committed = false; let rollbackFailed = false;
    try {
      temp = await fs.mkdtemp(path.join(root(), 'Node-RED', '.nrd-import-'));
      report(0, 'Checking archive');
      if (createHash('sha256').update(await fs.readFile(file, { signal })).digest('hex') !== archiveHash) throw new Error('Archive changed. Inspect it again.');
      const incoming = await extract(file, path.join(temp, 'extracted'), signal, percent => report(Math.round(percent * 0.8), 'Extracting archive'));
      ensureActive(signal);
      const current = await Settings.getFile();
      if (hash(current) !== token) throw new Error('Settings changed. Inspect the archive again.');
      const selected = incoming.projects.filter(p => selection.projects?.includes(p.id));
      const chosenGroups = groups.filter(k => selection.groups?.includes(k) && groupValue(incoming, k) !== undefined);
      if (!selected.length && !chosenGroups.length) throw new Error('Select at least one item.');
      const matches = selected.flatMap(p => current.projects.filter(q => q.id === p.id || equalName(q.name, p.name)));
      if (new Set(matches.map(p => p.id)).size !== matches.length) throw new Error('Multiple imported projects conflict with the same current project.');
      const running = await Workers.getStatus();
      if (matches.some(p => running.some(w => w.id === p.id))) throw new Error('Stop the projects being replaced before importing.');
      const nodeDir = path.join(root(), 'Node-RED');
      for (const p of selected) {
        const target = path.join(nodeDir, p.name);
        const allowed = current.projects.find(q => equalName(q.name, p.name));
        try { await fs.lstat(target); if (!allowed) throw new Error(`Folder already exists without a matching project: ${p.name}`); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      for (const old of matches) {
        ensureActive(signal);
        if (!safeName(old.name)) throw new Error('Unsafe existing project name.');
        const from = path.join(nodeDir, old.name), backup = path.join(temp, `backup-${randomUUID()}`);
        try { await fs.rename(from, backup); moved.push({ from, backup }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      for (const p of selected) {
        ensureActive(signal);
        const target = path.join(nodeDir, p.name);
        await fs.rename(path.join(temp, 'extracted', 'projects', p.id), target);
        moved.push({ from: target });
        p.settings.userDir = target;
        p.settings.StaticPatch = path.resolve(root(), p.settings.StaticFolder || 'static');
      }
      current.projects = current.projects.filter(p => !matches.includes(p));
      current.projects.push(...selected);
      for (const key of chosenGroups) { if (key === 'redundancy') current.redundancy = incoming.redundancy; else current.app[key] = incoming.app[key]; }
      ensureActive(signal);
      report(90, 'Saving settings');
      ensureActive(signal);
      if (!await Settings.WriteFile(current)) throw new Error('Could not save settings.json.');
      committed = true;
      report(100, 'Import complete');
      return { status: true };
    } catch (error) {
      Logger.error(error);
      if (!committed) for (const item of moved.reverse()) { try { if (item.backup) await fs.rename(item.backup, item.from); else await fs.rm(item.from, { recursive: true, force: true }); } catch (rollbackError) { rollbackFailed = true; Logger.error(rollbackError); return { status: false, message: `Rollback failed. Recovery files: ${temp}. ${rollbackError.message}` }; } }
      return { status: false, message: error.message };
    } finally { if (temp && !rollbackFailed) await fs.rm(temp, { recursive: true, force: true }); }
  }
}
export default new ProjectTransfer();
