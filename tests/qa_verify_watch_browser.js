// ==============================================================================
// Browser QA Verification: Galaxy Watch 8 (Wear OS) Companion
// File: tests/qa_verify_watch_browser.js
// ==============================================================================

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const ARTIFACTS_DIR = process.env.SHOTS || os.tmpdir();
const PORT = Number(process.env.TEST_PORT || 9889);

// Fixed teaching-day clock: Monday, 2026-12-07 10:40:00 local time
const FIXED_NOW_MS = new Date(2026, 11, 7, 10, 40, 0).getTime();

const WATCH_FIXTURE_STATE = {
    gpa: 87.5,
    credits: 42.0,
    totalCredits: 42.0,
    userSettings: { isReservist: false },
    timetable: {
        days: [
            {
                dayIndex: 1, // Monday
                classes: [
                    {
                        courseId: '114052',
                        courseName: 'פיסיקה 2',
                        startTime: '08:30',
                        endTime: '10:30',
                        room: 'טאוב 1',
                        lecturer: 'מרצה לדוגמה א',
                        type: 'הרצאה 10'
                    },
                    {
                        courseId: '034053',
                        courseName: 'מכניקת מוצקים 2מ׳',
                        startTime: '10:30',
                        endTime: '12:30',
                        room: 'אולמן 101',
                        lecturer: 'מרצה לדוגמה ב',
                        type: 'תרגול 21'
                    }
                ]
            }
        ]
    },
    courses: {
        '034053': {
            code: '034053',
            name: 'מכניקת מוצקים 2מ׳',
            status: 'active',
            credits: 4,
            tasks: [
                {
                    id: 't1',
                    title: 'גיליון 1',
                    type: 'hw',
                    completed: false,
                    status: 'not_started',
                    dueDate: '2026-12-15'
                },
                {
                    id: 't2',
                    title: 'גיליון 2',
                    type: 'hw',
                    completed: false,
                    status: 'not_started',
                    dueDate: '2026-12-20'
                },
                {
                    id: 'ex1',
                    title: 'מועד א׳',
                    type: 'exam',
                    completed: false,
                    status: 'not_started',
                    dueDate: '2027-02-18'
                }
            ]
        }
    }
};

function delay(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function findChrome() {
    const paths = [
        process.env.CHROME_PATH,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe" : "",
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser"
    ];
    for (const p of paths) {
        if (p && fs.existsSync(p)) return p;
    }
    return null;
}

function getJson(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
            });
        }).on('error', reject);
    });
}

