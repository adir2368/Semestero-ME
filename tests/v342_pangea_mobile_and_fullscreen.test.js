const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const uiJs = fs.readFileSync(path.join(ROOT, 'ui_enhancements.js'), 'utf8');
const hubJs = fs.readFileSync(path.join(ROOT, 'pangea_knowledge_hub.js'), 'utf8');
const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

// 1. CSS stacking hierarchy: AI modal > fullscreen reader, toast > AI modal
const fsMatch = css.match(/\.v335-reader-fullscreen\.v3312-true-fullscreen\s*\{[\s\S]*?z-index:\s*(\d+)/);
const aiMatch = css.match(/\.v340-ai-modal-overlay\s*\{[\s\S]*?z-index:\s*(\d+)\s*!important/);
const toastMatch = css.match(/#toast-container,\s*\.toast-container\s*\{[\s\S]*?z-index:\s*(\d+)\s*!important/);
assert(fsMatch, 'Missing fullscreen reader z-index');
assert(aiMatch, 'Missing AI modal z-index !important');
assert(toastMatch, 'Missing toast container z-index !important');
assert(Number(aiMatch[1]) > Number(fsMatch[1]), `AI modal z-index (${aiMatch[1]}) must exceed fullscreen reader (${fsMatch[1]})`);
assert(Number(toastMatch[1]) > Number(aiMatch[1]), `Toast z-index (${toastMatch[1]}) must exceed AI modal (${aiMatch[1]})`);
assert(css.includes('.v342-side-checklist-backdrop'), 'Missing side checklist backdrop CSS');
assert(css.includes('#v335-reader-shell .v340-reader-side-checklist'), 'Missing reader-shell overlay side checklist CSS');

// 2. Source checks
assert(uiJs.includes('id="v342-side-checklist-backdrop"'), 'Missing backdrop markup in reader body');
assert(hubJs.includes('window.loadCleanPangeaIntoIframe(iframe, cleanUrl)'), 'pangea_knowledge_hub.js must use serverless loader');
assert(serverJs.includes("window.parent.postMessage(payload, '*')"), 'server.js bridge must postMessage with wildcard targetOrigin');
assert(!uiJs.includes('if (ev.origin !== window.location.origin'), 'message listener must validate ev.source rather than ev.origin for srcdoc');

// 3. Extract and test helper functions in isolated VM contexts
function extractAssignedFn(src, globalName) {
    const marker = `window.${globalName} = `;
    const start = src.indexOf(marker);
    assert(start >= 0, `Could not find ${marker}`);
    const afterEq = src.slice(start + marker.length);
    const fnEndMarker = '\n            };\r\n';
    const fnEndMarkerLf = '\n            };\n';
    let end = afterEq.indexOf(fnEndMarker);
    if (end < 0) end = afterEq.indexOf(fnEndMarkerLf);
    assert(end >= 0, `Could not find end of ${globalName}`);
    return marker + afterEq.slice(0, end + 14);
}

const bundle = [
    extractAssignedFn(uiJs, 'hasLocalPangeaCleanEndpoint'),
    extractAssignedFn(uiJs, 'unwrapCleanPangeaUrl'),
    extractAssignedFn(uiJs, 'buildCleanPangeaProxyUrl'),
    extractAssignedFn(uiJs, 'transformCleanPangeaHtml'),
    extractAssignedFn(uiJs, 'loadCleanPangeaIntoIframe')
].join('\n');

async function runHostTest(name, loc, extraWin, mockFetch, expectLocalProxy) {
    const navigated = [];
    const win = Object.assign({
        location: loc,
        document: { body: { classList: { contains: () => false } } },
        URL,
        Map,
        Date,
        AbortController: global.AbortController,
        setTimeout,
        clearTimeout,
        fetch: mockFetch,
        navigateIframeWithoutTopHistory: (ifr, url) => navigated.push(url)
    }, extraWin);
    win.window = win;
    const ctx = vm.createContext({
        window: win,
        document: win.document,
        URL,
        Map,
        Date,
        AbortController: global.AbortController,
        setTimeout,
        clearTimeout,
        fetch: mockFetch,
        navigateIframeWithoutTopHistory: win.navigateIframeWithoutTopHistory
    });
    vm.runInContext(bundle, ctx);

    assert.strictEqual(win.hasLocalPangeaCleanEndpoint(), expectLocalProxy, `${name}: hasLocalPangeaCleanEndpoint mismatch`);
    const built = win.buildCleanPangeaProxyUrl('https://idofangbentov.uk/SLD2_008');
    if (expectLocalProxy) {
        assert(built.startsWith('/api/pangea-clean?'), `${name}: expected local proxy URL`);
    } else {
        assert.strictEqual(built, 'https://idofangbentov.uk/SLD2_008', `${name}: static/mobile must never emit /api/pangea-clean`);
    }

    const ifr = { dataset: {}, srcdoc: '', src: '', attrs: {}, removeAttribute(k) { delete this[k]; } };
    await win.loadCleanPangeaIntoIframe(ifr, 'https://idofangbentov.uk/SLD2_008#sec-1', { scrollY: 120 });
    return { ifr, navigated, win };
}

(async () => {
    const sampleHtml = '<!DOCTYPE html><html><head><title>SLD2_008</title></head><body><img class="logo" src="x"><div class="left sidebar">nav</div><article><h1>שפיר</h1></article></body></html>';
    const okFetch = async (url) => ({
        ok: true,
        status: 200,
        url,
        text: async () => sampleHtml
    });
    const failFetch = async () => { throw new Error('offline'); };

    // GitHub Pages
    const gh = await runHostTest(
        'GitHub Pages',
        { protocol: 'https:', hostname: 'adir2368.github.io', port: '', origin: 'https://adir2368.github.io' },
        {},
        okFetch,
        false
    );
    assert.strictEqual(gh.ifr.dataset.pangeaUrl, 'https://idofangbentov.uk/SLD2_008#sec-1');
    assert(gh.ifr.srcdoc.includes('<base href="https://idofangbentov.uk/SLD2_008">'), 'Missing <base> in srcdoc');
    assert(gh.ifr.srcdoc.includes('.left.sidebar, .sidebar.left, img.logo { display: none !important; }'), 'Missing clean CSS');
    assert(gh.ifr.srcdoc.includes("postMessage(payload, '*')"), 'Missing wildcard postMessage in srcdoc');
    assert(gh.ifr.srcdoc.includes('const INIT_SCROLL = 120;'), 'Missing INIT_SCROLL');
    assert(gh.ifr.srcdoc.includes('const INIT_HASH = "#sec-1";'), 'Missing INIT_HASH');

    // Android Capacitor (https://localhost with no port + window.Capacitor)
    const cap = await runHostTest(
        'Android Capacitor',
        { protocol: 'https:', hostname: 'localhost', port: '', origin: 'https://localhost' },
        { Capacitor: { isNativePlatform: () => true } },
        failFetch,
        false
    );
    assert.strictEqual(cap.navigated[0], 'https://idofangbentov.uk/SLD2_008#sec-1', 'Capacitor offline fallback must use direct Pangea URL, not /api/pangea-clean');

    // Local Node server (localhost:8081)
    const loc = await runHostTest(
        'Localhost 8081',
        { protocol: 'http:', hostname: 'localhost', port: '8081', origin: 'http://localhost:8081' },
        {},
        okFetch,
        true
    );
    assert(loc.ifr.srcdoc.includes('id="semestero-pangea-bridge"'), 'Localhost should also render clean srcdoc when CORS fetch succeeds');

    console.log('PASS: v3.4.2 Pangea mobile/Pages serverless reader, fullscreen AI modal z-index, and outside-click drawer checks all passed.');
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
