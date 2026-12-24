// One icon set for the whole app. Emoji look different on every device, so the ones listed here are shown as icons instead.
// The drawings are in the list at the top of index.html. Emoji that are not listed stay as they are.
// New code can write an emoji in its text as before, or use uiIcon(name) in app.js. Only the page changes: saved data, exports and phone notifications keep their emoji.
(function(root) {
    const ICONS = {
        keyboard: '⌨',
        text: '🔤',
        hint: '💡',
        calendar: '📅',
        week: '📆',
        'cal-manage': '🗓',
        day: '🌞',
        warning: '⚠ 💥',
        degree: '🎓',
        exam: '✍',
        moodle: 'Ⓜ',
        grades: '📃',
        syllabus: '🧾',
        ai: '✨ 🌟',
        energy: '⚡ ⚛ ⚔',
        homework: '📝 📄 📜',
        history: '🕰',
        target: '🎯',
        waiting: '⏳ ⌛',
        refresh: '🔄 🔁 ↻',
        board: '📋',
        launch: '🚀',
        place: '📍 🚩',
        check: '✅ ✔',
        books: '📚 📘 📕',
        add: '➕',
        chart: '📊',
        book: '📖',
        guide: '📓',
        trash: '🗑',
        alarm: '⏰',
        search: '🔍',
        pin: '📌',
        settings: '⚙ 🎚',
        generator: '🎛',
        clock: '🕒 🕐 🕘',
        class: '🏫 👨\u200d🏫 🧑\u200d🏫 👨 🧑',
        no: '❌ ✖',
        sport: '🏃 ⚽ 🏊',
        drawing: '📐',
        project: '📏',
        lock: '🔒 🔐',
        unlock: '🔓',
        shield: '🛡',
        computer: '👨\u200d💻 💻 🖥',
        anchor: '⚓',
        rest: '🏖',
        summer: '☀',
        save: '💾',
        critical: '🔥',
        tools: '🛠 🔧 🔨 🪛 ⚒ 🧰',
        star: '⭐',
        lab: '🧪 🔬',
        faculty: '🏛 🏢',
        rights: '⚖',
        phone: '📱 📲 📞 📴',
        web: '🌐 🌍',
        import: '📥 ⬇',
        export: '📤',
        tour: '🧭',
        reserve: '🪖 🇮🇱',
        medal: '🎖 🏅 💯',
        trophy: '🏆 👑',
        link: '🔗',
        midterm: '⏱',
        numbers: '🔢 🧮',
        finish: '🏁',
        edit: '✏ ✒',
        culture: '🎭',
        bell: '🔔',
        news: '📢',
        growth: '📈',
        copy: '⧉',
        attendance: '🙋',
        'office-hours': '🗣',
        compare: '🆚',
        mechanics: '🧲',
        cards: '🎴',
        chip: '📟',
        fit: '⛶',
        sort: '⇅',
        people: '👥',
        person: '👤 👋',
        blocked: '⛔ 🚫 🛑',
        watch: '⌚',
        morning: '🌅 🌉',
        folder: '📁 📂 🗂 🗄',
        camera: '📸 📷',
        key: '🔑',
        marks: '📑',
        question: '❓ 🤔',
        select: '☑',
        break: '🥪 ☕',
        robot: '🤖',
        info: 'ℹ',
        doctor: '🩺',
        share: '🍩',
        random: '🎲',
        box: '📦',
        tag: '🏷',
        work: '💼',
        palette: '🎨',
        video: '📹 📺 🎬',
        puzzle: '🧩',
        cloud: '☁',
        urgent: '🚨',
        calm: '🧘',
        forecast: '🔮',
        brain: '🧠',
        plug: '🔌',
        tree: '🌳 🕸',
        broom: '🧹',
        move: '🚚 ⇄',
        travel: '🚗',
        bug: '🐛',
        access: '♿',
        chat: '💬',
        moon: '🌙 🕯 🌓',
        printer: '🖨',
        eye: '👀 👁',
        exit: '🚪',
        top: '🔝',
        image: '🖼',
        map: '🗺',
        mail: '✉',
        cut: '✂',
        open: '🔲 🪟',
        english: '🇬🇧',
        celebrate: '🎉',
        cheesefork: '🧀',
        apple: '🍏 🍎',
        race: '🏎',
        weights: '🏋',
        'empty-box': '⬜',
        pointer: '👈 👇',
        like: '👍',
        candles: '🕎',
        camp: '⛺',
        season: '🌱 🌾',
        wine: '🍷',
        'minus-circle': '➖',
        switch: '🔘',
        pause: '⏸',
        layers: '🧱',
        sleep: '💤',
        planet: '🪐',
        hand: '✋',
        back: '↩',
        restart: '↺',
        tick: '✓',
        cross: '✕ ✗',
        external: '↗',
        'menu-v': '⋮',
        'menu-h': '⋯',
        menu: '☰',
        bookmark: '☆',
        'bookmark-full': '★',
        down: '▾ ▼',
        up: '▴ ▲',
        left: '◀',
        right: '▶',
        feather: '🕊'
    };
    // Signs that are also ordinary text: only a button that holds nothing else, or a plus that opens its text, gets the icon
    const SIGNS = { '+': 'plus', '×': 'cross', '-': 'minus', '−': 'minus' };
    const DOTS = { '🔴': '#ef4444', '🟠': '#f97316', '🟡': '#eab308', '🟢': '#10b981', '🔵': '#3b82f6', '⚪': '#cbd5e1' };
    const TONES = { check: 'good', no: 'bad', blocked: 'bad', urgent: 'bad', warning: 'warn', critical: 'warn', star: 'warn', trophy: 'warn', celebrate: 'warn' };

    const SMALL = ['plus', 'minus', 'cross', 'tick', 'external', 'down', 'up', 'left', 'right']; // plain signs, as small as the text sign they replace

    const iconOf = {};
    Object.keys(ICONS).forEach(name => ICONS[name].split(' ').forEach(e => { iconOf[e] = name; }));
    const listed = [...Object.keys(iconOf), ...Object.keys(DOTS)].sort((a, b) => b.length - a.length);
    // A listed emoji that is part of a longer one (a profession or a skin tone) is left alone
    const PATTERN = new RegExp('(?<!\\u200D)(' + listed.join('|') + ')\\uFE0F?(?!\\u200D|[\\u{1F3FB}-\\u{1F3FF}])', 'gu');
    const FIRST = new RegExp(PATTERN.source, 'u');
    const MAYBE = new RegExp(PATTERN.source + '|[-+×−]', 'u');
    const SKIP = 'svg, script, style, noscript, option, textarea, [contenteditable="true"], [data-keep-emoji]';

    const icon = name => `<svg class="ico${TONES[name] ? ' is-' + TONES[name] : SMALL.includes(name) ? ' is-sign' : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
    const markup = emoji => DOTS[emoji]
        ? `<i class="ico-dot" style="background: ${DOTS[emoji]};"></i>`
        : icon(iconOf[emoji]);

    function convertText(node) {
        const text = node.data;
        const option = FIRST.test(text) && node.parentElement && node.parentElement.closest('option[value]');
        if (option) { // a dropdown can't show drawings, so its rows keep only the words and the colored dots
            const words = text.replace(PATTERN, (all, emoji) => DOTS[emoji] ? all : '').replace(/^\s+/, '');
            if (words.trim() && words !== text) node.data = words;
            return;
        }
        const sign = SIGNS[text.trim()] || (/^\s*\+\s*[א-ת]/.test(text) ? 'plus' : '');
        if (!sign && !FIRST.test(text) || !node.parentElement || node.parentElement.closest(SKIP)) return;
        if (sign && !node.parentElement.closest('button, a, [role="button"]')) return;
        // One wrapper, so that rows, columns and line heights treat the result like the text it replaces
        const wrapper = document.createElement('ico-text');
        if (sign) wrapper.innerHTML = icon(sign);
        (sign ? text.replace(/^\s*[-+×−]/, '') : text).split(PATTERN).forEach((part, i) => { // every second part is an emoji
            if (i % 2) wrapper.insertAdjacentHTML('beforeend', markup(part));
            else if (part) wrapper.append(part);
        });
        node.replaceWith(wrapper);
    }

    function convert(node) {
        if (node.nodeType === 3) { convertText(node); return; }
        if (node.nodeType !== 1 || !MAYBE.test(node.textContent)) return;
        const walker = document.createTreeWalker(node, 4), found = [];
        while (walker.nextNode()) if (MAYBE.test(walker.currentNode.data)) found.push(walker.currentNode);
        found.forEach(convertText);
    }

    function start() {
        convert(document.body);
        // Runs before the browser draws the change, so the emoji never flashes
        new MutationObserver(changes => changes.forEach(c => {
            if (c.type === 'characterData') convert(c.target);
            else c.addedNodes.forEach(convert);
        })).observe(document.body, { subtree: true, childList: true, characterData: true });
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = { ICONS, SIGNS, PATTERN };
    else if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
})(this);
