// The desktop app after the X button or a long pause: with a paired phone it moves to an icon by the clock and goes on syncing, without one it closes.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), Module = require('module'), { EventEmitter } = require('events');
const root = path.join(__dirname, '..');
const TRAY_SIZES = [16, 20, 24, 32, 40, 48];
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readIco(file) {
    const buf = fs.readFileSync(file);
    assert.equal(buf.readUInt16LE(0), 0, file + ': bad ICO reserved field');
    assert.equal(buf.readUInt16LE(2), 1, file + ': not an ICO file');
    const count = buf.readUInt16LE(4), entries = new Map();
    for (let i = 0; i < count; i++) {
        const off = 6 + i * 16;
        const w = buf[off] || 256, h = buf[off + 1] || 256;
        assert.equal(w, h, file + ': non-square icon entry');
        const size = buf.readUInt32LE(off + 8), imgOff = buf.readUInt32LE(off + 12);
        entries.set(w, buf.subarray(imgOff, imgOff + size));
    }
    return entries;
}

function decodeRgbaPng(png, label) {
    assert(png.subarray(0, 8).equals(PNG_SIG), label + ': expected PNG payload');
    let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = -1, idats = [];
    while (pos < png.length) {
        const len = png.readUInt32BE(pos), type = png.toString('ascii', pos + 4, pos + 8);
        const data = png.subarray(pos + 8, pos + 8 + len);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0); height = data.readUInt32BE(4);
            bitDepth = data[8]; colorType = data[9];
            assert.equal(data[12], 0, label + ': interlaced PNG unsupported');
        } else if (type === 'IDAT') {
            idats.push(data);
        } else if (type === 'IEND') {
            break;
        }
        pos += 12 + len;
    }
    assert.equal(bitDepth, 8, label + ': expected 8-bit PNG');
    assert.equal(colorType, 6, label + ': expected RGBA PNG');
    const bpp = 4, stride = width * bpp, raw = zlib.inflateSync(Buffer.concat(idats));
    const out = Buffer.alloc(height * stride);
    const paeth = (a, b, c) => {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
    };
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
        for (let x = 0; x < stride; x++) {
            const left = x >= bpp ? out[dst + x - bpp] : 0;
            const up = y > 0 ? out[dst - stride + x] : 0;
            const upLeft = (y > 0 && x >= bpp) ? out[dst - stride + x - bpp] : 0;
            const v = raw[src + x];
            out[dst + x] = (filter === 0 ? v : filter === 1 ? v + left : filter === 2 ? v + up : filter === 3 ? v + ((left + up) >> 1) : filter === 4 ? v + paeth(left, up, upLeft) : (() => { throw new Error(label + ': bad PNG filter ' + filter); })()) & 0xff;
        }
    }
    return { width, height, rgba: out };
}

const wait = ms => new Promise(r => setTimeout(r, ms)), load = Module._load;

async function start({ devices, first = true, locks = [first], args = [] }) {
    const seen = { quit: 0, asked: [], windows: [], trays: [] }, folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tray-'));
    class Window extends EventEmitter {
        constructor(options) { super(); this.shown = options.show !== false; this.gone = false; seen.windows.push(this); this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, isDestroyed: () => false, invalidate() {}, executeJavaScript: async code => { seen.asked.push(code); return true; }, reloadIgnoringCache() {} }); }
        close() { let stay = false; this.emit('close', { preventDefault() { stay = true; } }); if (!stay) this.gone = true; } // the X button
        loadFile() {} isDestroyed() { return this.gone; } isVisible() { return this.shown; } isMinimized() { return false; } isFocused() { return this.shown; } hide() { this.shown = false; } show() { this.shown = true; } focus() {} destroy() { this.gone = true; }
        static getAllWindows() { return seen.windows; }
    }
    class Tray extends EventEmitter { constructor(icon) { super(); this.icon = icon; seen.trays.push(this); } setToolTip() {} setContextMenu(menu) { this.menu = menu; } destroy() { this.gone = true; } }
    const app = Object.assign(new EventEmitter(), { setName() {}, setAppUserModelId() {}, commandLine: { appendSwitch() {} }, getPath: () => folder, whenReady: async () => {}, requestSingleInstanceLock: () => locks.length > 1 ? locks.shift() : locks[0], quit() { seen.quit++; }, exit(code) { seen.exit = code; } });
    const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleTime: () => 0 });
    const electron = { app, BrowserWindow: Window, Tray, Menu: { setApplicationMenu() {}, buildFromTemplate: items => items }, Notification: null, ipcMain: { handle() {} }, shell: {}, powerMonitor, safeStorage: null };
    const server = { start() {}, status: () => ({ devices }), syncAll: async () => [], tellDevices() {}, close() { seen.closed = true; } };
    Module._load = (name, ...rest) => name === 'electron' ? electron : name === './wifi_server' ? { createWifiServer: () => server } : load(name, ...rest);
    const argv = process.argv; process.argv = [...argv, ...args]; delete require.cache[require.resolve('../main.js')]; require('../main.js'); process.argv = argv; Module._load = load; await wait(20);
    return { ...seen, seen, app, powerMonitor };
}

