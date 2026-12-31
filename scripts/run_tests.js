// Runs every test that must pass before a release, a few at a time. Used by "npm test", the pre-push hook and the release workflow.
const { spawn } = require('child_process'); const path = require('path'), fs = require('fs'), os = require('os');
const TESTS = ['revision_start_point.test', 'cloud_outage.test', 'android_auto_backup.test', 'required_install.test', 'better_login_db.test', 'better_login_app.test', 'login_window_start.test', 'study_scroll_phone.test', 'hold_to_delete.test', 'startup_speed.test', 'toast_messages.test', 'task_cards_phone.test', 'server_login_db.test', 'server_login_app.test', 'ai_study_panel.test', 'restart_keeps_everything.test', 'refused_move.test', 'prerequisite_rules.test', 'one_plan_copy.test', 'moodle_polls.test', 'speed_hints.test', 'whats_new.test', 'study_progress_devices.test', 'timetable_phone.test', 'campus_map.test', 'attendance_marks_phone.test', 'tap_feedback_phone.test', 'wifi_sync.test', 'settings_groups.test', 'ai_key_once.test', 'kept_after_swipe.test', 'phone_calendar.test', 'phone_reminders.test', 'bottom_line_tablet.test', 'degree_stats_window.test', 'icon_only_buttons.test', 'window_buttons.test', 'window_last_button.test', 'icons.test', 'phone_app_windows.test', 'phone_start.test', 'phone_app_requests.test', 'moodle_phone_sync.test', 'update_on_phone.test', 'files_note.test', 'flowchart_touch_gestures.test', 'sport_group_choice.test', 'v342_pangea_mobile_and_fullscreen.test', 'tray.test',
    'test_sentry_crash_reporting', 'test_notifications_and_wear_tasks_complication', 'test_pangea_deep_concept_search', 'test_mobile_back_navigation', 'test_extended_and_rapid_tour', 'test_cross_device_task_sync', 'test_ui_motion_prompts_suite', 'test_vibe_security_hardening', 'planner_phone_strips.test',
    'planner_tablet.test', 'reader_bar_and_last_place.test', 'pen_notes.test', 'stay_on_screen.test', 'unregistered_tasks_list.test', 'watch_reminders.test', 'watch_wifi.test', 'wifi_direct.test', 'sort_and_icon_names.test', 'screen_motion_phone.test', 'calendar_swipe_phone.test',
    // Older checks that still hold. tests/README.md says why the other files in tests/ are not here.
    'curriculum_isolation_and_recommended_tracks.test', 'auth_session_persistence.test', 'test_miluim_and_moodle_sync', 'test_pass1_curriculum_hardening',
    'test_pass4_calendar_hardening', 'test_pass5_timetable_hardening', 'test_pass6_settings_global_hardening', 'test_pass7_native_stack_hardening',
    'test_ui_cleanup_v2_13_10.test', 'timetable_generator_test', 'test_technion_catalog_planner_e2e', 'verify_class_radar_15m_and_authentic_tasks.test',
    'verify_classification_exams.test', 'course_colors.test', 'semester_names.test', 'first_year_semester.test', 'verify_desktop_and_mobile_suite', 'verify_flowchart_course_tree_purity.test', 'verify_galaxy_watch_companion.test', 'qa_verify_watch_browser',
    'kmap_scroll.test', 'ai_planner_keeps.test',
    'planner_phone.test', // newer, but here it does not clash with the tests that other branches add above
    'search_pages.test', 'timetable_week_fits.test', 'top_bar.test', 'task_filter_menus_phone.test', 'calendar_left_to_right.test', 'midterm_and_final.test', 'exam_own_semester.test', 'own_photo.test', 'audit_8_30_fixes.test', 'map_new_semester.test',
    'verify_grade_sheet_transcript.test', 'test_pass2_planner_hardening', 'verify_native_download_bridge.test', 'verify_performance_toolkit.test',
    'verify_phone_watch_dual_sync.test', 'verify_physics_variant_persistence.test', 'sideways_phone.test', 'verify_planner_mandatory_restore.test', 'verify_wear_sync_and_day_detection.test',
    'test_moodle_zoom_filter.test', 'verify_moodle_manual_sync_and_completion_lock', 'verify_shortcuts_moodle_and_admin', 'qa_verify_physics_variant', 'qa_verify_planner_mandatory', 'test_onboarding_auth_flow',
    'verify_homework_policy_tracker', 'verify_all_connections_and_sync_guards', 'verify_homework_submission_states', 'verify_guest_isolation_full', 'verify_tasks_refresh_and_dedup', 'supabase_egress_round1.test'];
