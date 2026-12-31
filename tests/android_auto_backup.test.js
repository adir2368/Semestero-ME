// Android Auto Backup: manifest/XML rules, AutoBackupStore.java, android_backup.js allowlist/no-overwrite guarantees, and cloud-return merge.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { createCloudDb } = require('./helpers/cloud_db');

const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const copy = (v) => JSON.parse(JSON.stringify(v));

const FORBIDDEN_KEYS = [
    'semestero_byok_ai_config',
    'ast_cloud_session_v1',
    'ast_device_auth_nonce_v3',
    'ast_auth_verified_v3',
    'ast_logged_in_user',
    'ast_is_developer_device',
    'ast_auth_lockout_state_v1',
    'github_gist_token',
    'academic_skill_tree_github_token',
    'ast_supabase_config',
    'semestero_wifi_pair',
    'semestero_wifi_host',
    'semestero_wifi_base_u1_pc1',
    'semestero_wifi_history_u1',
    'ast_cheesefork_groups_cache_v1',
    'semestero_ai_gemini_models_v1',
    'ast_l1_dashboard_snapshot',
    'ast_cloud_updated_at_guest',
    'ast_cloud_updated_at_st_offline',
    'semestero_own_photo_guest',
    'semestero_last_change',
    'semestero_v341_sync_ts',
    'ast_outage_notice_at',
    'ast_new_password_later_u1'
];

function createFakeStorage(initial = {}) {
    const mem = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
    const proto = {
        get length() { return mem.size; },
        getItem(k) { return mem.has(String(k)) ? mem.get(String(k)) : null; },
        setItem(k, v) { mem.set(String(k), String(v)); },
        removeItem(k) { mem.delete(String(k)); },
        clear() { mem.clear(); },
        key(i) { return [...mem.keys()][i] || null; }
    };
    const obj = Object.create(proto);
    const proxied = new Proxy(obj, {
        ownKeys: () => [...mem.keys()],
        getOwnPropertyDescriptor: (t, k) => (mem.has(k) ? { enumerable: true, configurable: true, value: mem.get(k) } : undefined)
    });
    return { mem, proto, storage: proxied };
}

function createBackupSandbox({ stored = {}, backupBox, cloud = null, includeAuthSync = false }) {
    const { mem, proto, storage } = createFakeStorage(stored);
    const calls = [];
    const messages = [];
    const net = { online: true, status: 0 };
    const bridgeCalls = { peeks: 0, reads: 0, writes: 0, clears: 0 };

    const domEls = new Map();
    const el = (id = '') => {
        const classes = new Set();
        const node = {
            id,
            style: {},
            children: [],
            classList: {
                add: (...cs) => cs.forEach((c) => classes.add(c)),
                remove: (...cs) => cs.forEach((c) => classes.delete(c)),
                toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c)
            },
            addEventListener() {},
            appendChild(child) { node.children.push(child); },
            insertAdjacentHTML() {},
            querySelector: () => null,
            querySelectorAll: () => [],
            setAttribute() {},
            remove() { if (id) domEls.delete(id); },
            innerHTML: '',
            textContent: ''
        };
        return node;
    };
    domEls.set('auth-modal-content-container', el('auth-modal-content-container'));
    domEls.set('auth-modal', el('auth-modal'));

    function StorageCtor() {}
    StorageCtor.prototype = proto;

    const win = {
        Storage: StorageCtor,
        localStorage: storage,
        sessionStorage: { getItem: () => 'true', setItem() {}, removeItem() {} },
        location: { search: '?qa_health_test', protocol: 'https:', href: '' },
        navigator: { onLine: true, userAgent: '' },
        document: {
            hidden: false,
            readyState: 'complete',
            addEventListener() {},
            getElementById: (id) => domEls.get(id) || null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: el,
            body: el('body'),
            documentElement: el('html')
        },
        console: { log() {}, warn() {}, error() {} },
        alert: (m) => messages.push(m),
        showToastNotification: (m) => messages.push(m),
        addEventListener() {},
        setTimeout,
        clearTimeout,
        setInterval: () => ({ unref() {} }),
        clearInterval() {},
        crypto: globalThis.crypto,
        TextEncoder: globalThis.TextEncoder,
        getCleanCurriculumState: (sem) => ({ courses: { 104031: { status: 'locked', tasks: [] } }, credits: 0, gpa: 0, currentActiveSemester: sem, lastModified: 0 }),
        SemesteroWidgetBridge: {
            autoBackupSavedAt() {
                bridgeCalls.peeks += 1;
                if (!backupBox.json) return '0';
                const m = backupBox.json.match(/"savedAt"\s*:\s*(\d{1,16})/);
                return m ? m[1] : '0';
            },
            autoBackupRead() { bridgeCalls.reads += 1; return backupBox.json || ''; },
            autoBackupWrite(json) {
                bridgeCalls.writes += 1;
                if (backupBox.failWrites) return false;
                if (backupBox.json === json) return false;
                backupBox.json = String(json);
                return true;
            },
            autoBackupClear() {
                bridgeCalls.clears += 1;
                backupBox.json = '';
            }
        }
    };
    if (cloud) {
        win.supabase = {
            createClient: () => ({
                rpc: async (fn, args) => {
                    calls.push(fn);
                    if (!net.online) throw new Error('offline');
                    if (net.status) return { data: null, error: { message: 'restricted' }, status: net.status };
                    return cloud.rpc(fn, JSON.parse(JSON.stringify(args)));
                }
            })
        };
    }
    win.window = win;
    win.globalThis = win;
    win.setGlobalGameState = (s) => { win.gameState = s; };
    win.getGlobalGameState = () => win.gameState;

    vm.createContext(win);
    vm.runInContext(read('android_backup.js'), win);
    if (includeAuthSync) {
        vm.runInContext(read('auth_sync.js'), win);
        win.AuthSync.init();
    }
    const edit = async (change) => {
        const s = copy(win.gameState);
        change(s);
        s.lastModified = Date.now();
        win.gameState = s;
        win.AuthSync.saveActiveUserState(s, { skipCloudSync: true });
        await win.AuthSync.syncToCloud(s);
        win.AndroidBackup.saveNow();
    };
    return { win, mem, calls, messages, net, bridgeCalls, edit, count: (fn) => calls.filter((c) => c === fn).length };
}

