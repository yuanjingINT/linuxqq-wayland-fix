const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("quick_restart", {
    restart: () => ipcRenderer.invoke("quick_restart.restart")
});