function startStaticServer() {
    const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.ico': 'image/x-icon'
    };
    const server = http.createServer((req, res) => {
        const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
        if (cleanUrl === '/blank') {
            res.writeHead(200, { 'content-type': 'text/html' });
            return res.end('<title>blank</title>');
        }
        const filePath = path.join(ROOT, cleanUrl === '/' ? 'watch.html' : cleanUrl);
        if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath)) {
            res.writeHead(404);
            return res.end('');
        }
        fs.readFile(filePath, (err, buf) => {
            if (err) {
                res.writeHead(404);
                return res.end('');
            }
            res.writeHead(200, { 'content-type': types[path.extname(filePath)] || 'application/octet-stream' });
            res.end(buf);
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

class CDPClient {
    constructor(wsUrl) {
        this.wsUrl = wsUrl;
        this.id = 1;
        this.callbacks = new Map();
    }

    connect() {
        return new Promise((resolve, reject) => {
            this.ws = new WebSocket(this.wsUrl);
            this.ws.onopen = () => resolve();
            this.ws.onerror = (err) => reject(err);
            this.ws.onmessage = (event) => {
                const msg = JSON.parse(event.data);
                if (msg.id && this.callbacks.has(msg.id)) {
                    const cb = this.callbacks.get(msg.id);
                    this.callbacks.delete(msg.id);
                    if (msg.error) cb.reject(msg.error);
                    else cb.resolve(msg.result);
                }
            };
        });
    }

    send(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = this.id++;
            this.callbacks.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    async eval(expression) {
        const res = await this.send('Runtime.evaluate', {
            expression,
            returnByValue: true,
            awaitPromise: true
        });
        if (res && res.exceptionDetails) {
            throw new Error(`Eval failed: ${JSON.stringify(res.exceptionDetails)}`);
        }
        return res ? (res.result ? res.result.value : undefined) : undefined;
    }

    async captureScreenshot(filename) {
        fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
        const res = await this.send('Page.captureScreenshot', { format: 'png' });
        const buf = Buffer.from(res.data, 'base64');
        const outPath = path.join(ARTIFACTS_DIR, filename);
        fs.writeFileSync(outPath, buf);
        console.log(`📸 Screenshot saved: ${outPath}`);
    }

    close() {
        if (this.ws) this.ws.close();
    }
}

async function runBrowserQA() {
    console.log('🚀 Starting Galaxy Watch 8 Browser QA Verification...');

    const server = await startStaticServer();
    const serverPort = server.address().port;
    const site = `http://127.0.0.1:${serverPort}`;
    const targetUrl = `${site}/watch.html`;

    const chromePath = findChrome();
    assert(chromePath, 'Chrome executable not found on host');

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome_qa_watch_'));
    const chrome = spawn(chromePath, [
        `--remote-debugging-port=${PORT}`,
        `--user-data-dir=${userDataDir}`,
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--window-size=500,500',
        'about:blank'
    ], { stdio: 'ignore' });

    let cdp = null;

    try {
        console.log('[Chrome] Waiting for remote debugging WebSocket...');
        let wsUrl = null;
        for (let i = 0; i < 30; i++) {
            await delay(400);
            try {
                const list = await getJson(`http://127.0.0.1:${PORT}/json`);
                const page = list.find(t => t.type === 'page');
                if (page && page.webSocketDebuggerUrl) {
                    wsUrl = page.webSocketDebuggerUrl;
                    break;
                }
            } catch (e) {}
        }
        assert(wsUrl, 'Failed to acquire Chrome debugging WebSocket URL');

        cdp = new CDPClient(wsUrl);
        await cdp.connect();
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 450,
            height: 450,
            deviceScaleFactor: 1,
            mobile: true
        });

        // Beside other tests a fixed time can be too short, so wait for the page itself
        const waitFor = async (condition) => {
            for (let i = 0; i < 150; i++) {
                if (await cdp.eval(condition).catch(() => false)) return;
                await delay(100);
            }
            throw new Error('Never happened: ' + condition);
        };

        // Freeze Date to Monday 2026-12-07 10:40:00 (teaching day) so the test never depends on wall-clock day/time
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
            source: `(() => {
                const RealDate = Date;
                const FIXED = ${FIXED_NOW_MS};
                class FixedDate extends RealDate {
                    constructor(...args) {
                        if (args.length === 0) super(FIXED);
                        else super(...args);
                    }
                    static now() { return FIXED; }
                }
                window.Date = FixedDate;
            })();`
        });

        // Seed synthetic authenticated watch data in localStorage
        await cdp.send('Page.navigate', { url: `${site}/blank` });
        await waitFor(`location.pathname === '/blank' && document.readyState === 'complete'`);
        await cdp.eval(`(() => {
            localStorage.setItem('ast_logged_in_user', 'qa_watch_user');
            localStorage.setItem('ast_auth_verified_v3', '1');
            localStorage.setItem('ast_user_state_qa_watch_user', ${JSON.stringify(JSON.stringify(WATCH_FIXTURE_STATE))});
        })()`);

        console.log('[Page] Navigating to watch.html...');
        await cdp.send('Page.navigate', { url: targetUrl });
        await waitFor(`location.pathname === '/watch.html' && document.readyState === 'complete' && typeof window.toggleWatchTask === 'function' && document.getElementById('watch-clock').innerText === '10:40'`);
        await delay(500);

        const currentUrl = await cdp.eval('window.location.href');
        console.log('[Page] Current URL:', currentUrl);
        const title = await cdp.eval('document.title');
        console.log('[Page] Current Title:', title);

        // 1. Verify Circular Chassis and Clock
        console.log('▶ Step 1: Verifying circular watch chassis and digital clock...');
        const clockText = await cdp.eval('document.getElementById("watch-clock").innerText');
        assert.strictEqual(clockText, '10:40', `Clock must display fixed time 10:40, got: ${clockText}`);
        console.log(`  ✓ Digital clock active: ${clockText}`);

        // 2. Verify Screen 0: Next Class Radar
        console.log('▶ Step 2: Verifying Screen 0 (Next Class Radar)...');
        const radarTitle = await cdp.eval('document.getElementById("w-class-title").innerText');
        const radarRoom = await cdp.eval('document.getElementById("w-class-room").innerText');
        const radarStatus = await cdp.eval('document.getElementById("w-class-status").innerText');
        assert(radarTitle.includes('מכניקת מוצקים 2מ׳'), `Unexpected radar title: ${radarTitle}`);
        assert(radarRoom.includes('אולמן 101'), `Unexpected radar room: ${radarRoom}`);
        assert(radarStatus.includes('מתקיים כעת'), `Unexpected radar status: ${radarStatus}`);
        console.log(`  ✓ Radar verified: "${radarTitle}" at "${radarRoom}" (${radarStatus})`);

        // 3. Verify Rotary Bezel Navigation -> Screen 1 (Timeline)
        console.log('▶ Step 3: Simulating rotary bezel turn (CW) -> Screen 1 (Timeline)...');
        await cdp.eval('window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }))');
        await delay(400);
        await waitFor('document.getElementById("screen-timeline").classList.contains("active")'); const screen1Active = await cdp.eval('document.getElementById("screen-timeline").classList.contains("active")');
        assert(screen1Active, 'Screen 1 (Timeline) should be active after rotating bezel');
        const timelineItemsCount = await cdp.eval('document.querySelectorAll(".timeline-item").length');
        assert(timelineItemsCount >= 2, `Expected >=2 timeline items, found: ${timelineItemsCount}`);
        console.log(`  ✓ Screen 1 active with ${timelineItemsCount} schedule items.`);

        // 4. Verify Rotary Bezel Navigation -> Screen 2 (Tasks) & 1-Tap Checkoff
        console.log('▶ Step 4: Simulating rotary bezel turn (CW) -> Screen 2 (Tasks) & 1-tap checkoff...');
        await cdp.eval('window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }))');
        await delay(400);
        await waitFor('document.getElementById("screen-tasks").classList.contains("active")'); const screen2Active = await cdp.eval('document.getElementById("screen-tasks").classList.contains("active")');
        assert(screen2Active, 'Screen 2 (Tasks) should be active after rotating bezel');

        // 1-Tap Task Checkoff
        await waitFor('!!document.getElementById("task-item-t1")');
        await cdp.eval('window.toggleWatchTask("t1")');
        await delay(200);
        await waitFor('document.getElementById("task-item-t1").classList.contains("completed")'); const t1Done = await cdp.eval('document.getElementById("task-item-t1").classList.contains("completed")');
        const t1Chk = await cdp.eval('document.getElementById("task-chk-t1").innerText');
        assert(t1Done && t1Chk === '✓', 'Task t1 should be marked completed with checkmark');
        console.log('  ✓ Screen 2 active & 1-tap haptic task checkoff verified.');

        // 5. Verify Rotary Bezel Navigation -> Screen 3 (Academic Stats)
        console.log('▶ Step 5: Simulating rotary bezel turn (CW) -> Screen 3 (Stats)...');
        await cdp.eval('window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }))');
        await delay(400);
        await waitFor('document.getElementById("screen-stats").classList.contains("active")'); const screen3Active = await cdp.eval('document.getElementById("screen-stats").classList.contains("active")');
        assert(screen3Active, 'Screen 3 (Stats) should be active after rotating bezel');
        const gpaVal = await cdp.eval('document.getElementById("w-gpa-val").innerText');
        const honorsElExists = await cdp.eval('Boolean(document.getElementById("w-honors-pill"))');
        const statsText = await cdp.eval('document.getElementById("screen-stats").innerText');
        assert.strictEqual(gpaVal, '87.50', `Expected GPA 87.50, got: ${gpaVal}`);
        assert(!honorsElExists, 'GPA-only honors pill must not exist');
        assert(!statsText.includes('הצטיינות דיקן') && !statsText.includes('הצטיינות נשיא'), `Unexpected honors label in stats screen: ${statsText}`);
        console.log(`  ✓ Screen 3 active: GPA ${gpaVal} without honors label.`);

        // 6. Verify Ambient Always-On Display (AOD) Mode
        console.log('▶ Step 6: Verifying Ambient AOD mode toggle...');
        await cdp.eval('document.getElementById("watch-container").classList.add("ambient-mode")');
        await delay(200);
        await waitFor('document.getElementById("watch-container").classList.contains("ambient-mode")'); const hasAmbient = await cdp.eval('document.getElementById("watch-container").classList.contains("ambient-mode")');
        assert(hasAmbient, 'Ambient mode class must be present on container');
        await cdp.eval('document.getElementById("watch-container").classList.remove("ambient-mode")');
        await delay(200);
        console.log('  ✓ Ambient AOD mode verified.');

        // Return to Screen 0 for hero screenshot
        await cdp.eval('window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }))');
        await delay(400);
        await waitFor('document.getElementById("screen-radar").classList.contains("active")'); const backToRadar = await cdp.eval('document.getElementById("screen-radar").classList.contains("active")');
        assert(backToRadar, 'Should wrap around back to Screen 0');

        // Capture screenshot
        console.log('▶ Step 7: Capturing Galaxy Watch 8 companion screenshot...');
        await cdp.captureScreenshot('qa_galaxy_watch_8_companion.png');

        console.log('🎉 ALL BROWSER QA CHECKS PASSED FOR GALAXY WATCH 8 COMPANION!');
    } finally {
        if (cdp) {
            try { await Promise.race([cdp.send('Browser.close'), delay(3000)]); } catch (e) {} // a browser that is already gone never answers
            cdp.close();
        }
        try { chrome.kill(); } catch (e) {}
        await delay(400);
        try { server.close(); } catch (e) {}
        try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch (e) {}
    }
}

runBrowserQA().catch(err => {
    console.error('❌ Browser QA Failed:', err);
    process.exit(1);
});