function testManifestAndWiring() {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    const backupRules = read('android/app/src/main/res/xml/backup_rules.xml');
    const extractRules = read('android/app/src/main/res/xml/data_extraction_rules.xml');
    const mainJava = read('android/app/src/main/java/com/technion/semestero/MainActivity.java');
    const indexHtml = read('index.html');
    const swJs = read('sw.js');
    const buildMobile = read('scripts/build_mobile_dist.js');
    const pkg = JSON.parse(read('package.json'));
    const gradle = read('android/app/build.gradle');

    assert(manifest.includes('android:allowBackup="true"'), 'allowBackup must be true');
    assert(manifest.includes('android:fullBackupContent="@xml/backup_rules"'), 'Missing fullBackupContent');
    assert(manifest.includes('android:dataExtractionRules="@xml/data_extraction_rules"'), 'Missing dataExtractionRules');

    for (const [name, xml] of [['backup_rules.xml', backupRules], ['data_extraction_rules.xml', extractRules]]) {
        assert(xml.includes('<include domain="file" path="auto_backup" />'), `${name} must include only auto_backup dir`);
        for (const forbidden of ['app_webview', 'sharedpref', 'database', 'domain="root"', 'domain="external"', 'domain="device_file"', 'domain="device_sharedpref"']) {
            assert(!xml.includes(forbidden), `${name} must not include ${forbidden}`);
        }
    }
    assert(extractRules.includes('<cloud-backup>') && extractRules.includes('<device-transfer>'), 'data_extraction_rules.xml must configure cloud-backup and device-transfer');
    assert(mainJava.includes('autoBackupRead()') && mainJava.includes('autoBackupWrite(String json)') && mainJava.includes('autoBackupClear()'), 'MainActivity missing AutoBackup bridge methods');
    assert(indexHtml.indexOf('safe_storage.js') < indexHtml.indexOf('android_backup.js'), 'android_backup.js must load after safe_storage.js');
    assert(swJs.includes("'./android_backup.js'"), 'sw.js must cache android_backup.js');
    assert(buildMobile.includes("'android_backup.js'"), 'build_mobile_dist.js must copy android_backup.js');
    assert.strictEqual(pkg.version, '4.2.1', 'Do not bump version on task branch');
    assert(gradle.includes('versionCode 223') && gradle.includes('versionName "4.2.1"'), 'Do not bump Android version on task branch');
    console.log('✓ manifest, XML rules, bridge, and wiring verified');
}