(async () => {
    let a = await start({ devices: [{ kind: '' }] }); a.powerMonitor.emit('suspend'); await wait(50);
    assert.equal(a.seen.quit, 0, 'closed although a phone syncs with it'); assert.equal(a.windows[0].shown, false); assert.equal(a.trays.length, 1);
    assert.equal(a.trays[0].icon, path.join(root, process.platform === 'win32' ? 'icon_tray.ico' : 'icon_small.png'), 'wrong tray icon path');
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
    assert.equal(a.seen.closed, true, 'the sync must stop too'); assert.equal(a.seen.exit, undefined); await wait(3200); assert.equal(a.seen.exit, 0, 'a program that is stuck while closing must end');
    // After an update it opens as the icon by the clock: no window, and nothing is saved before the page has its data
    a = await start({ devices: [{ kind: '' }], args: ['--by-the-clock'] }); assert.equal(a.windows.length, 1); assert.equal(a.windows[0].shown, false); assert.equal(a.trays.length, 1); assert.equal(a.seen.quit, 0); assert.equal(a.seen.asked.length, 0);
    a.app.emit('second-instance', {}, ['app', '--by-the-clock']); assert.equal(a.windows[0].shown, false); a.trays[0].emit('click'); assert.equal(a.windows[0].shown, true);
    // The command itself opens nothing, and ends only once the running app is gone
    a = await start({ devices: [], args: ['--quit'], locks: [false, false, true] }); assert.equal(a.seen.exit, undefined); await wait(400); assert.equal(a.seen.exit, 0); assert.equal(a.windows.length, 0);
    a = await start({ devices: [], args: ['--quit'] }); assert.equal(a.seen.exit, 0); assert.equal(a.windows.length, 0);
    // icon_tray.ico must carry the exact same RGBA pixels as icon.ico at the Windows tray sizes with transparent corners
    const trayIco = readIco(path.join(root, 'icon_tray.ico'));
    const taskIco = readIco(path.join(root, 'icon.ico'));
    assert.deepStrictEqual([...trayIco.keys()].sort((x, y) => x - y), TRAY_SIZES, 'icon_tray.ico must contain exact Windows tray sizes');
    for (const s of TRAY_SIZES) {
        assert(taskIco.has(s), `icon.ico missing size ${s}`);
        const trayImg = decodeRgbaPng(trayIco.get(s), `icon_tray.ico@${s}`);
        const taskImg = decodeRgbaPng(taskIco.get(s), `icon.ico@${s}`);
        assert.equal(trayImg.width, s); assert.equal(trayImg.height, s);
        assert.equal(taskImg.width, s); assert.equal(taskImg.height, s);
        assert.equal(Buffer.compare(trayImg.rgba, taskImg.rgba), 0, `icon_tray.ico@${s} must match icon.ico@${s} pixels`);
        const alphaAt = (x, y) => trayImg.rgba[(y * s + x) * 4 + 3];
        assert.deepStrictEqual([alphaAt(0, 0), alphaAt(s - 1, 0), alphaAt(0, s - 1), alphaAt(s - 1, s - 1)], [0, 0, 0, 0], `icon_tray.ico@${s} corners must be transparent`);
        assert.equal(alphaAt(s >> 1, s >> 1), 255, `icon_tray.ico@${s} center must be opaque`);
    }
    const packSrc = fs.readFileSync(path.join(root, 'scripts', 'pack_windows.js'), 'utf8');
    const ignoreMatch = packSrc.match(/const ignorePattern = String\.raw`([^`]+)`;/);
    assert(ignoreMatch, 'pack_windows.js ignorePattern not found');
    const ignoreRe = new RegExp(ignoreMatch[1]);
    assert(!ignoreRe.test('/icon_tray.ico') && !ignoreRe.test('\\icon_tray.ico'), 'pack_windows.js must not ignore icon_tray.ico');
    console.log('Icon by the clock test passed'); process.exit(0);
})().catch(e => { console.error('✗', e.stack); process.exit(1); });
