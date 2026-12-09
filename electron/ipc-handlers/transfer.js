import { ipcMain, dialog, BrowserWindow } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import ProjectTransfer from '../services/ProjectTransfer.js';
import Settings from '../services/Settings_file.js';
import Logger from '../services/Logger.js';

const reporter = (event, operation) => (percent, stage) => {
  if (!event.sender.isDestroyed()) event.sender.send('transfer:progress', { operation, percent, stage });
};

export function registerTransferRoutes() {
  ipcMain.handle('POST:/transfer/export', async (event, selection) => {
    try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const settings = await Settings.getFile();
    const project = selection.projects?.length === 1 ? settings.projects.find(item => item.id === selection.projects[0]) : null;
    const name = (project?.name || 'backup').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'backup';
    const options = { title: 'Export projects and settings', defaultPath: `${name}_${timestamp}.nrd`, filters: [{ name: 'Node-RED Desktop archive', extensions: ['nrd'] }] };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { status: true, canceled: true };
    const parsed = path.parse(result.filePath);
    const base = parsed.ext.toLowerCase() === '.nrd' ? parsed.name : parsed.base;
    const file = path.join(parsed.dir, `${base.endsWith(`_${timestamp}`) ? base : `${base}_${timestamp}`}.nrd`);
    if (file !== result.filePath && !result.filePath.toLowerCase().endsWith(`${timestamp}.nrd`)) {
      try { await fs.access(file); return { status: false, message: 'The timestamped backup already exists. Choose another name.' }; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return ProjectTransfer.runOperation(signal => ProjectTransfer.export(file, selection, signal, reporter(event, 'export')));
    } catch (error) {
      Logger.error(error);
      return { status: false, message: error.message };
    }
  });
  ipcMain.handle('POST:/transfer/inspect', async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = { title: 'Import projects and settings', properties: ['openFile'], filters: [{ name: 'Node-RED Desktop archive', extensions: ['nrd'] }] };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return { status: true, canceled: true };
    const file = result.filePaths[0];
    const preview = await ProjectTransfer.runOperation(signal => ProjectTransfer.inspect(file, signal, reporter(event, 'inspect')));
    return { ...preview, file };
  });
  ipcMain.handle('POST:/transfer/import', async (event, data) => ProjectTransfer.runOperation(signal => ProjectTransfer.apply(data.file, data.selection, data.token, data.archiveHash, signal, reporter(event, 'import'))));
}
