/**
 * Semestero ME - UI Enhancements Suite
 * 
 * Includes:
 * 1. Global Command Palette & Smart Search (Ctrl+K / ⌘K / /)
 * 2. Keyboard Shortcuts Engine (1-6 tab switching, Esc to close, ?, Ctrl+S)
 * 3. Floating "Back to Top" Scroll Button
 * 4. One-Click Copy to Clipboard with Feedback
 * 5. Course Wishlist (Save for Later) & Recently Viewed Courses
 * 6. Interactive Side-by-Side Course Comparison Tool
 * 7. Searchable Technion FAQ & Academic Rights Knowledge Base
 * 8. Modal Reading & Scroll Progress Bar
 * 9. UI Text Scale Accessibility Controller
 */

(function(window, document) {
    'use strict';

    function escHtml(str) {
        if (window.__semesteroUtils && typeof window.__semesteroUtils.escapeHtml === 'function') {
            return window.__semesteroUtils.escapeHtml(str);
        }
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // =========================================================================
    // 1. Storage & State Management
    // =========================================================================
    const STORAGE_KEYS = {
        WISHLIST: 'ast_course_wishlist_v1',
        RECENT: 'ast_recently_viewed_v1',
        FONT_SCALE: 'ast_ui_font_scale_v1'
    };

    function getScopedEnhancementKey(baseKey) {
        if (baseKey === STORAGE_KEYS.FONT_SCALE) return baseKey;
        try {
            if (window.AuthSync && typeof window.AuthSync.isLoggedIn === 'function' && window.AuthSync.isLoggedIn() && typeof window.AuthSync.getActiveUser === 'function') {
                const u = window.AuthSync.getActiveUser();
                if (u && u.id) return `${baseKey}_${u.id}`;
            }
        } catch (e) {}
        return `${baseKey}_guest`;
    }

    function safeGetJson(key, defaultVal) {
        try {
            const scoped = getScopedEnhancementKey(key);
            const data = localStorage.getItem(scoped) || localStorage.getItem(key);
            return data ? JSON.parse(data) : defaultVal;
        } catch (e) {
            return defaultVal;
        }
    }

    function safeSetJson(key, val) {
        try {
            const scoped = getScopedEnhancementKey(key);
            localStorage.setItem(scoped, JSON.stringify(val));
        } catch (e) {}
    }

    // =========================================================================
    // 2. Toast & Copy Utilities
    // =========================================================================
    window.copyToClipboard = async function(text, successMsg, triggerEl) {
        if (!text) return;
        const msg = successMsg || `📋 הועתק ללוח: "${text}"`;
        const btn = triggerEl || (document.activeElement && document.activeElement.tagName === 'BUTTON' ? document.activeElement : null);
        // Principle 10 (Doherty Threshold <400ms): immediate optimistic visual confirmation before clipboard promise resolves
        if (btn && typeof window.triggerConfirmPulse === 'function') {
            window.triggerConfirmPulse(btn, 'הועתק!');
        }
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            }
            if (typeof window.showHudToast === 'function') {
                window.showHudToast(msg, 'success');
            } else if (typeof window.showToastNotification === 'function') {
                window.showToastNotification(msg, 'success');
            }
        } catch (err) {
            console.warn('[Clipboard] Copy failed:', err);
        }
    };

    // =========================================================================
    // 3. Back to top: once the screen is scrolled down, the open tab in the menu shows an arrow and leads up.
    //    There is no floating button, because it covered text on every screen size.
    // =========================================================================
    function initBackToTop() {
        const WORKSPACES = { settings: 'settings-workspace', tasks: 'notion-tasks-workspace', calendar: 'notion-tasks-workspace', timetable: 'timetable-workspace', planner: 'planner-workspace' };

        // The page itself, never a list inside it. The course map and study tracking have their own ways to move.
        function scrolledPage() {
            const tab = window.currentActiveTab || (document.body && document.body.getAttribute('data-active-tab')) || 'curriculum';
            const ws = WORKSPACES[tab] && document.getElementById(WORKSPACES[tab]);
            if (!ws || ws.style.display === 'none') return null;
            const inner = tab === 'planner' && ws.querySelector('.planner-wrapper');
            return inner && inner.scrollHeight > inner.clientHeight ? inner : ws;
        }

        function showArrow(tab, on) {
            const icon = tab.querySelector('.nav-tab-icon svg'), label = tab.querySelector('.nav-tab-label');
            if (!icon || !label || tab.classList.contains('leads-up') === on) return;
            tab.classList.toggle('leads-up', on);
            if (on) {
                tab._ownIcon = icon.innerHTML;
                tab._ownTitle = tab.getAttribute('title');
                icon.innerHTML = '<use href="#i-to-top"/>';
                tab.setAttribute('title', 'חזרה לראש העמוד');
                tab.setAttribute('aria-label', label.textContent.trim() + ' – חזרה לראש העמוד');
            } else {
                icon.innerHTML = tab._ownIcon;
                if (tab._ownTitle === null) tab.removeAttribute('title'); else tab.setAttribute('title', tab._ownTitle);
                tab.removeAttribute('aria-label');
            }
        }

        function updateVisibility() {
            const page = scrolledPage();
            const far = !!page && Math.max(page.scrollTop, window.scrollY || 0) > 220;
            document.querySelectorAll('.nav-tabs-left .nav-tab').forEach((tab) => showArrow(tab, far && tab.classList.contains('active')));
        }

        function scrollActiveViewToTop(smooth = true) {
            const places = [...new Set(Object.values(WORKSPACES))].map((id) => document.getElementById(id));
            [scrolledPage(), ...places, document.documentElement, document.body].forEach((el) => {
                if (!el) return;
                if (typeof el.scrollTo === 'function') el.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
                else el.scrollTop = 0;
            });
            setTimeout(updateVisibility, smooth ? 350 : 20);
        }

        // Before the tab's own handler, which would build the whole screen again
        document.addEventListener('click', (e) => {
            if (!e.target || !e.target.closest || !e.target.closest('.nav-tab.leads-up')) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            scrollActiveViewToTop(true);
        }, true);

        document.addEventListener('scroll', updateVisibility, { capture: true, passive: true });
        window.addEventListener('resize', updateVisibility, { passive: true });

        window.scrollActiveViewToTop = scrollActiveViewToTop;
        window.updateBackToTopVisibility = updateVisibility;
        updateVisibility();
    }

    // =========================================================================
    // 4. Modal Reading & Scroll Progress Bar
    // =========================================================================
    function attachModalScrollProgress(modalBodyEl, progressEl) {
        if (!modalBodyEl || !progressEl) return;
        const handler = () => {
            const scrollTop = modalBodyEl.scrollTop || 0;
            const scrollHeight = (modalBodyEl.scrollHeight || 0) - (modalBodyEl.clientHeight || 0);
            const progress = scrollHeight > 0 ? (scrollTop / scrollHeight) * 100 : 0;
            const newWidth = `${Math.min(100, Math.max(0, Math.round(progress)))}%`;
            if (progressEl.style.width !== newWidth) {
                progressEl.style.width = newWidth;
            }
        };
        modalBodyEl.removeEventListener('scroll', modalBodyEl._progressHandler);
        modalBodyEl._progressHandler = handler;
        modalBodyEl.addEventListener('scroll', handler, { passive: true });
        handler();
    }

    // =========================================================================
    // 5. Course Wishlist (Save for Later) & Recently Viewed
    // =========================================================================
    const CourseWishlist = {
        getAll() {
            return safeGetJson(STORAGE_KEYS.WISHLIST, []);
        },
        has(code) {
            const norm = String(code || '').replace(/^0+/, '');
            return this.getAll().some(c => String(c.code).replace(/^0+/, '') === norm);
        },
        toggle(course) {
            if (!course || !course.code) return false;
            let list = this.getAll();
            const norm = String(course.code).replace(/^0+/, '');
            const idx = list.findIndex(c => String(c.code).replace(/^0+/, '') === norm);
            let isAdded = false;
            if (idx >= 0) {
                list.splice(idx, 1);
                isAdded = false;
            } else {
                list.push({
                    code: course.code,
                    altCode: course.altCode,
                    name: course.name,
                    credits: course.credits,
                    faculty: course.faculty || 'הנדסת מכונות',
                    addedAt: Date.now()
                });
                isAdded = true;
            }
            safeSetJson(STORAGE_KEYS.WISHLIST, list);
            const msg = isAdded ? `⭐ הקורס ${course.name} נשמר במועדפים!` : `הקורס ${course.name} הוסר מהמועדפים`;
            if (typeof window.showHudToast === 'function') window.showHudToast(msg, isAdded ? 'success' : 'info');
            this.renderWishlistPillCount();
            return isAdded;
        },
        renderWishlistPillCount() {
            const count = this.getAll().length;
            const badge = document.getElementById('wishlist-badge-count');
            if (badge) {
                badge.innerText = count;
                badge.style.display = count > 0 ? 'inline-flex' : 'none';
            }
        }
    };
    window.CourseWishlist = CourseWishlist;

    const RecentlyViewed = {
        getAll() {
            return safeGetJson(STORAGE_KEYS.RECENT, []);
        },
        track(course) {
            if (!course || !course.code) return;
            const norm = String(course.code).replace(/^0+/, '');
            let list = this.getAll().filter(c => String(c.code).replace(/^0+/, '') !== norm);
            list.unshift({
                code: course.code,
                name: course.name,
                credits: course.credits,
                viewedAt: Date.now()
            });
            list = list.slice(0, 7); // keep last 7
            safeSetJson(STORAGE_KEYS.RECENT, list);
            this.renderRecentChips();
        },
        renderRecentChips() {
            const container = document.getElementById('recent-courses-chips-container');
            if (!container) return;
            const list = this.getAll();
            if (list.length === 0) {
                container.style.display = 'none';
                return;
            }
            container.style.display = 'flex';
            container.innerHTML = `
                <span style="font-size: 0.72rem; color: #94a3b8; display: inline-flex; align-items: center; gap: 4px; font-weight: 700; margin-left: 6px;">
                    <span>🕒</span> <span>נצפו לאחרונה:</span>
                </span>
                ${list.map(c => `
                    <button type="button" class="recent-course-chip" data-recent-code="${escUiHtml(c.code)}" title="${escUiHtml(c.name)} (${escUiHtml(c.credits)} נק״ז)">
                        <span style="font-weight: 800; color: #38bdf8;">${escUiHtml(c.code)}</span>
                        <span style="max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escUiHtml(c.name)}</span>
                    </button>
                `).join('')}
            `;
            container.querySelectorAll('.recent-course-chip[data-recent-code]').forEach(btn => {
                btn.addEventListener('click', () => {
                    openAnyCourseModal(btn.dataset.recentCode);
                });
            });
        }
    };
    window.RecentlyViewed = RecentlyViewed;

    function escUiHtml(str) {
        if (typeof window !== 'undefined' && window.__semesteroUtils && typeof window.__semesteroUtils.escapeHtml === 'function') {
            return window.__semesteroUtils.escapeHtml(str);
        }
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getCourseCodeVariantsSafe(code, altCode) {
        if (typeof window !== 'undefined' && window.__semesteroUtils && typeof window.__semesteroUtils.getTechnionCourseCodeVariants === 'function') {
            return window.__semesteroUtils.getTechnionCourseCodeVariants(code, altCode);
        }
        const vals = [];
        [code, altCode].forEach(v => {
            if (!v) return;
            const s = String(v).trim();
            if (s) {
                vals.push(s);
                vals.push(s.replace(/^0+/, ''));
            }
        });
        return Array.from(new Set(vals));
    }

    function openAnyCourseModal(rawCode) {
        if (!rawCode) return;
        const variants = getCourseCodeVariantsSafe(rawCode);
        if (window.gameState && window.gameState.courses && typeof window.openCourseDetails === 'function') {
            const matchedKey = variants.find(v => window.gameState.courses[v]);
            if (matchedKey) {
                window.openCourseDetails(matchedKey);
                return;
            }
        }
        if (typeof window.openCourseDetails === 'function') {
            window.openCourseDetails(rawCode);
        } else if (window.DegreePlanner && typeof window.DegreePlanner.openCourseDetailModal === 'function') {
            window.DegreePlanner.openCourseDetailModal(rawCode);
        } else if (typeof window.openCourseComparisonModal === 'function') {
            window.openCourseComparisonModal(rawCode);
        }
    }

    // =========================================================================
    // 6. Global Command Palette & Smart Search (Ctrl+K / ⌘K)
    // =========================================================================
    let allSearchableIndex = [];
    let currentRenderedMatches = [];

    function buildSearchIndex() {
        const items = [];

        // 1. Quick Navigation Tabs
        const tabs = [
            { id: 'tab-tree', title: 'עץ מיומנויות אקדמי (Skill Tree)', icon: '🌳', shortcut: '1', action: () => window.switchTab && window.switchTab('tree') },
            { id: 'tab-planner', title: 'תכנון תואר רב-סמסטריאלי (Degree Planner)', icon: '🎓', shortcut: '2', action: () => window.switchTab && window.switchTab('planner') },
            { id: 'tab-timetable', title: 'מערכת שעות שבועית (Timetable)', icon: '🕒', shortcut: '3', action: () => window.switchTab && window.switchTab('timetable') },
            { id: 'tab-tasks', title: 'לוח משימות ומודל (Tasks Kanban)', icon: '📋', shortcut: '4', action: () => window.switchTab && window.switchTab('tasks') },
            { id: 'tab-exams', title: 'לוח מבחנים ומועדים (Exams)', icon: '✍', shortcut: '5', action: () => window.switchTab && window.switchTab('exams') },
            { id: 'tab-settings', title: 'הגדרות מערכת וגיבוי (Settings)', icon: '⚙️', shortcut: '6', action: () => window.switchTab && window.switchTab('settings') }
        ];
        tabs.forEach(t => items.push({ ...t, type: 'nav', group: 'ניווט מהיר' }));

        // 2. Global Actions
        const actions = [
            { id: 'act-tour', title: 'מדריך מערכת וסיור אינטראקטיבי (Tutorial Academy)', icon: '🧭', shortcut: 'T', action: () => (window.openTutorialHubModal ? window.openTutorialHubModal() : window.startInteractiveTour && window.startInteractiveTour()) },
            { id: 'act-grade-sheet', title: 'גיליון ציונים אישי וסימולטור ציונים (Academic Grade Sheet & What-If)', icon: '📃', shortcut: 'Ctrl+Shift+G', action: () => window.openGradeSheetModal && window.openGradeSheetModal() },
            { id: 'act-audit', title: 'בדיקת זכאות לתואר ודרישות סיום (Graduation Audit)', icon: '🎓', shortcut: 'Ctrl+G', action: () => window.DegreePlanner && (window.DegreePlanner.openGraduationClearanceModal ? window.DegreePlanner.openGraduationClearanceModal() : window.DegreePlanner.openGraduationAuditModal && window.DegreePlanner.openGraduationAuditModal()) },
            { id: 'act-faq', title: 'מרכז זכויות ושאלות נפוצות (Technion FAQ & Rights)', icon: '📓', shortcut: 'Ctrl+H', action: () => window.openFaqModal() },
            { id: 'act-compare', title: 'השוואת קורסי בחירה צד-מול-צד (Course Comparator)', icon: '🆚', shortcut: '', action: () => window.openCourseComparisonModal() },
            { id: 'act-downloads', title: 'מרכז הורדה ישירה (Android APK / מחשב)', icon: '⬇️', shortcut: 'Ctrl+D', action: () => window.openDownloadModal() },
            { id: 'act-watch', title: 'שעון חכם - תצוגת Galaxy Watch 8 (Wear OS Companion)', icon: '⌚', shortcut: 'Ctrl+Shift+W', action: () => window.open('watch.html', '_blank', 'width=460,height=460,resizable=no') },
            { id: 'act-sync', title: 'סנכרון מיידי לענן (Supabase Cloud Sync)', icon: '🔄', shortcut: 'Ctrl+S', action: () => window.AuthSync && window.AuthSync.syncToCloud && window.AuthSync.syncToCloud() },
            { id: 'act-shortcuts', title: 'מקשי קיצור במקלדת (Keyboard Shortcuts)', icon: '⌨️', shortcut: '?', action: () => window.openKeyboardShortcutsModal() }
        ];
        if (window.AuthSync && typeof window.AuthSync.isAdirActive === 'function' && window.AuthSync.isAdirActive()) {
            actions.push({
                id: 'act-site-analytics',
                title: 'סטטיסטיקת שימוש, משתמשים וכניסות (Audience & Telemetry)',
                icon: '👥',
                shortcut: 'Ctrl+Shift+A',
                type: 'action',
                group: 'ניהול מערכת (מנהל בלבד)',
                action: () => window.SiteAnalytics && window.SiteAnalytics.openModal()
            });
        }
        actions.forEach(a => items.push({ ...a, type: 'action', group: a.group || 'פעולות מערכת' }));

        // 3. Courses from active gameState, CheeseFork & Planner catalog
        const courseMap = new Map();
        const addCourseEntry = (code, altCode, name, credits, faculty) => {
            if (!code || !name) return;
            const variants = getCourseCodeVariantsSafe(code, altCode);
            const canonicalKey = variants.find(v => /^\d{6}$/.test(v)) || String(code);
            if (courseMap.has(canonicalKey)) return;
            courseMap.set(canonicalKey, {
                id: `course-${canonicalKey}`,
                code: canonicalKey,
                codeVariants: variants,
                title: `${canonicalKey} - ${name}`,
                name: name,
                credits: credits,
                faculty: faculty || 'טכניון',
                icon: '📚',
                type: 'course',
                group: 'קורסים אקדמיים',
                action: () => {
                    RecentlyViewed.track({ code: canonicalKey, name: name, credits: credits });
                    openAnyCourseModal(canonicalKey);
                }
            });
        };

        if (window.gameState && window.gameState.courses) {
            Object.values(window.gameState.courses).forEach(c => {
                if (c && c.code) addCourseEntry(c.code, c.altCode, c.name, c.credits, c.faculty || 'מכונות');
            });
        }
        if (window.CHEESEFORK_DB && Array.isArray(window.CHEESEFORK_DB)) {
            window.CHEESEFORK_DB.forEach(c => {
                addCourseEntry(c.code6 || c.rawNum || c.code, c.rawNum || c.code, c.name, c.credits, c.faculty || 'טכניון');
            });
        }
        if (window.PLANNER_CATALOG) {
            Object.values(window.PLANNER_CATALOG).forEach(list => {
                if (Array.isArray(list)) {
                    list.forEach(c => {
                        addCourseEntry(c.code || c.altCode, c.altCode, c.name, c.credits, c.faculty || 'מכונות');
                    });
                }
            });
        }
        courseMap.forEach(item => items.push(item));

        // 4. Tasks from Notion / GameState
        if (window.gameState && window.gameState.notionTasks && Array.isArray(window.gameState.notionTasks)) {
            window.gameState.notionTasks.slice(0, 20).forEach(t => {
                items.push({
                    id: `task-${t.id || t.title}`,
                    title: `משימה: ${t.title || 'ללא כותרת'} (${t.course || 'כללי'})`,
                    icon: '📝',
                    type: 'task',
                    group: 'משימות ומטלות',
                    action: () => {
                        if (window.switchTab) window.switchTab('tasks');
                    }
                });
            });
        }

        allSearchableIndex = items;
    }

    let activeSelectedIndex = 0;

    window.openCommandPalette = function() {
        buildSearchIndex();
        let modal = document.getElementById('command-palette-modal');
        if (!modal) {
            createCommandPaletteModal();
            modal = document.getElementById('command-palette-modal');
        }
        modal.style.display = 'flex';
        modal.classList.add('active');
        if (window.ModalHelp && typeof window.ModalHelp.setupTriggerForModal === 'function') {
            window.ModalHelp.setupTriggerForModal('command-palette-modal');
        }
        const input = document.getElementById('command-palette-input');
        if (input) {
            input.value = '';
            input.focus();
        }
        renderCommandPaletteResults('');
    };

    window.closeCommandPalette = function() {
        const modal = document.getElementById('command-palette-modal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }
    };

    function createCommandPaletteModal() {
        const div = document.createElement('div');
        div.id = 'command-palette-modal';
        div.className = 'modal-overlay command-palette-overlay';
        div.style.display = 'none';
        div.innerHTML = `
            <div class="command-palette-container" onclick="event.stopPropagation()">
                <div class="command-palette-header">
                    <span class="command-palette-search-icon">🔍</span>
                    <input type="text" id="command-palette-input" class="command-palette-input" placeholder="חפש קורס, משימה, פעולה או טאב... (Ctrl+K)" autocomplete="off" spellcheck="false" dir="rtl">
                    <kbd class="command-palette-esc-kbd" onclick="window.closeCommandPalette()">ESC</kbd>
                </div>
                <div class="command-palette-body" id="command-palette-results">
                    <!-- Dynamic Search Results -->
                </div>
                <div class="command-palette-footer">
                    <span>נווט עם <kbd>↑</kbd> <kbd>↓</kbd></span>
                    <span>בחר עם <kbd>Enter</kbd></span>
                    <span>סגור עם <kbd>Esc</kbd></span>
                </div>
            </div>
        `;
        div.addEventListener('click', (e) => {
            if (e.target === div) window.closeCommandPalette();
        });
        document.body.appendChild(div);

        const input = document.getElementById('command-palette-input');
        input.addEventListener('input', (e) => {
            activeSelectedIndex = 0;
            renderCommandPaletteResults(e.target.value);
        });

        input.addEventListener('keydown', (e) => {
            const results = document.querySelectorAll('.command-palette-item');
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                activeSelectedIndex = (activeSelectedIndex + 1) % Math.max(1, results.length);
                updateItemSelection(results);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                activeSelectedIndex = (activeSelectedIndex - 1 + results.length) % Math.max(1, results.length);
                updateItemSelection(results);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (results[activeSelectedIndex]) {
                    results[activeSelectedIndex].click();
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                window.closeCommandPalette();
            }
        });
    }

    function updateItemSelection(results) {
        results.forEach((el, idx) => {
            if (idx === activeSelectedIndex) {
                el.classList.add('selected');
                el.scrollIntoView({ block: 'nearest' });
            } else {
                el.classList.remove('selected');
            }
        });
    }

    function renderCommandPaletteResults(query) {
        const container = document.getElementById('command-palette-results');
        if (!container) return;

        const rawQuery = String(query || '').trim();
        const q = rawQuery.toLowerCase();
        let matches = [];

        if (!q) {
            // Principle 9 (Hick's Law): Focused initial choices (6 tabs + top 3 primary actions); typing searches full index
            const navItems = allSearchableIndex.filter(item => item.type === 'nav');
            const topActions = allSearchableIndex.filter(item => item.type === 'action').slice(0, 3);
            matches = [...navItems, ...topActions];
        } else {
            const qNorm = q.replace(/^0+/, '');
            matches = allSearchableIndex.filter(item => {
                const titleMatch = (item.title || '').toLowerCase().includes(q);
                const variantMatch = Array.isArray(item.codeVariants)
                    ? item.codeVariants.some(v => v.toLowerCase().includes(q) || (qNorm && v.replace(/^0+/, '').includes(qNorm)))
                    : (item.code ? String(item.code).toLowerCase().includes(q) || (qNorm && String(item.code).replace(/^0+/, '').includes(qNorm)) : false);
                return titleMatch || variantMatch;
            }).slice(0, 24);

            // Include Pangea Knowledge Hub concepts and summaries
            if (q.length >= 2 && window.PangeaHub && typeof window.PangeaHub.search === 'function') {
                try {
                    const pangeaHits = window.PangeaHub.search(rawQuery) || [];
                    pangeaHits.slice(0, 8).forEach((r, idx) => {
                        matches.push({
                            id: `pangea-${idx}-${r.url || r.title}`,
                            title: `${r.title}${r.courseTitle ? ' (' + r.courseTitle + ')' : ''}`,
                            icon: r.type === 'concept' ? '💡' : '📖',
                            type: 'pangea',
                            group: 'סיכומי פנגייה ומושגים',
                            action: () => window.PangeaHub.openQuickPeek(r.url, r.title, r.url)
                        });
                    });
                } catch (e) {}
            }
        }

        currentRenderedMatches = matches;

        if (matches.length === 0) {
            container.innerHTML = `
                <div class="command-palette-empty">
                    <span style="font-size: 1.8rem; margin-bottom: 6px;">🔍</span>
                    <div>לא נמצאו תוצאות התואמות ל-"<strong>${escUiHtml(rawQuery)}</strong>"</div>
                    <div style="font-size: 0.78rem; color: #64748b; margin-top: 4px;">נסה לחפש לפי קוד קורס (למשל: 034053), מושג בפנגייה או פעולה</div>
                </div>
            `;
            return;
        }

        // Group matches
        const groups = {};
        const orderedMatches = [];
        matches.forEach(item => {
            const grp = item.group || 'תוצאות';
            if (!groups[grp]) groups[grp] = [];
            groups[grp].push(item);
        });

        let html = '';
        let globalIdx = 0;

        Object.keys(groups).forEach(grpName => {
            html += `<div class="command-palette-group-title">${escUiHtml(grpName)}</div>`;
            groups[grpName].forEach(item => {
                orderedMatches.push(item);
                const isSelected = globalIdx === activeSelectedIndex ? 'selected' : '';
                const shortcutHtml = item.shortcut ? `<kbd class="command-palette-shortcut">${escUiHtml(item.shortcut)}</kbd>` : '';
                const creditsHtml = item.credits ? `<span class="command-palette-credits">${escUiHtml(item.credits)} נק״ז</span>` : '';
                html += `
                    <div class="command-palette-item ${isSelected}" data-index="${globalIdx}">
                        <div class="command-palette-item-left">
                            <span class="command-palette-item-icon">${escUiHtml(item.icon)}</span>
                            <span class="command-palette-item-title">${escUiHtml(item.title)}</span>
                        </div>
                        <div class="command-palette-item-right">
                            ${creditsHtml}
                            ${shortcutHtml}
                        </div>
                    </div>
                `;
                globalIdx++;
            });
        });

        currentRenderedMatches = orderedMatches;
        container.innerHTML = html;

        // Click + Hover handling (safe closure binding without inline stringified functions)
        container.querySelectorAll('.command-palette-item').forEach(el => {
            el.addEventListener('click', () => {
                const idx = parseInt(el.dataset.index, 10);
                const chosen = currentRenderedMatches[idx];
                window.closeCommandPalette();
                if (chosen && typeof chosen.action === 'function') {
                    chosen.action();
                }
            });
            el.addEventListener('mouseenter', () => {
                activeSelectedIndex = parseInt(el.dataset.index, 10);
                updateItemSelection(container.querySelectorAll('.command-palette-item'));
            });
        });
    }

    // =========================================================================
    // 7. Keyboard Shortcuts Engine
    // =========================================================================
        function initKeyboardShortcuts() {
        // Ensure window.switchTab is available globally
        if (!window.switchTab) {
            window.switchTab = function(targetTab) {
                if (!targetTab) return;
                const str = String(targetTab).trim().toLowerCase();
                const mapping = {
                    '1': 'tab-curriculum',
                    'tree': 'tab-curriculum',
                    'curriculum': 'tab-curriculum',
                    'skill-tree': 'tab-curriculum',
                    '2': 'tab-planner',
                    'planner': 'tab-planner',
                    '3': 'tab-timetable',
                    'timetable': 'tab-timetable',
                    'schedule': 'tab-timetable',
                    '4': 'tab-tasks',
                    'tasks': 'tab-tasks',
                    'kanban': 'tab-tasks',
                    '5': 'tab-calendar',
                    'calendar': 'tab-calendar',
                    'exams': 'tab-calendar',
                    '6': 'tab-settings',
                    'settings': 'tab-settings'
                };
                const btnId = mapping[str];
                const btn = btnId ? document.getElementById(btnId) : null;
                if (btn) {
                    btn.click();
                } else if (typeof window.setActiveMainTab === 'function') {
                    const fallbackMap = {
                        '1': 'curriculum', 'tree': 'curriculum', 'curriculum': 'curriculum',
                        '2': 'planner', 'planner': 'planner',
                        '3': 'timetable', 'timetable': 'timetable',
                        '4': 'tasks', 'tasks': 'tasks',
                        '5': 'calendar', 'calendar': 'calendar', 'exams': 'calendar',
                        '6': 'settings', 'settings': 'settings'
                    };
                    window.setActiveMainTab(fallbackMap[str] || str);
                }
            };
        }

        const handleGlobalKeyDown = (e) => {
            if (window.RequiredInstall && typeof window.RequiredInstall.isOpen === 'function' && window.RequiredInstall.isOpen()) {
                const keyLow = (e.key || '').toLowerCase();
                const cd = e.code || '';
                if (e.key === 'Escape' || cd === 'Escape' || e.key === '/' || cd === 'Slash' || cd === 'NumpadDivide' || ((e.ctrlKey || e.metaKey) && (cd === 'KeyK' || keyLow === 'k' || e.key === 'ל' || cd === 'KeyS' || keyLow === 's' || e.key === 'ד'))) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }
            const activeEl = document.activeElement;
            const isTyping = activeEl && (
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName) || 
                activeEl.isContentEditable
            );

            const isCtrlOrMeta = e.ctrlKey || e.metaKey;
            const keyLower = (e.key || '').toLowerCase();
            const code = e.code || '';

            // 1. Command Palette Trigger: Ctrl+K / Cmd+K (works in EN, HE "ל", or by code) OR '/' when NOT typing
            const isKeyK = code === 'KeyK' || keyLower === 'k' || e.key === 'ל';
            if (isCtrlOrMeta && isKeyK && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.openCommandPalette) window.openCommandPalette();
                return;
            }

            if (!isTyping && !isCtrlOrMeta && !e.altKey && (e.key === '/' || code === 'Slash' || code === 'NumpadDivide')) {
                e.preventDefault();
                e.stopPropagation();
                if (window.openCommandPalette) window.openCommandPalette();
                return;
            }

            // 2. Global Escape: Always close only the single topmost open window / menu
            if (e.key === 'Escape' || code === 'Escape') {
                const ctxMenu = document.getElementById('task-context-menu');
                if (ctxMenu && ctxMenu.style.display === 'flex') {
                    e.preventDefault();
                    if (typeof window.hideTaskContextMenu === 'function') window.hideTaskContextMenu();
                    return;
                }

                const topWindow = getTopmostOpenWindow();
                if (topWindow) {
                    e.preventDefault();
                    closeSingleWindow(topWindow);
                    return;
                }

                if (window.selectedTasksMap && window.selectedTasksMap.size > 0 && !isTyping) {
                    if (typeof window.clearTasksSelection === 'function') {
                        e.preventDefault();
                        window.clearTasksSelection();
                        return;
                    }
                }

                if (isTyping && activeEl && typeof activeEl.blur === 'function') {
                    activeEl.blur();
                }
                return;
            }

            // 3. Ctrl+S / Cmd+S: Cloud Sync (works even when typing!)
            const isKeyS = code === 'KeyS' || keyLower === 's' || e.key === 'ד';
            if (isCtrlOrMeta && isKeyS && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.AuthSync && window.AuthSync.syncToCloud) {
                    window.AuthSync.syncNow();
                }
                return;
            }

            // 4. Ctrl+D / Cmd+D: Duplicate selected tasks (if tasks are selected) OR Direct Downloads Modal
            const isKeyD = code === 'KeyD' || keyLower === 'd' || e.key === 'ג';
            if (isCtrlOrMeta && isKeyD && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.selectedTasksMap && window.selectedTasksMap.size > 0 && typeof window.duplicateSelectedTasks === 'function') {
                    window.duplicateSelectedTasks();
                    return;
                }
                if (window.openDownloadModal) window.openDownloadModal();
                return;
            }

            // 4b. Ctrl+Shift+P / Cmd+Shift+P: Move selected tasks to course
            const isKeyP = code === 'KeyP' || keyLower === 'p' || e.key === 'פ';
            if (isCtrlOrMeta && e.shiftKey && !e.altKey && isKeyP) {
                if (window.selectedTasksMap && window.selectedTasksMap.size > 0 && typeof window.openMoveTasksModal === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.openMoveTasksModal();
                    return;
                }
            }

            // 4c. Delete: Delete / Move to Trash selected tasks (when not typing in fields)
            if ((e.key === 'Delete' || code === 'Delete') && !isTyping) {
                if (window.selectedTasksMap && window.selectedTasksMap.size > 0 && typeof window.deleteSelectedTasks === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.deleteSelectedTasks();
                    return;
                }
            }

            // 5. Ctrl+G / Cmd+G: Graduation Audit / Clearance Modal
            const isKeyG = code === 'KeyG' || keyLower === 'g' || e.key === 'ע';
            if (isCtrlOrMeta && isKeyG && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.DegreePlanner) {
                    if (window.DegreePlanner.openGraduationClearanceModal) {
                        window.DegreePlanner.openGraduationClearanceModal();
                    } else if (window.DegreePlanner.openGraduationAuditModal) {
                        window.DegreePlanner.openGraduationAuditModal();
                    }
                }
                return;
            }

            // 6. Ctrl+H / Cmd+H: FAQ & Student Rights Modal
            const isKeyH = code === 'KeyH' || keyLower === 'h' || e.key === 'י';
            if (isCtrlOrMeta && isKeyH && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.openFaqModal) window.openFaqModal();
                return;
            }

            // 7. Ctrl+Shift+A / Cmd+Shift+A: Admin Site Analytics (Adir only)
            const isKeyA = code === 'KeyA' || keyLower === 'a' || e.key === 'ש';
            if (isCtrlOrMeta && e.shiftKey && isKeyA) {
                if (window.AuthSync && typeof window.AuthSync.isAdirActive === 'function' && window.AuthSync.isAdirActive()) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (window.SiteAnalytics) window.SiteAnalytics.openModal();
                    return;
                }
            }

            // Stop here if user is typing in a text field
            if (isTyping) return;

            // 8. Shortcuts Cheat Sheet: '?' key when NOT typing
            if ((e.key === '?' || (e.shiftKey && (code === 'Slash' || e.key === '/'))) && !isCtrlOrMeta && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.openKeyboardShortcutsModal) window.openKeyboardShortcutsModal();
                return;
            }

            // 9. Interactive Tutorial Hub: 'T' key when NOT typing
            const isKeyT = code === 'KeyT' || keyLower === 't' || e.key === 'א';
            if (isKeyT && !isCtrlOrMeta && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.openTutorialHubModal) window.openTutorialHubModal();
                else if (window.startInteractiveTour) window.startInteractiveTour();
                return;
            }

            // 10. Number Keys 1-6: Quick Tab Switching
            let pressedDigit = null;
            if (code.startsWith('Digit')) {
                pressedDigit = code.replace('Digit', '');
            } else if (code.startsWith('Numpad')) {
                pressedDigit = code.replace('Numpad', '');
            } else if (e.key >= '1' && e.key <= '6') {
                pressedDigit = e.key;
            }

            if (pressedDigit && pressedDigit >= '1' && pressedDigit <= '6' && !isCtrlOrMeta && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (window.switchTab) {
                    window.switchTab(pressedDigit);
                    const tabNames = {
                        '1': 'עץ מיומנויות (מפת קורסים)',
                        '2': 'תכנון תואר (Planner)',
                        '3': 'מערכת שעות שבועית (Timetable)',
                        '4': 'לוח משימות (Tasks Kanban)',
                        '5': 'לוח שנה ומבחנים (Exams & Calendar)',
                        '6': 'הגדרות מערכת (Settings)'
                    };
                    if (typeof window.showHudToast === 'function') {
                        window.showHudToast(`מעבר לטאב: ${tabNames[pressedDigit] || pressedDigit} ⚡`, 'info');
                    }
                }
                return;
            }
        };

        // Attach with useCapture = true so it catches events early and reliably
        window.addEventListener('keydown', handleGlobalKeyDown, true);
    }

    // =========================================================================
    // 8. Interactive Side-by-Side Course Comparison Tool
    // =========================================================================
    window.openCourseComparisonModal = function(initialCode1, initialCode2) {
        let modal = document.getElementById('course-comparison-modal');
        if (!modal) {
            createCourseComparisonModal();
            modal = document.getElementById('course-comparison-modal');
        }
        modal.style.display = 'flex';
        modal.classList.add('active');
        if (window.ModalHelp && typeof window.ModalHelp.setupTriggerForModal === 'function') {
            window.ModalHelp.setupTriggerForModal('course-comparison-modal');
        }

        // Populate course selects
        populateCourseCompareOptions();

        if (initialCode1) {
            const sel1 = document.getElementById('compare-select-1');
            if (sel1) sel1.value = initialCode1;
        }
        if (initialCode2) {
            const sel2 = document.getElementById('compare-select-2');
            if (sel2) sel2.value = initialCode2;
        }

        renderComparisonTable();
    };

    window.closeCourseComparisonModal = function() {
        const modal = document.getElementById('course-comparison-modal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }
    };

    function createCourseComparisonModal() {
        const div = document.createElement('div');
        div.id = 'course-comparison-modal';
        div.className = 'modal-overlay';
        div.style.display = 'none';
        div.style.zIndex = '100050';
        div.innerHTML = `
            <div class="modal-content comparison-modal-content" onclick="event.stopPropagation()">
                <div class="modal-header">
                    <h2 style="display: flex; align-items: center; gap: 8px; margin: 0; font-size: 1.25rem; color: #f8fafc; font-weight: 800;">
                        <span>🆚</span> <span>השוואת קורסי בחירה צד-מול-צד (Course Comparator)</span>
                    </h2>
                    <button type="button" class="modal-close" onclick="window.closeCourseComparisonModal()">&times;</button>
                </div>
                <div class="comparison-selectors-row">
                    <div class="comparison-select-box">
                        <label for="compare-select-1">קורס ראשון (A):</label>
                        <select id="compare-select-1" class="comparison-select" onchange="renderComparisonTable()"></select>
                    </div>
                    <span class="comparison-vs-badge">VS</span>
                    <div class="comparison-select-box">
                        <label for="compare-select-2">קורס שני (B):</label>
                        <select id="compare-select-2" class="comparison-select" onchange="renderComparisonTable()"></select>
                    </div>
                </div>
                <div class="modal-body comparison-modal-body" id="comparison-table-container">
                    <!-- Dynamic comparison table -->
                </div>
                <div class="modal-footer" style="display: flex; justify-content: space-between; align-items: center;">
                    <div style="font-size: 0.78rem; color: #94a3b8;">
                        💡 נתונים מאומתים ממאגר CheeseFork ומערכת שעות הרשמית של הטכניון
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.closeCourseComparisonModal()">סגור</button>
                </div>
            </div>
        `;
        div.addEventListener('click', (e) => {
            if (e.target === div) window.closeCourseComparisonModal();
        });
        document.body.appendChild(div);
        if (window.ModalHelp && typeof window.ModalHelp.setupTriggerForModal === 'function') {
            window.ModalHelp.setupTriggerForModal('course-comparison-modal');
        }
    }

    // Courses by code without leading zeros. Filling the comparison lists looks up every course.
    let cheeseForkIndex = { db: null, size: 0, map: null };
    function cheeseForkByCode() {
        const db = window.CHEESEFORK_DB;
        if (cheeseForkIndex.db !== db || cheeseForkIndex.size !== db.length) {
            const map = new Map();
            db.forEach(x => {
                const key = String(x.rawNum || x.code6 || x.code || '').trim().replace(/^0+/, '');
                if (!map.has(key)) map.set(key, x);
            });
            cheeseForkIndex = { db, size: db.length, map };
        }
        return cheeseForkIndex.map;
    }

    function resolveRichCourseData(code) {
        if (!code) return null;
        const normCode = String(code).trim();
        const strippedCode = normCode.replace(/^0+/, '');
        const catalogMap = (window.PLANNER_CATALOG && window.PLANNER_CATALOG.ALL_COURSES_MAP) ? window.PLANNER_CATALOG.ALL_COURSES_MAP : {};
        const catEntry = catalogMap[normCode] || catalogMap[strippedCode] || null;

        let cfEntry = null;
        if (window.CHEESEFORK_DB && Array.isArray(window.CHEESEFORK_DB)) {
            cfEntry = cheeseForkByCode().get(strippedCode) || null;
        }

        if (!catEntry && !cfEntry) return null;
        const merged = Object.assign({}, cfEntry || {}, catEntry || {});
        merged.code = (catEntry && catEntry.code) || (cfEntry && (cfEntry.rawNum || cfEntry.code6 || cfEntry.code)) || normCode;
        merged.name = (catEntry && catEntry.name) || (cfEntry && (cfEntry.name || cfEntry.title)) || `קורס טכניוני (${normCode})`;
        merged.credits = (catEntry && typeof catEntry.credits === 'number') ? catEntry.credits : (parseFloat(cfEntry && cfEntry.credits) || 3.0);
        merged.moedA = (cfEntry && cfEntry.moedA) || (catEntry && catEntry.moedA) || '';
        merged.moedB = (cfEntry && cfEntry.moedB) || (catEntry && catEntry.moedB) || '';
        merged.faculty = (cfEntry && cfEntry.faculty) || (catEntry && catEntry.faculty) || 'הנדסת מכונות';
        merged.syllabus = (cfEntry && cfEntry.syllabus) || (catEntry && (catEntry.note || catEntry.description)) || 'סילבוס מלא זמין בקטלוג הטכניוני';
        return merged;
    }

    function formatCourseCodeList(codes) {
        if (!codes) return 'ללא';
        if (typeof codes === 'string') return codes.trim() || 'ללא';
        if (!Array.isArray(codes) || codes.length === 0) return 'ללא';
        const catalogMap = (window.PLANNER_CATALOG && window.PLANNER_CATALOG.ALL_COURSES_MAP) ? window.PLANNER_CATALOG.ALL_COURSES_MAP : {};
        return codes.map(raw => {
            const c = catalogMap[raw] || catalogMap[String(raw).replace(/^0+/, '')];
            const dispCode = (c && (c.altCode || c.code)) || raw;
            const dispName = c && c.name ? c.name : '';
            return dispName
                ? `<span style="display:inline-block; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.3); border-radius:5px; padding:2px 7px; margin:2px; font-size:0.78rem;">${escUiHtml(dispName)} <small style="opacity:0.75; font-family:monospace;">(${escUiHtml(dispCode)})</small></span>`
                : `<span style="font-family:monospace;">${escUiHtml(raw)}</span>`;
        }).join(' ');
    }

    function estimateCourseWorkloadBadge(course) {
        const cr = parseFloat(course && course.credits) || 3.0;
        const type = (course && course.type) || '';
        if (type === 'sports' || type === 'humanities' || cr <= 2.0) {
            return `<span style="color:#34d399; font-weight:700;">🟢 עומס קל (~2-4 שעות/שבוע)</span>`;
        }
        if (cr >= 4.5 || (course.prereqs && course.prereqs.length >= 3)) {
            return `<span style="color:#f87171; font-weight:700;">🔴 עומס גבוה מאוד (~10-13 שעות/שבוע)</span>`;
        }
        if (cr >= 3.5) {
            return `<span style="color:#fbbf24; font-weight:700;">🟡 עומס בינוני-גבוה (~7-9 שעות/שבוע)</span>`;
        }
        return `<span style="color:#38bdf8; font-weight:700;">🔵 עומס מאוזן (~5-6 שעות/שבוע)</span>`;
    }

    function populateCourseCompareOptions() {
        const sel1 = document.getElementById('compare-select-1');
        const sel2 = document.getElementById('compare-select-2');
        if (!sel1 || !sel2) return;

        const courses = [];
        const seenCanon = new Set();

        const addCandidate = (rawCode) => {
            const rich = resolveRichCourseData(rawCode);
            if (!rich || !rich.code) return;
            const canon = String(rich.code).replace(/^0+/, '');
            if (seenCanon.has(canon)) return;
            seenCanon.add(canon);
            courses.push({
                code: rich.code,
                displayCode: rich.altCode || rich.code,
                name: rich.name,
                credits: rich.credits
            });
        };

        if (window.PLANNER_CATALOG && window.PLANNER_CATALOG.ALL_COURSES_MAP) {
            Object.keys(window.PLANNER_CATALOG.ALL_COURSES_MAP).forEach(addCandidate);
        }
        if (window.CHEESEFORK_DB && Array.isArray(window.CHEESEFORK_DB)) {
            window.CHEESEFORK_DB.forEach(c => addCandidate(c.rawNum || c.code6 || c.code));
        }

        courses.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'he'));

        const prev1 = sel1.value;
        const prev2 = sel2.value;
        const optionsHtml = courses.map(c => `<option value="${escUiHtml(c.code)}">${escUiHtml(c.displayCode)} - ${escUiHtml(c.name)} (${escUiHtml(c.credits)} נק״ז)</option>`).join('');
        sel1.innerHTML = optionsHtml;
        sel2.innerHTML = optionsHtml;

        if (prev1 && courses.some(c => c.code === prev1)) {
            sel1.value = prev1;
        } else if (courses.length > 0) {
            const def1 = courses.find(c => c.code === '00340053' || c.displayCode === '034053') || courses[0];
            sel1.value = def1.code;
        }
        if (prev2 && courses.some(c => c.code === prev2)) {
            sel2.value = prev2;
        } else if (courses.length > 1) {
            const def2 = courses.find(c => (c.code === '00340056' || c.displayCode === '034056') && c.code !== sel1.value) || courses[1];
            sel2.value = def2.code;
        }
    }

    window.quickScheduleFromComparator = function(courseCode) {
        const rich = resolveRichCourseData(courseCode);
        if (!rich) return;
        if (window.DegreePlanner && typeof window.DegreePlanner.scheduleCourseFromCatalog === 'function') {
            window.DegreePlanner.scheduleCourseFromCatalog(rich.code);
            window.renderComparisonTable();
        } else if (typeof window.showToastNotification === 'function') {
            window.showToastNotification(`פתח את לשונית "תכנון תואר" כדי לשבץ את ${rich.name}`, 'info');
        }
    };

    window.renderComparisonTable = function() {
        const container = document.getElementById('comparison-table-container');
        const sel1 = document.getElementById('compare-select-1');
        const sel2 = document.getElementById('compare-select-2');
        if (!container || !sel1 || !sel2) return;

        const code1 = sel1.value;
        const code2 = sel2.value;

        const c1 = resolveRichCourseData(code1);
        const c2 = resolveRichCourseData(code2);

        if (!c1 || !c2) {
            container.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 20px;">בחר שני קורסים להשוואה</div>`;
            return;
        }

        const isMoedAConflict = (c1.moedA && c2.moedA && c1.moedA === c2.moedA);
        const isMoedBConflict = (c1.moedB && c2.moedB && c1.moedB === c2.moedB);

        const formatTypeLabel = (c) => {
            if (c.list === 'A') return 'בחירה פקולטית - רשימה א׳';
            if (c.list === 'B') return 'בחירה פקולטית - רשימה ב׳';
            if (c.list === 'ENERGY') return 'אשכול אנרגיה';
            if (c.list === 'MALAG' || c.type === 'humanities') return 'מל״ג / בחירה חופשית';
            if (c.list === 'SPORTS' || c.type === 'sports') return 'חינוך גופני (ספורט)';
            if (c.type === 'mandatory' || c.type === 'core') return 'קורס חובה פקולטי';
            if (c.type === 'elective') return 'קורס בחירה פקולטי';
            if (c.type === 'general') return 'בחירה חופשית / כללי';
            if (c.type === 'science_fund') return 'מדעי יסוד הנדסיים';
            if (c.type === 'final_project') return 'פרויקט גמר הנדסי (שנה ד׳)';
            return escUiHtml(c.type || 'קורס בחירה');
        };

        const formatBottleneckCell = (c) => {
            const bInfo = (window.PLANNER_CATALOG && typeof window.PLANNER_CATALOG.getBottleneckInfo === 'function')
                ? window.PLANNER_CATALOG.getBottleneckInfo(c.code)
                : null;
            if (!bInfo || bInfo.transitiveUnlockCount === 0) {
                return `<span style="color:#94a3b8;">קורס קצה (אינו חוסם קורסי המשך)</span>`;
            }
            const badgeColor = bInfo.severity === 'critical' ? '#ef4444' : (bInfo.severity === 'high' ? '#f59e0b' : '#38bdf8');
            const namesPreview = bInfo.directDependents.slice(0, 3).map(d => escUiHtml(d.name)).join(', ');
            return `
                <div style="font-weight:800; color:${badgeColor};">
                    🔥 פותח ${bInfo.transitiveUnlockCount} קורסי המשך (${bInfo.directUnlockCount} ישירים)
                </div>
                <div style="font-size:0.75rem; color:#cbd5e1; margin-top:2px;">ישירים: ${namesPreview}${bInfo.directDependents.length > 3 ? '...' : ''}</div>
            `;
        };

        const safeName1 = String(c1.name || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const safeName2 = String(c2.name || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");

        container.innerHTML = `
            <table class="comparison-table">
                <thead>
                    <tr>
                        <th style="width: 24%;">מאפיין השוואה</th>
                        <th style="width: 38%; color: #38bdf8;">
                            <div style="font-size: 1.05rem; font-weight: 800;">${escUiHtml(c1.name)}</div>
                            <div style="font-size: 0.8rem; color: #94a3b8; font-family: monospace;">${escUiHtml(c1.altCode || c1.code)}</div>
                        </th>
                        <th style="width: 38%; color: #34d399;">
                            <div style="font-size: 1.05rem; font-weight: 800;">${escUiHtml(c2.name)}</div>
                            <div style="font-size: 0.8rem; color: #94a3b8; font-family: monospace;">${escUiHtml(c2.altCode || c2.code)}</div>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td class="compare-label">נקודות זכות (נק״ז)</td>
                        <td class="compare-val highlight-num">${escUiHtml(c1.credits || 0)} נק״ז</td>
                        <td class="compare-val highlight-num">${escUiHtml(c2.credits || 0)} נק״ז</td>
                    </tr>
                    <tr>
                        <td class="compare-label">סיווג פקולטי</td>
                        <td class="compare-val">${formatTypeLabel(c1)}</td>
                        <td class="compare-val">${formatTypeLabel(c2)}</td>
                    </tr>
                    <tr>
                        <td class="compare-label">אשכול התמחות</td>
                        <td class="compare-val"><span style="background:rgba(168,85,247,0.15); color:#d8b4fe; border:1px solid rgba(168,85,247,0.35); padding:2px 8px; border-radius:999px; font-size:0.78rem; font-weight:700;">${escUiHtml(c1.cluster || 'ליבה / כללי')}</span></td>
                        <td class="compare-val"><span style="background:rgba(168,85,247,0.15); color:#d8b4fe; border:1px solid rgba(168,85,247,0.35); padding:2px 8px; border-radius:999px; font-size:0.78rem; font-weight:700;">${escUiHtml(c2.cluster || 'ליבה / כללי')}</span></td>
                    </tr>
                    <tr>
                        <td class="compare-label">מדד עומס משוער</td>
                        <td class="compare-val">${estimateCourseWorkloadBadge(c1)}</td>
                        <td class="compare-val">${estimateCourseWorkloadBadge(c2)}</td>
                    </tr>
                    <tr>
                        <td class="compare-label">דרישות קדם (Prereqs)</td>
                        <td class="compare-val">${formatCourseCodeList(c1.prereqs)}</td>
                        <td class="compare-val">${formatCourseCodeList(c2.prereqs)}</td>
                    </tr>
                    <tr>
                        <td class="compare-label">קורסי צמוד (Coreqs)</td>
                        <td class="compare-val">${formatCourseCodeList(c1.coreqs)}</td>
                        <td class="compare-val">${formatCourseCodeList(c2.coreqs)}</td>
                    </tr>
                    <tr>
                        <td class="compare-label">נתיב קריטי (קורסי המשך)</td>
                        <td class="compare-val">${formatBottleneckCell(c1)}</td>
                        <td class="compare-val">${formatBottleneckCell(c2)}</td>
                    </tr>
                    <tr>
                        <td class="compare-label">מועד א׳</td>
                        <td class="compare-val ${isMoedAConflict ? 'conflict-date' : ''}">${escUiHtml(c1.moedA || 'לפי לוח בחינות סמסטריאלי')}</td>
                        <td class="compare-val ${isMoedAConflict ? 'conflict-date' : ''}">
                            ${escUiHtml(c2.moedA || 'לפי לוח בחינות סמסטריאלי')}
                            ${isMoedAConflict ? '<div class="conflict-pill">⚠️ התנגשות מועד א׳!</div>' : ''}
                        </td>
                    </tr>
                    <tr>
                        <td class="compare-label">מועד ב׳</td>
                        <td class="compare-val ${isMoedBConflict ? 'conflict-date' : ''}">${escUiHtml(c1.moedB || 'לפי לוח בחינות סמסטריאלי')}</td>
                        <td class="compare-val ${isMoedBConflict ? 'conflict-date' : ''}">
                            ${escUiHtml(c2.moedB || 'לפי לוח בחינות סמסטריאלי')}
                            ${isMoedBConflict ? '<div class="conflict-pill">⚠️ התנגשות מועד ב׳!</div>' : ''}
                        </td>
                    </tr>
                    <tr>
                        <td class="compare-label">תקציר וסילבוס</td>
                        <td class="compare-val syllabus-text">${escUiHtml(c1.syllabus)}</td>
                        <td class="compare-val syllabus-text">${escUiHtml(c2.syllabus)}</td>
                    </tr>
                    <tr>
                        <td class="compare-label">פעולות מהירות</td>
                        <td class="compare-val">
                            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                <button type="button" class="btn btn-xs btn-primary" onclick="window.quickScheduleFromComparator('${c1.code}')">➕ שבץ בתכנון תואר</button>
                                <button type="button" class="btn btn-xs btn-outline icon-only" title="מועדפים" onclick="CourseWishlist.toggle({code: '${c1.code}', name: '${safeName1}', credits: ${c1.credits}})">⭐<span class="sr-only">מועדפים</span></button>
                                <button type="button" class="btn btn-xs btn-outline icon-only" title="העתק קוד קורס" onclick="window.copyToClipboard('${c1.altCode || c1.code}', 'קוד קורס ${c1.altCode || c1.code} הועתק!')">⧉<span class="sr-only">העתק קוד קורס</span></button>
                            </div>
                        </td>
                        <td class="compare-val">
                            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                <button type="button" class="btn btn-xs btn-primary" onclick="window.quickScheduleFromComparator('${c2.code}')">➕ שבץ בתכנון תואר</button>
                                <button type="button" class="btn btn-xs btn-outline icon-only" title="מועדפים" onclick="CourseWishlist.toggle({code: '${c2.code}', name: '${safeName2}', credits: ${c2.credits}})">⭐<span class="sr-only">מועדפים</span></button>
                                <button type="button" class="btn btn-xs btn-outline icon-only" title="העתק קוד קורס" onclick="window.copyToClipboard('${c2.altCode || c2.code}', 'קוד קורס ${c2.altCode || c2.code} הועתק!')">⧉<span class="sr-only">העתק קוד קורס</span></button>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        `;
    };

    // =========================================================================
    // 9. Searchable Student FAQ & Academic Rights Knowledge Base
    // =========================================================================
    const FAQ_ITEMS = [
        {
            category: 'מילואים',
            title: 'זכאות להפחתת 2 נק״ז בחירה חופשית (155.5 נק״ז במקום 157.5)',
            content: 'סטודנט ששירת 30 ימי מילואים ומעלה במהלך התואר (או צבר תקופת שירות מוכרת לפי מתווה חרבות ברזל) זכאי להפחתה של 2.0 נק״ז מחובות הבחירה החופשית לתואר. סך הנק״ז הנדרש לתואר יורד מ-157.5 ל-155.5 נק״ז. המערכת כוללת מתג ייעודי בביקורת התואר המשקלל זאת אוטומטית.'
        },
        {
            category: 'מילואים',
            title: 'זכאות למועדי ג׳ מיוחדים והתאמות בחינה',
            content: 'משרתי מילואים שנבצר מהם לגשת למועד א׳ או ב׳ עקב שירות פעיל זכאים למועד ג׳ מיוחד ללא עלות, להקלטות מלאות של כל ההרצאות והתרגולים, ולהגשת תרגילים באיחור מאושר מול מרצה הקורס.'
        },
        {
            category: 'עתודאים',
            title: 'הכרה בטירונות עתודאים (2.0 נק״ז בינאריות)',
            content: 'טירונות הנעשית על ידי סטודנטים במסלול העתודה האקדמית במהלך שנות התואר מוכרת רשמית על ידי מזכירות לימודי הסמכה כ-2 נקודות זכות בינאריות (ציון ״עובר״). הנקודות נספרות לתואר ולסל הבחירה החופשית ואינן משפיעות על הממוצע המצטבר.'
        },
        {
            category: 'פורמולה',
            title: 'נבחרת הפורמולה טכניון (Formula SAE) - שקלול נק״ז ומסלולים',
            content: 'ההשתתפות בנבחרת מוכרת בשני מסלולים נפרדים:\n1. מסלול בחירה חופשית (סמסטר 1 ואילך): 2.0 נק״ז בינאריות (ציון עובר) לכל סמסטר פעיל בנבחרת (מוכר עד 3 סמסטרים תחת קורסי פעילות ייצוגית 00340091-00340093).\n2. מסלול פרויקט תכן גמר (שנה ד׳): 6.0 נק״ז סה״כ (3 בסמסטר א׳ + 3 בסמסטר ב׳) בציונים מספריים המשוקללים בממוצע וסוגרים במלואו את חובת פרויקט הגמר הפקולטי במכונות (00340384-00340385).'
        },
        {
            category: 'מל״ג וספורט',
            title: 'חובת קורסי מל״ג (מדעי הרוח והחברה)',
            content: 'כל סטודנט לתואר ראשון בטכניון חייב לצבור לפחות 6.0 נק״ז מקורסי מל״ג / לימודים הומניסטיים (מחלקה 324). משרתי מילואים שצברו את הפחתת המילואים יכולים להמיר חלק מהמכסה בהתאם לתקנון הסמכה.'
        },
        {
            category: 'מל״ג וספורט',
            title: 'חובת קורסי חינוך גופני (ספורט)',
            content: 'חובה לסיים בהצלחה 2 קורסי חינוך גופני (מחלקה 394). קורסי ספורט מעניקים ציון בינארי (עובר/נכשל) ואינם משוקללים בממוצע הציונים, אך מהווים תנאי סף לקבלת התואר.'
        },
        {
            category: 'אנגלית',
            title: 'חובת קורסים בשפה האנגלית (English Content Courses)',
            content: 'החל ממחזורי הלימודים האחרונים, כל סטודנט בטכניון נדרש לסיים לפחות 2 קורסים הנלמדים בשפה האנגלית (קורסי תוכן פקולטיים או קורסי מל״ג באנגלית). המערכת של Semestero ME מסמנת אוטומטית קורסים אלו וסופרת אותם בביקורת התואר.'
        },
        {
            category: 'פרויקט גמר',
            title: 'תנאי סף לרישום לפרויקט תכן גמר במכונות (00340379 / 00340384)',
            content: 'לרישום לפרויקט גמר הנדסי 1 (00340379) או פרויקט פורמולה SAE 1 (00340384) נדרשת צבירה של לפחות 110.0 נק״ז אקדמיות בטרם סמסטר הפרויקט, וכן השלמת קורסי הקדם: תכן מכונות 1 (00340054) ומעבדה בתכן המוצר (00340371).'
        },
        {
            category: 'בחינות',
            title: 'סריקת מחברות בחינה ונוהל ערעור',
            content: 'מחברות הבחינה נסרקות ומועלות לאתר הקורס או פורטל הסטודנטים תוך מספר ימים מפרסום הציונים. הגשת ערעור על ציון בחינה מתאפשרת תוך 72 שעות ממועד פרסום הסריקה. המרצה או המתרגל מחויבים להשיב על הערעור לפני מועד הבחינה הבא.'
        }
    ];

    window.openFaqModal = function() {
        let modal = document.getElementById('academic-faq-modal');
        if (!modal) {
            createFaqModal();
            modal = document.getElementById('academic-faq-modal');
        }
        modal.style.display = 'flex';
        modal.classList.add('active');
        if (window.ModalHelp && typeof window.ModalHelp.setupTriggerForModal === 'function') {
            window.ModalHelp.setupTriggerForModal('academic-faq-modal');
        }
        const input = document.getElementById('faq-search-input');
        if (input) {
            input.value = '';
            input.focus();
        }
        renderFaqItems('');
    };

    window.closeFaqModal = function() {
        const modal = document.getElementById('academic-faq-modal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }
    };

    function createFaqModal() {
        const div = document.createElement('div');
        div.id = 'academic-faq-modal';
        div.className = 'modal-overlay';
        div.style.display = 'none';
        div.style.zIndex = '100050';
        div.innerHTML = `
            <div class="modal-content faq-modal-content" onclick="event.stopPropagation()">
                <div class="modal-header">
                    <h2 style="display: flex; align-items: center; gap: 10px; margin: 0; font-size: 1.25rem; color: #f8fafc; font-weight: 800;">
                        <span>📓</span> <span>מדריך זכויות, נהלים ושאלות נפוצות בטכניון</span>
                    </h2>
                    <button type="button" class="modal-close" onclick="window.closeFaqModal()">&times;</button>
                </div>
                <div class="faq-search-box">
                    <input type="text" id="faq-search-input" placeholder="חפש נושא (מילואים, עתודה, פורמולה, מל״ג, ספורט, אנגלית, מועד ג׳)..." dir="rtl" oninput="renderFaqItems(this.value)">
                </div>
                <div class="faq-category-pills">
                    <button type="button" class="faq-cat-pill active" onclick="setFaqCategoryFilter('all', this)">הכל</button>
                    <button type="button" class="faq-cat-pill" onclick="setFaqCategoryFilter('מילואים', this)">🪖 מילואים</button>
                    <button type="button" class="faq-cat-pill" onclick="setFaqCategoryFilter('עתודאים', this)">🎓 עתודה</button>
                    <button type="button" class="faq-cat-pill" onclick="setFaqCategoryFilter('פורמולה', this)">🏎️ פורמולה</button>
                    <button type="button" class="faq-cat-pill" onclick="setFaqCategoryFilter('מל״ג וספורט', this)">🏛️ מל״ג וספורט</button>
                    <button type="button" class="faq-cat-pill" onclick="setFaqCategoryFilter('אנגלית', this)">🇬🇧 אנגלית</button>
                    <button type="button" class="faq-cat-pill" onclick="setFaqCategoryFilter('פרויקט גמר', this)">🛠️ פרויקט גמר</button>
                </div>
                <div class="modal-body faq-modal-body" id="faq-items-list">
                    <!-- Dynamic FAQ Accordion Cards -->
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-primary ui-fitts-dismiss-btn" onclick="window.closeFaqModal()">✓ הבנתי, סגור מדריך</button>
                </div>
            </div>
        `;
        div.addEventListener('click', (e) => {
            if (e.target === div) window.closeFaqModal();
        });
        document.body.appendChild(div);
    }

    let activeFaqCategory = 'all';

    window.setFaqCategoryFilter = function(category, btnEl) {
        activeFaqCategory = category;
        document.querySelectorAll('.faq-cat-pill').forEach(b => b.classList.remove('active'));
        if (btnEl) btnEl.classList.add('active');
        const input = document.getElementById('faq-search-input');
        renderFaqItems(input ? input.value : '');
    };

    window.renderFaqItems = function(query) {
        const container = document.getElementById('faq-items-list');
        if (!container) return;
        const q = (query || '').trim().toLowerCase();

        let filtered = FAQ_ITEMS.filter(item => {
            const matchesCat = (activeFaqCategory === 'all' || item.category === activeFaqCategory);
            const matchesQuery = !q || item.title.toLowerCase().includes(q) || item.content.toLowerCase().includes(q) || item.category.toLowerCase().includes(q);
            return matchesCat && matchesQuery;
        });

        if (filtered.length === 0) {
            container.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 25px;">לא נמצאו תשובות התואמות לחיפוש שלך</div>`;
            return;
        }

        container.innerHTML = filtered.map((item, idx) => `
            <details class="faq-card" ${idx === 0 ? 'open' : ''}>
                <summary class="faq-summary">
                    <span class="faq-title">
                        <span class="faq-badge">${escHtml(item.category)}</span>
                        <span>${escHtml(item.title)}</span>
                    </span>
                    <span class="faq-chevron">▼</span>
                </summary>
                <div class="faq-content">
                    ${escHtml(item.content).replace(/\n/g, '<br>')}
                    <div style="margin-top: 8px; text-align: left;">
                        <button type="button" class="btn btn-xs btn-outline btn-faq-copy icon-only" title="העתק תשובה" data-faq-idx="${idx}">⧉<span class="sr-only">העתק תשובה</span></button>
                    </div>
                </div>
            </details>
        `).join('');

        container.querySelectorAll('.btn-faq-copy').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const idx = parseInt(btn.getAttribute('data-faq-idx'), 10);
                const item = filtered[idx];
                if (item && typeof window.copyToClipboard === 'function') {
                    window.copyToClipboard(`${item.title}: ${item.content}`, 'תשובת המדריך הועתקה ללוח!');
                }
            });
        });
    };

    // =========================================================================
    // 10. Keyboard Shortcuts Cheat Sheet Modal
    // =========================================================================
    window.openKeyboardShortcutsModal = function() {
        let modal = document.getElementById('keyboard-shortcuts-modal');
        if (!modal) {
            createKeyboardShortcutsModal();
            modal = document.getElementById('keyboard-shortcuts-modal');
        }
        modal.style.display = 'flex';
        modal.classList.add('active');
        if (window.ModalHelp && typeof window.ModalHelp.setupTriggerForModal === 'function') {
            window.ModalHelp.setupTriggerForModal('keyboard-shortcuts-modal');
        }
    };

    // =========================================================================
    // 10b. Non-Blocking RTL Confirmation & Prompt Dialog (Replaces confirm/prompt)
    // =========================================================================
    window.SemesteroDialog = {
        _open(options) {
            return new Promise((resolve) => {
                const existing = document.getElementById('semestero-nonblocking-dialog');
                if (existing) existing.remove();

                const overlay = document.createElement('div');
                overlay.id = 'semestero-nonblocking-dialog';
                overlay.className = 'modal-overlay active sem-dialog-overlay';
                overlay.style.cssText = 'display: flex; z-index: 100200;';
                overlay.setAttribute('role', 'dialog');
                overlay.setAttribute('aria-modal', 'true');

                const fields = Array.isArray(options.fields) ? options.fields : [];
                const fieldsHtml = fields.map((f, idx) => `
                    <div class="sem-dialog-field">
                        <label class="sem-dialog-label" for="sem-dlg-input-${idx}">${escHtml(f.label || '')}</label>
                        <input type="${escHtml(f.type || 'text')}" id="sem-dlg-input-${idx}" class="sem-dialog-input" data-key="${escHtml(f.key)}" value="${escHtml(f.defaultValue ?? '')}" placeholder="${escHtml(f.placeholder || '')}">
                    </div>
                `).join('');

                overlay.innerHTML = `
                    <div class="modal-content small sem-dialog-card" dir="rtl">
                        <div class="modal-header sem-dialog-header">
                            <h3 class="sem-dialog-title">${escHtml(options.title || 'אישור פעולה')}</h3>
                            <button type="button" class="modal-close sem-dialog-close" aria-label="סגור">&times;</button>
                        </div>
                        <div class="modal-body sem-dialog-body">
                            ${options.message ? `<p class="sem-dialog-msg">${escHtml(options.message).replace(/\n/g, '<br>')}</p>` : ''}
                            ${fieldsHtml}
                        </div>
                        <div class="modal-footer sem-dialog-footer">
                            <button type="button" class="btn btn-sm btn-ghost sem-dialog-cancel">${escHtml(options.cancelText || 'ביטול')}</button>
                            <button type="button" class="btn btn-sm ${options.danger ? 'btn-danger' : 'btn-primary'} sem-dialog-ok">${escHtml(options.confirmText || 'אישור')}</button>
                        </div>
                    </div>
                `;

                const finish = (val) => {
                    document.removeEventListener('keydown', onKey);
                    overlay.remove();
                    resolve(val);
                };

                const submit = () => {
                    if (options.mode === 'prompt') {
                        const res = {};
                        overlay.querySelectorAll('.sem-dialog-input').forEach(inp => {
                            res[inp.getAttribute('data-key')] = inp.value;
                        });
                        finish(res);
                    } else {
                        finish(true);
                    }
                };

                const cancel = () => finish(options.mode === 'prompt' ? null : false);

                const onKey = (e) => {
                    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
                    else if (e.key === 'Enter' && e.repeat) e.preventDefault(); // Enter is still held from opening this window
                    else if (e.key === 'Enter' && !e.target.closest?.('.sem-dialog-cancel, .sem-dialog-close') && (fields.length <= 1 || e.target.classList.contains('sem-dialog-ok'))) {
                        e.preventDefault();
                        submit();
                    }
                };

                overlay.querySelector('.sem-dialog-close').onclick = cancel;
                overlay.querySelector('.sem-dialog-cancel').onclick = cancel;
                overlay.querySelector('.sem-dialog-ok').onclick = submit;
                overlay.addEventListener('click', (e) => { if (e.target === overlay) cancel(); });
                document.addEventListener('keydown', onKey);
                document.body.appendChild(overlay);

                const firstInput = overlay.querySelector('.sem-dialog-input') || overlay.querySelector('.sem-dialog-ok');
                if (firstInput) setTimeout(() => firstInput.focus(), 20);
            });
        },
        confirm(options) {
            return this._open({ ...options, mode: 'confirm' });
        },
        prompt(options) {
            return this._open({ ...options, mode: 'prompt' });
        }
    };

    window.closeKeyboardShortcutsModal = function() {
        const modal = document.getElementById('keyboard-shortcuts-modal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }
    };

    function createKeyboardShortcutsModal() {
        const div = document.createElement('div');
        div.id = 'keyboard-shortcuts-modal';
        div.className = 'modal-overlay';
        div.style.display = 'none';
        div.style.zIndex = '100050';
        div.innerHTML = `
            <div class="modal-content shortcuts-modal-content" onclick="event.stopPropagation()">
                <div class="modal-header">
                    <h2 style="display: flex; align-items: center; gap: 8px; margin: 0; font-size: 1.25rem; color: #f8fafc; font-weight: 800;">
                        <span>⌨️</span> <span>מקשי קיצור במקלדת (Keyboard Shortcuts)</span>
                    </h2>
                    <button type="button" class="modal-close" onclick="window.closeKeyboardShortcutsModal()">&times;</button>
                </div>
                <div class="modal-body shortcuts-modal-body">
                    <div class="shortcuts-grid">
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>Ctrl</kbd> + <kbd>K</kbd> / <kbd>/</kbd></span>
                            <span class="shortcut-desc">פתיחת חיפוש חכם ופקודות מהירות (Command Palette)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>1</kbd> - <kbd>6</kbd></span>
                            <span class="shortcut-desc">מעבר מהיר בין טאבים (1=עץ, 2=תכנון, 3=לו״ז, 4=משימות, 5=מבחנים, 6=הגדרות)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>Esc</kbd></span>
                            <span class="shortcut-desc">סגירת כל חלון קופץ / מודל פעיל</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>Ctrl</kbd> + <kbd>S</kbd></span>
                            <span class="shortcut-desc">שמירה מקומית וסנכרון מיידי לענן (פועל גם בעריכה)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>Ctrl</kbd> + <kbd>D</kbd></span>
                            <span class="shortcut-desc">מרכז הורדות ישירות (Android APK / מחשב)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>Ctrl</kbd> + <kbd>G</kbd></span>
                            <span class="shortcut-desc">בדיקת זכאות לתואר ודרישות סיום (Graduation Audit)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>Ctrl</kbd> + <kbd>H</kbd></span>
                            <span class="shortcut-desc">מרכז זכויות ושאלות נפוצות בטכניון (FAQ)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>T</kbd></span>
                            <span class="shortcut-desc">מדריך מערכת וסיור אינטראקטיבי (Tutorial Academy)</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>?</kbd></span>
                            <span class="shortcut-desc">פתיחת חלון מקשי קיצור זה</span>
                        </div>
                        <div class="shortcut-card">
                            <span class="shortcut-key"><kbd>↑</kbd> <kbd>↓</kbd> + <kbd>Enter</kbd></span>
                            <span class="shortcut-desc">ניווט ובחירה בחיפוש החכם</span>
                        </div>
                    </div>
                    <div style="margin-top: 12px; font-size: 0.76rem; color: #38bdf8; text-align: center; background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.2); border-radius: 6px; padding: 6px 10px;">
                        💡 <strong>טיפ:</strong> כל מקשי הקיצור פועלים באופן מלא ועצמאי גם כאשר המקלדת בשפה העברית!
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-primary ui-fitts-dismiss-btn" onclick="window.closeKeyboardShortcutsModal()" style="background: #059669; border-color: #10b981;">✓ הבנתי, סגור</button>
                </div>
            </div>
        `;
        div.addEventListener('click', (e) => {
            if (e.target === div) window.closeKeyboardShortcutsModal();
        });
        document.body.appendChild(div);
    }

    // =========================================================================
    // 11. UI Text Scale Accessibility Controller (A- / 100% / A+)
    // =========================================================================
    const FONT_SCALES = [0.9, 1.0, 1.1, 1.2];
    let currentFontScaleIndex = 1; // default 1.0

    function initFontScaling() {
        try {
            const saved = localStorage.getItem(STORAGE_KEYS.FONT_SCALE);
            if (saved) {
                const idx = FONT_SCALES.indexOf(parseFloat(saved));
                if (idx >= 0) currentFontScaleIndex = idx;
            }
        } catch (e) {}
        applyFontScale();
    }

    window.adjustUiTextScale = function(delta) {
        if (delta === 0) {
            currentFontScaleIndex = 1; // reset 100%
        } else {
            currentFontScaleIndex = Math.min(FONT_SCALES.length - 1, Math.max(0, currentFontScaleIndex + delta));
        }
        const scale = FONT_SCALES[currentFontScaleIndex];
        try {
            localStorage.setItem(STORAGE_KEYS.FONT_SCALE, String(scale));
        } catch (e) {}
        applyFontScale();
        if (typeof window.showHudToast === 'function') {
            window.showHudToast(`גודל טקסט עודכן: ${Math.round(scale * 100)}% 🔤`, 'info');
        }
    };

    function applyFontScale() {
        const scale = FONT_SCALES[currentFontScaleIndex];
        document.documentElement.style.setProperty('--user-text-scale', String(scale));
        document.body.style.zoom = scale === 1.0 ? '' : `${Math.round(scale * 100)}%`;
        const label = document.getElementById('ui-font-scale-label');
        if (label) label.innerText = `${Math.round(scale * 100)}%`;
    }

    // =========================================================================
    
    // =========================================================================
    // 11.5 Mobile Hardware & Gesture Back Button Navigation Shield
    // =========================================================================
    const MobileBackNavigationManager = {
        _lastRootBackPressMs: 0,
        _needsHistoryRearm: true,
        _lastHistoryPushMs: 0,

        armActiveHistoryEntry: function(force = false) {
            if (typeof history === 'undefined' || typeof history.pushState !== 'function') return;
            const now = Date.now();
            if (!force && !this._needsHistoryRearm) return;
            if (!force && (now - this._lastHistoryPushMs < 150)) return;
            // Only pushState during an active user gesture when possible so Chromium History Intervention does not skip it
            const hasActiveGesture = (typeof navigator !== 'undefined' && navigator.userActivation)
                ? (navigator.userActivation.isActive || navigator.userActivation.hasBeenActive)
                : true;
            if (!hasActiveGesture && !force) return;
            try {
                history.pushState({ semesteroApp: true, guard: true, ts: now }, '');
                this._needsHistoryRearm = false;
                this._lastHistoryPushMs = now;
            } catch (e) {}
        },

        init: function() {
            // 1. Seed initial history state + arm genuine user-activated entry on first interaction
            //    (Chromium skips unactivated DOMContentLoaded pushState entries under History Intervention)
            if (typeof history !== 'undefined' && history.replaceState) {
                try {
                    history.replaceState({ semesteroRoot: true, depth: 0 }, '');
                } catch (e) {}
            }

            const onUserGesture = (ev) => {
                if (ev && ev.target && typeof ev.target.closest === 'function' && ev.target.closest('#v331-study-back, #v331-study-fwd, #pangea-reader-hist-back, #pangea-reader-hist-fwd')) {
                    return;
                }
                if (this._needsHistoryRearm) {
                    this.armActiveHistoryEntry(false);
                }
            };
            if (typeof document !== 'undefined' && document.addEventListener) {
                document.addEventListener('pointerdown', onUserGesture, { capture: true, passive: true });
                document.addEventListener('touchstart', onUserGesture, { capture: true, passive: true });
                document.addEventListener('keydown', onUserGesture, { capture: true, passive: true });
            }

            // 2. Intercept browser / swipe-to-back popstate with double-back guard at root
            window.addEventListener('popstate', () => {
                if (window._v332PangeaNavStep) {
                    const stepDir = window._v332PangeaNavStep;
                    window._v332PangeaNavStep = null;
                    if (stepDir === 'back') {
                        window._v332PangeaNavBounce = true;
                        try { history.forward(); } catch (_) {}
                        if (typeof window._v333OnPangeaRootBack === 'function') {
                            window._v333OnPangeaRootBack();
                        }
                    }
                    return;
                }
                if (window._v332PangeaNavBounce) {
                    window._v332PangeaNavBounce = false;
                    return;
                }
                const handled = this.handleBack();
                this._needsHistoryRearm = true;
                if (handled) {
                    this._lastRootBackPressMs = 0;
                    // Push fallback entry immediately and also re-arm on next gesture if Chromium marks it skippable
                    this.armActiveHistoryEntry(true);
                    return;
                }
                const now = Date.now();
                if (now - this._lastRootBackPressMs > 2200) {
                    this._lastRootBackPressMs = now;
                    if (typeof window.showToast === 'function') {
                        window.showToast('לחץ שוב ליציאה מהאפליקציה', 'info');
                    } else if (typeof window.showToastNotification === 'function') {
                        window.showToastNotification('לחץ שוב ליציאה מהאפליקציה', 'info');
                    }
                    this.armActiveHistoryEntry(true);
                }
            });

            // 3. Intercept Android WebView / Cordova backbutton
            document.addEventListener('backbutton', (e) => {
                const handled = this.handleBack();
                if (handled && e && typeof e.preventDefault === 'function') {
                    e.preventDefault();
                }
            }, false);

            // 4. Intercept Capacitor Native App backButton
            if (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
                try {
                    window.Capacitor.Plugins.App.addListener('backButton', () => {
                        const handled = this.handleBack();
                        if (!handled && window.Capacitor.Plugins.App.exitApp) {
                            window.Capacitor.Plugins.App.exitApp();
                        }
                    });
                } catch (e) {
                    console.warn('[MobileBack] Capacitor App plugin backButton listener error:', e);
                }
            }

            // Expose globally
            window.handleMobileBackAction = () => this.handleBack();
            window.pushMobileBackHistory = (tag) => {
                if (typeof history !== 'undefined' && history.pushState) {
                    try {
                        history.pushState({ semesteroApp: true, depth: 1, tag: tag || 'nav' }, '');
                        this._needsHistoryRearm = false;
                        this._lastHistoryPushMs = Date.now();
                    } catch (e) {}
                }
            };
            window.MobileBackNavigationManager = this;
        },

        isElementVisible: function(el) {
            if (!el || el.hidden) return false;
            if (el.classList && el.classList.contains('is-returning')) return false; // closed, only its movement still plays (screen_motion.js)
            if (el.style && el.style.display === 'none') return false;
            if (el.classList && el.classList.contains('active')) return true;
            if (el.style && (el.style.display === 'flex' || el.style.display === 'block' || el.style.display === 'grid')) return true;
            if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
                try {
                    const disp = window.getComputedStyle(el).display;
                    return disp !== 'none' && disp !== '';
                } catch (e) {
                    return false;
                }
            }
            return false;
        },

        handleBack: function() {
            if (window.RequiredInstall && typeof window.RequiredInstall.isOpen === 'function' && window.RequiredInstall.isOpen()) {
                return true;
            }
            // A. Check active onboarding / guided tour
            if (window.InteractiveTour && typeof window.InteractiveTour.isActive === 'function' && window.InteractiveTour.isActive()) {
                window.InteractiveTour.endTour(true);
                return true;
            }

            // A2. An AI window lies above every other window
            const aiWindow = document.querySelector('.v340-ai-modal-overlay [data-ai-close-modal]');
            if (aiWindow) {
                aiWindow.click();
                return true;
            }

            // A3. The privacy page can lie on the sign-up window
            if (document.querySelector('#privacy-policy-modal.active')) {
                window.closePrivacyPolicyModal();
                return true;
            }

            // B. Check Pangea QuickPeek Reader
            const pangeaReader = document.getElementById('pangea-reader-modal');
            if (pangeaReader && this.isElementVisible(pangeaReader)) {
                if (window.PangeaHub && typeof window.PangeaHub.closeQuickPeek === 'function') {
                    window.PangeaHub.closeQuickPeek();
                } else {
                    pangeaReader.style.display = 'none';
                    pangeaReader.classList.remove('active');
                }
                return true;
            }

            // B2. Check Slide-in Task Side Peek Drawer
            const taskSidePeek = document.getElementById('task-side-peek');
            if (taskSidePeek && taskSidePeek.classList.contains('active')) {
                if (typeof window.closeTaskSidePeek === 'function') {
                    window.closeTaskSidePeek();
                } else {
                    taskSidePeek.classList.remove('active');
                    const peekOv = document.getElementById('peek-overlay');
                    if (peekOv) peekOv.classList.remove('active');
                }
                return true;
            }

            // B3. Check Calendar Day Details Modal
            const calDayModal = document.getElementById('calendar-day-modal');
            if (calDayModal && this.isElementVisible(calDayModal)) {
                if (typeof window.closeCalendarDayModal === 'function') {
                    window.closeCalendarDayModal();
                } else {
                    calDayModal.style.display = 'none';
                    calDayModal.classList.remove('active');
                }
                return true;
            }

            // C. Check Pangea Global Search
            const pangeaSearch = document.getElementById('pangea-search-modal');
            if (pangeaSearch && this.isElementVisible(pangeaSearch)) {
                if (window.PangeaHub && typeof window.PangeaHub.closeGlobalSearch === 'function') {
                    window.PangeaHub.closeGlobalSearch();
                } else {
                    pangeaSearch.style.display = 'none';
                    pangeaSearch.classList.remove('active');
                }
                return true;
            }

            // D. Check Notification Drawer
            const notifDrawer = document.getElementById('notif-drawer-overlay');
            if (notifDrawer && this.isElementVisible(notifDrawer)) {
                const closeBtn = document.getElementById('btn-close-notif-drawer');
                if (closeBtn) closeBtn.click();
                else notifDrawer.style.display = 'none';
                return true;
            }

            // E. Check Omni Command Palette
            const cmdModal = document.getElementById('command-palette-modal') || document.getElementById('omni-command-palette-modal');
            if (cmdModal && this.isElementVisible(cmdModal)) {
                if (typeof window.closeCommandPalette === 'function') window.closeCommandPalette();
                else {
                    cmdModal.classList.remove('active');
                    cmdModal.style.display = 'none';
                }
                return true;
            }

            // E2. Campus map: from a building back to the list it was opened from, then close
            if (window.CampusMap && window.CampusMap.isOpen()) {
                window.CampusMap.goBack();
                return true;
            }

            // F. Check Attendance Hub (step back through internal tabs first, then close)
            const attendanceModal = document.getElementById('modal-attendance-hub');
            if (attendanceModal && this.isElementVisible(attendanceModal)) {
                if (window.AttendanceHub && typeof window.AttendanceHub.goBack === 'function') {
                    window.AttendanceHub.goBack();
                } else if (window.AttendanceHub && typeof window.AttendanceHub.close === 'function') {
                    window.AttendanceHub.close();
                } else {
                    attendanceModal.classList.remove('active');
                    attendanceModal.style.display = 'none';
                }
                return true;
            }

            // G. Check Grade Sheet / What-If Simulator (restore parent modal e.g. Performance Hub if opened from there)
            const gradeSheetModal = document.getElementById('modal-grade-sheet');
            if (gradeSheetModal && this.isElementVisible(gradeSheetModal)) {
                if (window.GradeSheet && typeof window.GradeSheet.goBack === 'function') {
                    window.GradeSheet.goBack();
                } else if (typeof window.closeGradeSheetModal === 'function') {
                    window.closeGradeSheetModal();
                } else {
                    gradeSheetModal.classList.remove('active');
                    gradeSheetModal.style.display = 'none';
                }
                return true;
            }

            // G2. Check Performance & Analytics Hub (step back from 'deep' sub-tab -> 'summary' before closing)
            const analyticsModal = document.getElementById('analytics-modal');
            if (analyticsModal && this.isElementVisible(analyticsModal)) {
                const deepSec = document.getElementById('analytics-section-deep');
                const isDeepActive = window._currentAnalyticsTab === 'deep' || (deepSec && deepSec.style && deepSec.style.display === 'block');
                if (isDeepActive && typeof window.switchAnalyticsTab === 'function') {
                    window.switchAnalyticsTab('summary', true);
                } else if (typeof window.closeAnalyticsModal === 'function') {
                    window.closeAnalyticsModal();
                } else {
                    analyticsModal.classList.remove('active');
                    analyticsModal.style.display = 'none';
                }
                return true;
            }

            // H. Check Academic Rights & Miluim Advisor
            const miluimModal = document.getElementById('modal-miluim-rights');
            if (miluimModal && this.isElementVisible(miluimModal)) {
                const bClose = document.getElementById('btn-close-miluim-modal');
                if (bClose) bClose.click();
                else {
                    miluimModal.classList.remove('active');
                    miluimModal.style.display = 'none';
                }
                return true;
            }

            // I. Check Course Details Modal
            const courseModal = document.getElementById('course-modal');
            if (courseModal && this.isElementVisible(courseModal)) {
                const cClose = document.getElementById('course-modal-close');
                if (cClose) cClose.click();
                else {
                    courseModal.classList.remove('active');
                    courseModal.style.display = 'none';
                }
                return true;
            }

            // J. Check All Other Open Modals / Overlays
            const openModals = Array.from(document.querySelectorAll(
                '.modal-overlay.active, .modal.active, .modal-backdrop.active, ' +
                '.modal-overlay[style*="display: flex"], .modal-overlay[style*="display: block"], ' +
                '[id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display: block"], ' +
                '.planner-export-modal.active, .planner-semesters-mgr-modal-overlay.active, ' +
                '#accessibility-modal.active, #notion-icon-picker-modal[style*="display: flex"], ' +
                '#notion-icon-picker-modal[style*="display: block"]'
            )).filter(m => this.isElementVisible(m));

            if (openModals.length > 0) {
                // Topmost modal (last in DOM or active)
                const topmost = openModals[openModals.length - 1];
                const closeBtn = topmost.querySelector('.modal-close, .close-btn, .export-modal-close, .a11y-close-btn, .btn-close, [data-dismiss="modal"]');
                if (closeBtn) {
                    closeBtn.click();
                } else {
                    topmost.classList.remove('active');
                    topmost.style.display = 'none';
                }
                return true;
            }

            // J2. Study tracker: page list -> previous page or chapter list -> course list. Same as its own buttons.
            if (window.currentActiveTab === 'study') {
                for (const id of ['v342-side-checklist-backdrop', 'v331-study-back', 'v333-study-back-to-courses']) {
                    const button = document.getElementById(id);
                    if (button && !button.hidden && this.isElementVisible(button)) {
                        button.click();
                        return true;
                    }
                }
            }

            // K. If No Modal is Open -> Navigate to Previous Tab
            while (window._tabHistoryStack && window._tabHistoryStack.length > 0) {
                const prevTab = window._tabHistoryStack.pop();
                if (prevTab && prevTab !== window.currentActiveTab && typeof window.setActiveMainTab === 'function') {
                    window.setActiveMainTab(prevTab, true);
                    return true;
                }
            }

            // K2. Fallback from any non-home main tab back to Flowchart ('curriculum')
            if (window.currentActiveTab && window.currentActiveTab !== 'curriculum' && typeof window.setActiveMainTab === 'function') {
                window.setActiveMainTab('curriculum', true);
                return true;
            }

            // L. Root state reached (no modal, no tab history, on 'curriculum')
            return false;
        }
    };

    // =========================================================================
    // 11.6 Horizontal Tab Swipe & Trackpad Navigation (ימין / שמאל)
    // =========================================================================
    const HorizontalTabSwipeManager = {
        TAB_ORDER: ['curriculum', 'planner', 'tasks', 'calendar', 'timetable', 'settings'],
        _lastSwitchMs: 0,
        _touchStartX: 0,
        _touchStartY: 0,
        _touchStartTime: 0,
        _touchStartTarget: null,
        _touchActive: false,

        hasBlockingOverlay: function() {
            if (window.InteractiveTour && typeof window.InteractiveTour.isActive === 'function' && window.InteractiveTour.isActive()) {
                return true;
            }
            const taskSidePeek = document.getElementById('task-side-peek');
            if (taskSidePeek && taskSidePeek.classList.contains('active')) return true;

            const overlayIds = [
                'pangea-reader-modal', 'pangea-search-modal', 'notif-drawer-overlay',
                'command-palette-modal', 'omni-command-palette-modal', 'modal-attendance-hub',
                'modal-grade-sheet', 'analytics-modal', 'modal-miluim-rights',
                'course-modal', 'calendar-day-modal'
            ];
            for (let i = 0; i < overlayIds.length; i++) {
                const el = document.getElementById(overlayIds[i]);
                if (el && MobileBackNavigationManager.isElementVisible(el)) return true;
            }
            const activeOverlays = document.querySelectorAll('.v340-ai-modal-overlay, .modal-overlay.active, .modal.active, .modal-overlay[style*="display: flex"], .modal-overlay[style*="display: block"]');
            for (let i = 0; i < activeOverlays.length; i++) {
                if (MobileBackNavigationManager.isElementVisible(activeOverlays[i])) return true;
            }
            return false;
        },

        isBlockedTarget: function(target, dx) {
            if (!target || typeof target.closest !== 'function') return false;
            if (target.closest('input, textarea, select, [contenteditable="true"], .no-tab-swipe')) {
                return true;
            }
            // Allow flowchart canvas dragging and time-grid / spectrum / degree planner scrolling/dragging without hijacking tab switches
            if (target.closest('.flowchart-viewport, #flowchart-canvas, .tree-canvas-container .tree-svg, #flowchart-svg, .cal-timegrid-scroll-x, .cal-timegrid-wrapper, .cal-timegrid-inner, .cal-timegrid-col, .timetable-grid, .spectrum-color-palette-20, .planner-semesters-scroll, #planner-semesters-container')) {
                return true;
            }
            // Check horizontally scrollable ancestors (tables, timetable grid, etc.)
            let node = target;
            while (node && node !== document.body && node !== document.documentElement) {
                if (node.nodeType === 1 && node.scrollWidth > node.clientWidth + 8) {
                    const st = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(node) : null;
                    const ovX = st ? st.overflowX : '';
                    if (ovX === 'auto' || ovX === 'scroll') {
                        return true;
                    }
                }
                node = node.parentElement;
            }
            return false;
        },

        // Anywhere on the calendar screen a sideways swipe turns the month, week or day, and never leaves the screen. A week that is wider than the screen scrolls first,
        // and turns only when the finger started with the last (or first) day already in view. Returns null on the other screens.
        calendarTurns: function(target) {
            if (!target || typeof target.closest !== 'function' || window.currentActiveTab !== 'calendar') return null;
            if (target.closest('.cal-timegrid-personal, .cal-event-resize-handle')) return { next: false, prev: false }; // these are dragged to another time
            const days = target.closest('.cal-timegrid-scroll-x'), hidden = days ? days.scrollWidth - days.clientWidth : 0;
            if (!days && this.isBlockedTarget(target)) return { next: false, prev: false }; // a row that scrolls sideways by itself
            if (hidden <= 80) return { next: true, prev: true }; // only part of one day is out of view, as on a tablet
            const fromStart = Math.abs(days.scrollLeft);
            return { next: hidden - fromStart <= 8, prev: fromStart <= 8 };
        },

        // Right to left, as with the screens, what comes next is on the left and is pulled in to the right. A month from left to right is the opposite
        forward: function(dx) {
            return (dx > 0) !== !!(window.isCalendarLeftToRight && window.isCalendarLeftToRight());
        },

        turnCalendar: function(dx, turns) {
            const step = this.forward(dx) ? 1 : -1;
            if (!(step > 0 ? turns.next : turns.prev) || typeof window.moveCalendar !== 'function' || this.hasBlockingOverlay()) return false;
            window.moveCalendar(step, true);
            return true;
        },

        handleSwipe: function(dx, dy, targetEl, turns = this.calendarTurns(targetEl)) {
            const absX = Math.abs(dx || 0);
            const absY = Math.abs(dy || 0);
            if (absX < 68 || absX < absY * 1.45) return false;
            if (turns) return this.turnCalendar(dx, turns);

            const now = Date.now();
            if (now - this._lastSwitchMs < 420) return false;
            if (this.hasBlockingOverlay()) return false;
            if (this.isBlockedTarget(targetEl, dx)) return false;

            const curTab = window.currentActiveTab || 'curriculum';
            const idx = this.TAB_ORDER.indexOf(curTab);
            if (idx === -1) return false;

            // RTL visual bar: [settings (5) ... timetable (4) ... calendar (3) ... tasks (2) ... planner (1) ... curriculum (0)]
            // Swiping left->right (dx > 0) pulls adjacent tab on the left (idx + 1) into view;
            // Swiping right->left (dx < 0) pulls adjacent tab on the right (idx - 1) into view.
            const step = dx > 0 ? 1 : -1;
            const nextIdx = idx + step;
            if (nextIdx < 0 || nextIdx >= this.TAB_ORDER.length) return false;

            const nextTab = this.TAB_ORDER[nextIdx];
            if (typeof window.setActiveMainTab !== 'function') return false;

            this._lastSwitchMs = now;
            window.setActiveMainTab(nextTab);

            return true;
        },

        init: function() {
            if (typeof document === 'undefined') return;

            document.addEventListener('touchstart', (e) => {
                if (!e.touches || e.touches.length !== 1) {
                    this._touchActive = false;
                    return;
                }
                const t = e.touches[0];
                this._touchStartX = t.clientX;
                this._touchStartY = t.clientY;
                this._touchStartTime = Date.now();
                this._touchStartTarget = e.target;
                this._touchTurns = this.calendarTurns(e.target); // now, before the finger scrolls the week
                this._touchActive = true;
            }, { passive: true });

            document.addEventListener('touchend', (e) => {
                if (!this._touchActive || !e.changedTouches || e.changedTouches.length === 0) return;
                this._touchActive = false;
                const elapsed = Date.now() - this._touchStartTime;
                if (elapsed > 750) return;
                const t = e.changedTouches[0];
                const dx = t.clientX - this._touchStartX;
                const dy = t.clientY - this._touchStartY;
                this.handleSwipe(dx, dy, this._touchStartTarget, this._touchTurns);
            }, { passive: true });

            document.addEventListener('touchcancel', () => {
                this._touchActive = false;
            }, { passive: true });

            // A swipe that turns the calendar belongs to the calendar alone. Without this, Chrome on a touch computer could also take a quick one as "back" and leave the app
            const calendar = document.getElementById('tasks-calendar-view-pane');
            if (calendar) calendar.addEventListener('touchmove', (e) => {
                if (!this._touchActive || !this._touchTurns || !e.cancelable || e.touches.length !== 1) return;
                const dx = e.touches[0].clientX - this._touchStartX, dy = e.touches[0].clientY - this._touchStartY;
                if (Math.abs(dx) > Math.abs(dy) && (this.forward(dx) ? this._touchTurns.next : this._touchTurns.prev)) e.preventDefault();
            }, { passive: false });

            // Desktop trackpad two-finger horizontal swipe / horizontal scroll wheel
            document.addEventListener('wheel', (e) => {
                if (!e || e.ctrlKey || e.metaKey) return;
                // One movement of the fingers sends many small steps and goes on after they left: together they turn the calendar once
                const now = Date.now(), wheel = this._wheel && now - this._wheel.at < 180 ? this._wheel : (this._wheel = { x: 0, y: 0, turns: this.calendarTurns(e.target) });
                wheel.at = now;
                if (wheel.turns) {
                    wheel.x += e.deltaX; wheel.y += e.deltaY;
                    if (!wheel.done && Math.abs(wheel.x) >= 68) wheel.done = this.handleSwipe(-wheel.x, wheel.y, e.target, wheel.turns);
                    return;
                }
                if (Math.abs(e.deltaX) >= 52 && Math.abs(e.deltaY) <= 18) {
                    // Trackpad swipe right pushes deltaX positive in natural/reversed scrolling; normalize directly
                    const dx = -e.deltaX;
                    this.handleSwipe(dx, e.deltaY, e.target);
                }
            }, { passive: true });

            window.HorizontalTabSwipeManager = this;
            window.handleHorizontalTabSwipe = (dx, dy, targetEl) => this.handleSwipe(dx, dy, targetEl);
        }
    };

    // =========================================================================
    // 11.7 What's New Auto-Accordion (Latest update only; older updates collapsed)
    // =========================================================================
    const WhatsNewAccordionManager = {
        sync: function() {
            const card = document.getElementById('settings-card-whats-new');
            const mainList = card ? card.querySelector('.whats-new-list') : null;
            const olderWrap = document.getElementById('older-versions-list');
            const olderUl = olderWrap ? olderWrap.querySelector('ul') : null;
            const toggleBtn = document.getElementById('btn-toggle-older-versions');
            if (!card || !mainList || !olderWrap || !toggleBtn) return;

            // If future updates append extra <li> entries directly into .whats-new-list, fold all 2nd+ items into olderUl automatically
            if (olderUl) {
                const extraItems = Array.from(mainList.children).slice(1);
                if (extraItems.length > 0) {
                    extraItems.reverse().forEach(li => olderUl.insertBefore(li, olderUl.firstChild));
                }
            }

            const archivedCount = olderUl ? olderUl.querySelectorAll('li').length : 0;
            const isExpanded = card.classList.contains('is-history-expanded') || olderWrap.style.display === 'block';
            if (archivedCount === 0) {
                toggleBtn.style.display = 'none';
            } else {
                toggleBtn.style.display = '';
                toggleBtn.innerHTML = isExpanded
                    ? '▲ הסתר עדכונים קודמים'
                    : `🕰 הצג היסטוריית גרסאות קודמות (${archivedCount})`;
            }
        },

        toggle: function(forceOpen) {
            const card = document.getElementById('settings-card-whats-new');
            const olderWrap = document.getElementById('older-versions-list');
            if (!card || !olderWrap) return;
            const currentlyOpen = card.classList.contains('is-history-expanded') || olderWrap.style.display === 'block';
            const nextOpen = (typeof forceOpen === 'boolean') ? forceOpen : !currentlyOpen;
            card.classList.toggle('is-history-expanded', nextOpen);
            olderWrap.style.display = nextOpen ? 'block' : 'none';
            this.sync();
        },

        init: function() {
            this.sync();
            window.WhatsNewAccordionManager = this;
            window.toggleOlderWhatsNewVersions = (forceOpen) => this.toggle(forceOpen);
        }
    };

    // 11.5 UI Motion Prompts Suite (v2.13.4)
    // =========================================================================
    const UiMotionPromptsSuite = {
        getReducedMotion() {
            try {
                if (document.body && document.body.classList.contains('a11y-stop-animations')) return true;
                if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    return true;
                }
            } catch (e) {}
            return false;
        },

        syncSlidingPill(container, animateStretch = true) {
            if (!container) return null;
            const doc = container.ownerDocument || document;
            if (!container.classList.contains('has-sliding-pill')) {
                container.classList.add('has-sliding-pill');
            }
            let pill = container.querySelector('.nav-sliding-pill');
            if (!pill) {
                pill = doc.createElement('div');
                pill.className = 'nav-sliding-pill';
                pill.setAttribute('aria-hidden', 'true');
                container.insertBefore(pill, container.firstChild);
            }

            const activeTab = container.querySelector('.nav-tab.active') || container.querySelector('.nav-tab');
            if (!activeTab) {
                if (pill.classList.contains('is-visible')) {
                    pill.classList.remove('is-visible');
                }
                return pill;
            }

            let targetLeft = Number(activeTab.offsetLeft) || 0;
            let targetTop = Number(activeTab.offsetTop) || 0;
            let targetWidth = Number(activeTab.offsetWidth) || 0;
            let targetHeight = Number(activeTab.offsetHeight) || 0;

            if ((!targetWidth || !targetHeight) && typeof activeTab.getBoundingClientRect === 'function' && typeof container.getBoundingClientRect === 'function') {
                const tabRect = activeTab.getBoundingClientRect();
                const wrapRect = container.getBoundingClientRect();
                if (tabRect && wrapRect && tabRect.width > 0 && tabRect.height > 0) {
                    targetLeft = tabRect.left - wrapRect.left + (container.scrollLeft || 0);
                    targetTop = tabRect.top - wrapRect.top + (container.scrollTop || 0);
                    targetWidth = tabRect.width;
                    targetHeight = tabRect.height;
                }
            }

            const prevLeft = pill.dataset ? pill.dataset.lastLeft : undefined;
            const prevTop = pill.dataset ? pill.dataset.lastTop : undefined;
            const nextLeftStr = String(Math.round(targetLeft));
            const nextTopStr = String(Math.round(targetTop));
            const hasMoved = prevLeft !== undefined && (prevLeft !== nextLeftStr || prevTop !== nextTopStr);

            if (hasMoved && animateStretch && !this.getReducedMotion()) {
                if (!pill.classList.contains('is-stretching')) {
                    pill.classList.add('is-stretching');
                }
                if (pill._stretchTimer) clearTimeout(pill._stretchTimer);
                pill._stretchTimer = setTimeout(() => {
                    pill.classList.remove('is-stretching');
                }, 220);
            }

            pill.style.left = targetLeft + 'px';
            pill.style.top = targetTop + 'px';
            pill.style.width = targetWidth + 'px';
            pill.style.height = targetHeight + 'px';
            if (!pill.classList.contains('is-visible')) {
                pill.classList.add('is-visible');
            }

            if (pill.dataset) {
                pill.dataset.lastLeft = nextLeftStr;
                pill.dataset.lastTop = nextTopStr;
            }
            container._uiMotionLastActiveTab = activeTab;
            return pill;
        },

        observeTabs(rootDoc = document) {
            const containers = rootDoc.querySelectorAll('.nav-tabs-left');
            containers.forEach((container) => {
                this.syncSlidingPill(container, false);
                if (container.dataset && container.dataset.uiMotionTabsObserved === '1') return;
                if (container.dataset) container.dataset.uiMotionTabsObserved = '1';

                container.addEventListener('click', (e) => {
                    const tab = e.target && e.target.closest ? e.target.closest('.nav-tab') : null;
                    if (!tab) return;
                    const sched = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 0);
                    sched(() => this.syncSlidingPill(container, true));
                });

                if (typeof MutationObserver !== 'undefined') {
                    const tabObserver = new MutationObserver((mutations) => {
                        const pill = container.querySelector('.nav-sliding-pill');
                        const touchedTab = !mutations || !mutations.length
                            ? true
                            : mutations.some((m) => (
                                m.target &&
                                m.target !== pill &&
                                m.target !== container &&
                                m.target.classList &&
                                m.target.classList.contains('nav-tab')
                            ));
                        if (!touchedTab) return;
                        const nextActiveTab = container.querySelector('.nav-tab.active');
                        if (nextActiveTab && nextActiveTab !== container._uiMotionLastActiveTab) {
                            this.syncSlidingPill(container, true);
                        }
                    });
                    tabObserver.observe(container, {
                        attributes: true,
                        attributeFilter: ['class'],
                        subtree: true
                    });
                    container._uiMotionTabObserver = tabObserver;
                }
            });

            if (typeof ResizeObserver !== 'undefined') {
                containers.forEach((container) => {
                    if (container._uiMotionResizeObserver) return;
                    const ro = new ResizeObserver(() => {
                        this.syncSlidingPill(container, false);
                    });
                    ro.observe(container);
                    container.querySelectorAll('.nav-tab').forEach((tab) => ro.observe(tab));
                    container._uiMotionResizeObserver = ro;
                });
            }

            if (!window._uiMotionResizeBound) {
                window._uiMotionResizeBound = true;
                let resizeRaf = null;
                let resizeSettleTimer = null;
                const onResize = () => {
                    if (!resizeRaf) {
                        const sched = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16);
                        resizeRaf = sched(() => {
                            resizeRaf = null;
                            document.querySelectorAll('.nav-tabs-left').forEach((c) => this.syncSlidingPill(c, false));
                        });
                    }
                    if (resizeSettleTimer) clearTimeout(resizeSettleTimer);
                    resizeSettleTimer = setTimeout(() => {
                        document.querySelectorAll('.nav-tabs-left').forEach((c) => this.syncSlidingPill(c, false));
                    }, 120);
                };
                window.addEventListener('resize', onResize);
                if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
                    document.fonts.ready.then(onResize).catch(() => {});
                }
            }
        },

        triggerBadgeBump(badgeEl) {
            const badge = badgeEl || document.getElementById('bell-badge-count');
            if (!badge || this.getReducedMotion()) return;
            const rawText = (badge.textContent || '').trim();
            if (!rawText || rawText === '0') return;
            // Restarting a running animation needs a layout of the page. Starting one does not.
            if (badge.classList.contains('is-bumping')) {
                badge.classList.remove('is-bumping');
                void badge.offsetWidth;
            }
            badge.classList.add('is-bumping');
            if (badge._uiMotionBumpTimer) clearTimeout(badge._uiMotionBumpTimer);
            badge._uiMotionBumpTimer = setTimeout(() => {
                badge.classList.remove('is-bumping');
            }, 660);
            const bellBtn = document.getElementById('btn-notification-bell');
            if (bellBtn) {
                if (bellBtn.classList.contains('is-ringing')) {
                    bellBtn.classList.remove('is-ringing');
                    void bellBtn.offsetWidth;
                }
                bellBtn.classList.add('is-ringing');
                if (bellBtn._uiMotionRingTimer) clearTimeout(bellBtn._uiMotionRingTimer);
                bellBtn._uiMotionRingTimer = setTimeout(() => {
                    bellBtn.classList.remove('is-ringing');
                }, 580);
            }
        },

        observeBadge(rootDoc = document) {
            const badge = rootDoc.getElementById('bell-badge-count');
            if (!badge) return;
            if (badge.dataset && badge.dataset.uiMotionBadgeObserved === '1') return;
            if (badge.dataset) badge.dataset.uiMotionBadgeObserved = '1';

            let lastText = (badge.textContent || '').trim();
            if (typeof MutationObserver !== 'undefined') {
                const badgeObserver = new MutationObserver(() => {
                    const nextText = (badge.textContent || '').trim();
                    const isVisible = !badge.style || badge.style.display !== 'none';
                    if (nextText !== lastText) {
                        lastText = nextText;
                        if (isVisible && nextText && nextText !== '0') {
                            this.triggerBadgeBump(badge);
                        }
                    }
                });
                badgeObserver.observe(badge, {
                    childList: true,
                    characterData: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ['style']
                });
                badge._uiMotionBadgeObserver = badgeObserver;
            }
        },

        // Principle 1 & 3: Pulse to confirm success + SVG checkmark draw + scale-blur icon crossfade
        triggerConfirmPulse(el, tempLabel) {
            if (!el) return;
            const reduced = this.getReducedMotion();
            if (el._uiConfirmTimer) {
                clearTimeout(el._uiConfirmTimer);
                el._uiConfirmTimer = null;
            }
            if (tempLabel && typeof el.innerHTML === 'string') {
                if (!el.dataset.uiOrigHtml) {
                    el.dataset.uiOrigHtml = el.innerHTML;
                }
                const svgCheck = '<svg class="ui-confirm-check-svg" viewBox="0 0 16 16" aria-hidden="true"><path class="ui-confirm-check-path" d="M3 8.5 L6.5 12 L13 4.5"></path></svg>';
                const nextHtml = `<span class="ui-icon-crossfade">${svgCheck}<span>${escHtml(tempLabel)}</span></span>`;
                if (!reduced) {
                    el.classList.add('ui-icon-crossfade', 'is-swapping');
                    setTimeout(() => {
                        el.innerHTML = nextHtml;
                        el.classList.remove('is-swapping');
                    }, 90);
                } else {
                    el.innerHTML = nextHtml;
                }
            }
            if (!reduced) {
                el.classList.remove('ui-confirm-pulse');
                void el.offsetWidth;
                el.classList.add('ui-confirm-pulse');
            }
            el._uiConfirmTimer = setTimeout(() => {
                el.classList.remove('ui-confirm-pulse', 'ui-icon-crossfade', 'is-swapping');
                if (el.dataset && el.dataset.uiOrigHtml !== undefined) {
                    const orig = el.dataset.uiOrigHtml;
                    delete el.dataset.uiOrigHtml;
                    if (!reduced) {
                        el.classList.add('ui-icon-crossfade', 'is-swapping');
                        setTimeout(() => {
                            el.innerHTML = orig;
                            el.classList.remove('is-swapping');
                        }, 90);
                    } else {
                        el.innerHTML = orig;
                    }
                }
                el._uiConfirmTimer = null;
            }, 1800);
        },

        crossfadeIcon(el, nextHtml, revertAfterMs = 0) {
            if (!el) return;
            const reduced = this.getReducedMotion();
            if (el._uiCrossfadeTimer) clearTimeout(el._uiCrossfadeTimer);
            const prevHtml = el.dataset && el.dataset.uiCrossfadeOrig !== undefined ? el.dataset.uiCrossfadeOrig : el.innerHTML;
            if (revertAfterMs > 0 && el.dataset && el.dataset.uiCrossfadeOrig === undefined) {
                el.dataset.uiCrossfadeOrig = prevHtml;
            }
            if (reduced) {
                el.innerHTML = nextHtml;
            } else {
                el.classList.add('ui-icon-crossfade', 'is-swapping');
                setTimeout(() => {
                    el.innerHTML = nextHtml;
                    el.classList.remove('is-swapping');
                }, 90);
            }
            if (revertAfterMs > 0) {
                el._uiCrossfadeTimer = setTimeout(() => {
                    const orig = el.dataset ? el.dataset.uiCrossfadeOrig : prevHtml;
                    if (el.dataset) delete el.dataset.uiCrossfadeOrig;
                    if (reduced) {
                        el.innerHTML = orig;
                    } else {
                        el.classList.add('ui-icon-crossfade', 'is-swapping');
                        setTimeout(() => {
                            el.innerHTML = orig;
                            el.classList.remove('is-swapping');
                        }, 90);
                    }
                }, revertAfterMs);
            }
        },

        // Principle 4: Rubber-band past scroll edges (Touch + Wheel overscroll spring-back, RTL-safe)
        attachEdgeRubberBand(el, axis = 'x') {
            if (!el || typeof el.addEventListener !== 'function') return;
            if (el.dataset && el.dataset.uiRubberBandBound === '1') return;
            if (el.dataset) el.dataset.uiRubberBandBound = '1';
            el.classList.add('ui-rubberband-target');

            let startX = 0;
            let startY = 0;
            let pulling = false;
            let wheelTimer = null;
            let wheelDeltaAccum = 0;

            const getHorizontalEdgeState = () => {
                const maxScroll = Math.max(0, (el.scrollWidth || 0) - (el.clientWidth || 0));
                if (maxScroll <= 2) return { scrollable: false, atLeftEdge: false, atRightEdge: false };
                let isRtl = false;
                try {
                    const st = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null;
                    isRtl = !!(st && st.direction === 'rtl');
                } catch (_) {}
                const sl = Number(el.scrollLeft) || 0;
                if (isRtl) {
                    // Modern Blink/WebKit/Gecko RTL: inline-start (right edge) = 0, inline-end (left edge) = -maxScroll
                    return {
                        scrollable: true,
                        atRightEdge: sl >= -1,
                        atLeftEdge: sl <= -(maxScroll - 1)
                    };
                }
                return {
                    scrollable: true,
                    atLeftEdge: sl <= 1,
                    atRightEdge: sl >= maxScroll - 1
                };
            };

            const springBack = () => {
                el.classList.add('is-springing-back');
                el.style.transform = 'translate3d(0, 0, 0)';
                if (el._uiRbClearTimer) clearTimeout(el._uiRbClearTimer);
                el._uiRbClearTimer = setTimeout(() => {
                    el.classList.remove('is-springing-back');
                    el.style.transform = '';
                }, 330);
            };

            el.addEventListener('touchstart', (e) => {
                if (this.getReducedMotion() || !e.touches || e.touches.length !== 1) return;
                startX = e.touches[0].clientX;
                startY = e.touches[0].clientY;
                pulling = false;
                el.classList.remove('is-springing-back');
            }, { passive: true });

            el.addEventListener('touchmove', (e) => {
                if (this.getReducedMotion() || !e.touches || e.touches.length !== 1) return;
                const dx = e.touches[0].clientX - startX;
                const dy = e.touches[0].clientY - startY;
                if (axis === 'x') {
                    const edges = getHorizontalEdgeState();
                    if (!edges.scrollable) return;
                    if ((edges.atLeftEdge && dx > 6) || (edges.atRightEdge && dx < -6)) {
                        pulling = true;
                        const clamped = Math.sign(dx) * Math.min(26, Math.abs(dx) * 0.24);
                        el.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
                    } else if (pulling) {
                        pulling = false;
                        el.style.transform = '';
                    }
                } else {
                    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
                    if (maxTop <= 2) return;
                    const atTop = el.scrollTop <= 1;
                    const atBottom = el.scrollTop >= maxTop - 1;
                    if ((atTop && dy > 6) || (atBottom && dy < -6)) {
                        pulling = true;
                        const clamped = Math.sign(dy) * Math.min(24, Math.abs(dy) * 0.22);
                        el.style.transform = `translate3d(0, ${clamped.toFixed(1)}px, 0)`;
                    } else if (pulling) {
                        pulling = false;
                        el.style.transform = '';
                    }
                }
            }, { passive: true });

            el.addEventListener('touchend', () => {
                if (pulling) {
                    pulling = false;
                    springBack();
                }
            }, { passive: true });

            el.addEventListener('touchcancel', () => {
                if (pulling) {
                    pulling = false;
                    springBack();
                }
            }, { passive: true });

            el.addEventListener('wheel', (e) => {
                if (this.getReducedMotion()) return;
                if (axis === 'x') {
                    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
                    if (!delta) return;
                    const edges = getHorizontalEdgeState();
                    if (!edges.scrollable) return;
                    if ((edges.atLeftEdge && delta < 0) || (edges.atRightEdge && delta > 0)) {
                        wheelDeltaAccum = Math.max(-22, Math.min(22, wheelDeltaAccum - delta * 0.16));
                        el.classList.remove('is-springing-back');
                        el.style.transform = `translate3d(${wheelDeltaAccum.toFixed(1)}px, 0, 0)`;
                        if (wheelTimer) clearTimeout(wheelTimer);
                        wheelTimer = setTimeout(() => {
                            wheelDeltaAccum = 0;
                            springBack();
                        }, 130);
                    }
                }
            }, { passive: true });
        },

        initEdgeRubberBand(rootDoc = document) {
            if (!rootDoc || typeof rootDoc.querySelectorAll !== 'function') return;
            // Note: .cal-timegrid-scroll-x intentionally excluded because it hosts a sticky right-hand hour gutter
            rootDoc.querySelectorAll('#planner-semesters-container').forEach((el) => {
                this.attachEdgeRubberBand(el, 'x');
            });
            rootDoc.querySelectorAll('.modal-body').forEach((el) => {
                this.attachEdgeRubberBand(el, 'y');
            });
        },

        // #2 Number Odometer: rolls changed digits vertically while keeping textContent exact
        renderOdometerValue(el, nextValue) {
            if (!el) return;
            const nextStr = String(nextValue ?? '');
            const prevStr = el.dataset ? el.dataset.odometerValue : undefined;
            if (el._uiOdometerTimer) {
                clearTimeout(el._uiOdometerTimer);
                el._uiOdometerTimer = null;
            }
            if (el.dataset) el.dataset.odometerValue = nextStr;

            const reduced = this.getReducedMotion();
            if (reduced || prevStr === undefined || prevStr === '' || prevStr === nextStr) {
                el.textContent = nextStr;
                return;
            }

            const prevNum = parseFloat(prevStr.replace(/[^\d.-]/g, ''));
            const nextNum = parseFloat(nextStr.replace(/[^\d.-]/g, ''));
            const goingUp = Number.isFinite(prevNum) && Number.isFinite(nextNum) ? nextNum >= prevNum : true;

            const paddedPrev = prevStr.padStart(nextStr.length, ' ');
            const isDigit = (c) => c >= '0' && c <= '9';
            let html = '<span class="ui-odometer" dir="ltr">';
            let hasRoll = false;
            for (let i = 0; i < nextStr.length; i++) {
                const nextCh = nextStr[i];
                const prevCh = paddedPrev[paddedPrev.length - nextStr.length + i] || ' ';
                if (isDigit(nextCh) && isDigit(prevCh) && nextCh !== prevCh) {
                    hasRoll = true;
                    const animClass = goingUp ? 'is-roll-up' : 'is-roll-down';
                    const topChar = goingUp ? prevCh : nextCh;
                    const botChar = goingUp ? nextCh : prevCh;
                    html += `<span class="ui-odometer-slot"><span class="ui-odometer-track ${animClass}"><span>${topChar}</span><span>${botChar}</span></span></span>`;
                } else {
                    html += `<span class="ui-odometer-static">${escHtml(nextCh)}</span>`;
                }
            }
            html += '</span>';

            if (!hasRoll) {
                el.textContent = nextStr;
                return;
            }

            el.innerHTML = html;
            el._uiOdometerTimer = setTimeout(() => {
                el.textContent = nextStr;
                el._uiOdometerTimer = null;
            }, 380);
        },

        // #10 Delete Collapse: smoothly fold task row(s) before re-rendering list
        animateRowCollapse(rowEls, onDone) {
            const done = typeof onDone === 'function' ? onDone : () => {};
            const list = Array.isArray(rowEls)
                ? rowEls.filter(Boolean)
                : (rowEls && typeof rowEls.length === 'number' ? Array.from(rowEls).filter(Boolean) : (rowEls ? [rowEls] : []));
            if (list.length === 0 || this.getReducedMotion()) {
                done();
                return;
            }
            list.forEach((row) => {
                if (row && row.classList) row.classList.add('ui-row-collapsing');
            });
            setTimeout(done, 230);
        },

        init(rootDoc = document) {
            this.observeTabs(rootDoc);
            this.observeBadge(rootDoc);
            this.initEdgeRubberBand(rootDoc);
        }
    };

    function initUiMotionPromptsSuite() {
        UiMotionPromptsSuite.init(document);
    }

    window.UiMotionPromptsSuite = UiMotionPromptsSuite;
    window.triggerConfirmPulse = (el, tempLabel) => UiMotionPromptsSuite.triggerConfirmPulse(el, tempLabel);
    window.crossfadeIcon = (el, nextHtml, revertAfterMs) => UiMotionPromptsSuite.crossfadeIcon(el, nextHtml, revertAfterMs);

    // 12. Main Initialization on DOM Ready
    // =========================================================================
    function initAllEnhancements() {
        initBackToTop();
        initKeyboardShortcuts();
        initFontScaling();
        MobileBackNavigationManager.init();
        HorizontalTabSwipeManager.init();
        WhatsNewAccordionManager.init();
        CourseWishlist.renderWishlistPillCount();
        RecentlyViewed.renderRecentChips();
        initUiMotionPromptsSuite();
        initMobileKeyboardLayoutGuard();
        initEuropeanDateInputs();
        initV331PreviewUX();

        function initV331PreviewUX() {
            if (window._v331PreviewUxBound) return;
            window._v331PreviewUxBound = true;

            let v331ScheduleMode = 'timetable';

            window.syncV331ScheduleSubtabs = (activeTabId) => {
                const ttWs = document.getElementById('timetable-workspace');
                if (activeTabId === 'calendar') {
                    v331ScheduleMode = 'calendar';
                    if (ttWs) ttWs.classList.remove('v331-sched-mode-attendance');
                } else if (activeTabId === 'timetable' && v331ScheduleMode === 'calendar') {
                    v331ScheduleMode = 'timetable';
                }
                const targetMode = (activeTabId === 'calendar') ? 'calendar' : (v331ScheduleMode === 'attendance' ? 'attendance' : 'timetable');
                document.querySelectorAll('.v331-schedule-subtabs .v331-subtab').forEach(btn => {
                    const isAct = btn.dataset.schedSub === targetMode;
                    btn.classList.toggle('active', isAct);
                    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
                });
            };

            const closeAllV331Menus = () => {
                const syncPop = document.getElementById('global-sync-popover');
                const syncBtn = document.getElementById('btn-global-sync');
                if (syncPop) syncPop.hidden = true;
                if (syncBtn) syncBtn.setAttribute('aria-expanded', 'false');

                [
                    ['v331-tt-overflow-menu', 'btn-tt-overflow-toggle']
                ].forEach(([mId, bId]) => {
                    const m = document.getElementById(mId);
                    const b = document.getElementById(bId);
                    if (m) m.hidden = true;
                    if (b) b.setAttribute('aria-expanded', 'false');
                });
            };

            const SYNC_TS_KEY = 'semestero_v341_sync_ts';
            const loadSyncTimestamps = () => {
                try { return JSON.parse(localStorage.getItem(SYNC_TS_KEY) || '{}') || {}; } catch (_) { return {}; }
            };
            const stampSyncChannel = (ch) => {
                const map = loadSyncTimestamps();
                map[ch] = Date.now();
                try { localStorage.setItem(SYNC_TS_KEY, JSON.stringify(map)); } catch (_) {}
                return map[ch];
            };
            const formatRelativeSyncTime = (ts, fallback = '—') => {
                const n = Number(ts);
                if (!n || !Number.isFinite(n) || n <= 0) return fallback;
                const diffSec = Math.max(0, Math.floor((Date.now() - n) / 1000));
                if (diffSec < 60) return 'עכשיו';
                const mins = Math.floor(diffSec / 60);
                if (mins < 60) return `לפני ${mins} דק׳`;
                const hrs = Math.floor(mins / 60);
                if (hrs < 24) return `לפני ${hrs} שע׳`;
                const days = Math.floor(hrs / 24);
                return `לפני ${days} ימים`;
            };
            const getRealSyncStates = () => {
                const gs = window.gameState || {};
                const uid = (window.AuthSync && typeof window.AuthSync.getActiveUser === 'function' && window.AuthSync.getActiveUser())
                    ? window.AuthSync.getActiveUser().id : 'guest';
                const hasCloud = Boolean(window.AuthSync && typeof window.AuthSync.isLoggedIn === 'function' && window.AuthSync.isLoggedIn());
                const hasMoodle = Boolean(
                    (window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) ||
                    (localStorage.getItem('ast_moodle_calendar_url') || '').trim() ||
                    (gs.moodleCalendarUrl || '').trim() ||
                    (gs.moodleIcsUrl || '').trim()
                );
                const hasCf = Boolean(
                    (localStorage.getItem('ast_cheesefork_url') || '').trim() ||
                    (gs.userProfile && gs.userProfile.cheeseforkUrl) ||
                    (gs.timetable && gs.timetable.url) ||
                    (typeof window.getResolvedCheeseForkUrl === 'function' && window.getResolvedCheeseForkUrl())
                );
                const hasGcal = Boolean(window.PhoneCalendar && window.PhoneCalendar.isOn());
                const hasBackup = Boolean(localStorage.getItem('github_gist_token') || gs.lastModified);
                const ts = loadSyncTimestamps();
                let cloudTs = 0; // only what the cloud itself confirmed
                try {
                    const storedCloud = localStorage.getItem('ast_cloud_updated_at_' + uid);
                    if (storedCloud) cloudTs = Date.parse(storedCloud) || 0;
                } catch (_) {}
                const moodleTs = ts.moodle || (window.MoodleSync && window.MoodleSync.config && Date.parse(window.MoodleSync.config.lastSync || '')) || 0;
                const cfTs = ts.cf || (gs.timetable && Number(gs.timetable.lastSyncedAt || gs.timetable.updatedAt)) || 0;
                const sapSnap = (window.SapSyncEngine && typeof window.SapSyncEngine.getStatusSnapshot === 'function')
                    ? window.SapSyncEngine.getStatusSnapshot()
                    : { status: 'idle', termLabel: 'חורף • 2026_200', lastCheckedAt: 0, lastSuccessAt: 0, hasLiveData: false };
                return {
                    hasCloud, hasMoodle, hasCf, hasGcal, hasIcs: true, hasBackup, sapSnap,
                    ts: { cloud: cloudTs, moodle: moodleTs, cf: cfTs, gcal: hasGcal ? window.PhoneCalendar.updatedAt() : 0, ics: ts.ics || 0, backup: ts.backup || Number(gs.lastModified || 0) }
                };
            };
            const setDotState = (id, state) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.classList.remove('is-green', 'is-yellow', 'is-gray', 'is-red');
                el.classList.add(`is-${state}`);
            };
            const updateSyncPopoverMeta = () => {
                const info = getRealSyncStates();
                const setRow = (key, dotId, metaId, configured, tsVal, uncfgText = 'הגדר') => {
                    setDotState(dotId, configured ? 'green' : 'gray');
                    const m = document.getElementById(metaId);
                    if (m) m.textContent = configured ? formatRelativeSyncTime(tsVal, 'זמין') : uncfgText;
                };
                setRow('cloud', 'v341-sync-dot-cloud', 'v331-sync-meta-cloud', info.hasCloud, info.ts.cloud, 'התחבר');
                const cloud = window.AuthSync && typeof window.AuthSync.getSyncStatus === 'function' ? window.AuthSync.getSyncStatus() : null;
                if (info.hasCloud && cloud && (cloud.state === 'down' || cloud.state === 'offline')) {
                    setDotState('v341-sync-dot-cloud', 'red');
                    const m = document.getElementById('v331-sync-meta-cloud');
                    if (m) { m.textContent = cloud.state === 'down' ? 'לא זמין' : 'אין חיבור'; m.title = cloud.text; }
                }
                showSyncDevices();
                setRow('moodle', 'v341-sync-dot-moodle', 'v331-sync-meta-moodle', info.hasMoodle, info.ts.moodle, 'הגדר');
                setRow('cf', 'v341-sync-dot-cf', 'v331-sync-meta-cf', info.hasCf, info.ts.cf, 'הגדר');
                setRow('gcal', 'v341-sync-dot-gcal', 'v341-sync-meta-gcal', info.hasGcal, info.ts.gcal, 'הגדר');
                setRow('ics', 'v341-sync-dot-ics', 'v331-sync-meta-cal', true, info.ts.ics, 'זמין');
                setRow('backup', 'v341-sync-dot-backup', 'v341-sync-meta-backup', info.hasBackup, info.ts.backup, '—');
                const sapSnap = info.sapSnap || {};
                setDotState('v346-sync-dot-sap', sapSnap.status === 'error' ? 'red' : (sapSnap.hasLiveData ? 'green' : 'yellow'));
                const sapMetaEl = document.getElementById('v346-sync-meta-sap');
                if (sapMetaEl) {
                    const ageTxt = sapSnap.lastSuccessAt ? formatRelativeSyncTime(sapSnap.lastSuccessAt, 'עכשיו') : 'אופליין';
                    sapMetaEl.textContent = ageTxt;
                    sapMetaEl.title = `${sapSnap.termLabel || 'SAP'} • ${ageTxt}`;
                }
            };

            // The devices that sync over the home Wi-Fi (wifi_sync.js), one row for each
            const showSyncDevices = async () => {
                const box = document.getElementById('sync-devices');
                if (!box || !window.WifiSync || !window.WifiSync.devices) return;
                const rows = (await window.WifiSync.devices()).map(d => {
                    const row = document.createElement('div'); row.className = 'v341-sync-row';
                    row.innerHTML = '<button type="button" class="v331-sync-pop-item v341-sync-main" data-sync-device role="menuitem"><span class="v341-sync-label-wrap"><span class="v341-sync-dot"></span><span></span></span><span class="v331-sync-item-meta"></span></button><button type="button" class="v341-sync-gear-btn" data-sync-gear="wifi" title="הגדרות מכשירים מחוברים" aria-label="הגדרות מכשירים מחוברים">⚙️</button>';
                    row.querySelector('.v341-sync-dot').classList.add(d.online ? 'is-green' : 'is-gray');
                    row.querySelector('.v341-sync-label-wrap').lastElementChild.textContent = ({ watch: '⌚ ', computer: '🖥️ ' }[d.kind] || '📱 ') + d.name;
                    const meta = row.querySelector('.v331-sync-item-meta');
                    meta.textContent = formatRelativeSyncTime(d.lastAt, 'עוד לא'); meta.title = d.online ? 'מחובר עכשיו' : 'לא מחובר עכשיו';
                    return row;
                });
                box.replaceChildren(...rows);
            };
            document.addEventListener('semestero-wifi-devices', () => { const pop = document.getElementById('global-sync-popover'); if (pop && !pop.hidden) showSyncDevices(); });

            const notify = (msg, type = 'info') => {
                if (typeof window.showToastNotification === 'function') window.showToastNotification(msg, type);
            };

            document.addEventListener('click', (e) => {
                const t = e.target;

                // 0. Sync row gear buttons (always open configuration directly — fixes Note #1!)
                const gear = t.closest('[data-sync-gear]');
                if (gear) {
                    e.stopPropagation();
                    const ch = gear.dataset.syncGear;
                    closeAllV331Menus();
                    if (ch === 'cf') {
                        if (typeof window.openConnectModal === 'function') window.openConnectModal('cheesefork');
                        else if (window.AuthSync && typeof window.AuthSync.openAuthModal === 'function') window.AuthSync.openAuthModal('integrations');
                    } else if (ch === 'moodle') {
                        if (window.MoodleSync && typeof window.MoodleSync.openModal === 'function') window.MoodleSync.openModal();
                        else if (typeof window.openConnectModal === 'function') window.openConnectModal('moodle');
                    } else if (ch === 'gcal') {
                        if (typeof window.openGoogleCalendarManagerModal === 'function') window.openGoogleCalendarManagerModal();
                    } else if (ch === 'ics') {
                        if (window.CalendarSyncEngine && typeof window.CalendarSyncEngine.openCalendarSyncModal === 'function') window.CalendarSyncEngine.openCalendarSyncModal();
                    } else if (ch === 'cloud') {
                        if (window.AuthSync && typeof window.AuthSync.openAuthModal === 'function') window.AuthSync.openAuthModal();
                    } else if (ch === 'backup') {
                        if (typeof window.openSettingsGroup === 'function') window.openSettingsGroup('backup');
                    } else if (ch === 'wifi') {
                        if (typeof window.openSettingsGroup === 'function') window.openSettingsGroup('sync');
                    } else if (ch === 'sap') {
                        window.open('https://portalex.technion.ac.il/', '_blank', 'noopener,noreferrer');
                    }
                    return;
                }

                // 1. Unified Global Sync toggle (v3.4.0 portal-positioned fixed top layer — zero header/tab clipping!)
                const syncBtn = t.closest('#btn-global-sync');
                if (syncBtn) {
                    e.stopPropagation();
                    const pop = document.getElementById('global-sync-popover');
                    const willOpen = pop ? pop.hidden : false;
                    closeAllV331Menus();
                    if (pop && willOpen) {
                        updateSyncPopoverMeta();
                        if (pop.parentElement !== document.body) {
                            document.body.appendChild(pop);
                        }
                        const rect = syncBtn.getBoundingClientRect();
                        const popW = 312;
                        const topPx = Math.round(rect.bottom + 8);
                        const leftPx = Math.max(12, Math.min(window.innerWidth - popW - 12, Math.round(rect.left)));
                        pop.style.position = 'fixed';
                        pop.style.top = `${topPx}px`;
                        pop.style.left = `${leftPx}px`;
                        pop.style.right = 'auto';
                        pop.style.width = `${popW}px`;
                        pop.style.zIndex = '2147482000';
                        pop.hidden = false;
                        syncBtn.setAttribute('aria-expanded', 'true');
                    }
                    return;
                }

                // Global Sync popover actions
                if (t.closest('#btn-global-sync-run-all')) {
                    const btn = document.getElementById('btn-global-sync');
                    const badge = document.getElementById('v331-sync-status-badge');
                    const info = getRealSyncStates();
                    closeAllV331Menus();
                    if (btn) btn.classList.add('is-syncing');
                    if (badge) badge.textContent = 'מסנכרן...';
                    const doneParts = ['משימות'];
                    try {
                        setDotState('v346-sync-dot-sap', 'yellow');
                        if (window.SapSyncEngine && typeof window.SapSyncEngine.syncAll === 'function') {
                            window.SapSyncEngine.syncAll({ silent: true, forceRefresh: true, showToastOnDiff: true }).then(() => updateSyncPopoverMeta()).catch(() => {});
                            doneParts.unshift('SAP');
                        }
                        setDotState('v341-sync-dot-cloud', 'yellow');
                        if (typeof window.refreshTasks === 'function') window.refreshTasks({ isSilent: true });
                        if (window.WifiSync && window.WifiSync.devices) window.WifiSync.devices().then(list => list.length && window.WifiSync.syncAll()).then(result => { if (result) notify(result, 'info'); });
                        if (info.hasMoodle && window.MoodleSync && typeof window.MoodleSync.sync === 'function') {
                            setDotState('v341-sync-dot-moodle', 'yellow');
                            window.MoodleSync.sync({ isSilent: true });
                            stampSyncChannel('moodle');
                            doneParts.push('Moodle');
                        }
                        if (info.hasCf) {
                            setDotState('v341-sync-dot-cf', 'yellow');
                            const cfBtn = document.getElementById('btn-sync-cheesefork-now');
                            if (cfBtn) cfBtn.click();
                            else if (typeof window.syncCheeseForkTimetable === 'function') window.syncCheeseForkTimetable({ silent: true });
                            stampSyncChannel('cf');
                            doneParts.push('CheeseFork');
                        }
                    } catch (_) {}
                    setTimeout(() => {
                        if (btn) btn.classList.remove('is-syncing');
                        if (badge) badge.textContent = 'עודכן עכשיו';
                        updateSyncPopoverMeta();
                        notify(`סנכרון מאוחד הושלם: ${doneParts.join(', ')}`, 'success');
                    }, 650);
                    return;
                }
                if (t.closest('[data-sync-device]')) {
                    window.WifiSync.syncAll().then(result => { if (result) notify(result, 'info'); showSyncDevices(); });
                    return;
                }
                if (t.closest('#v346-sync-item-sap')) {
                    closeAllV331Menus();
                    if (window.SapSyncEngine && typeof window.SapSyncEngine.syncAll === 'function') {
                        setDotState('v346-sync-dot-sap', 'yellow');
                        window.SapSyncEngine.syncAll({ silent: false, forceRefresh: true, showToastOnDiff: true }).then(() => updateSyncPopoverMeta()).catch(() => {});
                    }
                    return;
                }
                if (t.closest('#v331-sync-item-moodle')) {
                    const info = getRealSyncStates();
                    closeAllV331Menus();
                    if (!info.hasMoodle) {
                        if (window.MoodleSync && typeof window.MoodleSync.openModal === 'function') window.MoodleSync.openModal();
                        else if (typeof window.openConnectModal === 'function') window.openConnectModal('moodle');
                    } else if (window.MoodleSync && typeof window.MoodleSync.sync === 'function') {
                        stampSyncChannel('moodle');
                        window.MoodleSync.sync({ isSilent: false });
                    } else if (window.MoodleSync && typeof window.MoodleSync.openModal === 'function') {
                        window.MoodleSync.openModal();
                    }
                    return;
                }
                if (t.closest('#v331-sync-item-cf')) {
                    const info = getRealSyncStates();
                    closeAllV331Menus();
                    if (!info.hasCf) {
                        if (typeof window.openConnectModal === 'function') window.openConnectModal('cheesefork');
                        else if (window.AuthSync && typeof window.AuthSync.openAuthModal === 'function') window.AuthSync.openAuthModal('integrations');
                    } else {
                        stampSyncChannel('cf');
                        const cfBtn = document.getElementById('btn-sync-cheesefork-now');
                        if (cfBtn) cfBtn.click();
                        else if (typeof window.openConnectModal === 'function') window.openConnectModal('cheesefork');
                    }
                    return;
                }
                if (t.closest('#v341-sync-item-gcal')) {
                    closeAllV331Menus();
                    if (typeof window.openSettingsGroup === 'function') window.openSettingsGroup('sync');
                    return;
                }
                if (t.closest('#v331-sync-item-cal')) {
                    closeAllV331Menus();
                    stampSyncChannel('ics');
                    if (window.CalendarSyncEngine && typeof window.CalendarSyncEngine.openCalendarSyncModal === 'function') {
                        window.CalendarSyncEngine.openCalendarSyncModal();
                    }
                    return;
                }
                if (t.closest('#v331-sync-item-cloud')) {
                    const info = getRealSyncStates();
                    closeAllV331Menus();
                    if (!info.hasCloud) {
                        if (window.AuthSync && typeof window.AuthSync.openAuthModal === 'function') window.AuthSync.openAuthModal();
                    } else {
                        if (typeof window.refreshTasks === 'function') window.refreshTasks({ isSilent: false });
                        const cloud = window.AuthSync.getSyncStatus();
                        notify(cloud.state === 'down' || cloud.state === 'offline' ? cloud.text : 'ענן ומשימות רועננו בהצלחה', 'info');
                    }
                    return;
                }
                if (t.closest('#v341-sync-item-backup')) {
                    closeAllV331Menus();
                    stampSyncChannel('backup');
                    if (typeof window.openSettingsGroup === 'function') window.openSettingsGroup('backup');
                    return;
                }

                // 2. Unified לו״ז ויומן 3 Sub-Windows
                const schedSub = t.closest('[data-sched-sub]');
                if (schedSub) {
                    const sub = schedSub.dataset.schedSub;
                    const ttWs = document.getElementById('timetable-workspace');
                    v331ScheduleMode = sub;
                    if (sub === 'calendar') {
                        if (ttWs) ttWs.classList.remove('v331-sched-mode-attendance');
                        if (typeof window.setActiveMainTab === 'function') window.setActiveMainTab('calendar');
                    } else if (sub === 'timetable') {
                        if (ttWs) ttWs.classList.remove('v331-sched-mode-attendance');
                        if (typeof window.setActiveMainTab === 'function') window.setActiveMainTab('timetable');
                    } else if (sub === 'attendance') {
                        if (typeof window.setActiveMainTab === 'function') window.setActiveMainTab('timetable');
                        if (ttWs) ttWs.classList.add('v331-sched-mode-attendance');
                        const host = document.getElementById('v331-attendance-inline-host');
                        if (host && window.AttendanceHub && typeof window.AttendanceHub.renderInline === 'function') {
                            try { window.AttendanceHub.renderInline(host, window.AttendanceHub.activeTab || 'stats'); } catch (_) {}
                        }
                        if (typeof window.renderTimetableOfficeHoursPanel === 'function') {
                            try { window.renderTimetableOfficeHoursPanel(); } catch (_) {}
                        }
                    }
                    if (typeof window.syncV331ScheduleSubtabs === 'function') {
                        window.syncV331ScheduleSubtabs(sub === 'calendar' ? 'calendar' : 'timetable');
                    }
                    return;
                }

                // 3. Overflow Menu (Timetable)
                const ttMore = t.closest('#btn-tt-overflow-toggle');
                if (ttMore) {
                    e.stopPropagation();
                    const m = document.getElementById('v331-tt-overflow-menu');
                    const willOpen = m ? m.hidden : false;
                    closeAllV331Menus();
                    if (m && willOpen) {
                        m.hidden = false;
                        ttMore.setAttribute('aria-expanded', 'true');
                    }
                    return;
                }

                const delBtn = t.closest('[data-delegate-click]');
                if (delBtn) {
                    const targetId = delBtn.dataset.delegateClick;
                    closeAllV331Menus();
                    const targetEl = document.getElementById(targetId);
                    if (targetEl) targetEl.click();
                    return;
                }

                if (t.closest('.v331-overflow-item') || (!t.closest('#global-sync-popover') && !t.closest('.v331-overflow-menu'))) {
                    closeAllV331Menus();
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    closeAllV331Menus();
                    const openAiModal = document.querySelector('.v340-ai-modal-overlay');
                    if (openAiModal) {
                        openAiModal.querySelector('[data-ai-close-modal]').click(); // like its ✕
                        return;
                    }
                    const sideDrawer = document.getElementById('v340-reader-side-checklist');
                    if (sideDrawer && !sideDrawer.hidden) {
                        if (typeof setSideChecklistCollapsed === 'function') {
                            setSideChecklistCollapsed(true);
                        } else {
                            sideDrawer.hidden = true;
                            const bd = document.getElementById('v342-side-checklist-backdrop');
                            if (bd) bd.hidden = true;
                        }
                        return;
                    }
                    const fs = document.getElementById('v335-reader-shell');
                    if (fs && fs.classList.contains('v3312-true-fullscreen')) {
                        const st = loadStudyState();
                        st.readerFullscreen = false;
                        saveStudyState(st);
                        window.renderV331StudyWorkspace();
                    }
                }
            });

            // ---------------- v3.3.1 / v3.4.0 Dedicated Learning Tracking Workspace (#study-workspace) ----------------
            const getStudyUid = () => {
                try {
                    const u = window.AuthSync && typeof window.AuthSync.getActiveUser === 'function' ? window.AuthSync.getActiveUser() : null;
                    return (u && u.id) ? String(u.id) : 'guest';
                } catch (_) {
                    return 'guest';
                }
            };
            const getStudyStoreKey = () => `semestero_v340_study_state_${getStudyUid()}`;
            let _v340StudyMirrorTimer = null;
            window.getSemesteroStudyStoreKey = getStudyStoreKey;
            // The account's copy (gameState) can hold progress from another device that this device's own record doesn't have.
            // Without this, opening the tab showed the old record and then saved it over the account's copy.
            const addAccountStudyProgress = (st) => {
                const account = window.gameState && window.gameState.studyTracking;
                if (!account || typeof account !== 'object') return st;
                const copy = JSON.parse(JSON.stringify(account));
                const savedAt = Number(st.updatedAt || 0); // records from before v3.5.19 have no time
                const accountIsCurrent = savedAt > 0 && Number(copy.updatedAt || 0) >= savedAt;
                Object.entries(copy.progress || {}).forEach(([code, theirs]) => {
                    const mine = st.progress[code];
                    if (!mine || accountIsCurrent) st.progress[code] = theirs;
                    else if (!savedAt) mine.done = Array.from(new Set([...(mine.done || []), ...((theirs && theirs.done) || [])]));
                });
                Object.entries(copy.notes || {}).forEach(([key, text]) => {
                    if (accountIsCurrent || (!savedAt && !st.notes[key])) st.notes[key] = text;
                });
                const theirBookmarks = Array.isArray(copy.bookmarks) ? copy.bookmarks : [];
                if (accountIsCurrent) st.bookmarks = theirBookmarks;
                else if (!savedAt) st.bookmarks.push(...theirBookmarks.filter(b => b && !st.bookmarks.some(m => m && m.url === b.url)));
                return st;
            };
            const loadStudyState = () => {
                const defaultState = { subTab: 'tracker', viewMode: 'courses', readerFullscreen: true, sideChecklistCollapsed: true, courseCode: '034053', progress: {}, notes: {}, bookmarks: [], history: [], histIdx: -1, kFilter: 'all', kScope: 'focus', kZoom: 1, kSearch: '', kSelected: null };
                const normalize = (parsed) => {
                    if (!parsed || typeof parsed !== 'object') return defaultState;
                    if (!parsed.viewMode) parsed.viewMode = 'courses';
                    if (!Array.isArray(parsed.bookmarks)) parsed.bookmarks = [];
                    if (!parsed.progress || typeof parsed.progress !== 'object') parsed.progress = {};
                    if (!parsed.notes || typeof parsed.notes !== 'object') parsed.notes = {};
                    if (parsed.readerFullscreen === undefined) parsed.readerFullscreen = true;
                    if (parsed.sideChecklistCollapsed === undefined) parsed.sideChecklistCollapsed = true;
                    if (parsed.kSelected === undefined) parsed.kSelected = null;
                    return parsed;
                };
                try {
                    const scopedKey = getStudyStoreKey();
                    const scopedRaw = localStorage.getItem(scopedKey);
                    if (scopedRaw) {
                        return addAccountStudyProgress(normalize(JSON.parse(scopedRaw)));
                    }
                    // Non-destructive migration fallback: check cloud/saved gameState first, then legacy keys (never delete legacy keys!)
                    const cloudTrack = window.gameState && window.gameState.studyTracking;
                    if (cloudTrack && typeof cloudTrack === 'object' && (Object.keys(cloudTrack.progress || {}).length > 0 || Object.keys(cloudTrack.notes || {}).length > 0 || (cloudTrack.bookmarks || []).length > 0)) {
                        return normalize({
                            ...defaultState,
                            progress: JSON.parse(JSON.stringify(cloudTrack.progress || {})),
                            notes: JSON.parse(JSON.stringify(cloudTrack.notes || {})),
                            bookmarks: JSON.parse(JSON.stringify(cloudTrack.bookmarks || []))
                        });
                    }
                    const legacyRaw = localStorage.getItem('semestero_v333_study_state') || localStorage.getItem('semestero_v331_study_state');
                    if (legacyRaw) {
                        return normalize(JSON.parse(legacyRaw));
                    }
                } catch (_) {}
                return defaultState;
            };
            const saveStudyState = (st) => {
                const sTs = (typeof window.nextSemesteroSyncTs === 'function') ? window.nextSemesteroSyncTs() : Date.now();
                st.updatedAt = sTs;
                try {
                    localStorage.setItem(getStudyStoreKey(), JSON.stringify(st));
                } catch (_) {}
                try {
                    if (window.gameState && typeof window.gameState === 'object') {
                        window.gameState.studyTracking = {
                            progress: st.progress || {},
                            notes: st.notes || {},
                            bookmarks: Array.isArray(st.bookmarks) ? st.bookmarks : [],
                            updatedAt: sTs
                        };
                        if (!window._isInitialBootLoading && typeof window.saveState === 'function') {
                            clearTimeout(_v340StudyMirrorTimer);
                            _v340StudyMirrorTimer = setTimeout(() => {
                                try {
                                    if (!window._isInitialBootLoading && typeof window.saveState === 'function') {
                                        window.saveState(true);
                                    }
                                } catch (_) {}
                            }, 400);
                        }
                    }
                } catch (_) {}
            };
            // Where the student last was on each Pangea page. Kept on this device only, so scrolling never starts a cloud save.
            const SPOTS_KEPT = 200;
            const getSpotsKey = () => `semestero_reader_spots_v1_${getStudyUid()}`;
            const loadSpots = () => {
                try { return JSON.parse(localStorage.getItem(getSpotsKey())) || {}; } catch (_) { return {}; }
            };
            // spot comes from the page itself, see getSpot in the bridge script. Also kept in the open step of the history.
            const keepSpot = (st, spot) => {
                if (!spot || !spot.page) return;
                const { page, ...place } = spot, key = pangeaPageKey(page), spots = loadSpots();
                spots[key] = { ...place, at: Date.now() };
                const keys = Object.keys(spots);
                if (keys.length > SPOTS_KEPT) keys.sort((a, b) => spots[a].at - spots[b].at).slice(0, keys.length - SPOTS_KEPT).forEach(k => delete spots[k]);
                const step = (st.history || [])[st.histIdx];
                if (step && pangeaPageKey(step.url) === key) { step.scrollY = place.y; step.spot = place; }
                try {
                    localStorage.setItem(getSpotsKey(), JSON.stringify(spots));
                    localStorage.setItem(getStudyStoreKey(), JSON.stringify(st));
                } catch (_) {}
            };
            const isReaderShown = (ifr) => Boolean(ifr && ifr.getClientRects().length); // a hidden page reports the top
            // Reads the place at this moment, for when the page is about to be replaced
            const keepOpenSpot = (st) => {
                const ifr = document.getElementById('v331-study-iframe');
                if (!isReaderShown(ifr)) return;
                try { if (ifr.contentWindow.semesteroSpot) keepSpot(st, ifr.contentWindow.semesteroSpot()); } catch (_) {} // another site's page can't be read
            };
            // A step of the history returns to its own place, a link to a heading goes to the heading, and any other page to its last place
            const startOf = (step) => {
                const spot = step.spot || (typeof step.scrollY === 'number' || String(step.url).includes('#') ? null : loadSpots()[pangeaPageKey(step.url)]);
                return { spot: spot || null, scrollY: spot ? spot.y : step.scrollY };
            };
            const studyEsc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

            const getStudyCourses = () => {
                const gs = window.gameState || {};
                const curSem = Number(gs.currentActiveSemester || 3);
                const isSportCourse = (c) => {
                    const code = String(c.code || '').trim();
                    const nm = String(c.name || '').toLowerCase();
                    return c.type === 'sports' || c.list === 'SPORTS' || code.startsWith('0394') || code.startsWith('394') || nm.includes('יוגה') || nm.includes('ספורט') || nm.includes('חינוך גופני');
                };
                const hasPangeaData = (c) => Boolean(window.PangeaHub && typeof window.PangeaHub.getCourseData === 'function' && window.PangeaHub.getCourseData(c.code));
                const list = Object.values(gs.courses || {}).filter(c => {
                    if (!c || !(c.status === 'active' || Number(c.semester) === curSem)) return false;
                    if (isSportCourse(c)) return false;
                    if (window.PangeaHub && typeof window.PangeaHub.getCourseData === 'function' && !hasPangeaData(c)) return false;
                    return true;
                });
                if (list.length > 0) return list;
                return [
                    { code: '034053', name: 'מכניקת מוצקים 2מ' },
                    { code: '034035', name: 'תרמודינמיקה 1' },
                    { code: '114052', name: 'פיסיקה 2' },
                    { code: '104228', name: 'מד״ח מ׳' },
                    { code: '034056', name: 'חישוב מדעי והנדסי' }
                ];
            };

            const getChaptersForCourse = (code) => {
                const cData = (window.PangeaHub && typeof window.PangeaHub.getCourseData === 'function')
                    ? window.PangeaHub.getCourseData(code)
                    : null;
                if (cData) {
                    const groups = [];
                    const flatItems = [];
                    const pushGroup = (key, label, arr) => {
                        if (!Array.isArray(arr) || arr.length === 0) return;
                        const mapped = arr.map((l, idx) => {
                            const itemId = l.slug || `${key}_${idx}`;
                            const entry = {
                                id: itemId,
                                num: (typeof l.number === 'number' ? l.number : flatItems.length + 1),
                                title: l.displayTitle || l.name || `${label} ${idx + 1}`,
                                url: l.url || cData.url || '',
                                group: key,
                                isLecture: key === 'lectures'
                            };
                            flatItems.push(entry);
                            return entry;
                        });
                        groups.push({ key, label, items: mapped });
                    };
                    pushGroup('lectures', 'הרצאות ופרקים', cData.lectures);
                    pushGroup('homework', 'שיעורי בית ותרגילים', cData.homework);
                    pushGroup('exams', 'מבחנים ופתרונות', cData.exams);
                    pushGroup('projects', 'פרויקטים ומעבדות', cData.projects);
                    pushGroup('other', 'דפים נוספים', cData.other);
                    if (flatItems.length > 0) {
                        return { baseUrl: cData.url || 'https://idofangbentov.uk/', items: flatItems, groups };
                    }
                }
                return { baseUrl: (cData && cData.url) ? cData.url : 'https://idofangbentov.uk/', items: [], groups: [] };
            };

            // Progress counts the lectures only. Homework, exams and other pages can be opened, but not marked.
            // Marks that were saved on such pages in the past stay in the record and are not counted.
            const getLectureProgress = (code, prog) => {
                const nums = [...new Set(getChaptersForCourse(code).items.filter(it => it.isLecture).map(it => it.num))];
                const marked = new Set((prog && prog.done) || []), done = nums.filter(n => marked.has(n)).length;
                const total = Math.max(1, nums.length);
                // Where to continue: the lecture the student pinned, otherwise the first unmarked one after the last marked one.
                // null when every lecture is marked. Pins from before this have no resumePinned, and the first lecture was set without a tap.
                const pin = prog ? prog.resume : undefined;
                const pinCounts = nums.includes(pin) && (prog.resumePinned || (pin !== nums[0] && !marked.has(pin)));
                const last = nums.reduce((at, n, i) => marked.has(n) ? i : at, -1);
                const next = nums.slice(last + 1).concat(nums).find(n => !marked.has(n));
                return { done, total, pct: Math.round((done / total) * 100), resume: pinCounts ? pin : (next ?? (nums.length ? null : 1)) };
            };
            const resumeText = (num) => num === null ? 'כל ההרצאות סומנו' : `המשך מפרק ${num}`;
            const setLectureDone = (prog, num, isDone) => {
                prog.done = prog.done.filter(n => n !== num);
                if (isDone) prog.done.push(num);
                if (isDone && prog.resume === num) prog.resumePinned = false; // finished, so the pin moves on
            };
            // Updates the open reader in place: drawing it again would reload the page the student is reading
            const paintReaderProgress = (code, prog) => {
                const { done, total, pct, resume } = getLectureProgress(code, prog);
                const badge = document.getElementById('v340-side-progress-badge');
                const fill = document.getElementById('v340-side-progress-fill');
                if (badge) badge.textContent = `${done}/${total} (${pct}%)`;
                if (fill) fill.style.width = `${pct}%`;
                document.querySelectorAll('#v340-reader-side-checklist .v331-lec-row').forEach(row => {
                    const mark = row.querySelector('span[title="נקודת עצירה"]'), btn = row.querySelector('button[data-v331-lec-pin]');
                    if (!mark && !btn) return; // not a lecture
                    const num = Number(row.dataset.v340LecRow), isResume = num === resume;
                    row.classList.toggle('is-resume', isResume);
                    if (isResume && btn) {
                        const sp = document.createElement('span');
                        sp.title = 'נקודת עצירה';
                        sp.style.fontSize = '0.76rem';
                        sp.textContent = '📌';
                        btn.replaceWith(sp);
                    } else if (!isResume && mark) {
                        const b = document.createElement('button');
                        b.type = 'button';
                        b.className = 'v331-lec-chip';
                        b.dataset.v331LecPin = String(num);
                        b.title = 'סמן נקודת המשך';
                        b.style.cssText = 'padding:1px 4px; font-size:0.7rem;';
                        b.textContent = '📌';
                        mark.replaceWith(b);
                    }
                });
            };

            const syncStudyFsTopOffset = () => {
                const ws = document.getElementById('study-workspace');
                if (!ws || !ws.classList.contains('v337-fs-mode')) return;
                if (!ws.offsetHeight) return; // hidden: it has no place to measure yet
                // On a phone there is no header above the reader, so 0 is a real answer
                const topPx = Math.max(0, Math.round(ws.getBoundingClientRect().top));
                ws.style.setProperty('--v3310-study-top', `${topPx}px`);
            };
            window.addEventListener('resize', syncStudyFsTopOffset, { passive: true });

            // On some Android devices the clock and the battery lie over the app, and the browser may report that they take no room.
            // The owner's tablet does this. On other devices the app is over them only when the page is as tall as the screen.
            const coveredByStatusBar = {};
            const syncStatusBarRoom = () => {
                if (!document.documentElement.classList.contains('is-android-native')) return;
                const { width, height } = window.screen, side = width + 'x' + height;
                if (Math.min(width, height) >= 600 || window.innerHeight >= height - 8) coveredByStatusBar[side] = true; // remembered, because the keyboard shortens the page
                document.documentElement.style.setProperty('--status-bar-room', coveredByStatusBar[side] ? '32px' : '0px');
            };
            window.addEventListener('resize', syncStatusBarRoom, { passive: true });

            // v3.3.13 Same-origin clean Pangea URL helpers & deterministic iframe navigation
            const sideListIcon = (isOpen) => isOpen ? uiIcon('reader-side-open') : uiIcon('reader-side');
            const fullscreenIcon = (isFull) => isFull ? uiIcon('reader-shrink') : uiIcon('reader-enlarge');
            const bookmarkIcon = (isSaved) => isSaved ? uiIcon('reader-bookmark-on') : uiIcon('reader-bookmark');
            const paintDoneButton = (btn, isDone) => {
                btn.title = isDone ? 'סומן כהושלם (לחץ לביטול)' : 'סמן כהושלם';
                btn.setAttribute('aria-label', isDone ? 'הושלם' : 'סמן כהושלם');
                btn.classList.toggle('btn-primary', isDone);
                btn.classList.toggle('btn-outline', !isDone);
                btn.style.background = isDone ? '#10b981' : '';
                btn.style.borderColor = isDone ? '#10b981' : '';
                btn.style.color = isDone ? '#052e16' : '';
            };
            const setSideChecklistCollapsed = (collapsed) => {
                const isCollapsed = Boolean(collapsed);
                const st = loadStudyState();
                st.sideChecklistCollapsed = isCollapsed;
                saveStudyState(st);
                const drawer = document.getElementById('v340-reader-side-checklist');
                const backdrop = document.getElementById('v342-side-checklist-backdrop');
                const grid = document.getElementById('v340-reader-study-grid');
                const btn = document.getElementById('v340-toggle-side-checklist');
                if (drawer) drawer.hidden = isCollapsed;
                if (backdrop) backdrop.hidden = isCollapsed;
                if (grid) grid.classList.toggle('v340-side-checklist-collapsed', isCollapsed);
                if (btn) {
                    btn.innerHTML = sideListIcon(!isCollapsed);
                    btn.title = isCollapsed ? 'הצג רשימת עמודים בצד' : 'הסתר רשימת עמודים בצד';
                    btn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
                    btn.classList.toggle('btn-primary', !isCollapsed);
                    btn.classList.toggle('btn-outline', isCollapsed);
                }
            };
            const syncSideChecklistActiveRow = (activeUrl) => {
                const drawer = document.getElementById('v340-reader-side-checklist');
                if (!drawer) return;
                const cleanActive = pangeaPageKey(activeUrl || '');
                drawer.querySelectorAll('.v331-lec-row').forEach(row => {
                    const btn = row.querySelector('button[data-v331-open-url]');
                    const rowUrl = btn ? pangeaPageKey(btn.dataset.v331OpenUrl || '') : '';
                    const isMatch = Boolean(rowUrl && rowUrl === cleanActive);
                    row.classList.toggle('is-active-reading', isMatch);
                    if (btn) btn.style.fontWeight = isMatch ? '800' : '600';
                });
            };
            window.hasLocalPangeaCleanEndpoint = () => {
                try {
                    if (window.Capacitor) return false;
                    const loc = window.location || {};
                    if (loc.protocol !== 'http:') return false;
                    const host = String(loc.hostname || '').toLowerCase();
                    const port = String(loc.port || '');
                    return (host === 'localhost' || host === '127.0.0.1') && (port === '8080' || port === '8081');
                } catch (_) {
                    return false;
                }
            };
            window.unwrapCleanPangeaUrl = (rawUrl) => {
                const s = String(rawUrl || '').trim();
                if (!s) return 'https://idofangbentov.uk/';
                let res = s;
                if (s.includes('/api/pangea-clean')) {
                    try {
                        const parsed = new URL(s, window.location.origin);
                        const inner = (parsed.searchParams.get('url') || '').trim();
                        if (inner) res = inner.split('#')[0] + (parsed.hash || '');
                    } catch (_) {}
                }
                if (/^https:\/\/idofangbentov\.uk\//i.test(res)) {
                    // Links inside Pangea arrive percent-encoded, the course list stores plain Hebrew. Compare one form.
                    try { res = decodeURI(res); } catch (_) {}
                    res = res.replace(/(%20|\s)+/g, '-');
                }
                return res;
            };
            const pangeaPageKey = (rawUrl) => window.unwrapCleanPangeaUrl(rawUrl).split('#')[0].replace(/\/+$/, '');
            // Returns the chapter that is really open, or null. Never guesses, so ✓ cannot mark the wrong chapter.
            const findReaderItem = (items, url) => {
                const key = pangeaPageKey(url);
                return (items || []).find(x => x.url && pangeaPageKey(x.url) === key) || null;
            };
            const findCourseCodeForPage = (url, currentCode) => {
                const codes = [currentCode, ...getStudyCourses().map(c => c.code)];
                return codes.find(code => findReaderItem(getChaptersForCourse(code).items, url)) || null;
            };
            const announceReaderPage = (url, title, courseCode) => {
                try {
                    window.dispatchEvent(new CustomEvent('semestero-reader-page', { detail: { url: pangeaPageKey(url), title: title || '', courseCode: courseCode || '' } }));
                } catch (_) {}
            };
            window.buildCleanPangeaProxyUrl = (rawUrl, opts = {}) => {
                const cleanRaw = window.unwrapCleanPangeaUrl(rawUrl);
                if (!/^https:\/\/idofangbentov\.uk\//i.test(cleanRaw)) return cleanRaw;
                if (!window.hasLocalPangeaCleanEndpoint()) return cleanRaw;
                const hashIdx = cleanRaw.indexOf('#');
                const baseNoHash = hashIdx >= 0 ? cleanRaw.slice(0, hashIdx) : cleanRaw;
                const hashPart = hashIdx >= 0 ? cleanRaw.slice(hashIdx) : '';
                const theme = (document.body && document.body.classList.contains('a11y-light-mode')) ? 'light' : 'dark';
                let out = `/api/pangea-clean?url=${encodeURIComponent(baseNoHash)}&theme=${encodeURIComponent(theme)}`;
                if (typeof opts.scrollY === 'number' && Number.isFinite(opts.scrollY) && opts.scrollY >= 0) {
                    out += `&scroll=${Math.max(0, Math.round(opts.scrollY))}`;
                }
                return out + hashPart;
            };
            window.transformCleanPangeaHtml = (rawHtml, canonicalUrl, opts = {}) => {
                const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const cleanCanon = String(canonicalUrl || 'https://idofangbentov.uk/').split('#')[0];
                const theme = opts.theme === 'light' ? 'light' : 'dark';
                const initScroll = (typeof opts.scrollY === 'number' && Number.isFinite(opts.scrollY) && opts.scrollY >= 0)
                    ? Math.max(0, Math.round(opts.scrollY))
                    : null;
                const initHash = typeof opts.hash === 'string' ? opts.hash : '';
                const inScript = (value) => JSON.stringify(value || null).replace(/</g, '\\u003c');
                let html = String(rawHtml || '');
                html = html.replace(/fetch\((['"])[^'"]*contentIndex\.json\1\)\.then\s*\(\s*[a-zA-Z_$][\w$]*\s*=>\s*[a-zA-Z_$][\w$]*\.json\(\)\s*\)/g, 'Promise.resolve({})');
                const closeTag = '</' + 'script>';
                const headInject = [
                    `<base href="${escAttr(cleanCanon)}">`,
                    `<script spa-preserve>(function(){try{localStorage.setItem('theme',${JSON.stringify(theme)});}catch(_){}document.documentElement.setAttribute('saved-theme',${JSON.stringify(theme)});})();${closeTag}`,
                    `<style id="semestero-pangea-clean-css" spa-preserve>
.left.sidebar, .sidebar.left, img.logo { display: none !important; }
@media (min-width: 1100px) {
  .page > #quartz-body {
    display: grid !important;
    grid-template:
      "grid-header grid-sidebar-right"
      "grid-center grid-sidebar-right"
      "grid-footer grid-sidebar-right"
      / minmax(0, 920px) 240px !important;
    justify-content: center !important;
    gap: 8px 22px !important;
    padding: 0.5rem 1.25rem 2rem !important;
    max-width: 1240px !important;
    margin: 0 auto !important;
  }
  .page > #quartz-body .sidebar.right {
    padding: 0.75rem 0.5rem 1.5rem !important;
    height: calc(100vh - 1rem) !important;
    top: 0.5rem !important;
    overflow-y: auto !important;
  }
}
@media (max-width: 1099px) {
  .page > #quartz-body {
    display: grid !important;
    grid-template:
      "grid-header"
      "grid-center"
      "grid-sidebar-right"
      "grid-footer"
      / minmax(0, 100%) !important;
    gap: 8px !important;
    padding: 0.5rem 1rem 2rem !important;
  }
  .page > #quartz-body .sidebar.right {
    position: static !important;
    height: auto !important;
    padding: 1rem 0 !important;
  }
}
.page-header { margin: 0.25rem 0 0.5rem !important; }
.page-header h1.article-title { margin: 0.25rem 0 !important; font-size: 1.65rem !important; line-height: 1.25 !important; }
.content-meta { margin: 0.15rem 0 0.35rem !important; }
nav.subject-navigation { margin: 0.45rem 0 0.9rem !important; padding: 0.45rem 0.75rem !important; }
/* A formula that is wider than the page moves by itself, with its own bar, because phones hide the usual one */
mjx-container.sm-wide { display: block !important; box-sizing: border-box !important; width: 100% !important; min-width: 0 !important; max-width: 100% !important; margin-bottom: 0 !important; padding: 3px 0 !important; direction: ltr !important; text-align: left !important; overflow-x: auto !important; overflow-y: hidden !important; overscroll-behavior-x: contain; scrollbar-width: none; }
mjx-container.sm-wide::-webkit-scrollbar { display: none; }
.sm-wide-bar { display: block; position: relative; height: 26px; margin: 0 0 0.6em; direction: ltr; cursor: pointer; touch-action: none; user-select: none; -webkit-user-select: none; }
.sm-wide-bar::before, .sm-wide-bar > span::before { content: ''; position: absolute; top: 10px; left: 0; right: 0; height: 6px; border-radius: 3px; background: currentColor; opacity: 0.16; }
.sm-wide-bar > span { position: absolute; top: 0; bottom: 0; left: 0; }
.sm-wide-bar > span::before { opacity: 0.6; }
</style>`
                ].join('\n');
                if (/<head[^>]*>/i.test(html)) {
                    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${headInject}`);
                } else {
                    html = headInject + html;
                }
                const bridgeScript = `<script id="semestero-pangea-bridge" spa-preserve>
(function(){
  const UPSTREAM_URL = ${JSON.stringify(cleanCanon)};
  const THEME = ${JSON.stringify(theme)};
  const INIT_SCROLL = ${JSON.stringify(initScroll)};
  const INIT_HASH = ${JSON.stringify(initHash)};
  const INIT_SPOT = ${inScript(opts.spot)};
  const PAGE = ${inScript(opts.page)};
  let currentHash = INIT_HASH || (window.location.hash || '');
  let userScrolled = false;
  let scrollTimer = null;
  let restoring = Boolean(INIT_SPOT) || typeof INIT_SCROLL === 'number'; // until the page has its final height

  const markUserScrolled = () => { userScrolled = true; };
  window.addEventListener('wheel', markUserScrolled, { passive: true });
  window.addEventListener('touchmove', markUserScrolled, { passive: true });
  window.addEventListener('pointerdown', markUserScrolled, { passive: true, capture: true });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'PageDown' || ev.key === 'PageUp' || ev.key === 'Home' || ev.key === 'End' || ev.key === ' ') {
      markUserScrolled();
    }
  }, { passive: true });

  const getPageTitle = () => {
    const h1 = document.querySelector('h1.article-title');
    return ((h1 && h1.textContent) || document.title || '').trim();
  };

  const getCurrentScrollY = () => Math.round(window.scrollY || document.documentElement.scrollTop || 0);

  // The place is the paragraph at the top edge and how much of it has passed. Unlike a number of pixels,
  // it stays right when the width changes, a picture loads late or a folded part was open.
  const getBlocks = () => Array.from(document.querySelectorAll('article :is(h1, h2, h3, h4, h5, h6, p, li, pre, table, figure, img, blockquote)'));
  const startOfText = (el) => (el.textContent || el.getAttribute('alt') || '').trim().slice(0, 40);

  const getSpot = () => {
    const spot = { page: PAGE, y: getCurrentScrollY() };
    let top = -Infinity, found = null;
    const blocks = getBlocks();
    blocks.forEach((el, i) => {
      const box = el.getBoundingClientRect();
      if (box.height && box.top <= 0 && box.top >= top) { top = box.top; found = { i, box }; }
    });
    if (!found || !spot.y) return spot;
    return { ...spot, i: found.i, text: startOfText(blocks[found.i]), part: Math.min(1, -top / found.box.height), below: Math.max(0, Math.round(-found.box.bottom)) };
  };
  window.semesteroSpot = () => restoring && !userScrolled ? { ...(INIT_SPOT || { y: INIT_SCROLL }), page: PAGE } : getSpot();

  const scrollToSpot = (spot) => {
    let y = spot.y, part = spot.part, below = spot.below;
    if (typeof spot.i === 'number') {
      const blocks = getBlocks();
      let i = blocks[spot.i] && startOfText(blocks[spot.i]) === spot.text ? spot.i : blocks.findIndex((el) => startOfText(el) === spot.text);
      while (i >= 0 && !blocks[i].getBoundingClientRect().height) { i--; part = 1; below = 0; } // inside a part that is folded now
      if (i >= 0) {
        const box = blocks[i].getBoundingClientRect();
        y = window.scrollY + box.top + part * box.height + below;
      }
    }
    window.scrollTo({ top: Math.round(y), behavior: 'instant' });
  };

  window.semesteroGoTo = scrollToSpot;

  const postToParent = (payload) => {
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage(payload, '*');
      } catch (_) {}
    }
  };

  const scrollToHash = (hash) => {
    if (!hash || hash.length <= 1) return false;
    const rawId = hash.slice(1);
    let decoded = rawId;
    try { decoded = decodeURIComponent(rawId); } catch (_) {}
    const el = document.getElementById(decoded) || document.getElementById(rawId);
    if (el) {
      el.scrollIntoView({ block: 'start' });
      return true;
    }
    return false;
  };

  const restorePosition = () => {
    if (userScrolled) return;
    if (INIT_SPOT) {
      scrollToSpot(INIT_SPOT);
    } else if (typeof INIT_SCROLL === 'number' && INIT_SCROLL >= 0) {
      window.scrollTo({ top: INIT_SCROLL, behavior: 'instant' });
    } else if (currentHash && currentHash.length > 1) {
      scrollToHash(currentHash);
    }
  };

  // Every formula that is wider than the text gets a bar under it
  const addBar = (formula) => {
    const bar = document.createElement('span'), thumb = document.createElement('span');
    bar.className = 'sm-wide-bar';
    bar.setAttribute('aria-hidden', 'true');
    bar.appendChild(thumb);
    formula.after(bar);
    const hidden = () => formula.scrollWidth - formula.clientWidth;
    const paint = () => {
      const free = bar.clientWidth - thumb.offsetWidth;
      thumb.style.transform = 'translateX(' + (hidden() > 0 ? free * formula.scrollLeft / hidden() : 0) + 'px)';
    };
    bar.semesteroFit = () => {
      thumb.style.width = Math.max(44, bar.clientWidth * formula.clientWidth / formula.scrollWidth) + 'px';
      paint();
    };
    formula.addEventListener('scroll', paint, { passive: true });
    let grip = null; // where on the thumb it is held
    const move = (e) => {
      formula.scrollLeft = (e.clientX - bar.getBoundingClientRect().left - grip) / (bar.clientWidth - thumb.offsetWidth) * hidden();
    };
    bar.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.stopPropagation(); // a pen moves the formula here, it does not write
      const box = thumb.getBoundingClientRect();
      grip = e.clientX >= box.left && e.clientX <= box.right ? e.clientX - box.left : box.width / 2;
      try { bar.setPointerCapture(e.pointerId); } catch (_) {}
      move(e);
    });
    bar.addEventListener('pointermove', (e) => { if (grip !== null) move(e); });
    for (const type of ['pointerup', 'pointercancel']) bar.addEventListener(type, () => { grip = null; });
  };
  const fitFormulas = () => {
    const room = new Map(); // the width of the text around a formula
    const roomOf = (el) => {
      let box = el.parentElement;
      while (box.parentElement && /^(inline|contents)/.test(getComputedStyle(box).display)) box = box.parentElement;
      if (!room.has(box)) {
        const style = getComputedStyle(box);
        room.set(box, box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
      }
      return room.get(box);
    };
    const changes = Array.from(document.querySelectorAll('article mjx-container')).map((el) => {
      const math = el.firstElementChild, wide = el.classList.contains('sm-wide');
      if (!math || !math.getBoundingClientRect().width) return null; // inside a folded part, or the reader is hidden
      return [el, wide, (wide ? el.scrollWidth : Math.max(math.getBoundingClientRect().width, math.scrollWidth)) > roomOf(el) + 1];
    }).filter(Boolean);
    changes.forEach(([el, was, wide]) => {
      if (was !== wide) el.classList.toggle('sm-wide', wide);
      if (wide && !(el.nextElementSibling && el.nextElementSibling.className === 'sm-wide-bar')) addBar(el);
    });
    document.querySelectorAll('.sm-wide-bar').forEach((bar) => {
      const el = bar.previousElementSibling;
      if (!el || !el.classList.contains('sm-wide')) bar.remove();
      else if (el.clientWidth) bar.semesteroFit();
    });
  };
  const watchFormulas = () => {
    const article = document.querySelector('article');
    if (!article) return;
    let waiting = 0;
    const soon = () => { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; fitFormulas(); }); };
    fitFormulas();
    new ResizeObserver(soon).observe(article); // another width, an opened part, formulas that are drawn late
    new MutationObserver((list) => {
      if (list.some((m) => Array.from(m.addedNodes).some((n) => n.nodeType === 1 && (n.matches('mjx-container') || n.querySelector('mjx-container'))))) soon();
    }).observe(article, { childList: true, subtree: true });
    if (document.fonts) document.fonts.ready.then(soon);
  };

  document.addEventListener('DOMContentLoaded', () => {
    try { document.documentElement.setAttribute('saved-theme', THEME); } catch (_) {}
    watchFormulas();
    restorePosition();
    postToParent({
      type: 'semestero-pangea-loaded',
      url: UPSTREAM_URL + (currentHash || ''),
      title: getPageTitle(),
      scrollY: getCurrentScrollY()
    });
  });

  window.addEventListener('load', () => {
    restorePosition();
    setTimeout(restorePosition, 200);
    if (!restoring) return;
    const heightWatcher = new ResizeObserver(restorePosition);
    heightWatcher.observe(document.body);
    setTimeout(() => { restoring = false; heightWatcher.disconnect(); }, 5000);
  });

  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (restoring && !userScrolled) return; // a page that is still loading would report a place that is too high
      postToParent({
        spot: getSpot(),
        type: 'semestero-pangea-scroll',
        url: UPSTREAM_URL + (currentHash || ''),
        scrollY: getCurrentScrollY()
      });
    }, 180);
  }, { passive: true });

  const handleInPageHash = (hash) => {
    const fromScrollY = getCurrentScrollY(), fromSpot = getSpot();
    const fromUrl = UPSTREAM_URL + (currentHash || '');
    currentHash = hash || '';
    postToParent({
      type: 'semestero-pangea-anchor',
      fromUrl,
      fromScrollY,
      spot: fromSpot,
      toUrl: UPSTREAM_URL + currentHash,
      title: getPageTitle()
    });
    scrollToHash(currentHash);
  };

  window.addEventListener('click', (e) => {
    // A pen line that was drawn over a link (pen_notes.js)
    if (Date.now() - (document.semesteroPenDrewAt || 0) < 60 && e.target.closest && e.target.closest('article')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target;
    const a = target && target.closest ? target.closest('a[href]') : null;
    if (!a) return;
    const rawHref = (a.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) return;

    if (rawHref.startsWith('#')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (rawHref.length > 1) handleInPageHash(rawHref);
      return;
    }

    let resolved;
    try {
      resolved = new URL(rawHref, UPSTREAM_URL);
    } catch (_) {
      return;
    }

    if (resolved.hostname === 'idofangbentov.uk') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const targetNoHash = resolved.origin + resolved.pathname + resolved.search;
      if (targetNoHash === UPSTREAM_URL && resolved.hash) {
        handleInPageHash(resolved.hash);
        return;
      }
      if (window.parent && window.parent !== window) {
        postToParent({
          type: 'semestero-pangea-navigate',
          fromUrl: UPSTREAM_URL + (currentHash || ''),
          fromScrollY: getCurrentScrollY(),
          spot: getSpot(),
          toUrl: resolved.href,
          linkTitle: (a.textContent || '').trim()
        });
      } else {
        window.location.assign(resolved.href);
      }
    } else if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      e.preventDefault();
      e.stopImmediatePropagation();
      window.open(resolved.href, '_blank', 'noopener,noreferrer');
    }
  }, true);
})();
${closeTag}`;
                if (/<\/body>/i.test(html)) {
                    html = html.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
                } else if (/<\/html>/i.test(html)) {
                    html = html.replace(/<\/html>/i, `${bridgeScript}\n</html>`);
                } else {
                    html += `\n${bridgeScript}`;
                }
                return html;
            };
            window.loadCleanPangeaIntoIframe = async (ifr, rawUrl, opts = {}) => {
                if (!ifr) return;
                const reqId = Number(ifr._v342ReqId || 0) + 1;
                ifr._v342ReqId = reqId;
                const cleanRaw = window.unwrapCleanPangeaUrl(rawUrl);
                ifr.dataset.pangeaUrl = cleanRaw;
                if (!/^https:\/\/idofangbentov\.uk\//i.test(cleanRaw)) {
                    try { ifr.removeAttribute('srcdoc'); } catch (_) {}
                    navigateIframeWithoutTopHistory(ifr, cleanRaw);
                    return;
                }
                const hashIdx = cleanRaw.indexOf('#');
                const baseNoHash = hashIdx >= 0 ? cleanRaw.slice(0, hashIdx) : cleanRaw;
                const hashPart = hashIdx >= 0 ? cleanRaw.slice(hashIdx) : '';
                const theme = (document.body && document.body.classList.contains('a11y-light-mode')) ? 'light' : 'dark';
                const initScroll = (typeof opts.scrollY === 'number' && Number.isFinite(opts.scrollY) && opts.scrollY >= 0)
                    ? Math.max(0, Math.round(opts.scrollY))
                    : null;
                if (!(window._v342PangeaHtmlCache instanceof Map)) {
                    window._v342PangeaHtmlCache = new Map();
                }
                const cache = window._v342PangeaHtmlCache;
                const cached = cache.get(baseNoHash);
                if (cached && (Date.now() - cached.ts) < 600000) {
                    if (ifr._v342ReqId !== reqId) return;
                    ifr.srcdoc = window.transformCleanPangeaHtml(cached.html, cached.canonicalUrl, { theme, scrollY: initScroll, hash: hashPart, spot: opts.spot, page: baseNoHash });
                    return;
                }
                let timeoutId = null;
                let controller = null;
                try {
                    if (typeof AbortController === 'function') {
                        controller = new AbortController();
                        timeoutId = setTimeout(() => { try { controller.abort(); } catch (_) {} }, 12000);
                    }
                    // encodeURI: the native Android HTTP layer does not accept raw Hebrew in an address
                    const resp = await fetch(encodeURI(baseNoHash), {
                        mode: 'cors',
                        credentials: 'omit',
                        ...(controller ? { signal: controller.signal } : {})
                    });
                    if (!resp || !resp.ok) throw new Error(`HTTP ${resp ? resp.status : 'err'}`);
                    const rawHtml = await resp.text();
                    let canonicalUrl = String(resp.url || baseNoHash).split('#')[0];
                    // The Android/iOS app routes fetch through its own proxy address and reports that address back
                    if (canonicalUrl.includes('/_capacitor_http')) canonicalUrl = encodeURI(baseNoHash);
                    const parsedCanon = new URL(canonicalUrl);
                    if (parsedCanon.protocol !== 'https:' || parsedCanon.hostname !== 'idofangbentov.uk') {
                        throw new Error('Blocked non-Pangea redirect');
                    }
                    if (cache.size >= 24) {
                        const oldestKey = cache.keys().next().value;
                        if (oldestKey !== undefined) cache.delete(oldestKey);
                    }
                    cache.set(baseNoHash, { html: rawHtml, canonicalUrl, ts: Date.now() });
                    if (ifr._v342ReqId !== reqId) return;
                    ifr.srcdoc = window.transformCleanPangeaHtml(rawHtml, canonicalUrl, { theme, scrollY: initScroll, hash: hashPart, spot: opts.spot, page: baseNoHash });
                } catch (_) {
                    if (ifr._v342ReqId !== reqId) return;
                    try { ifr.removeAttribute('srcdoc'); } catch (_) {}
                    const fallbackUrl = window.hasLocalPangeaCleanEndpoint()
                        ? window.buildCleanPangeaProxyUrl(cleanRaw, { scrollY: initScroll })
                        : cleanRaw;
                    navigateIframeWithoutTopHistory(ifr, fallbackUrl);
                } finally {
                    if (timeoutId) clearTimeout(timeoutId);
                }
            };
            const readSameOriginIframeScroll = (ifr) => {
                if (!ifr || !ifr.contentWindow) return null;
                try {
                    const doc = ifr.contentDocument || ifr.contentWindow.document;
                    const y = ifr.contentWindow.scrollY || (doc && doc.documentElement ? doc.documentElement.scrollTop : 0) || 0;
                    return Number.isFinite(y) ? Math.max(0, Math.round(y)) : null;
                } catch (_) {
                    return null;
                }
            };
            const navigateIframeWithoutTopHistory = (ifr, proxyUrl) => {
                if (!ifr) return;
                try {
                    if (ifr.contentWindow && ifr.contentWindow.location && typeof ifr.contentWindow.location.replace === 'function') {
                        ifr.contentWindow.location.replace(proxyUrl);
                        return;
                    }
                } catch (_) {}
                ifr.src = proxyUrl;
            };
            const syncStudyReaderToolbar = (st, curCourse, items, lp, baseUrl) => {
                const curHist = (st.history || [])[Math.max(0, Math.min(st.histIdx, (st.history || []).length - 1))] || { title: curCourse ? curCourse.name : '', url: baseUrl };
                const activeUrl = window.unwrapCleanPangeaUrl(curHist.url || baseUrl || 'https://idofangbentov.uk/');
                const matchedItem = findReaderItem(items, activeUrl);
                if (matchedItem) curHist.title = matchedItem.title;
                announceReaderPage(activeUrl, curHist.title, st.courseCode);
                const titleEl = document.getElementById('v3313-study-cur-title');
                if (titleEl) titleEl.textContent = curHist.title || activeUrl;
                const bmBtn = document.getElementById('v335-study-bookmark-btn');
                if (bmBtn) {
                    const isBm = (st.bookmarks || []).some(b => pangeaPageKey(b.url) === pangeaPageKey(activeUrl));
                    bmBtn.dataset.bmUrl = activeUrl;
                    bmBtn.dataset.bmTitle = curHist.title || activeUrl;
                    bmBtn.dataset.bmCode = st.courseCode || '';
                    bmBtn.title = isBm ? 'שמור בסימניות (לחץ להסרה)' : 'שמור לסימניות';
                    bmBtn.innerHTML = bookmarkIcon(isBm);
                    bmBtn.classList.toggle('btn-primary', isBm);
                    bmBtn.classList.toggle('btn-outline', !isBm);
                    bmBtn.style.background = isBm ? '#f59e0b' : '';
                    bmBtn.style.borderColor = isBm ? '#f59e0b' : '';
                    bmBtn.style.color = isBm ? '#07080d' : '';
                }
                const popBtn = document.getElementById('v338-study-popout-btn');
                if (popBtn) popBtn.dataset.popoutUrl = activeUrl;
                const extA = document.getElementById('v3313-study-ext-link');
                if (extA) extA.href = activeUrl;
                const doneBtn = document.getElementById('v338-study-mark-done-btn');
                if (doneBtn && Array.isArray(items) && lp) {
                    const curNum = matchedItem && matchedItem.isLecture ? matchedItem.num : null; // only a lecture can be marked
                    const isCurDone = curNum !== null && (lp.done || []).includes(curNum);
                    doneBtn.hidden = curNum === null;
                    doneBtn.style.display = curNum === null ? 'none' : '';
                    doneBtn.dataset.doneNum = curNum === null ? '' : String(curNum);
                    paintDoneButton(doneBtn, isCurDone);
                }
            };
            const syncModalReaderTitle = (title, url) => {
                const titleEl = document.getElementById('pangea-reader-title');
                if (titleEl && title) titleEl.innerText = title;
                const extBtn = document.getElementById('pangea-reader-ext-btn');
                if (extBtn && url) {
                    extBtn.onclick = () => {
                        const clean = window.unwrapCleanPangeaUrl(url);
                        if (typeof window.openExternalUrlOrBrowser === 'function') window.openExternalUrlOrBrowser(clean);
                        else window.open(clean, '_blank', 'noopener,noreferrer');
                    };
                }
            };
            if (!window._v3313PangeaBridgeListening) {
                window._v3313PangeaBridgeListening = true;
                window.addEventListener('message', (ev) => {
                    if (!ev.data || typeof ev.data.type !== 'string') return;
                    const msgType = ev.data.type;
                    if (!msgType.startsWith('semestero-pangea-')) return;

                    const studyIfr = document.getElementById('v331-study-iframe');
                    const modalIfr = document.getElementById('pangea-reader-iframe');
                    const isStudy = Boolean(studyIfr && ev.source === studyIfr.contentWindow);
                    const isModal = Boolean(modalIfr && ev.source === modalIfr.contentWindow);
                    if (!isStudy && !isModal) return;

                    if (isStudy) {
                        const st = loadStudyState();
                        st.history = Array.isArray(st.history) ? st.history : [];
                        if (st.histIdx < 0 || st.histIdx >= st.history.length) return;
                        const cur = st.history[st.histIdx];
                        const courses = getStudyCourses();
                        const curCourse = courses.find(c => c.code === st.courseCode) || courses[0];
                        const { baseUrl, items } = getChaptersForCourse(curCourse.code);
                        const lp = st.progress[curCourse.code] || { resume: items[0]?.num ?? 1, done: [], pangea: [], review: [] };

                        if (msgType === 'semestero-pangea-navigate') {
                            if (typeof ev.data.fromScrollY === 'number' && Number.isFinite(ev.data.fromScrollY)) {
                                cur.scrollY = Math.max(0, Math.round(ev.data.fromScrollY));
                                keepSpot(st, ev.data.spot);
                            }
                            st.history = st.history.slice(0, st.histIdx + 1);
                            const toUrl = window.unwrapCleanPangeaUrl(ev.data.toUrl);
                            const targetCode = findCourseCodeForPage(toUrl, st.courseCode) || st.courseCode;
                            st.history.push({ url: toUrl, title: ev.data.linkTitle || toUrl, code: targetCode, scrollY: null });
                            st.histIdx = st.history.length - 1;
                            if (targetCode !== st.courseCode) {
                                // The link leads to another course: rebuild the reader so notes, list and progress follow it
                                st.courseCode = targetCode;
                                saveStudyState(st);
                                window.renderV331StudyWorkspace();
                                return;
                            }
                            saveStudyState(st);
                            syncStudyReaderToolbar(st, curCourse, items, lp, baseUrl);
                            syncSideChecklistActiveRow(toUrl);
                            window.loadCleanPangeaIntoIframe(studyIfr, toUrl, startOf(st.history[st.histIdx]));
                        } else if (msgType === 'semestero-pangea-anchor') {
                            if (typeof ev.data.fromScrollY === 'number' && Number.isFinite(ev.data.fromScrollY)) {
                                cur.scrollY = Math.max(0, Math.round(ev.data.fromScrollY));
                                keepSpot(st, ev.data.spot);
                            }
                            st.history = st.history.slice(0, st.histIdx + 1);
                            const toUrl = window.unwrapCleanPangeaUrl(ev.data.toUrl);
                            st.history.push({ url: toUrl, title: ev.data.title || cur.title, code: st.courseCode, scrollY: null });
                            st.histIdx = st.history.length - 1;
                            saveStudyState(st);
                            syncStudyReaderToolbar(st, curCourse, items, lp, baseUrl);
                        } else if (msgType === 'semestero-pangea-loaded') {
                            if (ev.data.title && !findReaderItem(items, cur.url)) cur.title = ev.data.title;
                            syncStudyReaderToolbar(st, curCourse, items, lp, baseUrl);
                            saveStudyState(st);
                            syncSideChecklistActiveRow(cur.url);
                        } else if (msgType === 'semestero-pangea-scroll') {
                            if (typeof ev.data.scrollY === 'number' && Number.isFinite(ev.data.scrollY) && isReaderShown(studyIfr)) {
                                keepSpot(st, ev.data.spot || { page: ev.data.url, y: Math.max(0, Math.round(ev.data.scrollY)) });
                            }
                        }
                        return;
                    }

                    if (isModal) {
                        window._v3313ModalHist = Array.isArray(window._v3313ModalHist) ? window._v3313ModalHist : [];
                        if (typeof window._v3313ModalIdx !== 'number' || window._v3313ModalIdx < 0 || window._v3313ModalIdx >= window._v3313ModalHist.length) return;
                        const cur = window._v3313ModalHist[window._v3313ModalIdx];
                        if (msgType === 'semestero-pangea-navigate') {
                            if (typeof ev.data.fromScrollY === 'number' && Number.isFinite(ev.data.fromScrollY)) {
                                cur.scrollY = Math.max(0, Math.round(ev.data.fromScrollY));
                            }
                            const toUrl = window.unwrapCleanPangeaUrl(ev.data.toUrl);
                            window._v3313ModalHist = window._v3313ModalHist.slice(0, window._v3313ModalIdx + 1);
                            window._v3313ModalHist.push({ url: toUrl, title: ev.data.linkTitle || toUrl, scrollY: null });
                            window._v3313ModalIdx = window._v3313ModalHist.length - 1;
                            syncModalReaderTitle(ev.data.linkTitle || toUrl, toUrl);
                            window.loadCleanPangeaIntoIframe(modalIfr, toUrl, { scrollY: null });
                        } else if (msgType === 'semestero-pangea-anchor') {
                            if (typeof ev.data.fromScrollY === 'number' && Number.isFinite(ev.data.fromScrollY)) {
                                cur.scrollY = Math.max(0, Math.round(ev.data.fromScrollY));
                            }
                            const toUrl = window.unwrapCleanPangeaUrl(ev.data.toUrl);
                            window._v3313ModalHist = window._v3313ModalHist.slice(0, window._v3313ModalIdx + 1);
                            window._v3313ModalHist.push({ url: toUrl, title: ev.data.title || cur.title, scrollY: null });
                            window._v3313ModalIdx = window._v3313ModalHist.length - 1;
                        } else if (msgType === 'semestero-pangea-loaded') {
                            if (ev.data.title) cur.title = ev.data.title;
                            syncModalReaderTitle(cur.title, cur.url);
                        } else if (msgType === 'semestero-pangea-scroll') {
                            if (typeof ev.data.scrollY === 'number' && Number.isFinite(ev.data.scrollY)) {
                                cur.scrollY = Math.max(0, Math.round(ev.data.scrollY));
                            }
                        }
                    }
                });
            }

            const drawStudyWorkspace = (opts = {}) => {
                const host = document.getElementById('v331-study-container');
                if (!host) return;
                const studyWs = document.getElementById('study-workspace');
                const st = loadStudyState();
                const canResume = Boolean(opts && opts.resume) && st.subTab === 'tracker' && st.viewMode === 'reader' && getStudyCourses().some(c => c.code === st.courseCode);
                if (opts && (opts.resetToCourses || (opts.resume && !canResume))) {
                    st.subTab = 'tracker';
                    st.viewMode = 'courses';
                    saveStudyState(st);
                }
                const isFs = Boolean(st.subTab === 'tracker' && st.viewMode === 'reader');
                if (studyWs) {
                    studyWs.classList.toggle('v337-fs-mode', isFs);
                    studyWs.classList.toggle('v343-kmap-mode', st.subTab === 'knowledge');
                    document.body.classList.toggle('is-large-reader', isFs); // hides the bottom line, see styles.css
                    if (isFs) {
                        requestAnimationFrame(syncStudyFsTopOffset);
                        setTimeout(syncStudyFsTopOffset, 40);
                    }
                }
                const courses = getStudyCourses();
                if (!courses.some(c => c.code === st.courseCode)) st.courseCode = courses[0].code;
                const curCourse = courses.find(c => c.code === st.courseCode) || courses[0];
                const { baseUrl, items, groups } = getChaptersForCourse(curCourse.code);

                st.progress[curCourse.code] = st.progress[curCourse.code] || { resume: items[0]?.num ?? 1, done: [], pangea: [], review: [] };
                const lp = st.progress[curCourse.code];
                const { done: doneCount, total, pct, resume: resumeNum } = getLectureProgress(curCourse.code, lp);

                if (!Array.isArray(st.history) || st.history.length === 0) {
                    const seedItem = items.find(x => x.isLecture && x.num === resumeNum) || items[0] || { title: curCourse.name, url: baseUrl };
                    st.history = [{ title: seedItem.title, url: seedItem.url || baseUrl, code: curCourse.code }];
                    st.histIdx = 0;
                }
                const curHist = st.history[Math.max(0, Math.min(st.histIdx, st.history.length - 1))] || { title: curCourse.name, url: baseUrl };

                // The summaries are not ours: their writer is named wherever the list of courses or chapters is shown
                const pangeaCreditHtml = `<div class="pangea-credit">הסיכומים מתוך <a class="pangea-credit-link" href="https://idofangbentov.uk/" target="_blank" rel="noopener noreferrer">פנגייה</a>, מאת עידו פנג בנטוב</div>`;
                const navBarHtml = `
                    <div class="v331-subtabs-bar" role="tablist" aria-label="סיכומים">
                        <button type="button" class="v331-subtab ${st.subTab === 'tracker' ? 'active' : ''}" data-v331-study-sub="tracker">📖 מעקב הרצאות ופנגייה</button>
                        <button type="button" class="v331-subtab ${st.subTab === 'knowledge' ? 'active' : ''}" data-v331-study-sub="knowledge">🕸️ מפת ידע (קישורי פנגייה)</button>
                    </div>
                `;

                if (st.subTab === 'knowledge') {
                    // v3.4.3 (#1, #2, #3) Snapshot scroll before re-render so course clicks never jump viewport
                    const prevKmapCanvas = host.querySelector('.v340-kmap-canvas');
                    if (prevKmapCanvas) {
                        window._v343KmapScroll = { left: prevKmapCanvas.scrollLeft, top: prevKmapCanvas.scrollTop };
                    }

                    // v3.4.0 / v3.4.3 Real Dynamic Pangea & Curriculum Knowledge Map (#9)
                    const gs = window.gameState || {};
                    const allCoursesMap = gs.courses || {};
                    const curSem = Number(gs.currentActiveSemester || 3);
                    const kScope = st.kScope || 'focus';
                    const kZoom = Math.max(0.55, Math.min(1.8, Number(st.kZoom || 1)));
                    const kSearch = String(st.kSearch || '').trim().toLowerCase();
                    const isSport = (c) => {
                        const code = String(c.code || '').trim();
                        const nm = String(c.name || '').toLowerCase();
                        return c.type === 'sports' || c.list === 'SPORTS' || code.startsWith('0394') || code.startsWith('394') || nm.includes('יוגה') || nm.includes('ספורט') || nm.includes('חינוך גופני');
                    };
                    const normalizeCode = (raw) => {
                        const s = String(raw || '').replace(/[^0-9]/g, '');
                        if (!s) return '';
                        if (allCoursesMap[s]) return s;
                        if (s.length === 8 && s.startsWith('00') && allCoursesMap[s.slice(2)]) return s.slice(2);
                        if (s.length === 6 && allCoursesMap['00' + s]) return '00' + s;
                        const found = Object.keys(allCoursesMap).find(k => k.replace(/^0+/, '') === s.replace(/^0+/, ''));
                        return found || s;
                    };
                    const getPangeaSafe = (code) => (window.PangeaHub && typeof window.PangeaHub.getCourseData === 'function') ? window.PangeaHub.getCourseData(code) : null;

                    const conceptBridges = [
                        { from: '104065', to: '034053', concept: 'ערכים עצמיים ולכסון ← טנזור המאמץ ומישורים ראשיים' },
                        { from: '104166', to: '034053', concept: 'ערכים עצמיים ולכסון ← טנזור המאמץ ומישורים ראשיים' },
                        { from: '104065', to: '034056', concept: 'פירוק LU / QR ← אלגברה לינארית נומרית' },
                        { from: '104166', to: '034056', concept: 'פירוק LU / QR ← אלגברה לינארית נומרית' },
                        { from: '034056', to: '034053', concept: 'שיטות נומריות ומטריצות ← פתרון בעיות אלסטיות' },
                        { from: '104043', to: '034053', concept: 'גרדיאנט ונגזרות חלקיות ← שדה מעוותים' },
                        { from: '104043', to: '114052', concept: 'משפטי גאוס וסטוקס ← שטף חשמלי ומגנטי' },
                        { from: '104043', to: '034035', concept: 'דיפרנציאל שלם ← פונקציות מצב בתרמודינמיקה' },
                        { from: '034028', to: '034053', concept: 'כפיפה ופיתול ← מאמצים משולבים ומעגלי מור' },
                        { from: '104131', to: '104228', concept: 'מד״ר לינאריות ← הפרדת משתנים במד״ח' },
                        { from: '104228', to: '034035', concept: 'משוואת החום ודיפוזיה ← מעבר חום ואנטרופיה' },
                        { from: '114052', to: '104228', concept: 'משוואת לפלס ופוטנציאל ← תנאי שפה במד״ח' },
                        { from: '034035', to: '034055', concept: 'חוקי תרמודינמיקה ← זרימה ומעבר אנרגיה' },
                        { from: '104228', to: '034055', concept: 'מד״ח ונבייר-סטוקס ← מכניקת זורמים' },
                        { from: '034035', to: '034031', concept: 'מחזורים תרמודינמיים ← מעבר חום ומנועים' },
                        { from: '114051', to: '034028', concept: 'מכניקה ניוטונית ← שיווי משקל סטטי' }
                    ];

                    const allEligible = Object.values(allCoursesMap).filter(c => {
                        if (!c || !c.code || isSport(c)) return false;
                        return Boolean(getPangeaSafe(c.code)) || c.status === 'active' || c.status === 'mastered';
                    });
                    const nodeSet = new Set();
                    const activeCodes = allEligible.filter(c => c.status === 'active' || Number(c.semester) === curSem).map(c => c.code);
                    if (kScope === 'focus') {
                        activeCodes.forEach(code => nodeSet.add(code));
                        allEligible.forEach(c => {
                            if (activeCodes.includes(c.code)) {
                                const prereqs = Array.isArray(c.prerequisites) ? c.prerequisites.flat(3) : [];
                                prereqs.forEach(p => {
                                    const nc = normalizeCode(p);
                                    if (allCoursesMap[nc] && !isSport(allCoursesMap[nc])) nodeSet.add(nc);
                                });
                            }
                        });
                        conceptBridges.forEach(b => {
                            const f = normalizeCode(b.from), t = normalizeCode(b.to);
                            if (nodeSet.has(f) && allCoursesMap[t]) nodeSet.add(t);
                            if (nodeSet.has(t) && allCoursesMap[f]) nodeSet.add(f);
                        });
                        // Limit focus view to nearby semesters unless user toggles "all"
                        allEligible.forEach(c => {
                            const prereqs = Array.isArray(c.prerequisites) ? c.prerequisites.flat(3).map(normalizeCode) : [];
                            if (prereqs.some(p => activeCodes.includes(p)) && getPangeaSafe(c.code) && Number(c.semester) <= curSem + 2) {
                                nodeSet.add(c.code);
                            }
                        });
                    } else {
                        allEligible.filter(c => Boolean(getPangeaSafe(c.code))).forEach(c => nodeSet.add(c.code));
                    }

                    let rawNodes = [...nodeSet].map(code => {
                        const c = allCoursesMap[code] || { code, name: code, semester: curSem, status: 'planned' };
                        const lectures = getLectureProgress(code, st.progress[code]);
                        const hasPangea = Boolean(getPangeaSafe(code));
                        return {
                            id: code,
                            label: c.name || code,
                            shortLabel: String(c.name || code).length > 18 ? String(c.name || code).slice(0, 17) + '…' : String(c.name || code),
                            sem: Number(c.semester) >= 1 && Number(c.semester) <= 10 ? Number(c.semester) : curSem,
                            st: c.status || 'planned',
                            hasPangea,
                            doneCount: lectures.done,
                            totalCount: lectures.total
                        };
                    });
                    if (kSearch) {
                        rawNodes = rawNodes.filter(n => n.label.toLowerCase().includes(kSearch) || n.id.toLowerCase().includes(kSearch));
                    }
                    const visibleIds = new Set(rawNodes.map(n => n.id));

                    // Build official prerequisite edges + curated Pangea concept bridges
                    const edgeKeySet = new Set();
                    const allEdges = [];
                    rawNodes.forEach(n => {
                        const c = allCoursesMap[n.id];
                        const prereqs = c && Array.isArray(c.prerequisites) ? c.prerequisites.flat(3) : [];
                        prereqs.forEach(p => {
                            const nc = normalizeCode(p);
                            if (nc && nc !== n.id && visibleIds.has(nc)) {
                                const k = `off:${nc}->${n.id}`;
                                if (!edgeKeySet.has(k)) {
                                    edgeKeySet.add(k);
                                    allEdges.push({ from: nc, to: n.id, kind: 'official', concept: 'דרישת קדם רשמית' });
                                }
                            }
                        });
                    });
                    conceptBridges.forEach(b => {
                        const f = normalizeCode(b.from), t = normalizeCode(b.to);
                        if (f !== t && visibleIds.has(f) && visibleIds.has(t)) {
                            const k = `wiki:${f}->${t}`;
                            if (!edgeKeySet.has(k)) {
                                edgeKeySet.add(k);
                                allEdges.push({ from: f, to: t, kind: 'wiki', concept: b.concept });
                            }
                        }
                    });
                    const kEdges = allEdges.filter(e => st.kFilter === 'all' || e.kind === st.kFilter);

                    // Topological semester-column layout (zero overlap)
                    const bySem = new Map();
                    rawNodes.forEach(n => {
                        if (!bySem.has(n.sem)) bySem.set(n.sem, []);
                        bySem.get(n.sem).push(n);
                    });
                    const semKeys = [...bySem.keys()].sort((a, b) => a - b);
                    const colW = 216, rowH = 86, nodeW = 172, nodeH = 62, padX = 44, topHeader = 58;
                    let maxRows = 1;
                    semKeys.forEach((sk, colIdx) => {
                        const list = bySem.get(sk).sort((a, b) => (a.st === 'active' ? -1 : 1) - (b.st === 'active' ? -1 : 1) || a.id.localeCompare(b.id));
                        if (list.length > maxRows) maxRows = list.length;
                        list.forEach((n, rowIdx) => {
                            n.x = padX + colIdx * colW + nodeW / 2;
                            n.y = topHeader + rowIdx * rowH + nodeH / 2 + 12;
                        });
                    });
                    const svgW = Math.max(320, padX * 2 + Math.max(1, semKeys.length) * colW - (colW - nodeW));
                    const svgH = Math.max(280, topHeader + maxRows * rowH + 42);
                    const scaledW = Math.round(svgW * kZoom);
                    const scaledH = Math.round(svgH * kZoom);
                    const kNodes = rawNodes;
                    const selNode = st.kSelected ? (kNodes.find(n => n.id === st.kSelected) || null) : null;
                    const upstream = selNode ? kEdges.filter(e => e.to === selNode.id) : [];
                    const downstream = selNode ? kEdges.filter(e => e.from === selNode.id) : [];
                    const relatedIds = new Set(selNode ? [selNode.id, ...upstream.map(e => e.from), ...downstream.map(e => e.to)] : []);
                    const selChapters = selNode && selNode.hasPangea ? getChaptersForCourse(selNode.id).items : [];
                    const selProg = selNode ? (st.progress[selNode.id] || { done: [] }) : { done: [] };

                    host.innerHTML = `
                        ${navBarHtml}
                        <div class="v331-study-header-card v340-kmap-toolbar">
                            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                                <button type="button" class="btn btn-sm ${kScope === 'focus' ? 'btn-primary' : 'btn-outline'}" data-v340-kscope="focus">🎯 הסמסטר שלי וקדמיו</button>
                                <button type="button" class="btn btn-sm ${kScope === 'all' ? 'btn-primary' : 'btn-outline'}" data-v340-kscope="all">🌐 כל קורסי פנגייה</button>
                                <span style="width:1px; height:20px; background:rgba(238,240,245,0.14); margin:0 2px;"></span>
                                <button type="button" class="btn btn-sm ${st.kFilter === 'all' ? 'btn-primary' : 'btn-outline'}" data-v331-kfilter="all">הכל (${allEdges.length})</button>
                                <button type="button" class="btn btn-sm ${st.kFilter === 'official' ? 'btn-primary' : 'btn-outline'}" data-v331-kfilter="official">קדמים (רציף)</button>
                                <button type="button" class="btn btn-sm ${st.kFilter === 'wiki' ? 'btn-primary' : 'btn-outline'}" data-v331-kfilter="wiki">נושאי פנגייה (מקווקו)</button>
                                ${selNode ? `<button type="button" class="btn btn-sm btn-outline v343-kmap-clear-btn" data-v343-kclear="1">✕ שחרר תפיסה</button>` : ''}
                            </div>
                            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                                <input type="search" id="v340-kmap-search" class="notion-filter-btn" value="${studyEsc(st.kSearch || '')}" placeholder="חפש קורס במפה..." style="padding:5px 10px; min-width:160px; font-size:0.8rem;">
                                <button type="button" class="btn btn-sm btn-outline v339-icon-btn" data-v340-kzoom="out" title="הקטן">−</button>
                                <span style="font-size:0.74rem; color:#a3a9b8; min-width:38px; text-align:center;">${Math.round(kZoom * 100)}%</span>
                                <button type="button" class="btn btn-sm btn-outline v339-icon-btn" data-v340-kzoom="in" title="הגדל">+</button>
                                <button type="button" class="btn btn-sm btn-outline" data-v340-kzoom="reset">איפוס</button>
                                <button type="button" class="btn btn-sm btn-outline" onclick="if(window.PangeaHub) window.PangeaHub.openGlobalSearch();">🔍 מושגים</button>
                            </div>
                        </div>
                        <div class="v331-kmap-layout v340-kmap-layout">
                            <div class="v331-study-panel v340-kmap-canvas" dir="ltr">
                                ${kNodes.length === 0 ? `<div style="padding:40px; text-align:center; color:#8b93a8;" dir="rtl">לא נמצאו קורסים התואמים לחיפוש.</div>` : `
                                <svg viewBox="0 0 ${svgW} ${svgH}" width="${scaledW}" height="${scaledH}" class="v343-kmap-svg" style="width:${scaledW}px; height:${scaledH}px; flex:0 0 auto; max-width:none; display:block; margin:0 auto;" role="img" aria-label="מפת ידע וקישורי פנגייה">
                                    ${semKeys.map((sk, colIdx) => {
                                        const cx = padX + colIdx * colW + nodeW / 2;
                                        return `<g>
                                            <rect x="${cx - nodeW / 2}" y="12" width="${nodeW}" height="30" rx="8" fill="rgba(56,189,248,0.1)" stroke="rgba(56,189,248,0.28)" />
                                            <text x="${cx}" y="31" text-anchor="middle" direction="rtl" fill="#38bdf8" font-size="12" font-weight="700">${window.semesterName(sk)}</text>
                                        </g>`;
                                    }).join('')}
                                    ${kEdges.map(e => {
                                        const a = kNodes.find(n => n.id === e.from);
                                        const b = kNodes.find(n => n.id === e.to);
                                        if (!a || !b) return '';
                                        const sameCol = Math.abs(a.x - b.x) < 10;
                                        const d = sameCol
                                            ? `M ${a.x + nodeW / 2} ${a.y} C ${a.x + nodeW / 2 + 42} ${a.y}, ${b.x + nodeW / 2 + 42} ${b.y}, ${b.x + nodeW / 2} ${b.y}`
                                            : `M ${a.x + (a.x < b.x ? nodeW / 2 : -nodeW / 2)} ${a.y} C ${(a.x + b.x) / 2} ${a.y}, ${(a.x + b.x) / 2} ${b.y}, ${b.x + (a.x < b.x ? -nodeW / 2 : nodeW / 2)} ${b.y}`;
                                        const hi = selNode && (e.from === selNode.id || e.to === selNode.id);
                                        const dim = selNode && !hi;
                                        const stroke = e.kind === 'wiki' ? (hi ? '#c4b5fd' : '#a78bfa') : (hi ? '#34d399' : '#64748b');
                                        return `<path d="${d}" fill="none" stroke="${stroke}" stroke-opacity="${hi ? 0.95 : (dim ? 0.14 : 0.52)}" stroke-width="${hi ? 2.6 : 1.5}" ${e.kind === 'wiki' ? 'stroke-dasharray="6 4"' : ''}><title>${studyEsc(e.concept)}</title></path>`;
                                    }).join('')}
                                    ${kNodes.map(n => {
                                        const isSel = selNode && n.id === selNode.id;
                                        const isRel = !selNode || relatedIds.has(n.id);
                                        const statusColor = n.st === 'mastered' ? '#10b981' : (n.st === 'active' ? '#38bdf8' : '#64748b');
                                        const stroke = isSel ? '#38bdf8' : (n.hasPangea ? statusColor : 'rgba(148,163,184,0.35)');
                                        const pBadge = n.hasPangea ? `${n.doneCount}/${n.totalCount} פרקים` : 'ללא פנגייה';
                                        return `<g data-v331-knode="${studyEsc(n.id)}" style="cursor:pointer; opacity:${isRel ? 1 : 0.34};" transform="translate(${n.x - nodeW / 2},${n.y - nodeH / 2})">
                                            <rect width="${nodeW}" height="${nodeH}" rx="10" fill="${isSel ? '#162436' : '#141923'}" stroke="${stroke}" stroke-width="${isSel ? 2.6 : 1.4}" />
                                            <circle cx="${nodeW - 14}" cy="16" r="4.5" fill="${statusColor}" />
                                            <text x="${nodeW / 2 - 4}" y="22" text-anchor="middle" direction="rtl" fill="#eef0f5" font-size="11.5" font-weight="700">${studyEsc(n.shortLabel)}</text>
                                            <text x="12" y="47" direction="ltr" text-anchor="start" fill="#8b93a8" font-size="10">${studyEsc(n.id)}</text>
                                            <text x="${nodeW - 12}" y="47" direction="rtl" text-anchor="start" fill="${n.hasPangea ? '#a78bfa' : '#64748b'}" font-size="10" font-weight="600">${studyEsc(pBadge)}</text>
                                        </g>`;
                                    }).join('')}
                                </svg>`}
                            </div>
                            <div class="v331-study-panel v340-kmap-inspector" dir="rtl">
                                ${!selNode ? `
                                <div class="v343-kmap-overview-box">
                                    <div style="font-size:0.94rem; font-weight:800; color:#38bdf8;">🌐 תצוגת מפה מלאה</div>
                                    <div style="font-size:0.8rem; color:#cbd5e1; line-height:1.5;">
                                        מוצגים <strong>${kNodes.length}</strong> קורסים ו-<strong>${kEdges.length}</strong> קשרים על פני ${semKeys.length} סמסטרים.
                                    </div>
                                    <div style="font-size:0.76rem; color:#94a3b8; line-height:1.45;">
                                        לחץ על קורס במפה להדגשת שרשרת הקדמים, ההמשכים ופרקי פנגייה שלו. לחיצה על הרקע מחוץ לקורס משחררת את התפיסה ומחזירה למפה המלאה.
                                    </div>
                                </div>` : `
                                <button type="button" class="btn btn-sm btn-outline v343-kmap-clear-btn" data-v343-kclear="1" style="width:100%;">✕ שחרר תפיסה (מפה מלאה)</button>
                                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                                    <span style="font-size:0.74rem; color:#8b93a8;" dir="ltr">${studyEsc(selNode.id)} • סמסטר ${selNode.sem}</span>
                                    <span style="font-size:0.72rem; font-weight:700; color:${selNode.st === 'mastered' ? '#10b981' : (selNode.st === 'active' ? '#38bdf8' : '#94a3b8')};">${selNode.st === 'mastered' ? 'הושלם ✓' : (selNode.st === 'active' ? 'פעיל' : 'מתוכנן')}</span>
                                </div>
                                <div style="font-size:1rem; font-weight:800;">${studyEsc(selNode.label)}</div>
                                ${selNode.hasPangea ? `
                                    <div style="font-size:0.76rem; color:#a78bfa;">התקדמות בפנגייה: ${selNode.doneCount}/${selNode.totalCount}</div>
                                    <div class="v331-study-progress-track"><div class="v331-study-progress-fill" style="width:${Math.round((selNode.doneCount / Math.max(1, selNode.totalCount)) * 100)}%;"></div></div>
                                ` : ''}
                                <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
                                    ${selNode.hasPangea ? `<button type="button" class="btn btn-sm btn-primary" style="flex:1;" data-v331-kopen="${studyEsc(selNode.id)}">📖 פתח במעקב</button>` : ''}
                                    <button type="button" class="btn btn-sm btn-outline" style="flex:1;" onclick="if(window.openCourseDetails) window.openCourseDetails('${studyEsc(selNode.id)}');">פרטי קורס</button>
                                </div>
                                ${upstream.length ? `
                                    <div style="border-top:1px solid rgba(238,240,245,0.08); padding-top:8px; display:flex; flex-direction:column; gap:5px;">
                                        <div style="font-size:0.75rem; color:#a3a9b8; font-weight:700;">נשען על (${upstream.length}):</div>
                                        ${upstream.map(e => {
                                            const o = kNodes.find(x => x.id === e.from);
                                            return `<button type="button" class="v340-kmap-rel-btn" data-v331-knode="${studyEsc(e.from)}"><div style="display:flex; justify-content:space-between; width:100%;"><strong>${studyEsc(o ? o.label : e.from)}</strong><span style="color:${e.kind === 'wiki' ? '#c4b5fd' : '#34d399'}; font-size:0.7rem;">${e.kind === 'wiki' ? 'פנגייה' : 'קדם'}</span></div>${e.kind === 'wiki' ? `<div style="font-size:0.7rem; color:#94a3b8; text-align:right;">${studyEsc(e.concept)}</div>` : ''}</button>`;
                                        }).join('')}
                                    </div>
                                ` : ''}
                                ${downstream.length ? `
                                    <div style="border-top:1px solid rgba(238,240,245,0.08); padding-top:8px; display:flex; flex-direction:column; gap:5px;">
                                        <div style="font-size:0.75rem; color:#a3a9b8; font-weight:700;">פותח / משמש ב- (${downstream.length}):</div>
                                        ${downstream.map(e => {
                                            const o = kNodes.find(x => x.id === e.to);
                                            return `<button type="button" class="v340-kmap-rel-btn" data-v331-knode="${studyEsc(e.to)}"><div style="display:flex; justify-content:space-between; width:100%;"><strong>${studyEsc(o ? o.label : e.to)}</strong><span style="color:${e.kind === 'wiki' ? '#c4b5fd' : '#34d399'}; font-size:0.7rem;">${e.kind === 'wiki' ? 'פנגייה' : 'המשך'}</span></div>${e.kind === 'wiki' ? `<div style="font-size:0.7rem; color:#94a3b8; text-align:right;">${studyEsc(e.concept)}</div>` : ''}</button>`;
                                        }).join('')}
                                    </div>
                                ` : ''}
                                ${selChapters.length ? `
                                    <div style="border-top:1px solid rgba(238,240,245,0.08); padding-top:8px; display:flex; flex-direction:column; gap:4px; max-height:210px; overflow-y:auto;">
                                        <div style="font-size:0.75rem; color:#a3a9b8; font-weight:700;">פרקים בפנגייה (${selChapters.length}):</div>
                                        ${selChapters.slice(0, 20).map(ch => `
                                            <button type="button" class="v340-kmap-ch-btn" data-v340-kopen-ch-course="${studyEsc(selNode.id)}" data-v340-kopen-ch-url="${studyEsc(ch.url)}" data-v340-kopen-ch-title="${studyEsc(ch.title)}">
                                                <span>${!ch.isLecture ? '•' : (selProg.done || []).includes(ch.num) ? '✓' : '○'}</span>
                                                <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${studyEsc(ch.title)}</span>
                                            </button>
                                        `).join('')}
                                    </div>
                                ` : ''}
                                `}
                            </div>
                        </div>
                    `;
                    saveStudyState(st);
                    // v3.4.3 (#1, #3) Restore clamped scroll position synchronously & after paint so viewport NEVER jumps
                    const nextKmapCanvas = host.querySelector('.v340-kmap-canvas');
                    const applyClampedScroll = () => {
                        if (!nextKmapCanvas || !window._v343KmapScroll) return;
                        const maxL = Math.max(0, nextKmapCanvas.scrollWidth - nextKmapCanvas.clientWidth);
                        const maxT = Math.max(0, nextKmapCanvas.scrollHeight - nextKmapCanvas.clientHeight);
                        nextKmapCanvas.scrollLeft = Math.max(0, Math.min(maxL, Number(window._v343KmapScroll.left) || 0));
                        nextKmapCanvas.scrollTop = Math.max(0, Math.min(maxT, Number(window._v343KmapScroll.top) || 0));
                    };
                    applyClampedScroll();
                    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(applyClampedScroll);
                    // A plain mouse wheel moves the map sideways, but only when neither the map nor the page can move up or down.
                    // Listens on the map itself: on the whole document it would slow down scrolling on every screen.
                    if (nextKmapCanvas) nextKmapCanvas.addEventListener('wheel', (e) => {
                        if (e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
                        const movesUpDown = el => Boolean(el) && el.scrollHeight > el.clientHeight + 1;
                        if (movesUpDown(nextKmapCanvas) || movesUpDown(studyWs)) return;
                        const before = nextKmapCanvas.scrollLeft;
                        nextKmapCanvas.scrollLeft += e.deltaY;
                        if (nextKmapCanvas.scrollLeft !== before) e.preventDefault();
                    }, { passive: false });
                    return;
                }

                if (st.subTab === 'tracker' && st.viewMode !== 'reader' && st.viewMode !== 'chapters') {
                    const bms = Array.isArray(st.bookmarks) ? st.bookmarks : [];
                    const bookmarksHtml = bms.length > 0 ? `
                        <div class="v331-study-panel" style="border-color: rgba(245, 158, 11, 0.36);">
                            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                                <span style="font-size:0.86rem; font-weight:800; color:#f59e0b;">⭐ הסימניות שלי (${bms.length})</span>
                                <span style="font-size:0.74rem; color:#8b93a8;">קפיצה ישירה לחלון קריאה מלא</span>
                            </div>
                            <div class="v335-bookmarks-strip">
                                ${bms.map((b, bi) => `
                                    <div class="v335-bookmark-chip">
                                        <button type="button" class="v335-bookmark-open" data-v335-bm-open="${bi}">
                                            <span>⭐ ${studyEsc(b.title)}</span>
                                            <span style="font-size:0.7rem; color:#8b93a8;" dir="ltr">${studyEsc(b.code)}</span>
                                        </button>
                                        <button type="button" class="v335-bookmark-del" data-v335-bm-del="${bi}" title="הסר סימנייה" aria-label="הסר סימנייה">✕</button>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    ` : '';
                host.innerHTML = `
                        ${navBarHtml}
                        ${bookmarksHtml}
                        <div class="v331-study-header-card">
                            <div>
                                <div style="font-size:1.05rem; font-weight:800;">📖 סיכומים</div>
                                <div style="font-size:0.8rem; color:#a3a9b8; margin-top:2px;">לחיצה על קורס פותחת את ההרצאות בפנגייה</div>
                                ${pangeaCreditHtml}
                            </div>
                            <button type="button" class="btn btn-sm btn-outline" onclick="if(window.PangeaHub) window.PangeaHub.openGlobalSearch();">🔍 חיפוש מושגים בפנגייה</button>
                        </div>
                        <div class="v333-study-courses-grid">
                            ${courses.map(c => {
                                const ch = getChaptersForCourse(c.code);
                                const prog = st.progress[c.code] || { resume: ch.items[0]?.num ?? 1, done: [], pangea: [], review: [] };
                                const lectures = getLectureProgress(c.code, prog), p = lectures.pct;
                                return `
                                    <button type="button" class="v333-study-course-card" data-v333-enter-course="${studyEsc(c.code)}">
                                        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px; width:100%;">
                                            <div style="text-align:right; min-width:0;">
                                                <div style="font-size:0.95rem; font-weight:800; color:inherit;">${studyEsc(c.name || c.code)}</div>
                                                <div style="font-size:0.74rem; color:#8b93a8; margin-top:2px;" dir="ltr">${studyEsc(c.code)}</div>
                                            </div>
                                            <span style="padding:3px 8px; border-radius:999px; font-size:0.72rem; font-weight:600; font-variant-numeric:tabular-nums; color:var(--text-light); border:1px solid rgba(148,163,184,0.35); white-space:nowrap;">${lectures.done}/${lectures.total}</span>
                                        </div>
                                        <div class="v331-study-progress-track"><div class="v331-study-progress-fill" style="width:${p}%;"></div></div>
                                        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%; font-size:0.75rem; color:#a3a9b8; flex-wrap:wrap;">
                                            <span>${resumeText(lectures.resume)}</span>
                                            <span style="color:#4cc38a;">${p}% הושלם</span>
                                        </div>
                                        <div style="font-size:0.78rem; font-weight:700; color:#38bdf8; text-align:right; width:100%;">לרשימת העמודים (${ch.items.length}) ←</div>
                                    </button>
                                `;
                            }).join('')}
                        </div>
                    `;
                    saveStudyState(st);
                    // v3.4.3 (#1, #3) Restore clamped scroll position synchronously & after paint so viewport NEVER jumps
                    const nextKmapCanvas = host.querySelector('.v340-kmap-canvas');
                    const applyClampedScroll = () => {
                        if (!nextKmapCanvas || !window._v343KmapScroll) return;
                        const maxL = Math.max(0, nextKmapCanvas.scrollWidth - nextKmapCanvas.clientWidth);
                        const maxT = Math.max(0, nextKmapCanvas.scrollHeight - nextKmapCanvas.clientHeight);
                        nextKmapCanvas.scrollLeft = Math.max(0, Math.min(maxL, Number(window._v343KmapScroll.left) || 0));
                        nextKmapCanvas.scrollTop = Math.max(0, Math.min(maxT, Number(window._v343KmapScroll.top) || 0));
                    };
                    applyClampedScroll();
                    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(applyClampedScroll);
                    return;
                }

                if (st.subTab === 'tracker' && st.viewMode === 'chapters') {
                    host.innerHTML = `
                        ${navBarHtml}
                        <div class="v331-study-header-card">
                            <div style="flex:1 1 280px; min-width:0;">
                                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v333-study-back-to-courses" title="כל הקורסים" aria-label="כל הקורסים">${uiIcon('reader-courses')}</button>
                                        <span style="font-size:1rem; font-weight:800;">📖 ${studyEsc(curCourse.name || curCourse.code)}</span>
                                    </div>
                                    <span style="font-size:0.82rem; font-weight:700; color:#a78bfa;">${doneCount}/${total} (${pct}%)</span>
                                </div>
                                <div class="v331-study-progress-track"><div class="v331-study-progress-fill" style="width:${pct}%;"></div></div>
                            </div>
                            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                <select id="v331-study-course-sel" class="notion-filter-btn" style="padding:6px 10px;">
                                    ${courses.map(c => `<option value="${studyEsc(c.code)}" ${c.code === curCourse.code ? 'selected' : ''}>${studyEsc(c.name || c.code)} (${studyEsc(c.code)})</option>`).join('')}
                                </select>
                                <button type="button" class="btn btn-sm btn-outline v339-icon-btn" onclick="if(window.PangeaHub) window.PangeaHub.openGlobalSearch();" title="חיפוש מושגים בפנגייה" aria-label="חיפוש מושגים">🔍</button>
                            </div>
                        </div>
                        <div class="v331-study-grid">
                            <div class="v331-study-panel" style="grid-column: 1 / -1;">
                                <div style="font-size:0.82rem; font-weight:700; color:#a3a9b8; margin-bottom:4px;">לחץ על עמוד לפתיחה בחלון הקריאה (לחיצה על הריבוע מסמנת הרצאה כהושלמה)</div>
                                ${pangeaCreditHtml}
                                ${(groups && groups.length > 0 ? groups : [{ key: 'all', label: 'עמודים', items }]).map(grp => `
                                    <div style="margin-top:10px;">
                                        <div style="font-size:0.84rem; font-weight:800; color:#38bdf8; margin-bottom:6px; border-bottom:1px solid rgba(238,240,245,0.08); padding-bottom:4px;">${studyEsc(grp.label)} (${grp.items.length})</div>
                                        <div style="display:grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap:8px;">
                                            ${grp.items.map(it => {
                                                const isDone = it.isLecture && lp.done.includes(it.num);
                                                const isResume = it.isLecture && resumeNum === it.num;
                                                return `
                                                    <div class="v331-lec-row ${isResume ? 'is-resume' : ''}">
                                                        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px;">
                                                            <div style="display:flex; align-items:flex-start; gap:8px; flex:1; min-width:0;">
                                                                ${it.isLecture ? `<input type="checkbox" data-v331-lec-done="${it.num}" ${isDone ? 'checked' : ''} aria-label="סמן כהושלם" title="סמן כהושלם" style="margin-top:3px; width:16px; height:16px; cursor:pointer; flex-shrink:0;">` : ''}
                                                                <button type="button" data-v331-open-url="${studyEsc(it.url)}" data-v331-open-title="${studyEsc(it.title)}" style="background:none; border:none; padding:0; text-align:right; color:inherit; font-family:inherit; font-size:0.84rem; font-weight:600; cursor:pointer; ${isDone ? 'text-decoration:line-through; opacity:0.65;' : ''}">${studyEsc(it.title)}</button>
                                                            </div>
                                                            ${isResume ? `<span title="נקודת עצירה">📌</span>` : !it.isLecture ? '' : `<button type="button" class="v331-lec-chip" data-v331-lec-pin="${it.num}" title="סמן נקודת המשך">📌</button>`}
                                                        </div>
                                                    </div>
                                                `;
                                            }).join('')}
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                        <div class="v331-study-panel">
                            <div style="display:flex; align-items:center; justify-content:space-between; font-size:0.82rem;">
                                <span style="font-weight:700;">✏️ הערות מהירות (${studyEsc(curCourse.name || curCourse.code)})</span>
                                <span style="color:#4cc38a;">נשמר אוטומטית ✓</span>
                            </div>
                            <textarea id="v331-study-notes" class="v331-study-notes" placeholder="רשום נקודות מהרצאה חיה או מהשלמה עצמית בפנגייה...">${studyEsc(st.notes[curCourse.code] || '')}</textarea>
                        </div>
                    `;
                    saveStudyState(st);
                    // v3.4.3 (#1, #3) Restore clamped scroll position synchronously & after paint so viewport NEVER jumps
                    const nextKmapCanvas = host.querySelector('.v340-kmap-canvas');
                    const applyClampedScroll = () => {
                        if (!nextKmapCanvas || !window._v343KmapScroll) return;
                        const maxL = Math.max(0, nextKmapCanvas.scrollWidth - nextKmapCanvas.clientWidth);
                        const maxT = Math.max(0, nextKmapCanvas.scrollHeight - nextKmapCanvas.clientHeight);
                        nextKmapCanvas.scrollLeft = Math.max(0, Math.min(maxL, Number(window._v343KmapScroll.left) || 0));
                        nextKmapCanvas.scrollTop = Math.max(0, Math.min(maxT, Number(window._v343KmapScroll.top) || 0));
                    };
                    applyClampedScroll();
                    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(applyClampedScroll);
                    return;
                }

                host.innerHTML = `
                    ${navBarHtml}
                    <div class="v331-study-header-card">
                        <div style="flex:1 1 280px; min-width:0;">
                            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                    <button type="button" class="btn btn-sm btn-outline" id="v333-study-back-to-courses">← כל הקורסים</button>
                                    <span style="font-size:1rem; font-weight:800;">📖 ${studyEsc(curCourse.name || curCourse.code)}</span>
                                </div>
                                <span style="font-size:0.82rem; font-weight:700; color:#a78bfa;">${doneCount}/${total} (${pct}%)</span>
                            </div>
                            <div class="v331-study-progress-track"><div class="v331-study-progress-fill" style="width:${pct}%;"></div></div>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                            <select id="v331-study-course-sel" class="notion-filter-btn" style="padding:6px 10px;">
                                ${courses.map(c => `<option value="${studyEsc(c.code)}" ${c.code === curCourse.code ? 'selected' : ''}>${studyEsc(c.name || c.code)} (${studyEsc(c.code)})</option>`).join('')}
                            </select>
                            <span style="padding:5px 10px; border-radius:999px; font-size:0.76rem; font-weight:600; font-variant-numeric:tabular-nums; color:var(--text-light); border:1px solid rgba(148,163,184,0.35);">📌 ${resumeText(resumeNum)}</span>
                            <button type="button" class="btn btn-sm btn-outline" onclick="if(window.PangeaHub) window.PangeaHub.openGlobalSearch();">🔍 חיפוש מושגים</button>
                        </div>
                    </div>

                    <div class="v331-study-grid ${st.sideChecklistCollapsed ? 'v340-side-checklist-collapsed' : ''}" id="v340-reader-study-grid">
                        <div class="v337-reader-col" style="display:flex; flex-direction:column; gap:12px; min-width:0;">
                            <div class="v331-study-panel v335-reader-fullscreen ${st.readerFullscreen ? 'v3312-true-fullscreen' : ''}" id="v335-reader-shell">
                                <div class="v331-study-reader-bar">
                                    <div style="display:flex; align-items:center; gap:6px; min-width:0; flex:1 1 200px;">
                                        <button type="button" class="btn btn-sm ${st.sideChecklistCollapsed ? 'btn-outline' : 'btn-primary'} v339-icon-btn" id="v340-toggle-side-checklist" title="${st.sideChecklistCollapsed ? 'הצג רשימת עמודים בצד' : 'הסתר רשימת עמודים בצד'}" aria-label="הצג או הסתר רשימת עמודים" aria-expanded="${st.sideChecklistCollapsed ? 'false' : 'true'}">${sideListIcon(!st.sideChecklistCollapsed)}</button>
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v335-fs-courses" title="כל הקורסים" aria-label="כל הקורסים">${uiIcon('reader-courses')}</button><button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v3310-fs-chapters" title="חזרה לרשימת העמודים בקורס" aria-label="רשימת עמודים">${uiIcon('reader-pages')}</button>
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v331-study-back" title="חזור אחורה" aria-label="חזור אחורה">${uiIcon('reader-back')}</button>
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v331-study-fwd" title="קדימה" aria-label="קדימה">${uiIcon('reader-forward')}</button>
                                        <span id="v3313-study-cur-title" style="font-size:0.84rem; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-inline-start:4px;">${studyEsc(curHist.title)}</span>
                                    </div>
                                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:nowrap;">
                                        ${(() => {
                                            const activeUrl = window.unwrapCleanPangeaUrl(curHist.url || baseUrl);
                                            const openItem = findReaderItem(items, activeUrl), matchedItem = openItem && openItem.isLecture ? openItem : null; // only a lecture can be marked
                                            const curNum = matchedItem ? matchedItem.num : '';
                                            const isCurDone = Boolean(matchedItem) && lp.done.includes(curNum);
                                            const isBm = (st.bookmarks || []).some(b => pangeaPageKey(b.url) === pangeaPageKey(activeUrl));
                                            return `
                                                <button type="button" class="btn btn-sm ${isCurDone ? 'btn-primary' : 'btn-outline'} v339-icon-btn" id="v338-study-mark-done-btn" data-done-num="${curNum}" title="${isCurDone ? 'סומן כהושלם (לחץ לביטול)' : 'סמן כהושלם'}" aria-label="${isCurDone ? 'הושלם' : 'סמן כהושלם'}" style="${matchedItem ? '' : 'display:none;'}${isCurDone ? 'background:#10b981; border-color:#10b981; color:#052e16;' : ''}">${uiIcon('reader-done')}</button>
                                                <button type="button" class="btn btn-sm ${isBm ? 'btn-primary' : 'btn-outline'} v339-icon-btn" id="v335-study-bookmark-btn" data-bm-url="${studyEsc(activeUrl)}" data-bm-title="${studyEsc(curHist.title)}" data-bm-code="${studyEsc(curCourse.code)}" title="${isBm ? 'שמור בסימניות (לחץ להסרה)' : 'שמור לסימניות'}" aria-label="סימנייה" style="${isBm ? 'background:#f59e0b; border-color:#f59e0b; color:#07080d;' : ''}">${bookmarkIcon(isBm)}</button>
                                            `;
                                        })()}
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v340-ai-pangea-btn" title="שאל את ה-AI על הפרק הפתוח" aria-label="עוזר AI לפרק" style="border-color:rgba(167,139,250,0.55); color:#c4b5fd;">${uiIcon('reader-ai')}</button>
                                        <button type="button" class="btn btn-sm ${st.readerNotesOpen ? 'btn-primary' : 'btn-outline'} v339-icon-btn" id="v3313-study-notes-toggle" title="הערות מהירות לקורס" aria-label="הערות מהירות">${uiIcon('reader-notes')}</button>
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v338-study-popout-btn" data-popout-url="${studyEsc(window.unwrapCleanPangeaUrl(curHist.url || baseUrl))}" title="פתח פנגייה בחלון נפרד נקי" aria-label="חלון נפרד">${uiIcon('reader-window')}</button>
                                        <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v335-study-fullscreen-btn" title="${st.readerFullscreen ? 'חזור לתצוגה מתחת לסרגל (Esc)' : 'מסך מלא אמיתי על כל המסך'}" aria-label="${st.readerFullscreen ? 'חזור לתצוגה רגילה' : 'מסך מלא'}">${fullscreenIcon(st.readerFullscreen)}</button>
                                        <a id="v3313-study-ext-link" class="btn btn-sm btn-outline v339-icon-btn" href="${studyEsc(window.unwrapCleanPangeaUrl(curHist.url || baseUrl))}" target="_blank" rel="noopener noreferrer" title="פתח בלשונית חדשה" aria-label="פתח בלשונית חדשה" style="text-decoration:none;">${uiIcon('reader-outside')}</a>
                                    </div>
                                </div>
                                <div class="v3313-reader-body ${st.readerNotesOpen ? 'has-notes-open' : ''}">
                                    <div class="v342-side-checklist-backdrop" id="v342-side-checklist-backdrop" ${st.sideChecklistCollapsed ? 'hidden' : ''} aria-hidden="true"></div>
                                    <aside class="v331-study-panel v340-reader-side-checklist" id="v340-reader-side-checklist" ${st.sideChecklistCollapsed ? 'hidden' : ''} aria-label="רשימת עמודי הקורס ומעקב">
                                        <div style="display:flex; flex-direction:column; gap:6px; border-bottom:1px solid rgba(238,240,245,0.08); padding-bottom:8px;">
                                            <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                                                <span style="font-size:0.84rem; font-weight:800; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${studyEsc(curCourse.name || curCourse.code)}</span>
                                                <span id="v340-side-progress-badge" style="font-size:0.74rem; font-weight:700; color:#a78bfa; white-space:nowrap;">${doneCount}/${total} (${pct}%)</span>
                                            </div>
                                            <div class="v331-study-progress-track"><div class="v331-study-progress-fill" id="v340-side-progress-fill" style="width:${pct}%;"></div></div>
                                            <select id="v331-study-course-sel" class="notion-filter-btn" style="padding:4px 8px; font-size:0.76rem; width:100%;">
                                                ${courses.map(c => `<option value="${studyEsc(c.code)}" ${c.code === curCourse.code ? 'selected' : ''}>${studyEsc(c.name || c.code)} (${studyEsc(c.code)})</option>`).join('')}
                                            </select>
                                        </div>
                                        <div class="v331-study-checklist" style="max-height:none; flex:1 1 0%; overflow-y:auto;">
                                            ${(groups && groups.length > 0 ? groups : [{ key: 'all', label: 'עמודים', items }]).map(grp => `
                                                <div style="margin-top:6px;">
                                                    <div style="font-size:0.74rem; font-weight:800; color:#38bdf8; margin-bottom:4px; padding:2px 4px;">${studyEsc(grp.label)} (${grp.items.length})</div>
                                                    ${grp.items.map(it => {
                                                        const isDone = it.isLecture && lp.done.includes(it.num);
                                                        const isResume = it.isLecture && resumeNum === it.num;
                                                        const isCurOpen = pangeaPageKey(it.url) === pangeaPageKey(curHist.url || baseUrl);
                                                        return `
                                                            <div class="v331-lec-row ${isResume ? 'is-resume' : ''} ${isCurOpen ? 'is-active-reading' : ''}" data-v340-lec-row="${it.num}">
                                                                <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:6px;">
                                                                    <div style="display:flex; align-items:flex-start; gap:7px; flex:1; min-width:0;">
                                                                        ${it.isLecture ? `<input type="checkbox" data-v331-lec-done="${it.num}" ${isDone ? 'checked' : ''} aria-label="סמן כהושלם" title="סמן כהושלם" style="margin-top:3px; width:15px; height:15px; cursor:pointer; flex-shrink:0;">` : ''}
                                                                        ${it.url
                                                                            ? `<button type="button" data-v331-open-url="${studyEsc(it.url)}" data-v331-open-title="${studyEsc(it.title)}" style="background:none; border:none; padding:0; text-align:right; color:inherit; font-family:inherit; font-size:0.78rem; font-weight:${isCurOpen ? '800' : '600'}; cursor:pointer; ${isDone ? 'text-decoration:line-through; opacity:0.62;' : ''}">${studyEsc(it.title)}</button>`
                                                                            : `<span style="font-size:0.78rem; font-weight:600; ${isDone ? 'text-decoration:line-through; opacity:0.62;' : ''}">${studyEsc(it.title)}</span>`}
                                                                    </div>
                                                                    ${isResume ? `<span title="נקודת עצירה" style="font-size:0.76rem;">📌</span>` : !it.isLecture ? '' : `<button type="button" class="v331-lec-chip" data-v331-lec-pin="${it.num}" title="סמן נקודת המשך" style="padding:1px 4px; font-size:0.7rem;">📌</button>`}
                                                                </div>
                                                            </div>
                                                        `;
                                                    }).join('')}
                                                </div>
                                            `).join('')}
                                        </div>
                                    </aside>
                                    <iframe class="v331-study-iframe" id="v331-study-iframe" data-pangea-url="${studyEsc(window.unwrapCleanPangeaUrl(curHist.url || baseUrl))}" src="about:blank" title="קורא פנגייה"></iframe>
                                    <aside class="v3313-reader-notes-drawer" id="v3313-reader-notes-drawer" ${st.readerNotesOpen ? '' : 'hidden'}>
                                        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:0.8rem;">
                                            <span style="font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">✏️ הערות (${studyEsc(curCourse.name || curCourse.code)})</span>
                                            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                                                <span style="color:#4cc38a; font-size:0.72rem;">נשמר ✓</span>
                                                <button type="button" class="btn btn-sm btn-outline v339-icon-btn" id="v3313-study-notes-close" style="width:26px !important; height:26px !important; min-width:26px !important; font-size:0.78rem !important;" title="סגור הערות" aria-label="סגור הערות">✕</button>
                                            </div>
                                        </div>
                                        <textarea id="v331-study-notes" class="v331-study-notes" placeholder="רשום נקודות מהרצאה חיה או מהשלמה עצמית בפנגייה...">${studyEsc(st.notes[curCourse.code] || '')}</textarea>
                                    </aside>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
                saveStudyState(st);
                const renderedStudyIfr = document.getElementById('v331-study-iframe');
                if (renderedStudyIfr) {
                    window.dispatchEvent(new CustomEvent('semestero-reader-rendered'));
                    announceReaderPage(curHist.url || baseUrl, curHist.title, curCourse.code);
                    window.loadCleanPangeaIntoIframe(renderedStudyIfr, curHist.url || baseUrl, startOf({ ...curHist, url: curHist.url || baseUrl }));
                }
            };
            // Each list (the courses, the pages of a course) also returns to where it was scrolled
            const listScroll = {};
            let shownList = '';
            // While another screen is used, the open Pangea page is only hidden, so handwriting, a question to the AI and the place all stay.
            // It is drawn anew only if something it shows has changed meanwhile, such as notes from another device or light mode.
            let leftReader = '';
            const describeReader = (st) => JSON.stringify([getStudyStoreKey(), st.courseCode, st.progress[st.courseCode], st.notes[st.courseCode], st.bookmarks, document.body.classList.contains('a11y-light-mode'), getStudyCourses().map(c => c.code)]);
            const getOpenReader = (st) => st.subTab === 'tracker' && st.viewMode === 'reader' ? document.getElementById('v331-study-iframe') : null;
            window.leaveStudyWorkspace = () => {
                keepOpenSpot(loadStudyState());
                const st = loadStudyState();
                leftReader = getOpenReader(st) ? describeReader(st) : '';
            };
            const showReaderAgain = () => {
                const st = loadStudyState(), ifr = getOpenReader(st);
                if (!ifr || !leftReader || leftReader !== describeReader(st)) return false;
                document.getElementById('study-workspace').classList.add('v337-fs-mode');
                document.getElementById('v335-reader-shell').classList.toggle('v3312-true-fullscreen', Boolean(st.readerFullscreen));
                syncStudyFsTopOffset();
                requestAnimationFrame(syncStudyFsTopOffset);
                const { spot } = startOf(st.history[st.histIdx] || {});
                try { if (spot && ifr.contentWindow.semesteroGoTo) ifr.contentWindow.semesteroGoTo(spot); } catch (_) {} // another site's page keeps its own place
                window.dispatchEvent(new CustomEvent('semestero-reader-rendered'));
                return true;
            };
            document.addEventListener('visibilitychange', () => { if (document.hidden) keepOpenSpot(loadStudyState()); }); // Android may close the app while it is away
            window.renderV331StudyWorkspace = (opts = {}) => {
                const ws = document.getElementById('study-workspace');
                syncStatusBarRoom();
                if (opts.resume && showReaderAgain()) return;
                if (!opts.resume) keepOpenSpot(loadStudyState()); // a page that was hidden has lost its scroll, and its place was kept when it was left
                if (ws && ws.getClientRects().length && shownList) listScroll[shownList] = ws.scrollTop;
                drawStudyWorkspace(opts);
                const st = loadStudyState();
                shownList = st.subTab !== 'tracker' || st.viewMode === 'reader' ? '' : st.viewMode === 'chapters' ? st.courseCode : 'courses';
                if (ws && shownList) ws.scrollTop = listScroll[shownList] || 0;
            };

            document.addEventListener('click', (e) => {
                const t = e.target;
                if (t.closest('#v342-side-checklist-backdrop')) {
                    setSideChecklistCollapsed(true);
                    return;
                }
                const openSideDrawer = document.getElementById('v340-reader-side-checklist');
                if (openSideDrawer && !openSideDrawer.hidden && !t.closest('#v340-reader-side-checklist') && !t.closest('#v340-toggle-side-checklist')) {
                    setSideChecklistCollapsed(true);
                }
                const subBtn = t.closest('[data-v331-study-sub]');
                if (subBtn) {
                    const st = loadStudyState();
                    st.subTab = subBtn.dataset.v331StudySub;
                    if (st.subTab === 'tracker') st.viewMode = 'courses';
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                const kf = t.closest('[data-v331-kfilter]');
                if (kf) { const st = loadStudyState(); st.kFilter = kf.dataset.v331Kfilter; saveStudyState(st); window.renderV331StudyWorkspace(); return; }
                const ks = t.closest('[data-v340-kscope]');
                if (ks) { const st = loadStudyState(); st.kScope = ks.dataset.v340Kscope; saveStudyState(st); window.renderV331StudyWorkspace(); return; }
                const kz = t.closest('[data-v340-kzoom]');
                if (kz) {
                    const st = loadStudyState();
                    const curZ = Number(st.kZoom || 1);
                    if (kz.dataset.v340Kzoom === 'reset') {
                        st.kZoom = 1;
                        st.kSelected = null;
                        window._v343KmapScroll = { left: 0, top: 0 };
                    } else {
                        st.kZoom = kz.dataset.v340Kzoom === 'in' ? Math.min(1.8, +(curZ + 0.15).toFixed(2)) : Math.max(0.55, +(curZ - 0.15).toFixed(2));
                    }
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                const kClearBtn = t.closest('[data-v343-kclear]');
                if (kClearBtn) {
                    const st = loadStudyState();
                    st.kSelected = null;
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                const kOpenCh = t.closest('[data-v340-kopen-ch-url]');
                if (kOpenCh) {
                    const st = loadStudyState();
                    st.courseCode = kOpenCh.dataset.v340KopenChCourse || st.courseCode;
                    st.subTab = 'tracker';
                    st.viewMode = 'reader';
                    st.readerFullscreen = false;
                    st.history = [{ url: window.unwrapCleanPangeaUrl(kOpenCh.dataset.v340KopenChUrl), title: kOpenCh.dataset.v340KopenChTitle || 'פרק', code: st.courseCode, scrollY: null }];
                    st.histIdx = 0;
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                if (t.closest('#v340-toggle-side-checklist')) {
                    const st = loadStudyState();
                    setSideChecklistCollapsed(!st.sideChecklistCollapsed);
                    return;
                }
                const kn = t.closest('[data-v331-knode]');
                if (kn) {
                    if ((window._v343KmapLastDragDist || 0) >= 6) {
                        window._v343KmapLastDragDist = 0;
                        return;
                    }
                    const st = loadStudyState();
                    const clickedId = kn.dataset.v331Knode;
                    st.kSelected = (st.kSelected === clickedId) ? null : clickedId;
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                // v3.4.3 (#2) Clicking empty space inside Knowledge Map canvas releases course lock & restores full map
                if (t.closest('.v340-kmap-canvas') && !t.closest('button, a, input, select')) {
                    if ((window._v343KmapLastDragDist || 0) >= 6) {
                        window._v343KmapLastDragDist = 0;
                        return;
                    }
                    const st = loadStudyState();
                    if (st.kSelected) {
                        st.kSelected = null;
                        saveStudyState(st);
                        window.renderV331StudyWorkspace();
                    }
                    return;
                }
                const ko = t.closest('[data-v331-kopen]');
                if (ko) { const st = loadStudyState(); st.courseCode = ko.dataset.v331Kopen; st.subTab = 'tracker'; st.viewMode = 'chapters'; st.history = []; st.histIdx = -1; saveStudyState(st); window.renderV331StudyWorkspace(); return; }
                const enterCo = t.closest('[data-v333-enter-course]');
                if (enterCo) { const st = loadStudyState(); st.courseCode = enterCo.dataset.v333EnterCourse; st.subTab = 'tracker'; st.viewMode = 'chapters'; st.history = []; st.histIdx = -1; saveStudyState(st); window.renderV331StudyWorkspace(); return; }
                if (t.closest('#v3310-fs-chapters')) { const st = loadStudyState(); st.viewMode = 'chapters'; saveStudyState(st); window.renderV331StudyWorkspace(); return; }
                if (t.closest('#v333-study-back-to-courses') || t.closest('#v335-fs-courses')) { const st = loadStudyState(); st.viewMode = 'courses'; saveStudyState(st); window.renderV331StudyWorkspace(); return; }
                if (t.closest('#v335-study-fullscreen-btn')) {
                    const st = loadStudyState();
                    const studyIfr = document.getElementById('v331-study-iframe');
                    keepOpenSpot(st);
                    st.readerFullscreen = !st.readerFullscreen;
                    saveStudyState(st);
                    const shell = document.getElementById('v335-reader-shell');
                    const fsBtn = document.getElementById('v335-study-fullscreen-btn');
                    if (shell && studyIfr) {
                        shell.classList.toggle('v3312-true-fullscreen', Boolean(st.readerFullscreen));
                        if (fsBtn) {
                            fsBtn.innerHTML = fullscreenIcon(st.readerFullscreen);
                            fsBtn.title = st.readerFullscreen ? 'חזור לתצוגה מתחת לסרגל (Esc)' : 'מסך מלא אמיתי על כל המסך';
                            fsBtn.setAttribute('aria-label', st.readerFullscreen ? 'חזור לתצוגה רגילה' : 'מסך מלא');
                        }
                    } else {
                        window.renderV331StudyWorkspace();
                    }
                    return;
                }
                if (t.closest('#v3313-study-notes-toggle') || t.closest('#v3313-study-notes-close')) {
                    const st = loadStudyState();
                    st.readerNotesOpen = t.closest('#v3313-study-notes-close') ? false : !st.readerNotesOpen;
                    saveStudyState(st);
                    const drawer = document.getElementById('v3313-reader-notes-drawer');
                    const bodyWrap = drawer ? drawer.parentElement : null;
                    const toggleBtn = document.getElementById('v3313-study-notes-toggle');
                    if (drawer) drawer.hidden = !st.readerNotesOpen;
                    if (bodyWrap) bodyWrap.classList.toggle('has-notes-open', Boolean(st.readerNotesOpen));
                    if (toggleBtn) {
                        toggleBtn.classList.toggle('btn-primary', Boolean(st.readerNotesOpen));
                        toggleBtn.classList.toggle('btn-outline', !st.readerNotesOpen);
                    }
                    if (st.readerNotesOpen) {
                        const ta = document.getElementById('v331-study-notes');
                        if (ta && typeof ta.focus === 'function') ta.focus();
                    }
                    return;
                }
                const bmBtn = t.closest('#v335-study-bookmark-btn');
                if (bmBtn) {
                    const st = loadStudyState();
                    st.bookmarks = Array.isArray(st.bookmarks) ? st.bookmarks : [];
                    const url = bmBtn.dataset.bmUrl;
                    const idx = st.bookmarks.findIndex(b => pangeaPageKey(b.url) === pangeaPageKey(url));
                    if (idx >= 0) {
                        st.bookmarks.splice(idx, 1);
                        notify('הסימנייה הוסרה', 'info');
                    } else {
                        st.bookmarks.unshift({ url, title: bmBtn.dataset.bmTitle || url, code: bmBtn.dataset.bmCode || st.courseCode, ts: Date.now() });
                        notify('נשמר בסימניות ★', 'success');
                    }
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                const bmOpen = t.closest('[data-v335-bm-open]');
                if (bmOpen) {
                    const st = loadStudyState();
                    const item = (st.bookmarks || [])[Number(bmOpen.dataset.v335BmOpen)];
                    if (item) {
                        st.courseCode = item.code || st.courseCode;
                        st.subTab = 'tracker';
                        st.viewMode = 'reader';
                        st.readerFullscreen = false;
                        st.history = [{ url: item.url, title: item.title, code: item.code }];
                        st.histIdx = 0;
                        saveStudyState(st);
                        window.renderV331StudyWorkspace();
                    }
                    return;
                }
                const bmDel = t.closest('[data-v335-bm-del]');
                if (bmDel) {
                    const st = loadStudyState();
                    if (Array.isArray(st.bookmarks)) {
                        st.bookmarks.splice(Number(bmDel.dataset.v335BmDel), 1);
                        saveStudyState(st);
                        window.renderV331StudyWorkspace();
                    }
                    return;
                }
                const pin = t.closest('[data-v331-lec-pin]');
                if (pin) {
                    const st = loadStudyState();
                    const pinNum = Number(pin.dataset.v331LecPin);
                    (st.progress[st.courseCode] = st.progress[st.courseCode] || { resume: 1, done: [], pangea: [], review: [] });
                    Object.assign(st.progress[st.courseCode], { resume: pinNum, resumePinned: true });
                    saveStudyState(st);
                    const sideDrawer = document.getElementById('v340-reader-side-checklist');
                    if (st.subTab === 'tracker' && st.viewMode === 'reader' && sideDrawer && document.getElementById('v331-study-iframe')) {
                        paintReaderProgress(st.courseCode, st.progress[st.courseCode]);
                        notify('סומן כנקודת המשך', 'success');
                    } else {
                        window.renderV331StudyWorkspace();
                        notify('סומן כנקודת המשך', 'success');
                    }
                    return;
                }
                const op = t.closest('[data-v331-open-url]');
                if (op) {
                    const st = loadStudyState();
                    const studyIfr = document.getElementById('v331-study-iframe');
                    if (st.viewMode === 'reader' && studyIfr && Array.isArray(st.history)) {
                        keepOpenSpot(st);
                        const entry = { url: window.unwrapCleanPangeaUrl(op.dataset.v331OpenUrl), title: op.dataset.v331OpenTitle, code: st.courseCode, scrollY: null };
                        st.history = st.history.slice(0, st.histIdx + 1);
                        st.history.push(entry);
                        st.histIdx = st.history.length - 1;
                        saveStudyState(st);
                        const courses = getStudyCourses();
                        const curCourse = courses.find(c => c.code === st.courseCode) || courses[0];
                        const { baseUrl, items } = getChaptersForCourse(curCourse.code);
                        const lp = st.progress[curCourse.code] || { resume: items[0]?.num ?? 1, done: [], pangea: [], review: [] };
                        syncStudyReaderToolbar(st, curCourse, items, lp, baseUrl);
                        syncSideChecklistActiveRow(entry.url);
                        window.loadCleanPangeaIntoIframe(studyIfr, entry.url, startOf(entry));
                        return;
                    }
                    const entry = { url: window.unwrapCleanPangeaUrl(op.dataset.v331OpenUrl), title: op.dataset.v331OpenTitle, code: st.courseCode, scrollY: null };
                    st.history = [entry]; // opened from the list, so one step back is the list
                    st.histIdx = 0;
                    st.viewMode = 'reader';
                    st.readerFullscreen = false;
                    st.sideChecklistCollapsed = true;
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                const openCleanPangeaPopup = (rawUrl) => {
                    if (document.documentElement.classList.contains('is-phone-app')) { window.openExternalUrlOrBrowser(window.unwrapCleanPangeaUrl(rawUrl)); return; }
                    const url = window.buildCleanPangeaProxyUrl((rawUrl && String(rawUrl).trim()) || 'https://idofangbentov.uk/');
                    const availW = (window.screen && window.screen.availWidth) || 1280;
                    const availH = (window.screen && window.screen.availHeight) || 900;
                    const w = Math.min(980, Math.max(420, Math.round(availW * 0.56)));
                    const h = Math.min(820, Math.max(540, Math.round(availH * 0.84)));
                    const left = Math.max(20, Math.round((availW - w) / 2));
                    const top = Math.max(20, Math.round((availH - h) / 2));
                    const win = window.open(
                        url,
                        'semestero_pangea_popout',
                        `popup=yes,width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`
                    );
                    if (!win) notify('הדפדפן חסם חלון קופץ — אפשר Popups עבור localhost:8081', 'warning');
                    else if (typeof win.focus === 'function') win.focus();
                };
                const studyPopBtn = t.closest('#v338-study-popout-btn');
                if (studyPopBtn) { openCleanPangeaPopup(studyPopBtn.dataset.popoutUrl); return; }
                if (t.closest('#pangea-reader-popout-btn')) {
                    const ifr = document.getElementById('pangea-reader-iframe');
                    openCleanPangeaPopup(window.unwrapCleanPangeaUrl((ifr && (ifr.dataset.pangeaUrl || ifr.getAttribute('src'))) || 'https://idofangbentov.uk/'));
                    return;
                }
                const markDoneBtn = t.closest('#v338-study-mark-done-btn');
                if (markDoneBtn) {
                    const st = loadStudyState();
                    const prog = (st.progress[st.courseCode] = st.progress[st.courseCode] || { resume: 1, done: [], pangea: [], review: [] });
                    if (!markDoneBtn.dataset.doneNum) return;
                    const n = Number(markDoneBtn.dataset.doneNum);
                    const isNowDone = !prog.done.includes(n);
                    setLectureDone(prog, n, isNowDone);
                    if (!isNowDone) {
                        notify('הסימון הוסר', 'info');
                    } else {
                        notify('סומן כהושלם ✓', 'success');
                    }
                    saveStudyState(st);
                    if (st.subTab === 'tracker' && st.viewMode === 'reader' && document.getElementById('v331-study-iframe')) {
                        paintDoneButton(markDoneBtn, isNowDone);
                        const cb = document.querySelector(`#v340-reader-side-checklist input[data-v331-lec-done="${n}"]`);
                        if (cb) {
                            cb.checked = isNowDone;
                            const row = cb.closest('.v331-lec-row');
                            if (row) {
                                const lbl = row.querySelector('button[data-v331-open-url], span');
                                if (lbl) {
                                    lbl.style.textDecoration = isNowDone ? 'line-through' : 'none';
                                    lbl.style.opacity = isNowDone ? '0.62' : '1';
                                }
                            }
                        }
                        paintReaderProgress(st.courseCode, st.progress[st.courseCode]);
                    } else {
                        window.renderV331StudyWorkspace();
                    }
                    return;
                }
                const stepModalHistory = (dir) => {
                    const hist = window._v3313ModalHist;
                    const ifr = document.getElementById('pangea-reader-iframe');
                    if (!Array.isArray(hist) || hist.length === 0 || !ifr) return;
                    const curIdx = typeof window._v3313ModalIdx === 'number' ? window._v3313ModalIdx : 0;
                    const curScroll = readSameOriginIframeScroll(ifr);
                    if (curScroll !== null && hist[curIdx]) hist[curIdx].scrollY = curScroll;
                    const nextIdx = curIdx + dir;
                    if (nextIdx < 0 || nextIdx >= hist.length) {
                        notify(dir < 0 ? 'הגעת לתחילת ההיסטוריה' : 'אין עמוד קדימה', 'info');
                        return;
                    }
                    window._v3313ModalIdx = nextIdx;
                    const target = hist[nextIdx];
                    syncModalReaderTitle(target.title || target.url, target.url);
                    window.loadCleanPangeaIntoIframe(ifr, target.url, { scrollY: target.scrollY });
                };
                if (t.closest('#pangea-reader-hist-back')) { stepModalHistory(-1); return; }
                if (t.closest('#pangea-reader-hist-fwd')) { stepModalHistory(1); return; }
                const stepStudyHistory = (dir) => {
                    const st = loadStudyState();
                    st.history = Array.isArray(st.history) ? st.history : [];
                    const ifr = document.getElementById('v331-study-iframe');
                    keepOpenSpot(st);
                    const nextIdx = st.histIdx + dir;
                    if (nextIdx < 0) {
                        st.viewMode = 'chapters';
                        st.readerFullscreen = false;
                        saveStudyState(st);
                        window.renderV331StudyWorkspace();
                        return;
                    }
                    if (nextIdx >= st.history.length) {
                        saveStudyState(st);
                        notify('אין עמוד קדימה בהיסטוריה', 'info');
                        return;
                    }
                    st.histIdx = nextIdx;
                    const target = st.history[nextIdx];
                    if (target.code && target.code !== st.courseCode) {
                        st.courseCode = target.code;
                        saveStudyState(st);
                        window.renderV331StudyWorkspace();
                        return;
                    }
                    saveStudyState(st);
                    const courses = getStudyCourses();
                    const curCourse = courses.find(c => c.code === st.courseCode) || courses[0];
                    const { baseUrl, items } = getChaptersForCourse(curCourse.code);
                    const lp = st.progress[curCourse.code] || { resume: items[0]?.num ?? 1, done: [], pangea: [], review: [] };
                    syncStudyReaderToolbar(st, curCourse, items, lp, baseUrl);
                    syncSideChecklistActiveRow(target.url);
                    window.loadCleanPangeaIntoIframe(ifr, target.url, startOf(target));
                };
                window._v333OnPangeaRootBack = () => {
                    const panel = window.SemesteroStudyPanel;
                    if (panel && panel.isOpen() && window.innerWidth <= 700) { panel.close(); return; }
                    stepStudyHistory(-1);
                };
                if (t.closest('#v331-study-back')) { stepStudyHistory(-1); return; }
                if (t.closest('#v331-study-fwd')) { stepStudyHistory(1); return; }
            });
            // v3.4.3 (#1, #2, #3) Bounded drag-to-pan + continuous scroll tracking for Knowledge Map
            if (!window._v343KmapDragBound) {
                window._v343KmapDragBound = true;
                let kDragging = null;
                document.addEventListener('mousedown', (e) => {
                    if (e.button !== 0) return;
                    const canvas = e.target && e.target.closest ? e.target.closest('.v340-kmap-canvas') : null;
                    if (!canvas) return;
                    if (e.target.closest('button, a, input, select')) return;
                    kDragging = {
                        canvas,
                        startX: e.clientX,
                        startY: e.clientY,
                        startLeft: canvas.scrollLeft,
                        startTop: canvas.scrollTop,
                        maxDist: 0
                    };
                    window._v343KmapLastDragDist = 0;
                    canvas.classList.add('is-dragging');
                });
                document.addEventListener('mousemove', (e) => {
                    if (!kDragging) return;
                    const dx = e.clientX - kDragging.startX;
                    const dy = e.clientY - kDragging.startY;
                    const dist = Math.hypot(dx, dy);
                    if (dist > kDragging.maxDist) kDragging.maxDist = dist;
                    window._v343KmapLastDragDist = kDragging.maxDist;
                    if (dist > 3) {
                        const c = kDragging.canvas;
                        const maxL = Math.max(0, c.scrollWidth - c.clientWidth);
                        const maxT = Math.max(0, c.scrollHeight - c.clientHeight);
                        c.scrollLeft = Math.max(0, Math.min(maxL, kDragging.startLeft - dx));
                        c.scrollTop = Math.max(0, Math.min(maxT, kDragging.startTop - dy));
                        window._v343KmapScroll = { left: c.scrollLeft, top: c.scrollTop };
                    }
                });
                document.addEventListener('mouseup', () => {
                    if (!kDragging) return;
                    kDragging.canvas.classList.remove('is-dragging');
                    window._v343KmapLastDragDist = kDragging.maxDist;
                    kDragging = null;
                });
                document.addEventListener('scroll', (e) => {
                    const el = e.target;
                    if (el && el.classList && el.classList.contains('v340-kmap-canvas')) {
                        window._v343KmapScroll = { left: el.scrollLeft, top: el.scrollTop };
                    }
                }, true);
            }
            document.addEventListener('change', (e) => {
                const t = e.target;
                if (t.id === 'v331-study-course-sel') {
                    const st = loadStudyState();
                    st.courseCode = t.value;
                    st.history = [];
                    st.histIdx = -1;
                    saveStudyState(st);
                    window.renderV331StudyWorkspace();
                    return;
                }
                if (t.dataset && t.dataset.v331LecDone !== undefined) {
                    const st = loadStudyState();
                    const prog = (st.progress[st.courseCode] = st.progress[st.courseCode] || { resume: 1, done: [], pangea: [], review: [] });
                    const n = Number(t.dataset.v331LecDone);
                    setLectureDone(prog, n, t.checked);
                    saveStudyState(st);
                    // In-place update inside reader so checking off a lecture NEVER reloads Pangea iframe!
                    if (st.subTab === 'tracker' && st.viewMode === 'reader' && document.getElementById('v331-study-iframe')) {
                        const row = t.closest('.v331-lec-row');
                        if (row) {
                            const lbl = row.querySelector('button[data-v331-open-url], span');
                            if (lbl) {
                                lbl.style.textDecoration = t.checked ? 'line-through' : 'none';
                                lbl.style.opacity = t.checked ? '0.62' : '1';
                            }
                        }
                        paintReaderProgress(st.courseCode, st.progress[st.courseCode]);
                        const doneBtn = document.getElementById('v338-study-mark-done-btn');
                        if (doneBtn && Number(doneBtn.dataset.doneNum) === n) paintDoneButton(doneBtn, t.checked);
                    } else {
                        window.renderV331StudyWorkspace();
                    }
                }
            });
            document.addEventListener('input', (e) => {
                if (e.target && e.target.id === 'v340-kmap-search') {
                    const st = loadStudyState();
                    st.kSearch = e.target.value;
                    saveStudyState(st);
                    clearTimeout(window._v340KmapSearchTimer);
                    window._v340KmapSearchTimer = setTimeout(() => {
                        const pos = e.target.selectionStart || 0;
                        window.renderV331StudyWorkspace();
                        const inp = document.getElementById('v340-kmap-search');
                        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) {} }
                    }, 160);
                    return;
                }
                if (e.target && e.target.id === 'v331-study-notes') {
                    const st = loadStudyState();
                    st.notes[st.courseCode] = e.target.value;
                    saveStudyState(st);
                }
            });

            // v3.4.0 Non-Destructive Expandable Accordion Cards inside #course-modal (#10)
            window.initOrSyncV340CourseModalAccordions = (courseCode) => {
                const modal = document.getElementById('course-modal');
                const body = modal ? modal.querySelector('.modal-body') : null;
                if (!body) return;

                if (!body.dataset.v340AccordionsReady) {
                    body.dataset.v340AccordionsReady = '1';

                    const findParentDetails = (childId) => {
                        const el = document.getElementById(childId);
                        return el ? el.closest('.details-section') : null;
                    };

                    const sectionsSpec = [
                        {
                            key: 'overview',
                            title: '⚡ משאבי הקורס ורישום',
                            openDefault: true,
                            els: [
                                document.getElementById('modal-technion-plus-bar'),
                                document.getElementById('register-action-box'),
                                document.getElementById('modal-physics-variants-container'),
                                document.getElementById('modal-classification-exam-container'),
                                document.getElementById('modal-sports-clubs-container')
                            ].filter(Boolean)
                        },
                        {
                            key: 'grades',
                            title: '📃 ציונים, מגן וגיליונות ש״ב',
                            openDefault: false,
                            els: [
                                document.getElementById('modal-grade-section'),
                                document.getElementById('modal-hw-policy-section'),
                                document.getElementById('modal-course-retake-section'),
                                document.getElementById('modal-exam-readiness-container')
                            ].filter(Boolean)
                        },
                        {
                            key: 'tasks',
                            title: '🧾 סילבוס, מטלות וייבוא ממודל',
                            openDefault: false,
                            els: [
                                findParentDetails('modal-questline-container'),
                                document.getElementById('modal-import-section')
                            ].filter(Boolean)
                        },
                        {
                            key: 'schedule',
                            title: '🕒 מערכת שעות, SAP וחוות דעת',
                            openDefault: false,
                            els: [
                                document.getElementById('modal-cheesefork-container'),
                                document.getElementById('modal-peer-consensus-container')
                            ].filter(Boolean)
                        },
                        {
                            key: 'prereqs',
                            title: '🔗 שיבוץ בסמסטר, קדמים ופנגייה',
                            openDefault: false,
                            els: [
                                findParentDetails('modal-course-semester-select'),
                                findParentDetails('modal-prereqs-cnf-container'),
                                document.getElementById('modal-pangea-container')
                            ].filter(Boolean)
                        }
                    ];

                    const toolbar = document.createElement('div');
                    toolbar.className = 'v340-course-acc-toolbar';
                    toolbar.innerHTML = `
                        <div class="v340-course-acc-pills">
                            ${sectionsSpec.map(s => `<button type="button" class="v340-course-acc-pill" data-v340-jump-acc="${s.key}">${s.title.split(',')[0]}</button>`).join('')}
                        </div>
                        <button type="button" class="btn btn-xs btn-outline" id="v340-course-acc-toggle-all" data-expanded="0">פתח הכל ▾</button>
                    `;
                    body.prepend(toolbar);

                    sectionsSpec.forEach(s => {
                        const card = document.createElement('div');
                        card.className = `v340-course-acc-card ${s.openDefault ? 'is-open' : ''}`;
                        card.dataset.accKey = s.key;
                        const hdr = document.createElement('button');
                        hdr.type = 'button';
                        hdr.className = 'v340-course-acc-header';
                        hdr.setAttribute('aria-expanded', s.openDefault ? 'true' : 'false');
                        hdr.innerHTML = `
                            <span class="v340-course-acc-title">${s.title}</span>
                            <span class="v340-course-acc-right">
                                <span class="v340-course-acc-meta" id="v340-acc-meta-${s.key}"></span>
                                <span class="v340-course-acc-chev">▾</span>
                            </span>
                        `;
                        const content = document.createElement('div');
                        content.className = 'v340-course-acc-body';
                        s.els.forEach(el => {
                            if (el && el.parentElement !== content) content.appendChild(el);
                        });
                        card.appendChild(hdr);
                        card.appendChild(content);
                        body.appendChild(card);

                        hdr.addEventListener('click', () => {
                            const willOpen = !card.classList.contains('is-open');
                            card.classList.toggle('is-open', willOpen);
                            hdr.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                        });
                    });

                    toolbar.addEventListener('click', (ev) => {
                        const jumpBtn = ev.target.closest('[data-v340-jump-acc]');
                        if (jumpBtn) {
                            const key = jumpBtn.dataset.v340JumpAcc;
                            const card = body.querySelector(`.v340-course-acc-card[data-acc-key="${key}"]`);
                            if (card) {
                                card.classList.add('is-open');
                                const hdr = card.querySelector('.v340-course-acc-header');
                                if (hdr) hdr.setAttribute('aria-expanded', 'true');
                                card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                            }
                            return;
                        }
                        const togAll = ev.target.closest('#v340-course-acc-toggle-all');
                        if (togAll) {
                            const expand = togAll.dataset.expanded !== '1';
                            togAll.dataset.expanded = expand ? '1' : '0';
                            togAll.textContent = expand ? 'כווץ הכל ▴' : 'פתח הכל ▾';
                            body.querySelectorAll('.v340-course-acc-card').forEach(c => {
                                c.classList.toggle('is-open', expand);
                                const h = c.querySelector('.v340-course-acc-header');
                                if (h) h.setAttribute('aria-expanded', expand ? 'true' : 'false');
                            });
                        }
                    });
                }

                // Reset default accordion state when switching courses & refresh live summary badges
                const isNewCourse = body.dataset.v340LastCourse !== String(courseCode || '');
                if (isNewCourse) {
                    body.dataset.v340LastCourse = String(courseCode || '');
                    const togAll = document.getElementById('v340-course-acc-toggle-all');
                    if (togAll) { togAll.dataset.expanded = '0'; togAll.textContent = 'פתח הכל ▾'; }
                    body.querySelectorAll('.v340-course-acc-card').forEach(c => {
                        const openDef = c.dataset.accKey === 'overview';
                        c.classList.toggle('is-open', openDef);
                        const h = c.querySelector('.v340-course-acc-header');
                        if (h) h.setAttribute('aria-expanded', openDef ? 'true' : 'false');
                    });
                }

                const c = (window.gameState && window.gameState.courses && courseCode) ? window.gameState.courses[courseCode] : null;
                const setMeta = (key, txt) => {
                    const el = document.getElementById(`v340-acc-meta-${key}`);
                    if (el) el.textContent = txt;
                };
                if (c) {
                    setMeta('overview', c.status === 'active' ? 'פעיל' : (c.status === 'mastered' ? 'הושלם' : ''));
                    setMeta('grades', c.grade ? `ציון ${c.grade}` : 'מחשבון ומגן');
                    setMeta('tasks', `${Array.isArray(c.tasks) ? c.tasks.length : 0} משימות`);
                    setMeta('schedule', c.semester ? window.semesterName(c.semester) : '');
                    const pBadge = document.getElementById('modal-prereqs-fulfillment-badge');
                    setMeta('prereqs', pBadge ? pBadge.textContent.trim() : '');
                }
            };

            const wrapOpenCourseDetails = () => {
                if (typeof window.openCourseDetails === 'function' && !window.openCourseDetails._v340Wrapped) {
                    const orig = window.openCourseDetails;
                    const wrapped = function(code, ...rest) {
                        const res = orig.call(this, code, ...rest);
                        try { window.initOrSyncV340CourseModalAccordions(code); } catch (e) { console.warn('[v340-acc]', e); }
                        return res;
                    };
                    wrapped._v340Wrapped = true;
                    window.openCourseDetails = wrapped;
                }
            };
            wrapOpenCourseDetails();
            setTimeout(wrapOpenCourseDetails, 400);
            setTimeout(wrapOpenCourseDetails, 1200);
        }

        // European DD/MM/YYYY Date Input Overlay (v3.2.21): ensures every <input type="date">
        // renders DD/MM/YYYY regardless of browser/Android OS locale while preserving ISO .value
        function initEuropeanDateInputs() {
            if (window._euDateInputsBound) return;
            window._euDateInputsBound = true;

            const proto = (typeof HTMLInputElement !== 'undefined' && HTMLInputElement.prototype)
                ? HTMLInputElement.prototype
                : null;
            const valueDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
            const disabledDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'disabled') : null;

            const formatEuDate = (rawVal) => {
                if (!rawVal) return '';
                if (typeof window.formatDateToDisplay === 'function') {
                    return window.formatDateToDisplay(rawVal);
                }
                const str = String(rawVal).trim();
                const ymd = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
                if (ymd) return `${ymd[3].padStart(2, '0')}/${ymd[2].padStart(2, '0')}/${ymd[1]}`;
                const dmy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
                if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${dmy[3]}`;
                return str;
            };

            const wrapDateInput = (input) => {
                if (!input || input.nodeType !== 1) return;
                if (input.tagName !== 'INPUT' || String(input.type || '').toLowerCase() !== 'date') return;
                if (input.classList.contains('notion-inline-date-input')) return;
                if (input.dataset.euDateBound === '1') return;
                if (!input.parentNode) return;
                if (input.parentNode.classList && input.parentNode.classList.contains('eu-date-input-wrap')) {
                    input.dataset.euDateBound = '1';
                    return;
                }

                input.dataset.euDateBound = '1';

                const wrap = document.createElement('div');
                wrap.className = 'eu-date-input-wrap';
                if (
                    input.style.width === '100%' ||
                    input.classList.contains('modal-input') ||
                    input.classList.contains('peek-date-input') ||
                    input.classList.contains('form-control') ||
                    input.closest('.day-modal-date-field, .peek-property-value')
                ) {
                    wrap.classList.add('is-full-width');
                }
                if (
                    input.classList.contains('quest-date-picker') ||
                    input.classList.contains('pem-date-picker')
                ) {
                    wrap.classList.add('is-compact');
                }
                wrap.setAttribute('lang', 'en-GB');

                const display = document.createElement('span');
                display.className = 'eu-date-display';
                display.setAttribute('aria-hidden', 'true');

                const textEl = document.createElement('span');
                textEl.className = 'eu-date-display-text';

                const iconEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                iconEl.setAttribute('class', 'eu-date-icon');
                iconEl.setAttribute('viewBox', '0 0 24 24');
                iconEl.innerHTML = '<use href="#i-calendar"/>';

                display.appendChild(textEl);
                display.appendChild(iconEl);

                input.parentNode.insertBefore(wrap, input);
                wrap.appendChild(display);
                wrap.appendChild(input);

                input.classList.add('eu-date-native-overlay');
                input.setAttribute('lang', 'en-GB');

                const syncDisplay = () => {
                    const currentVal = valueDesc && valueDesc.get ? valueDesc.get.call(input) : input.value;
                    const formatted = formatEuDate(currentVal);
                    textEl.textContent = formatted || 'DD/MM/YYYY';
                    wrap.classList.toggle('is-empty', !formatted);
                    const isDisabled = !!(disabledDesc && disabledDesc.get ? disabledDesc.get.call(input) : input.disabled);
                    wrap.classList.toggle('is-disabled', isDisabled);
                    wrap.dataset.euDateDisplay = formatted || 'DD/MM/YYYY';
                };

                wrap._syncEuDateDisplay = syncDisplay;
                input._syncEuDateDisplay = syncDisplay;

                if (valueDesc && valueDesc.configurable) {
                    try {
                        Object.defineProperty(input, 'value', {
                            configurable: true,
                            enumerable: true,
                            get() {
                                return valueDesc.get.call(this);
                            },
                            set(v) {
                                valueDesc.set.call(this, v == null ? '' : v);
                                syncDisplay();
                            }
                        });
                    } catch (e) {}
                }

                if (disabledDesc && disabledDesc.configurable) {
                    try {
                        Object.defineProperty(input, 'disabled', {
                            configurable: true,
                            enumerable: true,
                            get() {
                                return disabledDesc.get.call(this);
                            },
                            set(v) {
                                disabledDesc.set.call(this, !!v);
                                syncDisplay();
                            }
                        });
                    } catch (e) {}
                }

                input.addEventListener('input', syncDisplay);
                input.addEventListener('change', syncDisplay);
                input.addEventListener('click', () => {
                    if (input.disabled) return;
                    try {
                        if (typeof input.showPicker === 'function') input.showPicker();
                    } catch (e) {}
                });
                wrap.addEventListener('click', (e) => {
                    if (e.target === input || input.disabled) return;
                    try {
                        input.focus({ preventScroll: true });
                        if (typeof input.showPicker === 'function') input.showPicker();
                    } catch (err) {}
                });

                try {
                    if (typeof MutationObserver !== 'undefined') {
                        const attrObserver = new MutationObserver(syncDisplay);
                        attrObserver.observe(input, { attributes: true, attributeFilter: ['disabled', 'value'] });
                    }
                } catch (e) {}

                syncDisplay();
            };

            const scanDateInputs = (root = document) => {
                if (!root || root.nodeType !== 1 && root.nodeType !== 9) return;
                if (root.nodeType === 1 && root.tagName === 'INPUT' && String(root.type || '').toLowerCase() === 'date') {
                    wrapDateInput(root);
                    return;
                }
                const list = root.querySelectorAll ? root.querySelectorAll('input[type="date"]:not(.notion-inline-date-input)') : [];
                list.forEach(wrapDateInput);
            };

            window.refreshEuropeanDateInputs = scanDateInputs;
            scanDateInputs(document);

            try {
                if (typeof MutationObserver !== 'undefined' && document && document.body) {
                    const domDateObserver = new MutationObserver((mutations) => {
                        for (let i = 0; i < mutations.length; i++) {
                            const added = mutations[i].addedNodes;
                            if (!added || !added.length) continue;
                            for (let j = 0; j < added.length; j++) {
                                const node = added[j];
                                if (!node || node.nodeType !== 1) continue;
                                if (node.classList && node.classList.contains('eu-date-input-wrap')) continue;
                                if (node.tagName === 'INPUT' && String(node.type || '').toLowerCase() === 'date') {
                                    wrapDateInput(node);
                                } else if (node.querySelector && node.querySelector('input[type="date"]:not(.notion-inline-date-input)')) {
                                    scanDateInputs(node);
                                }
                            }
                        }
                    });
                    domDateObserver.observe(document.body, { childList: true, subtree: true });
                }
            } catch (e) {}
        }

        // Mobile Soft-Keyboard Layout Guard (v3.2.13 + v3.2.18): prevents fixed bottom nav/footer
        // from jumping into mid-screen, syncs --vv-height / --vv-offset-top, resets window scroll drift,
        // and scrolls focused inputs directly inside their modal/workspace container without root panning.
        function initMobileKeyboardLayoutGuard() {
            if (window._mobileKeyboardGuardBound) return;
            window._mobileKeyboardGuardBound = true;

            const NON_TEXT_TYPES = new Set([
                'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color', 'range', 'hidden', 'image',
                'date', 'time', 'datetime-local', 'month', 'week'
            ]);

            const isTextInputEl = (el) => {
                if (!el || el.nodeType !== 1) return false;
                const tag = (el.tagName || '').toUpperCase();
                if (tag === 'TEXTAREA') return !el.readOnly && !el.disabled;
                if (tag === 'INPUT') {
                    const type = String(el.type || 'text').toLowerCase();
                    return !NON_TEXT_TYPES.has(type) && !el.readOnly && !el.disabled;
                }
                if (el.isContentEditable) return true;
                return false;
            };

            const isMobileViewport = () => {
                const html = document.documentElement;
                if (html && (html.classList.contains('is-mobile-device') || html.classList.contains('is-iphone'))) return true;
                return typeof window !== 'undefined' && window.innerWidth <= 900;
            };

            const syncVvHeight = (open) => {
                const html = document.documentElement;
                if (!html || !html.style) return;
                const vvH = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 0;
                if (open && window.visualViewport) {
                    if (window.visualViewport.height > 0) {
                        html.style.setProperty('--vv-height', `${Math.round(window.visualViewport.height)}px`);
                    }
                    html.style.setProperty('--vv-offset-top', `${Math.max(0, Math.round(window.visualViewport.offsetTop || 0))}px`);
                    html.classList.toggle('mobile-keyboard-cramped', vvH > 0 && vvH <= 320);
                } else {
                    html.classList.remove('mobile-keyboard-cramped');
                    if (!open) {
                        html.style.removeProperty('--vv-height');
                        html.style.removeProperty('--vv-offset-top');
                    }
                }
            };

            const resetRootScrollDrift = () => {
                try {
                    const winX = window.scrollX || 0;
                    const docEl = document.documentElement;
                    const bodyEl = document.body;
                    if (docEl && (docEl.scrollLeft || 0) !== 0) docEl.scrollLeft = 0;
                    if (bodyEl && (bodyEl.scrollLeft || 0) !== 0) bodyEl.scrollLeft = 0;
                    if (winX !== 0) {
                        window.scrollTo(0, window.scrollY || 0);
                    }
                } catch (_) {}
            };

            if (!window._globalHorizontalRootLockBound) {
                window._globalHorizontalRootLockBound = true;
                window.addEventListener('scroll', () => {
                    if ((window.scrollX || 0) !== 0 || (document.documentElement && document.documentElement.scrollLeft !== 0) || (document.body && document.body.scrollLeft !== 0)) {
                        resetRootScrollDrift();
                    }
                }, { passive: true });
                document.addEventListener('focusin', () => {
                    setTimeout(resetRootScrollDrift, 0);
                    setTimeout(resetRootScrollDrift, 140);
                }, true);
            }

            let focusScrollTimerA = null;
            let focusScrollTimerB = null;
            let focusScrollTimerC = null;
            const scrollFocusedInputIntoContainer = (el) => {
                if (!el || !isMobileViewport() || !isTextInputEl(el)) return;
                const isCramped = document.documentElement.classList.contains('mobile-keyboard-cramped');
                const host = typeof el.closest === 'function'
                    ? el.closest(
                        isCramped
                            ? '#task-side-peek, .modal-content, .modal-card, .ttg-modal-content, .a11y-modal-card, .privacy-modal-card, .notion-icon-picker-card, .sem-dialog-card, .hud-workspace'
                            : '.day-modal-body, .modal-body, .peek-body, .attendance-modal-scroll, .a11y-body, .privacy-modal-body, #site-analytics-content, #task-side-peek, .modal-content, .hud-workspace'
                    )
                    : null;
                if (!host) return;
                try {
                    const elRect = el.getBoundingClientRect();
                    const hostRect = host.getBoundingClientRect();
                    if (hostRect.height > 0 && (elRect.top < hostRect.top + 8 || elRect.bottom > hostRect.bottom - 12)) {
                        const desiredOffset = Math.max(8, Math.min(44, (hostRect.height - elRect.height) * 0.25));
                        host.scrollTop = Math.max(0, Math.round(host.scrollTop + (elRect.top - hostRect.top) - desiredOffset));
                    }
                } catch (_) {}
            };

            const scheduleInputCentering = (el) => {
                if (focusScrollTimerA) clearTimeout(focusScrollTimerA);
                if (focusScrollTimerB) clearTimeout(focusScrollTimerB);
                if (focusScrollTimerC) clearTimeout(focusScrollTimerC);
                focusScrollTimerA = setTimeout(() => {
                    resetRootScrollDrift();
                    scrollFocusedInputIntoContainer(el);
                }, 30);
                focusScrollTimerB = setTimeout(() => {
                    resetRootScrollDrift();
                    scrollFocusedInputIntoContainer(el);
                }, 120);
                focusScrollTimerC = setTimeout(() => {
                    resetRootScrollDrift();
                    scrollFocusedInputIntoContainer(el);
                }, 280);
            };

            let blurTimer = null;
            const setKeyboardOpen = (open) => {
                const html = document.documentElement;
                const body = document.body;
                if (html) html.classList.toggle('mobile-keyboard-open', !!open);
                if (body) body.classList.toggle('mobile-keyboard-open', !!open);
                syncVvHeight(!!open);
            };

            document.addEventListener('focusin', (e) => {
                if (!isMobileViewport() || !isTextInputEl(e.target)) return;
                if (blurTimer) {
                    clearTimeout(blurTimer);
                    blurTimer = null;
                }
                setKeyboardOpen(true);
                scheduleInputCentering(e.target);
            }, true);

            document.addEventListener('focusout', () => {
                if (blurTimer) clearTimeout(blurTimer);
                blurTimer = setTimeout(() => {
                    const active = document.activeElement;
                    if (!isMobileViewport() || !isTextInputEl(active)) {
                        setKeyboardOpen(false);
                    }
                }, 120);
            }, true);

            if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
                let baselineHeight = Math.max(window.innerHeight || 0, window.visualViewport.height || 0);
                let vvResizeRaf = null;
                window.visualViewport.addEventListener('resize', () => {
                    if (!isMobileViewport()) {
                        setKeyboardOpen(false);
                        return;
                    }
                    const vvH = window.visualViewport.height || window.innerHeight;
                    if (vvH > baselineHeight) baselineHeight = vvH;
                    const keyboardLikelyOpen = (baselineHeight - vvH) > 130;
                    const focusedText = isTextInputEl(document.activeElement);
                    const nextOpen = keyboardLikelyOpen || focusedText;
                    setKeyboardOpen(nextOpen);
                    if (nextOpen) {
                        resetRootScrollDrift();
                        if (focusedText && !vvResizeRaf) {
                            vvResizeRaf = requestAnimationFrame(() => {
                                vvResizeRaf = null;
                                syncVvHeight(true);
                                resetRootScrollDrift();
                                scrollFocusedInputIntoContainer(document.activeElement);
                            });
                        }
                    }
                });
                window.visualViewport.addEventListener('scroll', () => {
                    if (!isMobileViewport()) return;
                    if ((document.body && document.body.classList.contains('mobile-keyboard-open')) || isTextInputEl(document.activeElement)) {
                        resetRootScrollDrift();
                    }
                });
            }
        }

        // Monitor any opening modals to attach reading progress bar
        let modalObserverRaf = null;
        const isModalContainer = (el) => {
            if (!el || el.nodeType !== 1) return false;
            if (el.id === 'task-side-peek') return true;
            if (el.classList && (el.classList.contains('modal-overlay') || el.classList.contains('modal-backdrop'))) return true;
            if (el.id && (el.id.endsWith('-modal') || el.id.startsWith('modal-'))) return true;
            return false;
        };
        const observer = new MutationObserver((mutations) => {
            let relevant = false;
            for (let i = 0; i < mutations.length && !relevant; i++) {
                const m = mutations[i];
                if (m.type === 'attributes') {
                    if (isModalContainer(m.target)) {
                        relevant = true;
                    }
                } else if (m.addedNodes && m.addedNodes.length) {
                    for (let j = 0; j < m.addedNodes.length; j++) {
                        const n = m.addedNodes[j];
                        if (n.nodeType !== 1) continue;
                        if (n.classList && n.classList.contains('modal-reading-progress-bar')) continue;
                        if (isModalContainer(n) || (n.classList && (n.classList.contains('modal-body') || n.classList.contains('modal-content')))) {
                            relevant = true;
                            break;
                        }
                    }
                    if (!relevant && m.target && m.target.nodeType === 1 && m.target.closest) {
                        const openHost = m.target.closest('.modal-overlay.active, .modal-backdrop.active, [id$="-modal"].active, [id^="modal-"]');
                        if (openHost && !openHost.querySelector('.modal-reading-progress-bar')) {
                            relevant = true;
                        }
                    }
                }
            }
            if (!relevant || modalObserverRaf) return;
            modalObserverRaf = requestAnimationFrame(() => {
                modalObserverRaf = null;
                const openModals = document.querySelectorAll(
                    '.modal-overlay.active, .modal-overlay[style*="display: flex"], .modal-backdrop.active, .modal-backdrop[style*="display: flex"], [id$="-modal"].active, [id^="modal-"].active, [id^="modal-"][style*="display: flex"]'
                );
                openModals.forEach(modal => {
                    const body = modal.querySelector('.modal-body');
                    let progress = modal.querySelector('.modal-reading-progress-bar');
                    if (body && !progress) {
                        progress = document.createElement('div');
                        progress.className = 'modal-reading-progress-bar';
                        modal.querySelector('.modal-content')?.prepend(progress);
                    }
                    if (body && progress && !body._hasProgressHandler) {
                        body._hasProgressHandler = true;
                        attachModalScrollProgress(body, progress);
                        UiMotionPromptsSuite.attachEdgeRubberBand(body, 'y');
                    }
                });
            });
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
        initDialogFocusManagement();
    }

    const WINDOW_SELECTOR = '.modal-overlay, .modal-backdrop, .a11y-modal-overlay, .privacy-modal-overlay, .planner-export-modal, #notif-drawer-overlay, #task-side-peek, #command-palette-modal, #course-comparison-modal, #academic-faq-modal, #modal-help-overlay, [id$="-modal"]';
    const DIALOG_SELECTOR = '.modal-overlay, .modal-backdrop, #notif-drawer-overlay, #task-side-peek';

    function isWindowOpen(el) {
        if (!el || !el.isConnected) return false;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        if (el.id === 'notif-drawer-overlay') return true;
        if (el.id === 'task-side-peek') return el.classList.contains('active');
        const inlineDisplay = el.style && el.style.display;
        return el.classList.contains('active') || inlineDisplay === 'flex' || inlineDisplay === 'block';
    }

    function getTopmostOpenWindow() {
        const candidates = Array.from(document.querySelectorAll(WINDOW_SELECTOR)).filter(isWindowOpen);
        const topLevel = candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));
        if (!topLevel.length) return null;
        topLevel.sort((a, b) => {
            const za = parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
            const zb = parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
            if (za !== zb) return za - zb;
            const pos = a.compareDocumentPosition(b);
            if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
            if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
            return (a._dialogOpenedSeq || 0) - (b._dialogOpenedSeq || 0);
        });
        return topLevel[topLevel.length - 1];
    }

    function closeSingleWindow(el) {
        if (!el) return;
        const byId = {
            'privacy-policy-modal': () => window.closePrivacyPolicyModal && window.closePrivacyPolicyModal(),
            'task-move-modal': () => window.closeTaskMoveModal && window.closeTaskMoveModal(),
            'command-palette-modal': () => window.closeCommandPalette && window.closeCommandPalette(),
            'modal-attendance-hub': () => (window.AttendanceHub && typeof window.AttendanceHub.close === 'function') ? window.AttendanceHub.close() : el.remove(),
            'notif-drawer-overlay': () => (typeof window.closeNotificationDrawer === 'function') ? window.closeNotificationDrawer() : document.getElementById('btn-close-notif-drawer')?.click(),
            'task-side-peek': () => (typeof window.closeTaskSidePeek === 'function') ? window.closeTaskSidePeek() : el.classList.remove('active'),
            'course-comparison-modal': () => window.closeCourseComparisonModal && window.closeCourseComparisonModal(),
            'academic-faq-modal': () => window.closeFaqModal && window.closeFaqModal(),
            'keyboard-shortcuts-modal': () => window.closeKeyboardShortcutsModal && window.closeKeyboardShortcutsModal(),
            'tutorial-hub-modal': () => window.closeTutorialHubModal && window.closeTutorialHubModal(),
            'direct-download-modal': () => window.closeDownloadModal && window.closeDownloadModal(),
            'site-analytics-modal': () => window.SiteAnalytics && window.SiteAnalytics.closeModal && window.SiteAnalytics.closeModal(),
            'auth-modal': () => window.AuthSync && window.AuthSync.closeAuthModal && window.AuthSync.closeAuthModal(),
            'accessibility-modal': () => window.closeAccessibilityModal && window.closeAccessibilityModal(),
            'analytics-modal': () => window.closeAnalyticsModal && window.closeAnalyticsModal()
        };
        if (byId[el.id]) {
            byId[el.id]();
            return;
        }
        const closeBtn = el.querySelector('.modal-close, .export-modal-close, .a11y-close-btn, [data-dismiss="modal"]');
        if (closeBtn) {
            closeBtn.click();
            return;
        }
        el.classList.remove('active');
        el.style.display = 'none';
    }

    let _dialogFocusInitialized = false;
    function initDialogFocusManagement() {
        if (_dialogFocusInitialized || !document.body) return;
        _dialogFocusInitialized = true;
        const openStack = []; // [{ el, opener }]
        let openSeq = 0;
        let syncRafId = 0;
        const NON_TEXT_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);
        const isTouchDevice = () => {
            if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
            const html = document.documentElement;
            return !!(html && (html.classList.contains('is-mobile-device') || html.classList.contains('is-iphone')));
        };
        const isTextInput = (el) => {
            if (!el) return false;
            if (el.isContentEditable) return true;
            const tag = (el.tagName || '').toUpperCase();
            if (tag === 'TEXTAREA') return true;
            if (tag === 'INPUT') return !NON_TEXT_INPUT_TYPES.has(String(el.type || 'text').toLowerCase());
            return false;
        };
        const isDialogOpen = (el) => {
            if (!el || !el.isConnected) return false;
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none') return false;
            if (el.id === 'notif-drawer-overlay') return true;
            if (el.id === 'task-side-peek') return el.classList.contains('active');
            const display = el.style && el.style.display;
            return el.classList.contains('active') || display === 'flex' || display === 'block';
        };
        const focusIntoDialog = (el) => {
            if (!isDialogOpen(el) || el.contains(document.activeElement)) return;
            const target = el.querySelector('[role="dialog"]') || el;
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            try { target.focus({ preventScroll: true }); } catch (_) {}
        };
        const hasRelevantMutation = (records) => {
            for (let i = 0; i < records.length; i++) {
                const m = records[i];
                if (m.type === 'attributes') {
                    if (m.target && m.target.nodeType === 1 && m.target.matches(DIALOG_SELECTOR)) return true;
                } else if (m.type === 'childList') {
                    for (let j = 0; j < m.addedNodes.length; j++) {
                        const n = m.addedNodes[j];
                        if (n && n.nodeType === 1 && (n.matches(DIALOG_SELECTOR) || n.querySelector(DIALOG_SELECTOR))) return true;
                    }
                    for (let j = 0; j < m.removedNodes.length; j++) {
                        const n = m.removedNodes[j];
                        if (n && n.nodeType === 1 && (n.matches(DIALOG_SELECTOR) || n.querySelector(DIALOG_SELECTOR))) return true;
                    }
                }
            }
            return false;
        };
        const syncDialogs = () => {
            syncRafId = 0;
            // Remove closed or disconnected dialogs from stack and restore focus to opener
            for (let i = openStack.length - 1; i >= 0; i--) {
                const entry = openStack[i];
                if (!isDialogOpen(entry.el)) {
                    openStack.splice(i, 1);
                    const opener = entry.opener;
                    const active = document.activeElement;
                    const skipTouchKeyboard = isTouchDevice() && isTextInput(opener);
                    if (!skipTouchKeyboard && opener && opener.isConnected && typeof opener.focus === 'function' && (!active || active === document.body || entry.el.contains(active))) {
                        try { opener.focus({ preventScroll: true }); } catch (_) {}
                    }
                }
            }
            // Detect newly opened dialogs
            document.querySelectorAll(DIALOG_SELECTOR).forEach((el) => {
                if (!isDialogOpen(el)) return;
                if (openStack.some((entry) => entry.el === el)) return;
                const active = document.activeElement;
                const opener = (active && active !== document.body && !el.contains(active)) ? active : null;
                el._dialogOpenedSeq = ++openSeq;
                openStack.push({ el, opener });
                if (!el.contains(active)) {
                    focusIntoDialog(el);
                }
            });
        };
        const scheduleSync = () => {
            if (syncRafId) return;
            syncRafId = requestAnimationFrame(syncDialogs);
        };
        const focusObserver = new MutationObserver((records) => {
            if (hasRelevantMutation(records)) scheduleSync();
        });
        focusObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
        syncDialogs();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAllEnhancements);
    } else {
        initAllEnhancements();
    }

})(window, document);
