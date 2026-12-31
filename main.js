const { app, BrowserWindow, Menu, Tray, Notification, ipcMain, shell, powerMonitor, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { createWifiServer } = require('./wifi_server');

app.setName('Semestero ME');

// Explicit Windows AppUserModelID to ensure Taskbar icon displays properly
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
    app.setAppUserModelId('adir.semestero.me');
}

// Prevent Chromium from permanently locking up into a black window after GPU driver resets
if (app && app.commandLine && typeof app.commandLine.appendSwitch === 'function') {
    app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
}

const DEFAULT_IDLE_CLOSE_MINUTES = 30, QUIT_STUCK_MS = 3000;
let mainWindow = null;
let idleCloseMinutes = DEFAULT_IDLE_CLOSE_MINUTES;
let lastAppActivityAt = Date.now();
let isPomodoroActive = false;
let isQuittingOnIdle = false;
let isAppQuitting = false;
let trayExplained = false;
let idleWatchdogInterval = null;
let heartbeatWatchdogInterval = null;
let unresponsiveTimer = null;
let consecutiveHeartbeatFailures = 0;
let recoveryTimestamps = [];
let tray = null; // the icon by the clock. It is there only while the window is hidden

function normalizeIdleMinutes(val) {
    if (val === 0 || val === '0') return 0;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return DEFAULT_IDLE_CLOSE_MINUTES;
    if (n === 0) return 0;
    return Math.min(720, Math.max(1, Math.round(n)));
}

function getElectronSettingsPath() {
    if (!app || typeof app.getPath !== 'function') return null;
    try {
        return path.join(app.getPath('userData'), 'electron-settings.json');
    } catch (_) {
        return null;
    }
}

function loadElectronSettings() {
    const cfgPath = getElectronSettingsPath();
    if (!cfgPath || !fs.existsSync(cfgPath)) return;
    try {
        const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (raw && raw.idleCloseMinutes !== undefined) {
            idleCloseMinutes = normalizeIdleMinutes(raw.idleCloseMinutes);
        }
        trayExplained = Boolean(raw && raw.trayExplained);
    } catch (_) {}
}

function saveElectronSettings() {
    const cfgPath = getElectronSettingsPath();
    if (!cfgPath) return;
    try {
        fs.writeFileSync(cfgPath, JSON.stringify({ idleCloseMinutes, trayExplained }, null, 2), 'utf8');
    } catch (_) {}
}

loadElectronSettings();

function clearWindowWatchdogs() {
    if (idleWatchdogInterval) {
        clearInterval(idleWatchdogInterval);
        idleWatchdogInterval = null;
    }
    if (heartbeatWatchdogInterval) {
        clearInterval(heartbeatWatchdogInterval);
        heartbeatWatchdogInterval = null;
    }
    if (unresponsiveTimer) {
        clearTimeout(unresponsiveTimer);
        unresponsiveTimer = null;
    }
}

async function gracefulIdleQuit(reason) {
    if (isQuittingOnIdle) return;
    isQuittingOnIdle = true;
    clearWindowWatchdogs();
    try {
        console.log(`[Electron Lifecycle] Graceful shutdown triggered (${reason || 'idle'}).`);
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
            await Promise.race([
                mainWindow.webContents.executeJavaScript(
                    '(async () => { try { if (typeof window.__flushBeforeElectronIdleQuit === "function") { await window.__flushBeforeElectronIdleQuit(); } } catch (e) {} return true; })()',
                    true
                ).catch(() => false),
                new Promise((resolve) => setTimeout(resolve, 2500))
            ]);
        }
    } catch (_) {
    } finally {
        try {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.destroy();
            }
            if (tray) { tray.destroy(); tray = null; }
        } catch (_) {}
        try { if (wifiServer) wifiServer.close(); } catch (_) {}
        if (app && typeof app.quit === 'function') {
            // 2026-12-31: after the window and the icon were gone, the program stayed and kept Semestero from opening. All is saved by now, so it may not wait longer
            setTimeout(() => app.exit(0), QUIT_STUCK_MS);
            app.quit();
        }
    }
}