function testAutoBackupStoreJava() {
    if (spawnSync('javac', ['-version']).status !== 0) {
        console.log('SKIPPED Java check: javac not found');
        return;
    }
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-backup-java-'));
    const env = { ...process.env };
    delete env.JAVA_TOOL_OPTIONS;
    fs.writeFileSync(path.join(out, 'Check.java'), `package com.technion.semestero;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
public class Check {
    static void check(boolean ok, String what) {
        if (!ok) { System.out.println("FAILED: " + what); System.exit(1); }
    }
    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory("abstore").toFile();
        String okJson = "{\\"version\\":1,\\"savedAt\\":12345,\\"settings\\":{\\"updatedAt\\":12,\\"values\\":{\\"theme\\":\\"light\\"}},\\"accounts\\":{}}";
        check(AutoBackupStore.read(dir).equals(""), "missing file returns empty string");
        check(AutoBackupStore.peekSavedAt(dir) == 0L, "missing file peekSavedAt returns 0");
        check(AutoBackupStore.write(dir, okJson), "first valid write returns true");
        check(AutoBackupStore.peekSavedAt(dir) == 12345L, "peekSavedAt returns exact savedAt");
        check(!AutoBackupStore.write(dir, okJson), "identical write returns false");
        check(AutoBackupStore.read(dir).equals(okJson), "read returns written snapshot");
        check(new File(dir, "auto_backup/snapshot.json").isFile(), "snapshot lives under auto_backup/");
        check(!new File(dir, "auto_backup/auto_backup.tmp").exists(), "temp file must not live inside auto_backup/");
        check(!AutoBackupStore.tempFile(dir).exists(), "temp file removed after atomic move");

        check(!AutoBackupStore.write(dir, "not json"), "rejects invalid JSON");
        check(!AutoBackupStore.write(dir, "{\\"version\\":2,\\"accounts\\":{}}"), "rejects wrong version");
        String[] secrets = {
            "semestero_byok_ai_config", "ast_cloud_session_v1", "ast_device_auth_nonce_v3",
            "ast_auth_verified_v3", "semestero_wifi_pair", "semestero_wifi_host",
            "passwordHash", "account_password", "account_password_hash",
            "github_gist_token", "academic_skill_tree_github_token", "ast_supabase_config"
        };
        for (String s : secrets) {
            String bad = "{\\"version\\":1,\\"leak\\":{\\"" + s + "\\":\\"x\\"}}";
            check(!AutoBackupStore.isSafeSnapshot(bad), "rejects secret marker: " + s);
            check(!AutoBackupStore.write(dir, bad), "refuses write containing: " + s);
        }
        StringBuilder huge = new StringBuilder("{\\"version\\":1,\\"pad\\":\\"");
        for (int i = 0; i < AutoBackupStore.MAX_BYTES + 100; i++) huge.append('a');
        huge.append("\\"}");
        check(!AutoBackupStore.isSafeSnapshot(huge.toString()), "rejects snapshot over 20 MB");

        check(AutoBackupStore.read(dir).equals(okJson), "rejected writes preserve previous good snapshot");
        check(AutoBackupStore.clear(dir), "clear removes snapshot");
        check(AutoBackupStore.peekSavedAt(dir) == 0L, "peekSavedAt returns 0 after clear");
        check(!AutoBackupStore.clear(dir), "second clear returns false");
        check(AutoBackupStore.read(dir).equals(""), "read empty after clear");
        dir.delete();
        System.out.println("✓ AutoBackupStore.java checks passed");
    }
}`);
    try {
        for (const [tool, args] of [
            ['javac', ['-encoding', 'UTF-8', '-d', out, path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/AutoBackupStore.java'), path.join(out, 'Check.java')]],
            ['java', ['-cp', out, 'com.technion.semestero.Check']]
        ]) {
            const res = spawnSync(tool, args, { encoding: 'utf8', env });
            if (res.stdout) process.stdout.write(res.stdout);
            assert.strictEqual(res.status, 0, res.stderr || res.stdout);
        }
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
}

function testGuestBackupRestoreAndIsolation() {
    const backupBox = { json: '' };
    const guestState = {
        lastModified: 1700000005000,
        targetGpa: 91.5,
        gpa: 88.2,
        credits: 12,
        courses: {
            104041: { code: '104041', name: 'חדו"א 1', grade: 93, status: 'mastered', tasks: [{ id: 't1', title: 'גיליון 1', completed: true, status: 'done' }] },
            114051: { code: '114051', name: 'פיסיקה 1', status: 'active', tasks: [{ id: 't2', title: 'הגשה 2', completed: false, status: 'not_started' }] }
        },
        account_password: 'should_never_be_backed_up',
        account_password_hash: 'hash_never_backed_up',
        passwordHash: 'pw_never_backed_up',
        usageTelemetry: { clicks: 99 }
    };
    const initial = {
        ast_logged_in_user: 'guest',
        ast_user_state_guest: JSON.stringify(guestState),
        theme: 'light',
        semestero_a11y_prefs: JSON.stringify({ largeText: true, highContrast: false }),
        semestero_show_office_hours: 'false',
        semestero_local_settings_updated_at: '1700000005000',
        ast_course_wishlist_v1_guest: JSON.stringify(['104031']),
        semestero_v340_study_state_guest: JSON.stringify({ notes: { p1: 'hello' } }),
        // Secrets & caches that MUST NOT enter snapshot.json
        semestero_byok_ai_config: JSON.stringify({ provider: 'gemini', apiKey: 'AIzaSECRET_KEY', at: 5 }),
        ast_cloud_session_v1: JSON.stringify({ uid: 'u1', token: 'tok-secret' }),
        ast_device_auth_nonce_v3: 'nonce-secret',
        ast_auth_verified_v3: JSON.stringify({ uid: 'u1', sig: 'sig-secret' }),
        ast_is_developer_device: 'true',
        ast_auth_lockout_state_v1: JSON.stringify({ failedCount: 2 }),
        github_gist_token: 'ghp_secret',
        academic_skill_tree_github_token: 'ghp_secret2',
        ast_supabase_config: JSON.stringify({ url: 'https://x', anonKey: 'k' }),
        semestero_wifi_pair: JSON.stringify([{ pcId: 'p1', key: 'wifi-key-secret' }]),
        semestero_wifi_host: JSON.stringify({ id: 'h1', key: 'host-key-secret' }),
        semestero_wifi_base_u1_pc1: JSON.stringify([{ id: 'b1' }]),
        semestero_wifi_history_u1: JSON.stringify({}),
        ast_cheesefork_groups_cache_v1: JSON.stringify({ huge: 'cache' }),
        semestero_ai_gemini_models_v1: JSON.stringify({ models: ['gemini'] }),
        ast_l1_dashboard_snapshot: JSON.stringify({ gpa: 88.2 }),
        ast_cloud_updated_at_guest: '2026-12-01T00:00:00Z',
        semestero_own_photo_guest: 'data:image/jpeg;base64,AAA',
        semestero_last_change: '123',
        semestero_v341_sync_ts: '{}',
        ast_outage_notice_at: '123',
        ast_new_password_later_u1: '123'
    };

    const dev1 = createBackupSandbox({ stored: initial, backupBox });
    assert.strictEqual(dev1.win.AndroidBackup.saveNow(), true, 'Snapshot must be written');
    assert(backupBox.json.length > 0 && backupBox.json.length < 20000, 'Snapshot must be small and non-empty');
    for (const k of FORBIDDEN_KEYS) {
        assert(!backupBox.json.includes(k), `Secret/cache key leaked into backup: ${k}`);
    }
    for (const secretVal of ['AIzaSECRET_KEY', 'tok-secret', 'nonce-secret', 'sig-secret', 'ghp_secret', 'wifi-key-secret', 'host-key-secret', 'should_never_be_backed_up', 'hash_never_backed_up', 'pw_never_backed_up']) {
        assert(!backupBox.json.includes(secretVal), `Secret value leaked into backup: ${secretVal}`);
    }

    // Uninstall + reinstall: fresh empty localStorage, only backupBox.json survives
    const dev2 = createBackupSandbox({ stored: {}, backupBox });
    const restoredGuest = JSON.parse(dev2.mem.get('ast_user_state_guest') || 'null');
    assert(restoredGuest, 'Guest state must restore automatically on boot');
    assert.strictEqual(restoredGuest.courses['104041'].grade, 93);
    assert.strictEqual(restoredGuest.courses['104041'].status, 'mastered');
    assert.strictEqual(restoredGuest.courses['114051'].tasks[0].title, 'הגשה 2');
    assert.strictEqual(restoredGuest.targetGpa, 91.5);
    assert.strictEqual(dev2.mem.get('theme'), 'light');
    assert.deepStrictEqual(JSON.parse(dev2.mem.get('semestero_a11y_prefs')), { largeText: true, highContrast: false });
    assert.strictEqual(dev2.mem.get('semestero_show_office_hours'), 'false');
    assert.deepStrictEqual(JSON.parse(dev2.mem.get('ast_course_wishlist_v1_guest')), ['104031']);
    assert.deepStrictEqual(JSON.parse(dev2.mem.get('semestero_v340_study_state_guest')), { notes: { p1: 'hello' } });
    for (const k of FORBIDDEN_KEYS) {
        assert.strictEqual(dev2.mem.get(k), undefined, `Secret/cache key must not exist after restore: ${k}`);
    }
    console.log('✓ guest courses/grades/tasks/settings restored and all secrets/caches excluded');

    // Never overwrite newer local data or newer local settings
    const newerLocal = copy(guestState);
    newerLocal.lastModified = 1700009999000;
    newerLocal.courses['104041'].grade = 99;
    newerLocal.targetGpa = 95;
    const dev3 = createBackupSandbox({
        stored: {
            ast_logged_in_user: 'guest',
            ast_user_state_guest: JSON.stringify(newerLocal),
            theme: 'dark',
            semestero_local_settings_updated_at: '1700009999000'
        },
        backupBox
    });
    const afterBoot = JSON.parse(dev3.mem.get('ast_user_state_guest'));
    assert.strictEqual(afterBoot.courses['104041'].grade, 99, 'Older backup must not overwrite newer local grade');
    assert.strictEqual(afterBoot.targetGpa, 95, 'Older backup must not overwrite newer local targetGpa');
    assert.strictEqual(dev3.mem.get('theme'), 'dark', 'Older backup must not overwrite newer local setting');

    // Re-launching again with already-restored backup does not re-apply old settings
    dev2.mem.set('theme', 'dark');
    const dev2Again = createBackupSandbox({ stored: Object.fromEntries(dev2.mem), backupBox });
    assert.strictEqual(dev2Again.mem.get('theme'), 'dark', 'Already-restored backup must not overwrite later setting change');
    console.log('✓ older backup never overwrites newer local state or settings');

    // Factory reset (localStorage.clear()) clears the backup snapshot too
    const writesBeforeClear = dev2Again.bridgeCalls.clears;
    dev2Again.win.localStorage.clear();
    assert.strictEqual(dev2Again.bridgeCalls.clears, writesBeforeClear + 1, 'localStorage.clear() must call autoBackupClear');
    assert.strictEqual(backupBox.json, '', 'Backup file must be empty after clear');
    console.log('✓ localStorage.clear() wipes Auto Backup snapshot');
}

function testGuestBootPreservesLoggedInBackup() {
    const backupBox = { json: '' };
    const studentState = {
        lastModified: 1700000010000,
        gpa: 85,
        courses: { 104031: { code: '104031', grade: 85, status: 'mastered', tasks: [] } }
    };
    const dev1 = createBackupSandbox({
        stored: {
            ast_logged_in_user: 'st_keep',
            ast_auth_verified_v3: JSON.stringify({ uid: 'st_keep', sig: 'x' }),
            ast_device_auth_nonce_v3: '1234567890123456',
            ast_user_state_st_keep: JSON.stringify(studentState),
            ast_profile_st_keep: JSON.stringify({ id: 'st_keep', name: 'Student Keep', email: 'k@x.com', passwordHash: 'secret-hash' })
        },
        backupBox,
        includeAuthSync: false
    });
    // Manually seed snapshot with student account (simulating backup taken while logged in)
    const snap = {
        version: 1,
        savedAt: 1700000010000,
        settings: { updatedAt: 1700000010000, values: { theme: 'light' } },
        accounts: {
            st_keep: { savedAt: 1700000010000, state: studentState, profile: { id: 'st_keep', name: 'Student Keep', email: 'k@x.com' }, extras: {} }
        }
    };
    backupBox.json = JSON.stringify(snap);

    // Reinstall opens as guest and changes a setting + saves guest state
    const dev2 = createBackupSandbox({ stored: {}, backupBox });
    assert.strictEqual(dev2.mem.get('ast_user_state_st_keep'), undefined, 'Must NOT materialize logged-in account while guest');
    dev2.win.localStorage.setItem('theme', 'dark');
    dev2.win.localStorage.setItem('ast_user_state_guest', JSON.stringify({ lastModified: 1700000020000, courses: { 104031: { status: 'locked', tasks: [] } } }));
    dev2.win.AndroidBackup.saveNow();

    const parsed = JSON.parse(backupBox.json);
    assert(parsed.accounts.st_keep, 'Guest boot save must preserve backed-up logged-in student account');
    assert.strictEqual(parsed.accounts.st_keep.state.courses['104031'].grade, 85);
    assert.strictEqual(parsed.settings.values.theme, 'dark');
    assert(!backupBox.json.includes('secret-hash'), 'passwordHash must never appear in backup');
    console.log('✓ guest boot keeps logged-in account backup intact without leaking it to guest');
}

async function testCloudReturnIntegration() {
    const start = {
        credits: 7,
        gpa: 80,
        lastModified: 1000,
        currentActiveSemester: 3,
        courses: {
            104031: { status: 'active', tasks: [{ id: 'hw1', title: 'hw1', completed: false }] },
            104032: { status: 'active', tasks: [] }
        },
        customCalendarEvents: [],
        attendance: { records: {}, updatedAt: 1 },
        examPrep: { updatedAt: 1 },
        userSettings: { theme: 'dark', size: 1 },
        pastExamsBank: {},
        miluimDays: {},
        degreePlan: [{ id: 1, courses: ['104031'] }],
        degreePlanUpdatedAt: 1,
        courseGradeSimulators: {}
    };
    const names = ['offline', 'pc_newer', 'unchanged'];
    const cloud = await createCloudDb({
        students: names.map((n) => ({ id: 'st_' + n, name: 'S ' + n, email: n + '@x.com', password: 'pass-' + n, state: copy(start) }))
    });
    await cloud.close();

    const row = async (n) => (await cloud.db.query('select state_json, updated_at from public.user_states where user_id=$1', ['st_' + n])).rows[0];
    const login = async (n, backupBox, cloudRef = cloud) => {
        const d = createBackupSandbox({ stored: {}, backupBox, cloud: cloudRef, includeAuthSync: true });
        assert.strictEqual(await d.win.AuthSync.loginWithPassword(n + '@x.com', 'pass-' + n), true);
        return d;
    };
    const waitsForUpload = async (n, check) => {
        for (let i = 0; i < 60; i++) {
            const s = (await row(n)).state_json;
            if (check(s)) return s;
            await wait(150);
        }
        assert.fail('Offline change from backup never reached cloud for ' + n);
    };

    // Case 1: Offline edit -> backed up -> reinstall (fresh localStorage, no login token) -> cloud returns -> login -> merged & uploaded
    const box1 = { json: '' };
    const d1 = await login('offline', box1);
    d1.net.status = 402;
    await d1.edit((s) => {
        s.courses['104031'].grade = 94;
        s.courses['104031'].status = 'mastered';
        s.courses['104031'].tasks.push({ id: 'hw_off', title: 'offline hw', completed: false });
        s.userSettings.theme = 'light';
    });
    assert(box1.json.includes('hw_off') && !box1.json.includes('ast_cloud_session_v1'), 'Offline edit backed up without login token');
    // Reinstall on clean device (only box1 survives), cloud is back
    const d1Reinstalled = await login('offline', box1);
    assert.strictEqual(d1Reinstalled.win.gameState.courses['104031'].grade, 94);
    assert(d1Reinstalled.win.gameState.courses['104031'].tasks.some((t) => t.id === 'hw_off'));
    assert.strictEqual(d1Reinstalled.win.gameState.userSettings.theme, 'light');
    const uploaded1 = await waitsForUpload('offline', (s) => s.courses['104031'].grade === 94 && s.courses['104031'].tasks.some((t) => t.id === 'hw_off') && s.userSettings.theme === 'light');
    assert.strictEqual(uploaded1.userSettings.theme, 'light');
    console.log('✓ cloud return: offline backed-up changes survive reinstall, merge, and upload');

    // Case 2: Phone has older backup with offline edit on 104031; PC saves newer edit to 104032 and theme -> PC wins on theme, phone offline edit kept!
    const box2 = { json: '' };
    const phone = await login('pc_newer', box2);
    const pc = await login('pc_newer', { json: '' });
    phone.net.status = 402;
    await phone.edit((s) => {
        s.pastExamsBank.phone = 1;
        s.userSettings.theme = 'phone-old';
    });
    await wait(30);
    await pc.edit((s) => {
        s.courses['104032'].grade = 89;
        s.courses['104032'].status = 'mastered';
        s.pastExamsBank.pc = 1;
        s.userSettings.theme = 'pc-newer';
    });
    // Wait for PC upload to finish
    await waitsForUpload('pc_newer', (s) => s.courses['104032'].grade === 89 && s.userSettings.theme === 'pc-newer');
    // Phone reinstalls from older backup and logs in
    const phoneReinstalled = await login('pc_newer', box2);
    assert.strictEqual(phoneReinstalled.win.gameState.courses['104032'].grade, 89, 'Newer cloud grade must win');
    assert.strictEqual(phoneReinstalled.win.gameState.userSettings.theme, 'pc-newer', 'Newer cloud setting must win');
    assert.strictEqual(phoneReinstalled.win.gameState.pastExamsBank.phone, 1, 'Non-conflicting offline phone edit kept');
    assert.strictEqual(phoneReinstalled.win.gameState.pastExamsBank.pc, 1, 'Cloud edit kept');
    await waitsForUpload('pc_newer', (s) => s.pastExamsBank.phone === 1 && s.pastExamsBank.pc === 1 && s.courses['104032'].grade === 89 && s.userSettings.theme === 'pc-newer');
    console.log('✓ cloud return: newer cloud edits win while non-conflicting backed-up edits survive');

    // Case 3: Nothing changed since backup -> reinstall + login -> zero redundant sem_save upload
    const box3 = { json: '' };
    const u0 = await login('unchanged', box3);
    u0.win.AndroidBackup.saveNow();
    const u1 = await login('unchanged', box3);
    await waitsForUpload('unchanged', (s) => Array.isArray(s.deletedTaskIds));
    u1.win.AndroidBackup.saveNow();
    const beforeAt = (await row('unchanged')).updated_at.getTime();
    const u2 = await login('unchanged', box3);
    await wait(1600);
    assert.strictEqual(u2.count('sem_save'), 0, 'Unchanged restored backup must not trigger redundant sem_save');
    assert.strictEqual((await row('unchanged')).updated_at.getTime(), beforeAt);
    console.log('✓ cloud return: unchanged backup triggers zero redundant uploads');
}

function testRemovedSettingAndStartupFastPath() {
    const backupBox = { json: '' };
    const guestState = {
        lastModified: 1700000005000,
        courses: { 104031: { code: '104031', status: 'active', tasks: [] } }
    };
    const dev = createBackupSandbox({
        stored: {
            ast_logged_in_user: 'guest',
            ast_user_state_guest: JSON.stringify(guestState),
            theme: 'light',
            semestero_tasks_filters_v1: '{"status":"open"}',
            semestero_local_settings_updated_at: '1700000005000'
        },
        backupBox
    });
    assert.strictEqual(dev.win.AndroidBackup.saveNow(), true);
    assert.strictEqual(JSON.parse(backupBox.json).settings.values.semestero_tasks_filters_v1, '{"status":"open"}');

    // Remove the setting on device -> must be removed from snapshot.json too
    dev.win.localStorage.removeItem('semestero_tasks_filters_v1');
    assert.strictEqual(dev.win.AndroidBackup.saveNow(), true);
    const snapAfterRemove = JSON.parse(backupBox.json);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(snapAfterRemove.settings.values, 'semestero_tasks_filters_v1'), false, 'Removed setting must be deleted from snapshot.json');
    assert.strictEqual(snapAfterRemove.settings.values.theme, 'light', 'Other settings must remain in snapshot.json');

    // Reinstall -> removed setting must NOT come back
    const reinstalled = createBackupSandbox({ stored: {}, backupBox });
    assert.strictEqual(reinstalled.mem.get('semestero_tasks_filters_v1'), undefined, 'Removed setting must not return after reinstall');
    assert.strictEqual(reinstalled.mem.get('theme'), 'light', 'Remaining setting must still restore');
    console.log('✓ removed setting is deleted from snapshot and does not return on reinstall');

    // Fast-path startup: when autoBackupSavedAt() <= knownAt, autoBackupRead() is called 0 times
    const savedAt = String(snapAfterRemove.savedAt);
    const normalLaunch = createBackupSandbox({
        stored: {
            ast_logged_in_user: 'guest',
            ast_user_state_guest: JSON.stringify(guestState),
            semestero_auto_backup_known_at: savedAt,
            semestero_auto_backup_restored_at: savedAt,
            semestero_auto_backup_restored_uid_guest: savedAt
        },
        backupBox
    });
    assert.strictEqual(normalLaunch.bridgeCalls.peeks, 1, 'Normal launch peeks savedAt once');
    assert.strictEqual(normalLaunch.bridgeCalls.reads, 0, 'Normal launch must not read full snapshot.json when nothing to restore');
    console.log('✓ zero-work startup skips full snapshot read when nothing new is on disk');
}

async function testOfflineAccountRestoreAndPGliteMerge() {
    const start = {
        credits: 7,
        gpa: 80,
        lastModified: 1000,
        currentActiveSemester: 3,
        courses: {
            104031: { status: 'active', tasks: [{ id: 'hw1', title: 'hw1', completed: false }] },
            104032: { status: 'active', tasks: [] }
        },
        customCalendarEvents: [],
        attendance: { records: {}, updatedAt: 1 },
        examPrep: { updatedAt: 1 },
        userSettings: { theme: 'dark', size: 1 },
        pastExamsBank: {},
        miluimDays: {},
        degreePlan: [{ id: 1, courses: ['104031'] }],
        degreePlanUpdatedAt: 1,
        courseGradeSimulators: {}
    };
    const cloud = await createCloudDb({
        students: [{ id: 'st_down', name: 'דנה לוי', email: 'down@x.com', password: 'pass-down', state: copy(start) }]
    });
    await cloud.close();
    const row = async () => (await cloud.db.query('select state_json, updated_at from public.user_states where user_id=$1', ['st_down'])).rows[0];
    const waitsForUpload = async (check) => {
        let last = null;
        for (let i = 0; i < 60; i++) {
            last = (await row()).state_json;
            if (check(last)) return last;
            await wait(150);
        }
        assert.fail('Offline edit after backup restore never merged to cloud; last=' + JSON.stringify(last));
    };

    // 1. Seed logged-in student backup (with offline edit), then uninstall
    const box = { json: '' };
    const phone1 = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    assert.strictEqual(await phone1.win.AuthSync.loginWithPassword('down@x.com', 'pass-down'), true);
    phone1.net.status = 402;
    await phone1.edit((s) => {
        s.courses['104031'].grade = 91;
        s.courses['104031'].status = 'mastered';
        s.courses['104031'].tasks.push({ id: 'hw_bak', title: 'backed up task', completed: false });
    });
    assert(!box.json.includes('passwordHash') && !box.json.includes('ast_cloud_session_v1'));

    // 2. Reinstall while Supabase is down (402): starts as guest, NEVER auto-opens account
    const phone2 = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    phone2.net.status = 402;
    assert.strictEqual(phone2.win.AuthSync.isLoggedIn(), false, 'Must start as guest after reinstall');
    assert.strictEqual(phone2.mem.get('ast_user_state_st_down'), undefined, 'Must not materialize account before student tap');
    const offer = await phone2.win.AuthSync.checkOfflineBackupOffer();
    assert.strictEqual(offer, true, 'Must offer offline backup when cloud is down');
    const html = phone2.win.AuthSync.offlineBackupPanelHtml(false);
    assert(html.includes('דנה לוי') && html.includes('btn-open-restored-backup'), 'Banner must name account and include open button');
    assert(!/הכל שוחזר|שוחזרו כל|!/.test(html), 'Banner must not promise everything was restored or use exclamation marks');

    // 3. When cloud IS reachable, banner must NOT be shown
    const phoneOnline = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    phoneOnline.net.status = 0;
    const onlineOffer = await phoneOnline.win.AuthSync.checkOfflineBackupOffer();
    assert.strictEqual(onlineOffer, false, 'Must NOT show offline restore offer when cloud is reachable');
    assert.strictEqual(phoneOnline.win.AuthSync.isLoggedIn(), false, 'Must stay guest when cloud is reachable');

    // 4. Student taps "open backup on this device" -> local-only session, NO cloud token, NO password hash
    assert.strictEqual(phone2.win.AuthSync.openRestoredBackupAccount('st_down'), true);
    assert.strictEqual(phone2.win.AuthSync.isLoggedIn(), true);
    assert.strictEqual(phone2.win.AuthSync.getActiveUser().id, 'st_down');
    assert.strictEqual(phone2.win.AuthSync.getCloudToken(), '', 'Must NOT create a cloud token');
    assert.strictEqual(phone2.mem.get('ast_cloud_session_v1'), undefined, 'ast_cloud_session_v1 must remain absent');
    assert(!String(phone2.mem.get('ast_profile_st_down') || '').includes('passwordHash'), 'Profile must not contain passwordHash');
    assert.strictEqual(phone2.win.gameState.courses['104031'].grade, 91);

    // 5. Student edits locally while cloud is still down -> saved on device only, restarts cleanly
    const savesBefore = phone2.count('sem_save');
    await phone2.edit((s) => {
        s.courses['104031'].grade = 96;
        s.pastExamsBank.offlineAfterRestore = 1;
    });
    assert.strictEqual(phone2.count('sem_save'), savesBefore, 'Local-only session must not attempt sem_save without cloud token');

    const phoneRestarted = createBackupSandbox({ stored: Object.fromEntries(phone2.mem), backupBox: box, cloud, includeAuthSync: true });
    phoneRestarted.net.status = 402;
    phoneRestarted.win.gameState = phoneRestarted.win.AuthSync.loadActiveUserState();
    assert.strictEqual(phoneRestarted.win.AuthSync.isLoggedIn(), true);
    assert.strictEqual(phoneRestarted.win.AuthSync.getCloudToken(), '');
    assert.strictEqual(phoneRestarted.win.gameState.courses['104031'].grade, 96);

    // 6. Another device (PC) saves newer edits to cloud while phone was offline
    const pc = createBackupSandbox({ stored: {}, backupBox: { json: '' }, cloud, includeAuthSync: true });
    assert.strictEqual(await pc.win.AuthSync.loginWithPassword('down@x.com', 'pass-down'), true);
    await wait(20);
    await pc.edit((s) => {
        s.courses['104032'].grade = 88;
        s.courses['104032'].status = 'mastered';
        s.userSettings.theme = 'pc-latest';
    });
    await waitsForUpload((s) => s.courses['104032'].grade === 88 && s.userSettings.theme === 'pc-latest');

    // 7. Cloud returns -> student signs in with password -> both sides merge safely
    phoneRestarted.net.status = 0;
    assert.strictEqual(await phoneRestarted.win.AuthSync.loginWithPassword('down@x.com', 'pass-down'), true);
    assert(phoneRestarted.win.AuthSync.getCloudToken().length > 0, 'Real cloud token issued after password login');
    assert.strictEqual(phoneRestarted.win.gameState.courses['104031'].grade, 96, 'Phone offline edit kept');
    assert.strictEqual(phoneRestarted.win.gameState.pastExamsBank.offlineAfterRestore, 1, 'Phone extra offline edit kept');
    assert.strictEqual(phoneRestarted.win.gameState.courses['104032'].grade, 88, 'Newer cloud grade kept');
    assert.strictEqual(phoneRestarted.win.gameState.userSettings.theme, 'pc-latest', 'Newer cloud setting kept');
    await waitsForUpload((s) => s.courses['104031'].grade === 96 && s.pastExamsBank.offlineAfterRestore === 1 && s.courses['104032'].grade === 88 && s.userSettings.theme === 'pc-latest');
    console.log('✓ offline backup restore prompt, local-only edits, restart, and PGlite cloud-return merge verified');

    // 8. Multi-account backup: student chooses by name
    const multiBox = {
        json: JSON.stringify({
            version: 1,
            savedAt: 1700000090000,
            settings: { updatedAt: 1700000090000, values: {} },
            accounts: {
                st_alpha: {
                    savedAt: 1700000080000,
                    profile: { id: 'st_alpha', name: 'דנה כהן', email: 'dana@x.com' },
                    state: { lastModified: 1700000080000, courses: { 104031: { code: '104031', grade: 77, status: 'mastered', tasks: [] } } },
                    extras: {}
                },
                st_beta: {
                    savedAt: 1700000090000,
                    profile: { id: 'st_beta', name: 'נועם לוי', email: 'noam@x.com' },
                    state: { lastModified: 1700000090000, courses: { 104031: { code: '104031', grade: 95, status: 'mastered', tasks: [] } } },
                    extras: {}
                }
            }
        })
    };
    const multi = createBackupSandbox({ stored: {}, backupBox: multiBox, cloud, includeAuthSync: true });
    multi.net.status = 402;
    assert.strictEqual(await multi.win.AuthSync.checkOfflineBackupOffer(), true);
    const multiHtml = multi.win.AuthSync.offlineBackupPanelHtml(false);
    assert(multiHtml.includes('restored-backup-account-select') && multiHtml.includes('דנה כהן') && multiHtml.includes('נועם לוי'));
    assert.strictEqual(multi.win.AuthSync.openRestoredBackupAccount('st_beta'), true);
    assert.strictEqual(multi.win.AuthSync.getActiveUser().id, 'st_beta');
    assert.strictEqual(multi.win.gameState.courses['104031'].grade, 95);
    assert.strictEqual(multi.mem.get('ast_user_state_st_alpha'), undefined, 'Unselected account must not be materialized');
    console.log('✓ multi-account offline backup selection opens only chosen account');
}

function testFailedWriteFollowedByRetry() {
    const guestState = {
        lastModified: 1700000010000,
        courses: { 104031: { code: '104031', grade: 84, status: 'mastered', tasks: [] } }
    };
    const backupBox = { json: '', failWrites: true };
    const dev = createBackupSandbox({
        stored: {
            ast_logged_in_user: 'guest',
            ast_user_state_guest: JSON.stringify(guestState),
            theme: 'light',
            semestero_local_settings_updated_at: '1700000010000'
        },
        backupBox
    });

    assert.strictEqual(dev.win.AndroidBackup.saveNow(), false, 'Failed autoBackupWrite must return false');
    assert.strictEqual(dev.bridgeCalls.writes, 1);
    assert.strictEqual(backupBox.json, '', 'Snapshot must remain empty on failed write');
    assert.strictEqual(dev.mem.get('semestero_auto_backup_known_at'), undefined, 'known_at must NOT be updated on failed write');

    // Retry with identical data (no edits) once disk write succeeds again
    backupBox.failWrites = false;
    assert.strictEqual(dev.win.AndroidBackup.saveNow(), true, 'Retry with same data after failed write must write and return true');
    assert.strictEqual(dev.bridgeCalls.writes, 2);
    const saved = JSON.parse(backupBox.json);
    assert.strictEqual(saved.accounts.guest.state.courses['104031'].grade, 84);
    assert.strictEqual(dev.mem.get('semestero_auto_backup_known_at'), String(saved.savedAt), 'known_at must update after successful write');

    // Third save with same data should dedup cleanly
    assert.strictEqual(dev.win.AndroidBackup.saveNow(), false, 'Identical data after successful write must dedup');
    assert.strictEqual(dev.bridgeCalls.writes, 2);
    console.log('✓ failed write does not poison cache/known_at and retries cleanly with identical data');
}

async function testLogoutPrivacyAndPasswordReauth() {
    const start = {
        credits: 7,
        gpa: 80,
        lastModified: 1000,
        currentActiveSemester: 3,
        courses: {
            104031: { status: 'active', tasks: [{ id: 'hw1', title: 'hw1', completed: false }] },
            104032: { status: 'active', tasks: [] }
        },
        customCalendarEvents: [],
        attendance: { records: {}, updatedAt: 1 },
        examPrep: { updatedAt: 1 },
        userSettings: { theme: 'dark', size: 1 },
        pastExamsBank: {},
        miluimDays: {},
        degreePlan: [{ id: 1, courses: ['104031'] }],
        degreePlanUpdatedAt: 1,
        courseGradeSimulators: {}
    };
    const cloud = await createCloudDb({
        students: [
            { id: 'st_lo', name: 'נועה בר', email: 'lo@x.com', password: 'pass-lo', state: copy(start) },
            { id: 'st_stay', name: 'עומר גל', email: 'stay@x.com', password: 'pass-stay', state: copy(start) }
        ]
    });
    await cloud.close();

    const row = async (uid) => (await cloud.db.query('select state_json, updated_at from public.user_states where user_id=$1', [uid])).rows[0];
    const waitsForUpload = async (uid, check) => {
        let last = null;
        for (let i = 0; i < 60; i++) {
            last = (await row(uid)).state_json;
            if (check(last)) return last;
            await wait(150);
        }
        assert.fail('Change never reached cloud for ' + uid + '; last=' + JSON.stringify(last));
    };

    // Case A: Logout and restart while offline (logout must write signedOut immediately without delay)
    const box = { json: '' };
    const d = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    assert.strictEqual(await d.win.AuthSync.loginWithPassword('lo@x.com', 'pass-lo'), true);
    d.net.status = 402;
    const edited = copy(d.win.gameState);
    edited.courses['104031'].grade = 94;
    edited.courses['104031'].status = 'mastered';
    edited.lastModified = Date.now() + 1000;
    d.win.gameState = edited;
    // Save via saveActiveUserState only (scheduled, NOT saveNow) so we prove logout writes synchronously at once
    d.win.AuthSync.saveActiveUserState(edited, { skipCloudSync: true });
    assert.strictEqual(d.win.AuthSync.logout(true), true);

    assert(box.json.length > 0, 'logout() must write snapshot immediately');
    const afterLogoutSnap = JSON.parse(box.json);
    assert.strictEqual(afterLogoutSnap.accounts.st_lo.signedOut, true, 'logout() must mark account signedOut in snapshot immediately');
    assert.strictEqual(afterLogoutSnap.accounts.st_lo.state.courses['104031'].grade, 94, 'logout() must keep account data in backup');

    // Restart same device offline after logout
    const sameDeviceRestart = createBackupSandbox({ stored: Object.fromEntries(d.mem), backupBox: box, cloud, includeAuthSync: true });
    sameDeviceRestart.net.status = 402;
    assert.strictEqual(sameDeviceRestart.win.AuthSync.isLoggedIn(), false);
    assert.strictEqual(sameDeviceRestart.win.AndroidBackup.listRestorableAccounts().length, 0, 'Signed-out account must not be listed after restart');
    assert.strictEqual(await sameDeviceRestart.win.AuthSync.checkOfflineBackupOffer(), false);
    assert.strictEqual(sameDeviceRestart.win.AuthSync.offlineBackupPanelHtml(false), '');
    assert.strictEqual(sameDeviceRestart.win.AuthSync.openRestoredBackupAccount('st_lo'), false, 'openRestoredBackupAccount must refuse signed-out account');
    assert.strictEqual(sameDeviceRestart.win.AuthSync.isLoggedIn(), false);
    console.log('✓ logout marks snapshot immediately and blocks offline restore on same-device restart');

    // Case B: Account already on this device (even without signedOut mark) is never offered; offline password login works and clears mark
    const unmarkedSnap = JSON.parse(JSON.stringify(afterLogoutSnap));
    delete unmarkedSnap.accounts.st_lo.signedOut;
    const boxWithoutMark = { json: JSON.stringify(unmarkedSnap) };

    const localPresent = createBackupSandbox({ stored: Object.fromEntries(d.mem), backupBox: boxWithoutMark, cloud, includeAuthSync: true });
    localPresent.net.status = 402;
    assert.strictEqual(localPresent.win.AndroidBackup.listRestorableAccounts().length, 0, 'Account already on this device must not be offered');
    assert.strictEqual(await localPresent.win.AuthSync.checkOfflineBackupOffer(), false);
    assert.strictEqual(localPresent.win.AuthSync.openRestoredBackupAccount('st_lo'), false, 'openRestoredBackupAccount must refuse account already on device');
    assert.strictEqual(localPresent.win.AuthSync.isLoggedIn(), false);

    // Existing offline password login still works and clears signedOut mark on the post-logout snapshot
    const offlinePwBox = { json: box.json };
    const offlinePw = createBackupSandbox({ stored: Object.fromEntries(d.mem), backupBox: offlinePwBox, cloud, includeAuthSync: true });
    offlinePw.net.status = 402;
    assert.strictEqual(await offlinePw.win.AuthSync.loginWithPassword('lo@x.com', 'pass-lo'), true, 'Offline password login must work when data is on device');
    assert.strictEqual(offlinePw.win.AuthSync.getActiveUser().id, 'st_lo');
    assert(!JSON.parse(offlinePwBox.json).accounts.st_lo.signedOut, 'Offline password login must remove signedOut mark');
    console.log('✓ account already on device is skipped by banner and offline password login clears signedOut');

    // Case C: Logout then reinstall while offline (also verify openRestoredBackupAccount independently rejects even if list is stubbed)
    const reinstall = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    reinstall.net.status = 402;
    assert.strictEqual(reinstall.win.AndroidBackup.listRestorableAccounts().length, 0, 'Signed-out account must not be listed after reinstall');
    assert.strictEqual(await reinstall.win.AuthSync.checkOfflineBackupOffer(), false);
    assert.strictEqual(reinstall.win.AuthSync.openRestoredBackupAccount('st_lo'), false);
    const origList = reinstall.win.AndroidBackup.listRestorableAccounts;
    reinstall.win.AndroidBackup.listRestorableAccounts = () => [{ uid: 'st_lo', name: 'נועה בר', email: 'lo@x.com', savedAt: 1 }];
    assert.strictEqual(reinstall.win.AuthSync.openRestoredBackupAccount('st_lo'), false, 'openRestoredBackupAccount must check signedOut itself even if list is bypassed');
    reinstall.win.AndroidBackup.listRestorableAccounts = origList;
    assert.strictEqual(reinstall.mem.get('ast_user_state_st_lo'), undefined);
    assert.strictEqual(reinstall.win.AuthSync.isLoggedIn(), false);
    console.log('✓ logout then reinstall blocks offline restore in both list and openRestoredBackupAccount');

    // Case D: Several accounts with one signed out -> only signed-in account offered
    const mixedBox = {
        json: JSON.stringify({
            version: 1,
            savedAt: afterLogoutSnap.savedAt + 1000,
            settings: { updatedAt: afterLogoutSnap.savedAt + 1000, values: {} },
            accounts: {
                st_lo: Object.assign({}, afterLogoutSnap.accounts.st_lo, { signedOut: true }),
                st_stay: {
                    savedAt: afterLogoutSnap.savedAt + 1000,
                    profile: { id: 'st_stay', name: 'עומר גל', email: 'stay@x.com' },
                    state: { lastModified: afterLogoutSnap.savedAt + 1000, courses: { 104031: { code: '104031', grade: 87, status: 'mastered', tasks: [] } } },
                    extras: {}
                }
            }
        })
    };
    const mixed = createBackupSandbox({ stored: {}, backupBox: mixedBox, cloud, includeAuthSync: true });
    mixed.net.status = 402;
    const mixedList = mixed.win.AndroidBackup.listRestorableAccounts();
    assert.strictEqual(mixedList.length, 1);
    assert.strictEqual(mixedList[0].uid, 'st_stay');
    assert.strictEqual(await mixed.win.AuthSync.checkOfflineBackupOffer(), true);
    const mixedHtml = mixed.win.AuthSync.offlineBackupPanelHtml(false);
    assert(mixedHtml.includes('עומר גל') && !mixedHtml.includes('נועה בר') && !mixedHtml.includes('restored-backup-account-select'));
    assert.strictEqual(mixed.win.AuthSync.openRestoredBackupAccount('st_lo'), false);
    assert.strictEqual(mixed.win.AuthSync.openRestoredBackupAccount('st_stay'), true);
    assert.strictEqual(mixed.win.AuthSync.getActiveUser().id, 'st_stay');
    assert.strictEqual(mixed.win.gameState.courses['104031'].grade, 87);
    assert.strictEqual(mixed.mem.get('ast_user_state_st_lo'), undefined);
    console.log('✓ multi-account backup with one signed out offers and opens only the signed-in account');

    // Case E: Login with password after logout (reinstall + cloud returns) restores data and removes signedOut mark
    const relogin = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    relogin.net.status = 0;
    assert.strictEqual(await relogin.win.AuthSync.loginWithPassword('lo@x.com', 'pass-lo'), true);
    assert.strictEqual(relogin.win.gameState.courses['104031'].grade, 94, 'Backed-up data must restore after verified password login');
    assert(!JSON.parse(box.json).accounts.st_lo.signedOut, 'Password login must remove signedOut mark from snapshot');
    await waitsForUpload('st_lo', (s) => s.courses['104031'].grade === 94);

    // Reinstall again without logging out -> account is now offered again while offline
    const reinstallAfterLogin = createBackupSandbox({ stored: {}, backupBox: box, cloud, includeAuthSync: true });
    reinstallAfterLogin.net.status = 402;
    const listAfterLogin = reinstallAfterLogin.win.AndroidBackup.listRestorableAccounts();
    assert.strictEqual(listAfterLogin.length, 1);
    assert.strictEqual(listAfterLogin[0].uid, 'st_lo');
    assert.strictEqual(await reinstallAfterLogin.win.AuthSync.checkOfflineBackupOffer(), true);
    assert.strictEqual(reinstallAfterLogin.win.AuthSync.openRestoredBackupAccount('st_lo'), true);
    console.log('✓ password login after logout restores data, uploads to cloud, and clears signedOut mark');
}

(async () => {
    testManifestAndWiring();
    testAutoBackupStoreJava();
    testGuestBackupRestoreAndIsolation();
    testGuestBootPreservesLoggedInBackup();
    testRemovedSettingAndStartupFastPath();
    testFailedWriteFollowedByRetry();
    await testCloudReturnIntegration();
    await testOfflineAccountRestoreAndPGliteMerge();
    await testLogoutPrivacyAndPasswordReauth();
    console.log('Android Auto Backup tests passed');
    process.exit(0);
})().catch((e) => {
    console.error('✗', e && e.stack ? e.stack : e);
    process.exit(1);
});