const SLOWEST = 'verify_system_health'; // started first, because it takes longer than all the others
// GitHub's machine is slow: four browsers at once held it up for seconds, and a different test failed each time. There it runs two at once,
// and the release shares the tests between two machines (TEST_PART is "1/2" or "2/2"), so this takes no longer.
const [PART, PARTS] = (process.env.TEST_PART || '1/1').split('/').map(Number);
if (!(PART >= 1 && PART <= PARTS)) { console.log('TEST_PART must look like "1/2", not "' + process.env.TEST_PART + '"'); process.exit(1); }
const AT_ONCE = process.env.CI ? 2 : 4, LIMIT_MS = 8 * 60 * 1000, root = path.join(__dirname, '..');
// Every test gets its own temporary folder. Afterwards the folder is deleted (a browser profile is 50-100 MB), together with
// browsers that are still running in it: stopping a test browser can leave its other processes behind, which slows everything down.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'semestero-tests-'));
// Every test also gets its own ten ports, from TEST_PORT up. With the same port, two tests end up in one browser and disturb each other.
const portOf = name => 20000 + [SLOWEST, ...TESTS].indexOf(name) * 10;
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
        const folder = path.join(temp, String(portOf(name))); fs.mkdirSync(folder); // a short name: Chrome on Linux doesn't start when the path to its socket file passes 107 characters
        const child = spawn(process.execPath, [path.join('tests', name + '.js')], { cwd: root, env: { ...process.env, TEMP: folder, TMP: folder, TMPDIR: folder, TEST_PORT: String(portOf(name)) } });
        const timer = setTimeout(() => { output += '\nStopped: took too long'; child.kill(); }, LIMIT_MS);
        child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
        child.on('close', async code => {
            clearTimeout(timer); await cleanUp(folder); const ok = code === 0; const skipped = ok && /^SKIPPED/m.test(output);
            console.log(`${skipped ? 'SKIP' : ok ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
            if (!ok) { // a long test can fail far above its last lines
                const lines = output.split('\n'); console.log([...lines.slice(0, -25).filter(l => /FAILED|✗|❌/.test(l)), ...lines.slice(-25)].join('\n'));
            }
            done(ok && !(skipped && process.env.CI)); // the release machine must really run the browser tests
        });
    });
}

// A new test file must be added above, or named in tests/README.md with the reason it is left out.
const notes = fs.readFileSync(path.join(root, 'tests', 'README.md'), 'utf8');
const forgotten = fs.readdirSync(path.join(root, 'tests')).filter(f => f.endsWith('.js') && ![SLOWEST, ...TESTS].includes(f.slice(0, -3)) && !notes.includes('`' + f + '`'));
if (forgotten.length) { console.log('These tests never run. Add them to scripts/run_tests.js or explain them in tests/README.md: ' + forgotten.join(', ')); process.exit(1); }

const ownPort = [SLOWEST, ...TESTS].filter(name => { const code = fs.readFileSync(path.join(root, 'tests', name + '.js'), 'utf8'); return code.includes('remote-debugging-port') && !/process\.env\.TEST_PORT|remote-debugging-port=0/.test(code); });
if (ownPort.length) { console.log('These tests choose their own browser port. Use process.env.TEST_PORT, or two tests can end up in one browser: ' + ownPort.join(', ')); process.exit(1); }

(async () => {
    const queue = [SLOWEST, ...TESTS].filter((_, i) => i % PARTS === PART - 1); const results = [];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) results.push(await run(queue.shift())); }));
    await cleanUp(temp);
    const failed = results.filter(ok => !ok).length;
    console.log(failed ? `\n${failed} of ${results.length} tests failed. Do not release.` : `\nAll ${results.length} tests passed.`);
    process.exit(failed ? 1 : 0);
})();
