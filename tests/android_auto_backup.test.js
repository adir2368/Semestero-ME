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
        getItem(k) { return mem.has(String(k)) ? mem.get(String(k)) : null; },
        setItem(k, v) { mem.set(String(k), String(v)); },
        removeItem(k) { mem.delete(String(k)); },
        clear() { mem.clear(); },
        key(i) { return [...mem.keys()][i] || null; }
    };
    const obj = Object.create(proto);
    Object.defineProperty(obj, 'length', { get: () => mem.size });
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
    const bridgeCalls = { reads: 0, writes: 0, clears: 0 };

    const el = () => ({
        style: {},
        classList: { add() {}, remove() {}, contains: () => false },
        addEventListener() {},
        appendChild() {},
        querySelector: () => null,
        querySelectorAll: () => [],
        setAttribute() {},
        innerHTML: ''
    });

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
            getElementById: (id) => (id === 'auth-modal-content-container' ? el() : null),
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: el,
            body: el(),
            documentElement: el()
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
            autoBackupRead() { bridgeCalls.reads += 1; return backupBox.json || ''; },
            autoBackupWrite(json) {
                bridgeCalls.writes += 1;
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
        check(AutoBackupStore.write(dir, okJson), "first valid write returns true");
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

(async () => {
    testManifestAndWiring();
    testAutoBackupStoreJava();
    testGuestBackupRestoreAndIsolation();
    testGuestBootPreservesLoggedInBackup();
    await testCloudReturnIntegration();
    console.log('Android Auto Backup tests passed');
    process.exit(0);
})().catch((e) => {
    console.error('✗', e && e.stack ? e.stack : e);
    process.exit(1);
});
