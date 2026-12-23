// Runs every test that must pass before a release, a few at a time. Used by "npm test", the pre-push hook and the release workflow.
const { spawn } = require('child_process'); const path = require('path');
const TESTS = ['revision_start_point.test', 'cloud_outage.test', 'better_login_db.test', 'better_login_app.test', 'study_scroll_phone.test', 'server_login_db.test', 'server_login_app.test', 'ai_study_panel.test', 'restart_keeps_everything.test', 'sport_group_choice.test', 'v342_pangea_mobile_and_fullscreen.test',
    'test_sentry_crash_reporting', 'test_notifications_and_wear_tasks_complication', 'test_pangea_deep_concept_search', 'test_mobile_back_navigation', 'test_extended_and_rapid_tour', 'test_cross_device_task_sync', 'test_ui_motion_prompts_suite', 'test_vibe_security_hardening'];
const SLOWEST = 'verify_system_health'; // started first, because it takes longer than all the others
const AT_ONCE = 4, LIMIT_MS = 4 * 60 * 1000, root = path.join(__dirname, '..');

function run(name) {
    return new Promise(done => {
        const started = Date.now(); let output = '';
        const child = spawn(process.execPath, [path.join('tests', name + '.js')], { cwd: root });
        const timer = setTimeout(() => { output += '\nStopped: took too long'; child.kill(); }, LIMIT_MS);
        child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
        child.on('close', code => {
            clearTimeout(timer); const ok = code === 0; const skipped = ok && /^SKIPPED/m.test(output);
            console.log(`${skipped ? 'SKIP' : ok ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
            if (!ok) console.log(output.split('\n').slice(-25).join('\n'));
            done(ok && !(skipped && process.env.CI)); // the release machine must really run the browser tests
        });
    });
}

(async () => {
    const queue = [SLOWEST, ...TESTS]; const results = [];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) results.push(await run(queue.shift())); }));
    const failed = results.filter(ok => !ok).length;
    console.log(failed ? `\n${failed} of ${results.length} tests failed. Do not release.` : `\nAll ${results.length} tests passed.`);
    process.exit(failed ? 1 : 0);
})();
