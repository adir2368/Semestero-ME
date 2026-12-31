// Service Worker for Academic Skill Tree (Semestero ME) - v4.3.0
const CACHE_NAME = 'semestero-me-v4.3.0';
const ASSET_VERSION = CACHE_NAME.replace('semestero-me-v', '');
const toPrecacheUrl = (asset) => (/\.(js|css)$/.test(asset) ? `${asset}?v=${ASSET_VERSION}` : asset);

const STATIC_ASSETS = [
    './',
    './index.html',
    './sentry_logger.js',
    './utils.js',
    './safe_storage.js',
    './android_backup.js',
    './tap_feedback.js',
    './styles.css',
    './accessibility.css',
    './ui_enhancements.js',
    './accessibility.js',
    './preloaded_user_state.js',
    './curriculum_template.js',
    './planner_catalog.js',
    './planner_module.js',
    './technion_academic_calendar.js',
    './sap_sync_engine.js',
    './timetable_generator.js',
    './own_photo.js',
    './auth_sync.js',
    './site_analytics.js',
    './pangea_knowledge_hub.js',
    './attendance_hub.js',
    './exam_readiness_hub.js',
    './calendar_sync_engine.js',
    './thinking_orbs.js',
    './grade_sheet.js',
    './modal_help.js',
    './interactive_tour.js',
    './moodle_sync.js',
    './bug_report_extras.js',
    './bug_report.js',
    './campus_map.js',
    './campus_map_data.js',
    './app.js',
    './whats_new.js',
    './version_window.js',
    './wifi_history.js',
    './wifi_host.js',
    './wifi_sync.js',
    './phone_calendar.js',
    './phone_reminders.js',
    './icons.js',
    './whats_new_picture.webp',
    './ai_render.js',
    './ai_assistant.js',
    './pen_circle.js',
    './pen_notes.js',
    './screen_motion.js',
    './ai_study_panel.js',
    './manifest.json',
    './llms.txt',
    './favicon.ico',
    './favicon.svg',
    './favicon-96x96.png',
    './icon-48.png',
    './icon.png',
    './icon_small.png',
    './icon_small.webp',
    './icon-192.png',
    './icon-512.png',
    './web-app-manifest-192x192.png',
    './web-app-manifest-512x512.png',
    './apple-touch-icon.png',
    './faculty_logo_cyan.png',
    './adir_avatar_small.png',
    './adir_avatar_small.webp',
    './pangea_icon.png',
    './gcal_icon.svg',
    './grades_icon.png',
    './drive_icon.svg',
    './cheesefork_icon.png',
    './cheesefork_icon.webp',
    './asat_icon.png',
    './panopto_icon.svg',
    './moodle_icon.svg',
    './notification-badge.png',
    './notification-badge-96.png',
    './watch.html',
    './watch_companion.js',
    './widgets.html'
];

// Install: Cache core application assets and activate immediately
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            console.log('[SW] Pre-caching static assets for offline use');
            return cache.addAll(STATIC_ASSETS.map(toPrecacheUrl));
        }).then(() => self.skipWaiting())
    );
});

// Activate: Clean up old cache versions and claim clients
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.map((key) => {
                    if (key !== CACHE_NAME) {
                        console.log('[SW] Removing old cache:', key);
                        return caches.delete(key);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

// Fetch: Network-first for application code (HTML, JS, CSS) to ensure instant updates; Cache-first for images
self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') {
        return;
    }
    const url = new URL(event.request.url);

    // Never intercept or cache external APIs (Supabase, Google, Technion, etc.) or local proxy routes
    if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.hostname.includes('supabase.co') || url.hostname.includes('google.com') || url.hostname.includes('technion.ac.il') || url.protocol.startsWith('chrome-extension')) {
        return;
    }

    // The phone app sends every outside request through one address, /_capacitor_http_interceptor_?u=<real address>.
    // Caching ignores the part after ?, so the first answer would be returned for all of them.
    if (url.pathname.startsWith('/_capacitor_')) return;

    // The version check reads package.json. A saved copy would hide every later version.
    if (url.pathname.endsWith('/package.json')) return;

    // The list of changes of a newer version (version_window.js). Saving it would put the newer page among the files of this version.
    if (url.searchParams.has('version_notes')) return;

    const isAppCode = event.request.mode === 'navigate' || 
                      url.pathname.endsWith('.html') || 
                      url.pathname.endsWith('.js') || 
                      url.pathname.endsWith('.css');

    if (isAppCode) {
        // Network-First strategy: always fetch freshest version online, fallback to cache offline
        event.respondWith(
            fetch(event.request, { cache: 'no-cache' }).then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200) {
                    const responseToCache = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, responseToCache);
                    });
                }
                return networkResponse;
            }).catch(() => {
                return caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
                    if (cachedResponse) return cachedResponse;
                    if (event.request.mode === 'navigate') {
                        return caches.match('./index.html', { ignoreSearch: true });
                    }
                });
            })
        );
        return;
    }

// Cache-first for images, fonts, and icons (ignoreSearch ensures ?v=3.0.x hits precached icons offline)
    event.respondWith(
        caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
            if (cachedResponse) return cachedResponse;

            return fetch(event.request).then((networkResponse) => {
                if (!networkResponse || networkResponse.status !== 200) {
                    return networkResponse;
                }
                const responseToCache = networkResponse.clone();
                caches.open(CACHE_NAME).then((cache) => {
                    cache.put(event.request, responseToCache);
                });
                return networkResponse;
            });
        })
    );
});

// Skip waiting immediately when instructed by the client
self.addEventListener('message', (event) => {
    if (event.data && event.data.action === 'skipWaiting') {
        self.skipWaiting();
    }
    if (event.data && event.data.action === 'version' && event.ports[0]) {
        event.ports[0].postMessage(CACHE_NAME.replace('semestero-me-v', ''));
    }
});

// Notification Click Handler: Deep-link to Timetable or Tasks view
self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const tag = event.notification.tag;
    const action = event.action;
    let targetTab = 'curriculum';

    if (tag === 'ast-today-lectures' || (tag && tag.startsWith('ast-reminder-')) || action === 'open-timetable') {
        targetTab = 'timetable';
    } else if (tag === 'ast-upcoming-tasks' || action === 'open-tasks') {
        targetTab = 'tasks';
    }

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if (client.url && 'focus' in client) {
                    client.postMessage({ type: 'NAVIGATE_TAB', tab: targetTab });
                    return client.focus();
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow('./?tab=' + targetTab);
            }
        })
    );
});

// Push Notification Handler: Process background web push messages
self.addEventListener('push', (event) => {
    let data = {};
    if (event.data) {
        try {
            data = event.data.json();
        } catch (e) {
            data = { title: 'Semestero ME', body: event.data.text() };
        }
    }
    const title = data.title || '🔔 תזכורת שיעור אקדמי';
    const options = {
        body: data.body || 'יש לך אירוע קרוב במערכת השעות',
        icon: 'icon.png',
        badge: 'notification-badge.png',
        tag: data.tag || 'ast-push-reminder',
        renotify: true,
        vibrate: [250, 100, 250, 100, 250],
        data: data.data || { tab: 'timetable' }
    };
    event.waitUntil(self.registration.showNotification(title, options));
});

// Periodic Background Sync Handler
self.addEventListener('periodicsync', (event) => {
    if (event.tag === 'check-class-reminders') {
        console.log('[SW] Running periodic background sync for class reminders');
    }
});


