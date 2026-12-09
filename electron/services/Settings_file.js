// Settings_file.js
import fs from 'node:fs/promises';
import path from 'path';
import { app } from 'electron';
import Logger from './Logger.js';
import { randomUUID } from 'node:crypto';

const diretorioExecucao = path.dirname(app.getPath('exe'));

// Caminho para o arquivo JSON na raiz do projeto
const filePath = path.join(diretorioExecucao, 'Node-RED', 'settings.json');

// Patch node-red exe
const NodeRedPath = path.join(diretorioExecucao, 'Node-RED', 'main');

// static http
const StaticPatch = path.join(diretorioExecucao, 'Node-RED', 'static');

class Settings_file {
  #cachedSettings = null;

  async initCheckFile() {
    // check file exist
    const checkFile = await this.checkFile(filePath);

    if (checkFile === false) {
      await this.#Creat_file();
    }

    // Check Patch projects
    await this.writePatchProject();
  }

  async writePatchProject() {
    const settings_file = await this.getFile();
    settings_file.app.version = app.getVersion();

    settings_file.projects.forEach(element => {
      const project_name = element.name;
      const staticFolder = element.settings.StaticFolder;

      const projectPath = path.join(diretorioExecucao, 'Node-RED', project_name);
      const staticPath = path.resolve(diretorioExecucao, staticFolder || 'static');

      element.settings.userDir = projectPath;
      element.settings.StaticPatch = staticPath;
    });

    await this.WriteFile(settings_file);
  }

  async WriteFile(iPayload) {
    try {
      const ContentJson = JSON.stringify(iPayload, null, 2);
      await fs.writeFile(filePath, ContentJson);
      this.#cachedSettings = iPayload;
      return true;
    } catch (error) {
      Logger.error("error write ", error);
      return false;
    }
  }

  async getFile() {
    try {
      const data = await fs.readFile(filePath, { encoding: 'utf8' });
      const result = JSON.parse(data);

      let modified = false;
      if (result && result.service) {
        if (!result.app) result.app = {};
        result.app.service = result.service;
        delete result.service;
        modified = true;
      }

      if (modified) {
        await this.WriteFile(result);
      }

      this.#cachedSettings = result;
      return result
    } catch (err) {
      Logger.info("create default settings.json: " + err);
      const exists = await this.checkFile(filePath);

      if (exists === true) {
        return true;
      } else {
        await this.#Creat_file();
        const data = await fs.readFile(filePath, { encoding: 'utf8' });

        let file = JSON.parse(data);
        this.#cachedSettings = file;
        return file
      }
    }
  }

  isProjectUrl(urlString) {
    if (!urlString || typeof urlString !== 'string') return false;
    try {
      const parsed = new URL(urlString);
      const hostname = parsed.hostname.toLowerCase();
      const port = parsed.port;

      if (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '::1' ||
        hostname === '[::1]' ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.local')
      ) {
        return true;
      }

      // Private IPv4 ranges (RFC 1918)
      if (/^(127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.test(hostname)) return true;
      if (/^(192\.168\.\d{1,3}\.\d{1,3})$/.test(hostname)) return true;
      if (/^(10\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.test(hostname)) return true;
      if (/^(172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/.test(hostname)) return true;

      if (this.#cachedSettings?.projects && Array.isArray(this.#cachedSettings.projects)) {
        return this.#cachedSettings.projects.some((p) => {
          try {
            const adminUrl = p.UrlAdmin ? new URL(p.UrlAdmin) : null;
            const dashUrl = p.UrlDashboard ? new URL(p.UrlDashboard) : null;
            const defaultPort = parsed.protocol === 'https:' ? '443' : '80';
            const reqPort = port || defaultPort;

            const matchAdmin =
              adminUrl &&
              adminUrl.hostname.toLowerCase() === hostname &&
              (adminUrl.port || (adminUrl.protocol === 'https:' ? '443' : '80')) === reqPort;

            const matchDash =
              dashUrl &&
              dashUrl.hostname.toLowerCase() === hostname &&
              (dashUrl.port || (dashUrl.protocol === 'https:' ? '443' : '80')) === reqPort;

            return Boolean(matchAdmin || matchDash);
          } catch {
            return false;
          }
        });
      }
    } catch {
      return false;
    }
    return false;
  }



  async Createfolder(ipatch) {
    try {
      await fs.mkdir(ipatch, { recursive: true });
      return { status: true };
    } catch {
      return { status: false };
    }
  }

  async deleteFolder(ipatch) {
    try {
      await fs.rm(ipatch, { recursive: true, force: true });
      return { status: true };
    } catch (err) {
      Logger.error(err);
      return { status: false };
    }
  }

  async checkFile(iSettingsFile) {
    try {
      await fs.access(iSettingsFile); // se não lançar erro, o arquivo existe
      return true;
    } catch {
      return false;
    }
  }

  async #Creat_file() {
    try {
      const UUID = randomUUID();
      const content = {
        app: {
          name: "Node-RED Desktop2",
          version: app.getVersion(),
          theme: "dark",
          startupProjectWindow: {
            enabled: true,
            fullscreen: false,
            id: UUID,
            url: "http://localhost:1880/red/admin/"
          },
          description: "",
          service: {
            name: "Node-RED-Desktop",
            description: "Node-RED-Desktop",
            onFailureAction: "restart",
            onFailureDelay: "5 sec",
            startMode: "Automatic",
            logMode: "roll",
            logSizeThreshold: 10240,
            logKeepFiles: 5
          }
        },
        redundancy: {
          enabled: false,
          type: "primary",
          ip: "127.0.0.1",
          port: 41235,
          timeout_ms_primary: 250,
          timeout_ms_secondary: 500
        },
        projects: [
          {
            name: "Main",
            id: UUID,
            description: "",
            version: "0.0.1",
            uiPort: 1880,
            autoStart: true,
            autoRestart: true,
            UrlAdmin: "http://localhost:1880/red/admin/",
            UrlDashboard: "http://localhost:1880/Dashboard/",
            adminAuth: false,
            settings: {
              flowFile: "flows.json",
              httpAdminRoot: "/red/admin",
              httpNodeRoot: "/",
              uiPort: 1880,
              ui: {
                path: "/"
              },
              editorTheme: {
                page: {
                  title: "Node-RED-Desktop Main"
                },
                projects: {
                  enabled: false
                },
                tours: true
              },
              userDir: NodeRedPath,
              StaticPatch: StaticPatch,
              functionGlobalContext: {},
              adminAuth: null,
              StaticFolder: "static",
              https: {
                enabled: false,
                key: "",
                cert: ""
              },
              telemetry: {
                enabled: false,
                updateNotification: false
              },
              contextStorage: {
                default: "memoryOnly",
                memoryOnly: { module: 'memory' },
                file: { module: 'localfilesystem' }
              }
            }
          }
        ]
      };

      // Cria o diretório (e subpastas) caso não exista
      await fs.mkdir(NodeRedPath, { recursive: true });

      // Write file
      const ContentJson = JSON.stringify(content, null, 2);
      await fs.writeFile(filePath, ContentJson);
      return true;
    } catch (err) {
      Logger.error(err);
      return false;
    }
  }
}

export default new Settings_file();
