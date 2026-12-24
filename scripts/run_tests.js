// Runs every test that must pass before a release, a few at a time. Used by "npm test", the pre-push hook and the release workflow.
const { spawn } = require('child_process'); const path = require('path'), fs = require('fs'), os = require('os');
const TESTS = ['revision_start_point.test', 'cloud_outage.test', 'better_login_db.test', 'better_login_app.test', 'login_window_start.test', 'study_scroll_phone.test', 'hold_to_delete.test', 'startup_speed.test', 'toast_messages.test', 'task_cards_phone.test', 'server_login_db.test', 'server_login_app.test', 'bug_report_db.test', 'bug_report_app.test', 'ai_study_panel.test', 'restart_keeps_everything.test', 'refused_move.test', 'prerequisite_rules.test', 'one_plan_copy.test', 'moodle_polls.test', 'speed_hints.test', 'whats_new.test', 'icons.test', 'phone_app_windows.test', 'phone_start.test', 'phone_app_requests.test', 'sport_group_choice.test', 'v342_pangea_mobile_and_fullscreen.test',
    'test_sentry_crash_reporting', 'test_notifications_and_wear_tasks_complication', 'test_pangea_deep_concept_search', 'test_mobile_back_navigation', 'test_extended_and_rapid_tour', 'test_cross_device_task_sync', 'test_ui_motion_prompts_suite', 'test_vibe_security_hardening'];
const SLOWEST = 'verify_system_health'; // started first, because it takes longer than all the others
const AT_ONCE = 4, LIMIT_MS = 8 * 60 * 1000, root = path.join(__dirname, '..');
// Every test gets its own temporary folder. Afterwards the folder is deleted (a browser profile is 50-100 MB), together with
// browsers that are still running in it: stopping a test browser can leave its other processes behind, which slows everything down.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'semestero-tests-'));
const finished = child => new Promise(done => { child.on('close', done); child.on('error', done); });
async function cleanUp(folder) {
    if (fs.readdirSync(folder).length) {
        const id = path.relative(path.dirname(temp), folder);
        await finished(process.platform === 'win32'
            ? spawn('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${id}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`])
            : spawn('pkill', ['-f', 'user-data-dir=[^ ]*' + id]));
    }
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => console.log('Could not delete ' + folder));
}

function run(name) {
    return new Promise(done => {
        const started = Date.now(); let output = '';
        const folder = path.join(temp, name); fs.mkdirSync(folder);
        const child = spawn(process.execPath, [path.join('tests', name + '.js')], { cwd: root, env: { ...process.env, TEMP: folder, TMP: folder, TMPDIR: folder } });
        const timer = setTimeout(() => { output += '\nStopped: took too long'; child.kill(); }, LIMIT_MS);
        child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
        child.on('close', async code => {
            clearTimeout(timer); await cleanUp(folder); const ok = code === 0; const skipped = ok && /^SKIPPED/m.test(output);
            console.log(`${skipped ? 'SKIP' : ok ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
            if (!ok) console.log(output.split('\n').slice(-25).join('\n'));
            done(ok && !(skipped && process.env.CI)); // the release machine must really run the browser tests
        });
    });
}

(async () => {
    const queue = [SLOWEST, ...TESTS]; const results = [];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) results.push(await run(queue.shift())); }));
    await cleanUp(temp);
    const failed = results.filter(ok => !ok).length;
    console.log(failed ? `\n${failed} of ${results.length} tests failed. Do not release.` : `\nAll ${results.length} tests passed.`);
    process.exit(failed ? 1 : 0);
})();
