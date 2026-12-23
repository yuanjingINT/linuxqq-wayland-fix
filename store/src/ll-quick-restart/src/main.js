const { app, ipcMain } = require("electron");

ipcMain.handle("quick_restart.restart", () => {
    app.relaunch();
    app.exit(0);
});