// While a phone or a tablet syncs with this computer, the X button or a long pause hides the window instead of closing the app, and the sync goes on.
// Without one, the app closes as before: a window left open for long could turn black, and it holds memory.
function restAfterIdle(reason, justOpened) {
    if (isQuittingOnIdle || tray) return;
    if (!mainWindow || mainWindow.isDestroyed() || !wifiServer || !wifiServer.status().devices.some((d) => d.kind !== 'watch')) { gracefulIdleQuit(reason); return; }
    try {
        tray = new Tray(path.join(__dirname, process.platform === 'win32' ? 'icon_tray.ico' : 'icon_small.png'));
    } catch (_) { tray = null; gracefulIdleQuit(reason); return; }
    tray.setToolTip('Semestero ME ממשיך לסנכרן');
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'פתח את Semestero', click: showFromTray },
        { label: 'סנכרן את כל המכשירים', click: () => { wifiServer.syncAll().then(tellSyncResult); } },
        { type: 'separator' },
        { label: 'סגור לגמרי (הסנכרון ייעצר)', click: () => gracefulIdleQuit('tray') }
    ]));
    tray.on('click', showFromTray);
    if (!justOpened) askPage('(window.__flushBeforeElectronIdleQuit && window.__flushBeforeElectronIdleQuit(), true)');
    mainWindow.hide();
    if (!trayExplained) {
        trayExplained = true; saveElectronSettings();
        notifyOutside('Semestero ממשיך לסנכרן', 'החלון נסגר, והסמל נשאר ליד השעון. לחיצה עליו פותחת את Semestero. כדי לסגור לגמרי, לחץ עליו לחיצה ימנית.');
    }
}

function showFromTray() {
    if (tray) { tray.destroy(); tray = null; }
    if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return; }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    verifyAndHealWindowSurface('shown-again');
}

function notifyOutside(title, body) {
    try { if (Notification && Notification.isSupported()) new Notification({ title, body, icon: path.join(__dirname, 'icon.ico') }).show(); } catch (_) {}
}

function tellSyncResult(devices) {
    const names = (synced) => devices.filter((d) => d.kind !== 'watch' && d.synced === synced).map((d) => d.name).join(', ');
    notifyOutside(names(true) ? 'סונכרנו: ' + names(true) : 'אף מכשיר לא סונכרן', names(false) ? 'לא מחוברים עכשיו: ' + names(false) + '. הם יסתנכרנו כשתפתח בהם את Semestero.' : '');
}

function recoverFrozenOrCrashedWindow(reason) {
    if (isQuittingOnIdle) return;
    const now = Date.now();
    recoveryTimestamps = recoveryTimestamps.filter((ts) => (now - ts) < 120000);
    if (recoveryTimestamps.length >= 2) {
        gracefulIdleQuit('repeated-crash:' + reason);
        return;
    }
    recoveryTimestamps.push(now);
    consecutiveHeartbeatFailures = 0;
    console.warn(`[Electron Watchdog] Recovering frozen/black window (${reason}).`);
    try {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
            mainWindow.webContents.reloadIgnoringCache();
            return;
        }
    } catch (_) {}
    try {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.destroy();
        }
    } catch (_) {}
    mainWindow = null;
    createWindow();
}

function verifyAndHealWindowSurface(reason) {
    if (isQuittingOnIdle || !mainWindow || mainWindow.isDestroyed()) return;
    const wc = mainWindow.webContents;
    if (!wc || wc.isDestroyed()) {
        recoverFrozenOrCrashedWindow(reason);
        return;
    }
    try {
        if (typeof wc.invalidate === 'function') {
            wc.invalidate();
        }
        Promise.race([
            wc.executeJavaScript('Boolean(document && document.body)', true).catch(() => false),
            new Promise((resolve) => setTimeout(() => resolve(false), 4000))
        ]).then((ok) => {
            if (!ok && !isQuittingOnIdle) {
                recoverFrozenOrCrashedWindow(reason);
            }
        });
    } catch (_) {
        recoverFrozenOrCrashedWindow(reason);
    }
}

