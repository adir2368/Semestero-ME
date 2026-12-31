// A simulated device that runs the real auth_sync.js. net.online = false: no internet. net.status = 402: the cloud service refuses every call.
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const source = ['utils.js', 'auth_sync.js'].map(f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8')).join('\n'); // the page loads utils.js first

function device(cloud, stored = {}) {
    const mem = new Map(Object.entries(stored)); const calls = []; const messages = []; const net = { online: true };
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {}, appendChild() {}, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, innerHTML: '' });
    const win = {
        localStorage: { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), key: i => [...mem.keys()][i], get length() { return mem.size; } },
        sessionStorage: { getItem: () => 'true', setItem() {}, removeItem() {} }, location: { search: '?qa_health_test', protocol: 'https:', href: '' }, navigator: { onLine: true, userAgent: '' },
        document: { hidden: false, readyState: 'complete', addEventListener() {}, getElementById: id => id === 'auth-modal-content-container' ? el() : null, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), documentElement: el() },
        console: { log() {}, warn() {}, error() {} }, alert: m => messages.push(m), showToastNotification: m => messages.push(m), addEventListener() {}, setTimeout, clearTimeout, setInterval: () => ({ unref() {} }), clearInterval() {}, crypto: globalThis.crypto,
        supabase: { createClient: () => ({ rpc: async (fn, args) => { calls.push(fn); if (!net.online) throw new Error('offline'); if (net.status) return { data: null, error: { message: 'restricted' }, status: net.status }; return cloud.rpc(fn, JSON.parse(JSON.stringify(args))); } }) },
        getCleanCurriculumState: sem => ({ courses: { 104031: { status: 'locked' } }, credits: 0, gpa: 0, currentActiveSemester: sem }), AttendanceHub: undefined
    };
    win.window = win; win.globalThis = win; win.setGlobalGameState = s => { win.gameState = s; }; win.getGlobalGameState = () => win.gameState;
    // localStorage keys are listed with Object.keys in a few places
    const proxied = new Proxy(win.localStorage, { ownKeys: () => [...mem.keys()], getOwnPropertyDescriptor: (t, k) => mem.has(k) ? { enumerable: true, configurable: true, value: mem.get(k) } : undefined }); win.localStorage = proxied;
    vm.createContext(win); vm.runInContext(source, win); win.AuthSync.init();
    const edit = async change => { const s = JSON.parse(JSON.stringify(win.gameState)); change(s); s.lastModified = Date.now(); win.gameState = s; win.AuthSync.saveActiveUserState(s, { skipCloud: true }); await win.AuthSync.syncToCloud(s); };
    return { win, A: win.AuthSync, mem, calls, messages, net, edit, count: fn => calls.filter(c => c === fn).length };
}
module.exports = { device };
