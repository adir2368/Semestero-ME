const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    isElectron: true,
    fetchMoodleFeed: (url) => ipcRenderer.invoke('fetch-moodle-feed', url),
    openExternal: (url) => ipcRenderer.invoke('open-external', url),
    notifyUserActivity: (payload) => ipcRenderer.invoke('electron-user-activity', payload),
    setIdleCloseMinutes: (minutes) => ipcRenderer.invoke('electron-set-idle-config', minutes),
    getIdleCloseMinutes: () => ipcRenderer.invoke('electron-get-idle-config')
});
