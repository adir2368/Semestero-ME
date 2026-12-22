// Accessibility (תפריט נגישות) Controller - IS 5568 / WCAG 2.1 AA
(function() {
    'use strict';

    const A11Y_STORAGE_KEY = 'semestero_a11y_prefs';

    let currentPrefs = {
        largeText: false,
        highContrast: false,
        lightMode: false,
        grayscale: false,
        highlightLinks: false,
        readableFont: false,
        stopAnimations: false
    };

    function loadPrefs() {
        try {
            const saved = localStorage.getItem(A11Y_STORAGE_KEY);
            if (saved) {
                currentPrefs = Object.assign(currentPrefs, JSON.parse(saved));
            }
        } catch (e) {}
    }

    function savePrefs() {
        try {
            localStorage.setItem(A11Y_STORAGE_KEY, JSON.stringify(currentPrefs));
        } catch (e) {}
    }

    function applyA11yClasses() {
        const root = document.documentElement;
        const body = document.body;

        const toggleClass = (cls, cond) => {
            if (root) root.classList.toggle(cls, cond);
            if (body) body.classList.toggle(cls, cond);
        };

        toggleClass('a11y-large-text', !!currentPrefs.largeText);
        toggleClass('a11y-high-contrast', !!currentPrefs.highContrast);
        toggleClass('a11y-light-mode', !!currentPrefs.lightMode);
        toggleClass('a11y-grayscale', !!currentPrefs.grayscale);
        toggleClass('a11y-highlight-links', !!currentPrefs.highlightLinks);
        toggleClass('a11y-readable-font', !!currentPrefs.readableFont);
        toggleClass('a11y-stop-animations', !!currentPrefs.stopAnimations);

        // Update active class on buttons
        updateButtonStates();
    }

    function updateButtonStates() {
        const mapping = {
            'a11y-btn-large-text': currentPrefs.largeText,
            'a11y-btn-contrast': currentPrefs.highContrast,
            'a11y-btn-light-mode': currentPrefs.lightMode,
            'a11y-btn-grayscale': currentPrefs.grayscale,
            'a11y-btn-links': currentPrefs.highlightLinks,
            'a11y-btn-font': currentPrefs.readableFont,
            'a11y-btn-anim': currentPrefs.stopAnimations
        };

        for (const [id, val] of Object.entries(mapping)) {
            const btn = document.getElementById(id);
            if (btn) {
                btn.classList.toggle('active', !!val);
                btn.setAttribute('aria-pressed', !!val);
            }
        }
    }

    function setupEventListeners() {
        const triggerBtn = document.getElementById('btn-accessibility-trigger');
        const modal = document.getElementById('accessibility-modal');
        const closeBtn = document.getElementById('a11y-close-btn');
        const resetBtn = document.getElementById('a11y-btn-reset');

        if (triggerBtn && modal) {
            triggerBtn.addEventListener('click', () => {
                modal.style.display = 'flex';
                modal.classList.add('active');
                modal.setAttribute('aria-hidden', 'false');
            });
        }

        if (closeBtn && modal) {
            closeBtn.addEventListener('click', () => {
                modal.classList.remove('active');
                modal.style.display = 'none';
                modal.setAttribute('aria-hidden', 'true');
            });
        }

        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.classList.remove('active');
                    modal.style.display = 'none';
                    modal.setAttribute('aria-hidden', 'true');
                }
            });
        }

        // Toggles
        const runThemeWipe = (e, btn, applyFn) => {
            const prefersReduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            const canTransition = typeof document.startViewTransition === 'function'
                && !currentPrefs.stopAnimations
                && !prefersReduced;
            if (!canTransition) {
                applyFn();
                return;
            }
            const rect = btn && typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
            const hasClickCoords = e && typeof e.clientX === 'number' && typeof e.clientY === 'number' && (e.clientX > 0 || e.clientY > 0);
            const x = hasClickCoords
                ? e.clientX
                : (rect ? rect.left + rect.width / 2 : (window.innerWidth || 1000) / 2);
            const y = hasClickCoords
                ? e.clientY
                : (rect ? rect.top + rect.height / 2 : (window.innerHeight || 800) / 2);
            const maxRadius = Math.hypot(
                Math.max(x, (window.innerWidth || 1000) - x),
                Math.max(y, (window.innerHeight || 800) - y)
            );
            const root = document.documentElement;
            if (root && root.style) {
                root.style.setProperty('--theme-wipe-x', `${x.toFixed(1)}px`);
                root.style.setProperty('--theme-wipe-y', `${y.toFixed(1)}px`);
                root.style.setProperty('--theme-wipe-r', `${Math.ceil(maxRadius)}px`);
            }
            if (root && root.classList) root.classList.add('ui-theme-wiping');
            let vt;
            try {
                vt = document.startViewTransition(() => {
                    applyFn();
                });
            } catch (_) {
                if (root && root.classList) root.classList.remove('ui-theme-wiping');
                applyFn();
                return;
            }
            if (vt && vt.ready && typeof vt.ready.then === 'function') {
                vt.ready.then(() => {
                    if (root && typeof root.animate === 'function') {
                        root.animate(
                            {
                                clipPath: [
                                    `circle(0px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`,
                                    `circle(${Math.ceil(maxRadius)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`
                                ]
                            },
                            {
                                duration: 460,
                                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                                pseudoElement: '::view-transition-new(root)'
                            }
                        );
                    }
                }).catch(() => {});
            }
            if (vt && vt.finished && typeof vt.finished.finally === 'function') {
                vt.finished.finally(() => {
                    if (root && root.classList) root.classList.remove('ui-theme-wiping');
                });
            } else if (root && root.classList) {
                root.classList.remove('ui-theme-wiping');
            }
        };

        const bindToggle = (id, key) => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('click', (e) => {
                    const nextVal = !currentPrefs[key];
                    currentPrefs[key] = nextVal;
                    if (key === 'lightMode' && nextVal) currentPrefs.highContrast = false;
                    if (key === 'highContrast' && nextVal) currentPrefs.lightMode = false;
                    savePrefs();
                    if (key === 'lightMode' || key === 'highContrast') {
                        runThemeWipe(e, el, applyA11yClasses);
                    } else {
                        applyA11yClasses();
                    }
                });
            }
        };

        bindToggle('a11y-btn-large-text', 'largeText');
        bindToggle('a11y-btn-contrast', 'highContrast');
        bindToggle('a11y-btn-light-mode', 'lightMode');
        bindToggle('a11y-btn-grayscale', 'grayscale');
        bindToggle('a11y-btn-links', 'highlightLinks');
        bindToggle('a11y-btn-font', 'readableFont');
        bindToggle('a11y-btn-anim', 'stopAnimations');

        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                currentPrefs = {
                    largeText: false,
                    highContrast: false,
                    lightMode: false,
                    grayscale: false,
                    highlightLinks: false,
                    readableFont: false,
                    stopAnimations: false
                };
                savePrefs();
                applyA11yClasses();
            });
        }
    }

    // Init on DOM ready
    loadPrefs();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            applyA11yClasses();
            setupEventListeners();
        });
    } else {
        applyA11yClasses();
        setupEventListeners();
    }

    window.openAccessibilityModal = function() {
        const modal = document.getElementById('accessibility-modal');
        if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
        }
    };
    window.closeAccessibilityModal = function() {
        const modal = document.getElementById('accessibility-modal');
        if (modal) {
            modal.classList.remove('active');
            modal.style.display = 'none';
            modal.setAttribute('aria-hidden', 'true');
        }
    };
})();
