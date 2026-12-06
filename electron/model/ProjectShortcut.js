import { app, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import Logger from '../services/Logger.js';

const VALID_MODES = new Set(['dashboard', 'editor', 'start', 'stop']);

class ProjectShortcut {
  /**
   * Sanitizes a Windows shortcut filename (without .lnk extension).
   * @param {string} name
   * @returns {string}
   */
  sanitizeShortcutName(name) {
    if (typeof name !== 'string') return '';
    return name
      .replace(/\.lnk$/i, '')
      .replace(/[<>:"/\\|?*]/g, '')
      .trim();
  }

  /**
   * Builds the CLI argument string for Node-RED-Desktop based on shortcut options.
   * @param {{ projectName: string, mode?: string, start?: boolean, fullscreen?: boolean }} options
   * @returns {string}
   */
  buildCliArgs({ projectName, mode = 'dashboard', start = false, fullscreen = false }) {
    const safeProject = String(projectName).replace(/"/g, '\\"');
    const normalizedMode = VALID_MODES.has(mode) ? mode : 'dashboard';
    const parts = [`--project "${safeProject}"`];

    if (normalizedMode === 'stop') {
      parts.push('--stop');
      return parts.join(' ');
    }

    if (normalizedMode === 'start') {
      parts.push('--start');
      return parts.join(' ');
    }

    parts.push(`--mode ${normalizedMode}`);
    if (start) {
      parts.push('--start');
    }
    if (fullscreen) {
      parts.push('--fullscreen true');
    }

    return parts.join(' ');
  }

  /**
   * Creates a Windows .lnk shortcut on the current user's desktop.
   * @param {{
   *   projectName: string,
   *   shortcutName?: string,
   *   mode?: 'dashboard' | 'editor' | 'start' | 'stop',
   *   start?: boolean,
   *   fullscreen?: boolean,
   *   description?: string
   * }} payload
   * @returns {{ status: boolean, path?: string, args?: string, message?: string }}
   */
  createDesktopShortcut(payload = {}) {
    if (process.platform !== 'win32') {
      return { status: false, message: 'Desktop shortcuts can only be created on Windows.' };
    }

    const projectName = typeof payload.projectName === 'string' ? payload.projectName.trim() : '';
    if (!projectName) {
      return { status: false, message: 'Project name is required.' };
    }

    const rawShortcutName = payload.shortcutName || projectName;
    const safeShortcutName = this.sanitizeShortcutName(rawShortcutName);
    if (!safeShortcutName) {
      return { status: false, message: 'Invalid shortcut name.' };
    }

    try {
      const cliArgs = this.buildCliArgs({
        projectName,
        mode: payload.mode,
        start: Boolean(payload.start),
        fullscreen: Boolean(payload.fullscreen)
      });

      const exePath = app.getPath('exe');
      const appPath = app.getAppPath();
      const targetArgs = app.isPackaged ? cliArgs : `"${appPath}" ${cliArgs}`;
      const cwd = app.isPackaged ? path.dirname(exePath) : appPath;

      const shortcutOptions = {
        target: exePath,
        args: targetArgs,
        cwd,
        description: typeof payload.description === 'string' && payload.description.trim()
          ? payload.description.trim()
          : `Node-RED Desktop - ${projectName}`
      };

      if (app.isPackaged) {
        shortcutOptions.icon = exePath;
        shortcutOptions.iconIndex = 0;
      } else {
        const devIconPath = path.join(appPath, 'electron', 'resources', 'nodered.ico');
        if (fs.existsSync(devIconPath)) {
          shortcutOptions.icon = devIconPath;
          shortcutOptions.iconIndex = 0;
        }
      }

      const desktopDir = app.getPath('desktop');
      const shortcutPath = path.join(desktopDir, `${safeShortcutName}.lnk`);

      const created = shell.writeShortcutLink(shortcutPath, 'create', shortcutOptions);
      if (!created) {
        Logger.error(`ProjectShortcut: shell.writeShortcutLink returned false for "${shortcutPath}"`);
        return { status: false, message: 'Failed to write shortcut file on Desktop.' };
      }

      Logger.info(`ProjectShortcut: Created shortcut "${shortcutPath}" with args: ${cliArgs}`);
      return { status: true, path: shortcutPath, args: cliArgs };
    } catch (error) {
      Logger.error(`ProjectShortcut: Error creating shortcut: ${error?.message || error}`);
      return { status: false, message: error?.message || 'Failed to create shortcut.' };
    }
  }
}

export default new ProjectShortcut();
