const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    isElectron: true,
    fetchMoodleFeed: (url) => ipcRenderer.invoke('fetch-moodle-feed', url),
    openExternal: (url) => ipcRenderer.invoke('open-external', url),
    notifyUserActivity: (payload) => ipcRenderer.invoke('electron-user-activity', payload),
    setIdleCloseMinutes: (minutes) => ipcRenderer.invoke('electron-set-idle-config', minutes),
    getIdleCloseMinutes: () => ipcRenderer.invoke('electron-get-idle-config'),
    wifiStatus: () => ipcRenderer.invoke('wifi-status'),
    wifiPair: () => ipcRenderer.invoke('wifi-pair'),
    wifiPairStop: () => ipcRenderer.invoke('wifi-pair-stop'),
    wifiAnswer: (id, yes) => ipcRenderer.invoke('wifi-answer', id, yes),
    wifiChanged: () => ipcRenderer.invoke('wifi-changed'),
    wifiSyncAll: () => ipcRenderer.invoke('wifi-sync-all'),
    wifiForget: (id) => ipcRenderer.invoke('wifi-forget', id)
});
