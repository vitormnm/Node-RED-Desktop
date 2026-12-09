const { ipcRenderer, contextBridge, ipcRenderer: ipc } = require('electron')


contextBridge.exposeInMainWorld('api', {
    platform: process.platform,
    isWindows: () => process.platform === 'win32',
    isLinux: () => process.platform === 'linux',
    isMac: () => process.platform === 'darwin',
    
    getWindowId: () => {
        //retrieves the window ID when it is opened on the front end.
        return ipc.invoke('get-window-id');
    },

    get: (route) => ipcRenderer.invoke(`GET:${route}`),
    post: (route, data) => ipcRenderer.invoke(`POST:${route}`, data),
    put: (route, data) => ipcRenderer.invoke(`PUT:${route}`, data),
    delete: (route, data) => ipcRenderer.invoke(`DELETE:${route}`, data),
    onTransferProgress: (callback) => {
        const handler = (_event, data) => callback(data);
        ipcRenderer.on('transfer:progress', handler);
        return () => ipcRenderer.removeListener('transfer:progress', handler);
    },



    send: (callback) => ipcRenderer.on('send:${route}', (event, data) => callback(data)),






})