function createWindow() {
    clearWindowWatchdogs();
    lastAppActivityAt = Date.now();
    consecutiveHeartbeatFailures = 0;

    mainWindow = new BrowserWindow({
        width: 1440,
        height: 900,
        minWidth: 1024,
        minHeight: 700,
        show: !tray && !startsByTheClock,
        backgroundColor: '#0b0f19',
        icon: path.join(__dirname, 'icon.ico'),
        title: "Semestero ME",
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            webSecurity: false,
            preload: path.join(__dirname, 'preload.js'),
            sandbox: false
        }
    });

    // Remove default menu for a clean gaming interface
    Menu.setApplicationMenu(null);

    // Load local HTML directly from disk (no server required)
    mainWindow.loadFile(path.join(__dirname, 'index.html'));

    // Open all external URLs (Moodle, Faculty Drive, Pangea, Panopto, etc.) in the user's default system browser
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:'))) {
            shell.openExternal(url);
            return { action: 'deny' };
        }
        if (url === 'about:blank') {
            return { action: 'allow' };
        }
        return { action: 'deny' };
    });

    // Guard top-level navigation to local app bundle only; route external HTTP(S)/mailto to default browser
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (!url) {
            event.preventDefault();
            return;
        }
        if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
            event.preventDefault();
            shell.openExternal(url);
            return;
        }
        if (url.startsWith('file://')) {
            try {
                const { fileURLToPath } = require('url');
                const targetPath = path.resolve(fileURLToPath(url));
                const rootPath = path.resolve(__dirname);
                if (targetPath === rootPath || targetPath.startsWith(rootPath + path.sep)) {
                    return;
                }
            } catch (_) {}
        }
        event.preventDefault();
    });

    const bumpActivity = () => {
        lastAppActivityAt = Date.now();
    };
    mainWindow.on('focus', bumpActivity);
    mainWindow.on('restore', bumpActivity);
    mainWindow.on('show', bumpActivity);
    mainWindow.on('move', bumpActivity);
    mainWindow.on('resize', bumpActivity);

    // Detect compositor/renderer freeze and recover automatically
    mainWindow.on('unresponsive', () => {
        if (isQuittingOnIdle || unresponsiveTimer) return;
        unresponsiveTimer = setTimeout(() => {
            unresponsiveTimer = null;
            recoverFrozenOrCrashedWindow('unresponsive');
        }, 4500);
    });
    mainWindow.on('responsive', () => {
        if (unresponsiveTimer) {
            clearTimeout(unresponsiveTimer);
            unresponsiveTimer = null;
        }
        consecutiveHeartbeatFailures = 0;
        lastAppActivityAt = Date.now();
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        if (!isQuittingOnIdle && details && details.reason !== 'clean-exit') {
            recoverFrozenOrCrashedWindow('render-process-gone:' + details.reason);
        }
    });

    // Inactivity watchdog (default 30 min) to prevent long-idle freezes
    idleWatchdogInterval = setInterval(() => {
        if (isQuittingOnIdle || !mainWindow || mainWindow.isDestroyed() || tray || idleCloseMinutes <= 0 || isPomodoroActive) {
            return;
        }
        const limitMs = idleCloseMinutes * 60 * 1000;
        const appIdleMs = Date.now() - lastAppActivityAt;
        const osIdleMs = (powerMonitor && typeof powerMonitor.getSystemIdleTime === 'function')
            ? (powerMonitor.getSystemIdleTime() * 1000)
            : appIdleMs;
        if ((!mainWindow.isFocused() && appIdleMs >= limitMs) ||
            (appIdleMs >= limitMs && osIdleMs >= Math.min(limitMs, 5 * 60 * 1000))) {
            restAfterIdle('inactivity-timeout');
        }
    }, 30000);
    if (idleWatchdogInterval && typeof idleWatchdogInterval.unref === 'function') {
        idleWatchdogInterval.unref();
    }

    // Active JS renderer heartbeat while visible, or while it syncs from the icon by the clock, so silent deadlocks self-heal
    heartbeatWatchdogInterval = setInterval(() => {
        if (isQuittingOnIdle || !mainWindow || mainWindow.isDestroyed()) return;
        if (!tray && (!mainWindow.isVisible() || mainWindow.isMinimized())) return;
        const wc = mainWindow.webContents;
        if (!wc || wc.isDestroyed()) return;
        Promise.race([
            wc.executeJavaScript('Boolean(document && document.body)', true).catch(() => false),
            new Promise((resolve) => setTimeout(() => resolve(false), 6000))
        ]).then((alive) => {
            if (alive) {
                consecutiveHeartbeatFailures = 0;
            } else if (!isQuittingOnIdle) {
                consecutiveHeartbeatFailures += 1;
                if (consecutiveHeartbeatFailures >= 2) {
                    recoverFrozenOrCrashedWindow('heartbeat-timeout');
                }
            }
        });
    }, 45000);
    if (heartbeatWatchdogInterval && typeof heartbeatWatchdogInterval.unref === 'function') {
        heartbeatWatchdogInterval.unref();
    }

    // The X button. When the app itself closes, the window is destroyed and doesn't ask
    mainWindow.on('close', (event) => {
        if (isQuittingOnIdle || isAppQuitting) return;
        event.preventDefault();
        restAfterIdle('window-closed');
    });

    mainWindow.on('closed', () => {
        clearWindowWatchdogs();
        mainWindow = null;
    });
}

