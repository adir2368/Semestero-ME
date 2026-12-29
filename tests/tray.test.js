// The desktop app after the X button or a long pause: with a paired phone it moves to an icon by the clock and goes on syncing, without one it closes.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module'), { EventEmitter } = require('events');
const wait = ms => new Promise(r => setTimeout(r, ms)), load = Module._load;

async function start({ devices, first = true, locks = [first], args = [] }) {
    const seen = { quit: 0, windows: [], trays: [] }, folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tray-'));
    class Window extends EventEmitter {
        constructor(options) { super(); this.shown = options.show !== false; this.gone = false; seen.windows.push(this); this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, isDestroyed: () => false, invalidate() {}, executeJavaScript: async () => true, reloadIgnoringCache() {} }); }
        close() { let stay = false; this.emit('close', { preventDefault() { stay = true; } }); if (!stay) this.gone = true; } // the X button
        loadFile() {} isDestroyed() { return this.gone; } isVisible() { return this.shown; } isMinimized() { return false; } isFocused() { return this.shown; } hide() { this.shown = false; } show() { this.shown = true; } focus() {} destroy() { this.gone = true; }
        static getAllWindows() { return seen.windows; }
    }
    class Tray extends EventEmitter { constructor() { super(); seen.trays.push(this); } setToolTip() {} setContextMenu(menu) { this.menu = menu; } destroy() { this.gone = true; } }
    const app = Object.assign(new EventEmitter(), { setName() {}, setAppUserModelId() {}, commandLine: { appendSwitch() {} }, getPath: () => folder, whenReady: async () => {}, requestSingleInstanceLock: () => locks.length > 1 ? locks.shift() : locks[0], quit() { seen.quit++; }, exit(code) { seen.exit = code; } });
    const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0 });
    const electron = { app, BrowserWindow: Window, Tray, Menu: { setApplicationMenu() {}, buildFromTemplate: items => items }, Notification: null, ipcMain: { handle() {} }, shell: {}, powerMonitor, safeStorage: null };
    const server = { start() {}, status: () => ({ devices }), syncAll: async () => [], tellDevices() {} };
    Module._load = (name, ...rest) => name === 'electron' ? electron : name === './wifi_server' ? { createWifiServer: () => server } : load(name, ...rest);
    const argv = process.argv; process.argv = [...argv, ...args]; delete require.cache[require.resolve('../main.js')]; require('../main.js'); process.argv = argv; Module._load = load; await wait(20);
    return { ...seen, seen, app, powerMonitor };
}

(async () => {
    let a = await start({ devices: [{ kind: '' }] }); a.powerMonitor.emit('suspend'); await wait(50);
    assert.equal(a.seen.quit, 0, 'closed although a phone syncs with it'); assert.equal(a.windows[0].shown, false); assert.equal(a.trays.length, 1);
    a.powerMonitor.emit('suspend'); assert.equal(a.trays.length, 1, 'one icon only');
    a.trays[0].emit('click'); assert.equal(a.windows[0].shown, true); assert.equal(a.trays[0].gone, true);
    a.powerMonitor.emit('suspend'); a.app.emit('second-instance'); assert.equal(a.windows[0].shown, true, 'opening the app again shows the running one'); assert.equal(a.windows.length, 1);
    a.powerMonitor.emit('suspend'); a.trays[2].menu.at(-1).click(); await wait(50); assert.equal(a.seen.quit, 1, 'the icon can close the app');
    for (const devices of [[], [{ kind: 'watch' }]]) { a = await start({ devices }); a.powerMonitor.emit('suspend'); await wait(50); assert.equal(a.seen.quit, 1); assert.equal(a.trays.length, 0); }
    a = await start({ devices: [], first: false }); assert.equal(a.seen.quit, 1); assert.equal(a.windows.length, 0, 'a second copy must not open a window');
    // The X button: the same as a long pause. While the app closes, the window lets it
    a = await start({ devices: [{ kind: '' }] }); a.windows[0].close(); await wait(50); assert.equal(a.seen.quit, 0); assert.equal(a.windows[0].gone, false); assert.equal(a.windows[0].shown, false); assert.equal(a.trays.length, 1);
    a.windows[0].close(); assert.equal(a.trays.length, 1); a.trays[0].emit('click'); a.app.emit('before-quit'); a.windows[0].close(); assert.equal(a.windows[0].gone, true, 'the window must not hold back an app that closes');
    a = await start({ devices: [] }); a.windows[0].close(); await wait(50); assert.equal(a.seen.quit, 1); assert.equal(a.trays.length, 0);
    // --quit closes the running app, also from the icon, saves first and doesn't bring the window back
    a = await start({ devices: [{ kind: '' }] }); const asked = []; a.windows[0].webContents.executeJavaScript = async code => { asked.push(code); return true; }; a.windows[0].close(); await wait(20); asked.length = 0;
    a.app.emit('second-instance', {}, ['app', '--quit']); a.app.emit('second-instance', {}, ['app', '--quit']); await wait(50); assert.equal(a.seen.quit, 1); assert.equal(a.windows[0].shown, false); assert.equal(a.windows.length, 1); assert(asked.some(c => c.includes('__flushBeforeElectronIdleQuit'))); assert.equal(a.trays[0].gone, true);
    a.app.emit('second-instance', {}, ['app']); assert.equal(a.windows.length, 1, 'opening it while it closes must not bring the window back');
    // The command itself opens nothing, and ends only once the running app is gone
    a = await start({ devices: [], args: ['--quit'], locks: [false, false, true] }); assert.equal(a.seen.exit, undefined); await wait(400); assert.equal(a.seen.exit, 0); assert.equal(a.windows.length, 0);
    a = await start({ devices: [], args: ['--quit'] }); assert.equal(a.seen.exit, 0); assert.equal(a.windows.length, 0);
    console.log('Icon by the clock test passed'); process.exit(0);
})().catch(e => { console.error('✗', e.stack); process.exit(1); });
