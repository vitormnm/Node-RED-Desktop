// main.js  (ESM)  →  certifique-se que NO package.json existe:  "type": "module"

import { app, BrowserWindow } from "electron";
import path from 'path';
import ChildProcessManagerRED from "./services/childProcess/ChildProcessManagerRED.js";
import electronTray from "./services/electron/electronTray.js";
import windowMain from "./services/electron/windowMain.js";
import Settings_file from "./services/Settings_file.js";
import CommandLineService from "./services/commandLine/CommandLineService.js";
import ProjectTransfer from "./services/ProjectTransfer.js";

import { fileURLToPath } from 'url';
async function start() {

  await app.whenReady();
  const isPrimary = await windowMain();
  if (!isPrimary) {
    return;
  }

  // IMPORTA MÓDULOS DINAMICAMENTE (boa prática no Electron ESM)
  const { default: redudancy } = await import("./services/redundancy/redundacy.js");
  const { registerProjectRoutes } = await import("./ipc-handlers/project.js");
  const { registerSettingsRoutes } = await import("./ipc-handlers/settings.js");
  const { registerTransferRoutes } = await import("./ipc-handlers/transfer.js");
  const { default: Logger } = await import("./services/Logger.js");

  Logger.info("starting application");

  //Check file and projects patch
  await Settings_file.initCheckFile();

  // If CLI parameter --project was provided, disable default startupProjectWindow
  if (CommandLineService.hasProjectArg(process.argv)) {
    ChildProcessManagerRED.disableStartupWindow();
  }

  //Verified redundancy and start node-red server
  redudancy();

  //Controllers view config
  registerProjectRoutes();
  registerSettingsRoutes();
  registerTransferRoutes();

  // Always initialize system tray for the application
  await electronTray();

  // Handle CLI parameters on initial startup to open the requested project window
  if (CommandLineService.hasProjectArg(process.argv)) {
    await CommandLineService.handleArgs(process.argv);
  }
  
  Logger.info("application started");

}

// Automatically trust certificates for local and project connections (e.g. editor/dashboard iframe with self-signed HTTPS)
app.on("certificate-error", (event, webContents, url, error, certificate, callback) => {
  if (Settings_file.isProjectUrl(url)) {
    event.preventDefault();
    callback(true);
    return;
  }
  callback(false);
});

// inicia o app
start();

// eventos
let quitReady = false;
app.on("before-quit", (event) => {
  if (quitReady) return;
  event.preventDefault();
  if (app.isQuittingTransfers) return;
  app.isQuittingTransfers = true;
  ProjectTransfer.shutdown().finally(() => {
    quitReady = true;
    app.quit();
  });
});

process.on("exit", () => {
  ChildProcessManagerRED.stopAll();
});
