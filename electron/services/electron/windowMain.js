// singleInstance.mjs (ou .js se "type": "module" no package.json)
import { app, BrowserWindow } from "electron";
import path from "path";

import Settings_file from "../Settings_file.js";
import ElectronWindow from "./ElectronWindow.js";
import CommandLineService from "../commandLine/CommandLineService.js";
import ChildProcessManagerRED from "../childProcess/ChildProcessManagerRED.js";
import Logger from "../Logger.js";

export default async function () {
  const gotTheLock = app.requestSingleInstanceLock({ argv: process.argv });

  if (!gotTheLock) {
    // Se já existe outra instância, fecha essa aqui imediatamente
    app.exit(0);
    return false;
  }

  app.on("second-instance", async (event, argv, workingDirectory, additionalData) => {
    Logger.info("Second instance event triggered");
    const argsToUse = (additionalData && Array.isArray(additionalData.argv)) ? additionalData.argv : argv;

    // 1. Se parâmetros de CLI forem passados (--project), trata e abre o projeto especificado
    if (argsToUse && Array.isArray(argsToUse) && CommandLineService.hasProjectArg(argsToUse)) {
      const handled = await CommandLineService.handleArgs(argsToUse);
      if (handled) {
        Logger.info("Second instance handled project CLI parameters successfully");
        return;
      }
    }

    // 2. Se clicado apenas no .exe (sem parâmetros de projeto):
    // Filtra janelas de usuário reais (exclui janelas destruídas e offscreen como top.icons)
    const userWindows = BrowserWindow.getAllWindows().filter(win => {
      if (!win || win.isDestroyed()) return false;
      const isOffscreen = win.webContents?.isOffscreen?.() ?? false;
      return !isOffscreen;
    });

    if (userWindows.length > 0) {
      // Já existe uma janela aberta: restaura e foca
      userWindows.forEach((win) => {
        if (win.isMinimized()) {
          win.restore();
        }
        win.show();
        win.focus();
        win.moveTop();
      });
    } else {
      // Nenhuma janela aberta: abre a janela configurada em startupProjectWindow
      const settings = await Settings_file.getFile();
      const startup = settings.app?.startupProjectWindow;

      if (startup?.enabled && startup.url) {
        if (startup.id) {
          const project = settings.projects?.find(p => p.id === startup.id);
          if (project) {
            await ChildProcessManagerRED.starWorker(project.id, project.name);
          }
        }
        ElectronWindow.BrowserWindowURL(startup.url, startup.fullscreen);
      }
    }
  });

  return true;
}
