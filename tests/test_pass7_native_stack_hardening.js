/**
 * Pass 7: Native Stack & Cross-Platform Hardening Test Suite
 * Verifies P7-1 through P7-13 fixes across Android Phone, Galaxy Watch 8, Electron, iOS, and Bundles.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;

function test(name, fn) {
    fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
}

console.log('🛡️ Running Pass 7 Native Stack Hardening Suite...\n');

const phoneMain = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/MainActivity.java'), 'utf8');
const wearMain = fs.readFileSync(path.join(ROOT, 'android/wear/src/main/java/com/technion/semestero/wear/MainActivity.java'), 'utf8');
const wearManifest = fs.readFileSync(path.join(ROOT, 'android/wear/src/main/AndroidManifest.xml'), 'utf8');
const wearHelper = fs.readFileSync(path.join(ROOT, 'android/wear/src/main/java/com/technion/semestero/wear/WearScheduleHelper.java'), 'utf8');
const wearComp = fs.readFileSync(path.join(ROOT, 'android/wear/src/main/java/com/technion/semestero/wear/SemesteroComplicationService.java'), 'utf8');
const wearTasksComp = fs.readFileSync(path.join(ROOT, 'android/wear/src/main/java/com/technion/semestero/wear/SemesteroTasksComplicationService.java'), 'utf8');
const wearAdapter = fs.readFileSync(path.join(ROOT, 'android/wear/src/main/java/com/technion/semestero/wear/WearCarouselAdapter.java'), 'utf8');
const wearSyncMgr = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/WearSyncManager.java'), 'utf8');
const finalsWidget = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/SemesteroFinalsGpaWidget.java'), 'utf8');
const pomodoroWidget = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/SemesteroPomodoroWidget.java'), 'utf8');
const nextClassWidget = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/SemesteroNextClassWidget.java'), 'utf8');
const tasksWidget = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/SemesteroTasksExamWidget.java'), 'utf8');
const electronMain = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const buildMobile = fs.readFileSync(path.join(ROOT, 'scripts/build_mobile_dist.js'), 'utf8');
const pbxproj = fs.readFileSync(path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
const watchJs = fs.readFileSync(path.join(ROOT, 'watch_companion.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('P7-1: Phone MainActivity escapes taskId with JSONObject.quote and enforces Moodle/scheme allowlists', () => {
    assert(phoneMain.includes('org.json.JSONObject.quote('), 'Missing JSONObject.quote in triggerTasksSyncFromWear');
    assert(phoneMain.includes('isAllowedExternalUrl('), 'Missing isAllowedExternalUrl helper');
    assert(phoneMain.includes('moodle\\\\d*\\\\.technion\\\\.ac\\\\.il/calendar/export_execute\\\\.php'), 'Missing Technion Moodle allowlist in fetchMoodleIcs');
    assert(!phoneMain.includes('SemesteroME-Android/2.8.8'), 'Stale Android User-Agent found');
});

test('P7-2: Watch Complication parses 1-digit hours safely without substring(0, 5)', () => {
    assert(!wearComp.includes('trimmed.substring(0, 5)'), 'Unsafe substring(0, 5) still present');
    assert(wearComp.includes('Pattern.compile("^(\\\\d{1,2}:\\\\d{2})")'), 'Missing regex Matcher hour extraction');
});

test('P7-3: Widget deep-links avoid broken runway/flowchart targets and consume handled extras', () => {
    assert(!finalsWidget.includes('"runway"'), 'FinalsGpaWidget still targets runway');
    assert(!pomodoroWidget.includes('"runway"'), 'PomodoroWidget still targets runway');
    assert(phoneMain.includes('intent.removeExtra("target_tab")'), 'MainActivity must consume widget intent extras');
    assert(phoneMain.includes('webViewConfigured'), 'configureWebView must be guarded against duplicate listener/bridge registration');
    assert(appJs.includes("activeTabId === 'runway'") && appJs.includes("activeTabId === 'flowchart'"), 'setActiveMainTab must normalize legacy aliases');
});

test('P7-4: build_mobile_dist.js and sw.js include watch_companion.js and widgets assets', () => {
    assert(buildMobile.includes("'watch_companion.js'"), 'build_mobile_dist.js missing watch_companion.js');
    assert(buildMobile.includes('widgetsSrcDir'), 'build_mobile_dist.js missing widgets JSON copy');
    assert(swJs.includes("'./watch_companion.js'"), 'sw.js missing ./watch_companion.js');
    assert(swJs.includes("'./widgets.html'"), 'sw.js missing ./widgets.html');
});

test('P7-5: iOS Xcode project version synced beyond legacy 1.0 / 1', () => {
    assert(!pbxproj.includes('CURRENT_PROJECT_VERSION = 1;'), 'Stale iOS CURRENT_PROJECT_VERSION = 1');
    assert(!pbxproj.includes('MARKETING_VERSION = 1.0;'), 'Stale iOS MARKETING_VERSION = 1.0');
});

test('P7-6: WearScheduleHelper preserves empty synced weekdays and dynamically resolves weekend/tomorrow', () => {
    assert(wearHelper.includes('hasAnySyncedClassAcrossWeek'), 'Missing week-wide synced check');
    assert(!wearHelper.includes('השיעור הבא ביום ראשון ב-11:30 (אולמן 506)'), 'Hardcoded weekend lecture string still present');
    assert(wearHelper.includes('pickFirstPreferredSlot'), 'Missing ditched-aware slot selector');
});

test('P7-7: Electron main.js restricts new windows, guards will-navigate & prevents black-screen idle freezes', () => {
    const thinkingOrbs = fs.readFileSync(path.join(ROOT, 'thinking_orbs.js'), 'utf8');
    assert(electronMain.includes("on('will-navigate'"), 'Missing will-navigate guard');
    assert(!electronMain.includes("else {\n        return { action: 'allow' };"), 'Default allow fallback still present');
    assert(electronMain.includes("return { action: 'deny' };"), 'Missing deny fallback');
    assert(electronMain.includes('disable-gpu-process-crash-limit'), 'Missing GPU crash limit mitigation');
    assert(electronMain.includes('render-process-gone') && electronMain.includes('unresponsive'), 'Missing renderer crash/freeze recovery handlers');
    assert(electronMain.includes('child-process-gone') && electronMain.includes('powerMonitor'), 'Missing GPU child-process-gone & powerMonitor handlers');
    assert(electronMain.includes('gracefulIdleQuit'), 'Missing inactivity graceful auto-close handler');
    assert(thinkingOrbs.includes('document.hidden'), 'thinking_orbs.js must pause animations when document.hidden');
});

test('P7-8: Guest GPA defaults neutralized and clearWidgetData pushes to Watch', () => {
    assert(!/"[6-9]\d\.\d{2}"/.test(wearSyncMgr), 'Hardcoded personal GPA in WearSyncManager');
    assert(!/"[6-9]\d\.\d{2}"/.test(wearAdapter), 'Hardcoded personal GPA in WearCarouselAdapter');
    assert(!/"[6-9]\d\.\d{2}"/.test(wearMain), 'Hardcoded personal GPA in Wear MainActivity');
    assert(phoneMain.includes('refreshAllWidgets();\n            WearSyncManager.syncAllToWatch(context);') || phoneMain.includes('refreshAllWidgets();\r\n            WearSyncManager.syncAllToWatch(context);'), 'clearWidgetData must sync cleared state to Watch');
});

test('P7-9: SemesteroTasksComplicationService deduplicates and skips corrupted titles like Tile', () => {
    assert(wearTasksComp.includes('MainActivity.buildTaskDedupKey'), 'Tasks complication missing buildTaskDedupKey');
    assert(wearTasksComp.includes('MainActivity.isCorruptedText'), 'Tasks complication missing isCorruptedText check');
});

test('P7-10: Android widgets clamp class_index and push two-way task toggles', () => {
    assert(nextClassWidget.includes('Math.max(0, Math.min('), 'NextClassWidget missing currentIndex clamping');
    assert(tasksWidget.includes('WearSyncManager.syncAllToWatch(context)') && tasksWidget.includes('MainActivity.triggerTasksSyncFromWear'), 'TasksExamWidget must push task toggles to WebView and Watch');
});

test('P7-12 & Hard-Ban: watch_companion.js guards querySelectorAll and Watch 8 avoids nosensor', () => {
    assert(watchJs.includes("typeof tasksList.querySelectorAll === 'function'"), 'Missing querySelectorAll function guard');
    assert(!wearManifest.includes('android:screenOrientation="nosensor"'), 'Wear Manifest must NOT contain nosensor');
    assert(!wearMain.includes('SCREEN_ORIENTATION_NOSENSOR'), 'Wear MainActivity must NOT contain SCREEN_ORIENTATION_NOSENSOR');
    assert(!wearMain.includes('uiautomator') && !phoneMain.includes('uiautomator'), 'No uiautomator usage allowed');
});

test('P7-14 (v3.2.1): Wear GPA/hours self-heal & app.js 6-arg widget fallback', () => {
    assert(!wearHelper.includes('טאוב - מדמ') && !wearHelper.includes('שרמן - חינוך'), 'WearScheduleHelper must not contain the timetable of one student');
    assert(!wearMain.includes('הצטיינות דיקן') && !wearMain.includes('הצטיינות נשיא') && !wearMain.includes('gpa_badge') && wearMain.includes('isCorruptedText(gpaCurrent)') && wearMain.includes('ש״ס השבוע'),
        'Wear MainActivity must show the average without any status label, and self-heal a mojibake average and missing sched_total_hours');
    assert(!appJs.includes('במעקב אקדמי'), 'The phone widget and the watch must not get a label that reads like academic probation');
    assert(!appJs.includes('isSlotPerpetuallyDitched'), 'app.js must call isCoursePerpetualDitch, not undefined isSlotPerpetuallyDitched');
    assert(appJs.includes('catch (_schedBridgeErr)'), 'app.js must fall back to 6-arg updateScheduleWidget for older phone APKs');
    const phoneManifest = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
    const tabletManifest = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'tablet', 'AndroidManifest.xml'), 'utf8');
    assert(phoneManifest.includes('android.permission.SCHEDULE_EXACT_ALARM') && !phoneManifest.includes('tools:node="remove"'),
        'Phone AndroidManifest must declare SCHEDULE_EXACT_ALARM without tools:node="remove"');
    assert(tabletManifest.includes('android.permission.SCHEDULE_EXACT_ALARM') && tabletManifest.includes('tools:node="remove"'),
        'Tablet AndroidManifest overlay must keep SCHEDULE_EXACT_ALARM tools:node="remove"');
});

test('P7-15 (v3.2.19): Capacitor 8 SystemBars insetsHandling disabled, DARK style, release keystore signing & native APK bridge', () => {
    const capCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
    const androidStyles = fs.readFileSync(path.join(ROOT, 'android/app/src/main/res/values/styles.xml'), 'utf8');
    const releaseYml = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8');
    const appGradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');
    assert.strictEqual(
        capCfg.plugins && capCfg.plugins.SystemBars && capCfg.plugins.SystemBars.insetsHandling,
        'disable',
        'capacitor.config.json must disable SystemBars insetsHandling so adjustResize does not subtract IME height twice'
    );
    assert.strictEqual(
        capCfg.plugins && capCfg.plugins.SystemBars && capCfg.plugins.SystemBars.style,
        'DARK',
        'capacitor.config.json must configure SystemBars style DARK'
    );
    assert(
        androidStyles.includes('<item name="android:windowBackground">@color/ic_launcher_background</item>'),
        'Android styles.xml must set dark windowBackground to eliminate #2a2a2a AppCompat gray flash'
    );
    assert(
        phoneMain.includes('window.getDecorView().setBackgroundColor(') && phoneMain.includes('setNavigationBarColor(') && phoneMain.includes('getNativeApkVersion'),
        'Phone MainActivity must set dark DecorView/NavigationBar colors and expose getNativeApkVersion bridge'
    );
    assert(
        /const APP_CURRENT_REVISION = \{[\s\S]{0,400}const MIN_REQUIRED_NATIVE_APK_VERSION = '4\.3\.0';/.test(appJs),
        'app.js must define MIN_REQUIRED_NATIVE_APK_VERSION near APP_CURRENT_REVISION'
    );
    assert(
        appJs.includes('compareSemver(MIN_REQUIRED_NATIVE_APK_VERSION, installed) > 0') && appJs.includes('window.RequiredInstall.checkAtStartup()'),
        'app.js must compare installed native APK version against MIN_REQUIRED_NATIVE_APK_VERSION at startup'
    );
    assert(
        releaseYml.includes('SEMESTERO_KEYSTORE_BASE64'),
        'release.yml must restore SEMESTERO_KEYSTORE_BASE64 release keystore'
    );
    assert(
        appGradle.includes('signingConfigs.release'),
        'android/app/build.gradle must sign with signingConfigs.release'
    );
});

console.log(`\n🎉 ALL ${passed}/14 PASS 7 NATIVE HARDENING CHECKS PASSED (version=${pkg.version})!`);