// IPC handlers for activity heartbeat & idle auto-close configuration
ipcMain.handle('electron-user-activity', (_event, payload) => {
    lastAppActivityAt = Date.now();
    isPomodoroActive = Boolean(payload && payload.pomodoroActive);
    consecutiveHeartbeatFailures = 0;
    return { ok: true, idleCloseMinutes };
});

ipcMain.handle('electron-set-idle-config', (_event, minutes) => {
    idleCloseMinutes = normalizeIdleMinutes(minutes);
    saveElectronSettings();
    lastAppActivityAt = Date.now();
    return { ok: true, idleCloseMinutes };
});

ipcMain.handle('electron-get-idle-config', () => {
    return { ok: true, idleCloseMinutes };
});

// Native IPC Handler for Moodle Feed (bypasses browser CORS completely)
ipcMain.handle('fetch-moodle-feed', async (event, url) => {
    const targetUrl = String(url || '').trim();
    if (!targetUrl || !/^https:\/\/moodle\d*\.technion\.ac\.il\/calendar\/export_execute\.php/i.test(targetUrl)) {
        return { success: false, error: 'Only Technion Moodle ICS URLs are allowed' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch(targetUrl, {
            signal: controller.signal,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
                'Accept': 'text/calendar, text/plain, */*'
            }
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status} - ${response.statusText}`);
        }
        const text = await response.text();
        return { success: true, data: text };
    } catch (err) {
        return { success: false, error: err.message };
    } finally {
        clearTimeout(timer);
    }
});

// Sync with the phone over the home Wi-Fi: the network part is wifi_server.js, the page (wifi_sync.js) merges the data
let wifiServer = null;
async function askPage(expression) {
    if (!mainWindow || mainWindow.isDestroyed()) return { error: 'busy' };
    return Promise.race([
        mainWindow.webContents.executeJavaScript(`window.WifiSync ? ${expression} : { error: 'busy' }`, true).catch(() => ({ error: 'busy' })),
        new Promise((resolve) => setTimeout(() => resolve({ error: 'busy' }), 20000))
    ]);
}
function startWifiServer() {
    const encrypted = safeStorage && safeStorage.isEncryptionAvailable();
    wifiServer = createWifiServer({
        file: path.join(app.getPath('userData'), 'wifi-sync.dat'),
        seal: (text) => encrypted ? safeStorage.encryptString(text) : Buffer.from(text),
        unseal: (data) => encrypted ? safeStorage.decryptString(data) : data.toString('utf8'),
        account: () => askPage('window.WifiSync.account()'),
        onSync: (request) => askPage(`window.WifiSync.receive(${JSON.stringify(request)})`),
        onWatch: ({ uid }) => askPage(`window.WifiSync.forWatch(${JSON.stringify(uid)})`),
        onChange: () => { askPage('window.WifiSync.render()'); },
        onJoin: () => { if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) mainWindow.flashFrame(true); }
    });
    wifiServer.start();
}
ipcMain.handle('wifi-status', () => wifiServer.status());
ipcMain.handle('wifi-pair', () => wifiServer.startPairing());
ipcMain.handle('wifi-pair-stop', () => wifiServer.stopPairing());
ipcMain.handle('wifi-answer', (_event, id, yes) => wifiServer.answerRequest(String(id), yes === true));
ipcMain.handle('wifi-changed', () => wifiServer.tellDevices());
ipcMain.handle('wifi-sync-all', () => wifiServer.syncAll());
ipcMain.handle('wifi-forget', (_event, id) => wifiServer.forget(String(id)));

// Opening Semestero again while it is running shows the running one: two at once would fight over the same data and the same port.
// "Semestero ME.exe" --quit closes the running one completely, for an update (scripts/update_electron_from_release.ps1). It opens no window,
// and ends only once the running one is gone: with 0, or with 1 if that took longer than 20 seconds.
const QUIT = '--quit', QUIT_WAIT_MS = 20000;
const isQuitCommand = process.argv.includes(QUIT);
// --by-the-clock opens it as the icon by the clock, without a window: after an update, if it was there before
const BY_THE_CLOCK = '--by-the-clock';
let startsByTheClock = process.argv.includes(BY_THE_CLOCK);
const getLock = () => typeof app.requestSingleInstanceLock !== 'function' || app.requestSingleInstanceLock();
const isOnlyInstance = getLock() && !isQuitCommand;
if (isOnlyInstance) {
    app.on('second-instance', (_event, argv) => { if (Array.isArray(argv) && argv.includes(QUIT)) gracefulIdleQuit('quit-command'); else if (!isQuittingOnIdle && !(Array.isArray(argv) && argv.includes(BY_THE_CLOCK))) showFromTray(); });
    app.on('before-quit', () => { isAppQuitting = true; });
} else if (isQuitCommand) {
    const from = Date.now(), check = () => { if (getLock()) app.exit(0); else if (Date.now() - from > QUIT_WAIT_MS) app.exit(1); else setTimeout(check, 300); };
    check();
} else app.quit();

// App lifecycle listeners
app.whenReady().then(() => {
    if (!isOnlyInstance) return;
    loadElectronSettings();
    startWifiServer();
    createWindow();
    if (startsByTheClock) { startsByTheClock = false; restAfterIdle('started-by-the-clock', true); }

    app.on('child-process-gone', (_event, details) => {
        if (!isQuittingOnIdle && details && details.type === 'GPU' && details.reason !== 'clean-exit') {
            setTimeout(() => verifyAndHealWindowSurface('gpu-gone'), 700);
        }
    });

    if (powerMonitor && typeof powerMonitor.on === 'function') {
        powerMonitor.on('suspend', () => {
            if (idleCloseMinutes > 0) {
                restAfterIdle('system-suspend');
            }
        });
        powerMonitor.on('resume', () => {
            lastAppActivityAt = Date.now();
            setTimeout(() => verifyAndHealWindowSurface('system-resume'), 900);
        });
        powerMonitor.on('unlock-screen', () => {
            lastAppActivityAt = Date.now();
            setTimeout(() => verifyAndHealWindowSurface('unlock-screen'), 600);
        });
    }

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    clearWindowWatchdogs();
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

// Native IPC Handler for opening links in default system browser
ipcMain.handle('open-external', async (event, url) => {
    if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:'))) {
        try {
            await shell.openExternal(url);
            return { success: true };
        } catch (err) {
            return { success: false, error: err.message };
        }
    }
    return { success: false, error: 'Invalid URL scheme' };
});
