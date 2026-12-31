/**
 * Semestero ME - Mobile Asset Bundler for Capacitor / Android
 * Copies clean production assets into the 'www' directory for Android native compilation.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WWW = path.join(ROOT, 'www');

// Ensure clean www directory
if (fs.existsSync(WWW)) {
    fs.rmSync(WWW, { recursive: true, force: true });
}
fs.mkdirSync(WWW, { recursive: true });

// Core files and assets needed by Semestero ME
const FILES_TO_COPY = [
    'index.html',
    'sentry_logger.js',
    'utils.js',
    'safe_storage.js',
    'android_backup.js',
    'tap_feedback.js',
    'icons.js',
    'campus_map.js',
    'campus_map_data.js',
    'app.js',
    'bug_report_extras.js',
    'bug_report.js',
    'whats_new.js',
    'version_window.js',
    'wifi_history.js',
    'wifi_host.js',
    'wifi_sync.js',
    'phone_calendar.js',
    'phone_reminders.js',
    'whats_new_picture.webp',
    'preloaded_user_state.js',
    'styles.css',
    'planner_module.js',
    'planner_catalog.js',
    'own_photo.js',
    'auth_sync.js',
    'timetable_generator.js',
    'pangea_knowledge_hub.js',
    'attendance_hub.js',
    'exam_readiness_hub.js',
    'calendar_sync_engine.js',
    'grade_sheet.js',
    'thinking_orbs.js',
    'moodle_sync.js',
    'modal_help.js',
    'interactive_tour.js',
    'accessibility.js',
    'accessibility.css',
    'ui_enhancements.js',
    'site_analytics.js',
    'technion_academic_calendar.js',
    'sap_sync_engine.js',
    'ai_render.js',
    'ai_assistant.js',
    'pen_circle.js',
    'pen_notes.js',
    'screen_motion.js',
    'ai_study_panel.js',
    'curriculum_template.js',
    'sw.js',
    'manifest.json',
    'cheesefork_database.js',
    'adir_avatar_small.png',
    'adir_avatar_small.webp',
    'pangea_icon.png',
    'gcal_icon.svg',
    'grades_icon.png',
    'drive_icon.svg',
    'cheesefork_icon.png',
    'cheesefork_icon.webp',
    'asat_icon.png',
    'panopto_icon.svg',
    'moodle_icon.svg',
    'notification-badge.png',
    'widgets.html',
    'watch.html',
    'watch_companion.js',
    'shortcut-semester-192.png',
    'shortcut-schedule-192.png',
    'shortcut-tasks-192.png',
    'shortcut-exam-192.png',
    'favicon.ico',
    'favicon.svg',
    'favicon-96x96.png',
    'apple-touch-icon.png',
    'icon-48.png',
    'icon-192.png',
    'icon-512.png',
    'icon_small.png',
    'icon_small.webp',
    'web-app-manifest-192x192.png',
    'web-app-manifest-512x512.png'
];

let copiedCount = 0;
FILES_TO_COPY.forEach(file => {
    const src = path.join(ROOT, file);
    const dest = path.join(WWW, file);
    if (fs.existsSync(src)) {
        fs.copyFileSync(src, dest);
        copiedCount++;
    } else {
        console.warn(`[Build Mobile] Optional file missing: ${file}`);
    }
});

// Copy Windows/web Adaptive Card widget manifests referenced by widgets.html
const widgetsSrcDir = path.join(ROOT, 'widgets');
const widgetsDestDir = path.join(WWW, 'widgets');
if (fs.existsSync(widgetsSrcDir)) {
    fs.mkdirSync(widgetsDestDir, { recursive: true });
    fs.readdirSync(widgetsSrcDir).forEach(entry => {
        if (entry.endsWith('.json')) {
            fs.copyFileSync(path.join(widgetsSrcDir, entry), path.join(widgetsDestDir, entry));
            copiedCount++;
        }
    });
}

console.log(`✅ Successfully prepared mobile bundle in /www with ${copiedCount} files.`);
