# Tests

`npm test` runs the list in `scripts/run_tests.js`. The files below are not in that list. They were sorted on 2026-12-23 against v3.5.10, without internet. Nothing was deleted.

A test that opens a browser must take its port from `process.env.TEST_PORT`. The runner gives each test ten ports of its own, from that number up. Two tests with the same port end up in one browser and fail at random.

## Pass today, but stop passing between 60 and 200 days from 2026-12-23 (3)

They contain fixed dates. Make the dates relative, then add them to the list.

- `test_moodle_zoom_filter.test.js`
- `verify_moodle_manual_sync_and_completion_lock.js`
- `verify_shortcuts_moodle_and_admin.js`

## Pass, but can't run beside other tests yet (8)

They open a browser and share port 8080, and on Windows they save pictures to a fixed folder. Give each its own port and temporary folder, then add them to the list.

- `qa_verify_physics_variant.js`
- `qa_verify_planner_mandatory.js`
- `test_onboarding_auth_flow.js`
- `verify_homework_policy_tracker.js`
- `verify_all_connections_and_sync_guards.js`
- `verify_homework_submission_states.js`
- `verify_guest_isolation_full.js`
- `verify_tasks_refresh_and_dedup.js`

## Can't fail (7)

They passed with no internet or with the app's code emptied, so a pass says nothing.

- `audit_external_links.js`
- `check_user_external_links.js`
- `verify_live_production.js`
- `unit_dedup_logic.js`
- `unit_task_normalizer.js`
- `deep_engine_stress_test.js`
- `browser_cdp_qa_audit.js`

## Need something that isn't in the repository (4)

CheeseFork over the internet, the k6 program, or a built watch app.

- `cheesefork_precision_sync.test.js`
- `k6_load_test.js`
- `verify_orientation_lock_security.test.js`
- `verify_wear_tasks_expand_and_vertical_centering.test.js`

## Fail because the test is outdated (11)

They expect an old version number, a certain weekday, a screen that has since moved, or a browser at a fixed place.

- `qa_verify_classification_exams.js`
- `qa_verify_performance_browser.js`
- `qa_verify_watch_browser.js`
- `qa_verify_watch_day_sync_browser.js`
- `test_manual_tasks_e2e_verified.js`
- `verify_spotlight_guided_tour.js`
- `verify_v2412_device_separation.js`
- `verify_v2413_gear_badge.js`
- `verify_v2414_flask_gear.js`
- `verify_v2415_miluim_disclaimer.js`
- `verify_v262_back_to_top.js`

## Log in to the live server (3)

They need the owner's real password. Don't run them. The last two got no further than the login here.

- `verify_zero_default_account_and_apk_security.js`
- `verify_admin_telemetry_and_no_quick_login.js`
- `verify_integrations_hub_cdp.js`

## Pass once the app is served on port 8080 (3)

They don't start `server.js` themselves.

- `verify_local_miluim_and_moodle.js`
- `verify_pre_anchor_and_clean_ui.js`
- `verify_unconnected_sync_guards.js`

## Fail because of one outdated detail (7)

Each was traced on 2026-12-23 and passed in a scratch copy once that detail was changed or removed. None showed a fault in the app.

- `new_features_validation_test.js`: expects the text `webcal://` in `app.js`; the calendar link is now read from saved settings
- `qa_verify_grade_sheet_browser.js`: expects an average of 88 to 90; 38.5 credits at 82.60 and 73.5 at 90 give 87.46, as the app shows
- `qa_verify_planner_interactive_restore_and_collapse.js`: waits 2.5 seconds for Chrome, which is too short on a slow computer
- `test_attendance_and_perpetual_ditch.test.js`: its fake button lacks `style.setProperty`, which hold-to-delete uses
- `test_pass3_tasks_moodle_hardening.js`: expects an older form of the reserve-duty label, and sample data that was removed from `preloaded_user_state.js`
- `verify_integrations_hub_and_unconnected_jumps.js`: expects an older message after saving the CheeseFork link
- `verify_tasks_multi_select_and_actions.js`: deletes without the hold-to-delete confirmation, and doesn't wait for the rows to leave

## Checks something that was replaced (1)

- `test_pass0_shared_core_hardening.js`: expects the visit counter to write to the table directly; since v3.5.1 it calls `sem_track`
