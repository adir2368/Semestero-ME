/**
 * Semestero ME - AI answer renderer.
 * 1. Turns the Markdown + LaTeX that AI models return into safe HTML with real equations (KaTeX, loaded on first use).
 * 2. Turns Pangea's already-drawn MathJax formulas back into LaTeX, so the AI can read what the student selected.
 */
(function (global) {
    'use strict';

    const KATEX_BASE = 'https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/';
    const KATEX_JS_SRI = 'sha256-+hQEmLjPyDAsvl58sb28H5Urw4s/oljt4J5z7b+adLw=';
    const KATEX_CSS_SRI = 'sha256-AOCwlBcbB/WEIgdfRptP6sKy97zhruyUPAjaTWl/Tc8=';
    const HEBREW = /[\u0590-\u05FF]/;
    let katexPromise = null;

    function escapeHtml(s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function loadKatex() {
        if (global.katex) return Promise.resolve(global.katex);
        if (katexPromise) return katexPromise;
        const add = (tag, props) => new Promise((resolve, reject) => {
            const el = document.createElement(tag);
            Object.assign(el, props, { crossOrigin: 'anonymous' });
            el.onload = resolve;
            el.onerror = () => { el.remove(); reject(new Error('KaTeX unavailable')); };
            document.head.appendChild(el);
        });
        katexPromise = Promise.all([
            add('link', { rel: 'stylesheet', href: KATEX_BASE + 'katex.min.css', integrity: KATEX_CSS_SRI }),
            add('script', { src: KATEX_BASE + 'katex.min.js', integrity: KATEX_JS_SRI })
        ]).then(() => global.katex).catch((err) => {
            katexPromise = null; // offline now, allow another try later
            throw err;
        });
        return katexPromise;
    }

    // ---------------- Markdown -> HTML ----------------
    function toHtml(source) {
        const stash = [];
        const keep = (html) => { stash.push(html); return `\u0001${stash.length - 1}\u0002`; };
        const math = (tex, display) => keep(`<span class="sm-math${display ? ' sm-math-block' : ''}" dir="ltr" data-tex="${escapeHtml(tex.trim())}">${escapeHtml(tex.trim())}</span>`);

        let s = String(source === null || source === undefined ? '' : source).replace(/[\u0001\u0002]/g, '').replace(/\r\n?/g, '\n');

        // Protect code and formulas before any Markdown rule can touch their * _ and | characters
        s = s.replace(/(^|\n)[ \t]*```[^\n]*\n([\s\S]*?)(?:\n[ \t]*```(?=\s|$)|$)/g, (_, pre, code) => `${pre}${keep(`<pre class="sm-code" dir="ltr"><code>${escapeHtml(code)}</code></pre>`)}`);
        s = s.replace(/`([^`\n]+)`/g, (_, code) => keep(`<code class="sm-code-inline" dir="ltr">${escapeHtml(code)}</code>`));
        s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => math(t, true));
        s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => math(t, true));
        s = s.replace(/\\begin\{(equation|align|gather|aligned|cases|[pbv]?matrix)(\*?)\}[\s\S]+?\\end\{\1\2\}/g, (t) => math(t, true));
        s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => math(t, false));
        s = s.replace(/\$((?:\\.|[^$\\\n])+)\$(?!\d)/g, (m, t) => {
            const padded = /^\s|\s$/.test(t);
            return padded && !/[\\^_=]/.test(t) ? m : math(t, false); // "$5 and $6" is money, not a formula
        });

        s = escapeHtml(s);

        const inline = (t) => t
            .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
            .replace(/\*\*\*([^\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
            .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
            .replace(/(^|[\s(])__([^\n]+?)__(?=[\s).,:;!?]|$)/g, '$1<strong>$2</strong>')
            .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
            .replace(/(^|[\s(])_(?!\s)([^_\n]+?)_(?=[\s).,:;!?]|$)/g, '$1<em>$2</em>')
            .replace(/~~([^\n]+?)~~/g, '<del>$1</del>');

        const LIST = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
        const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
        const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));

        function blocks(lines) {
            const out = [];
            let para = [];
            const flush = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                let m;
                if (!line.trim()) { flush(); continue; }
                if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/))) {
                    flush();
                    const level = Math.min(6, m[1].length + 2);
                    out.push(`<h${level}>${inline(m[2])}</h${level}>`);
                    continue;
                }
                if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
                if (/^\s*&gt;/.test(line)) {
                    flush();
                    const quote = [];
                    while (i < lines.length && /^\s*&gt;/.test(lines[i])) quote.push(lines[i++].replace(/^\s*&gt;\s?/, ''));
                    i--;
                    out.push(`<blockquote>${blocks(quote)}</blockquote>`);
                    continue;
                }
                if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && lines[i + 1].includes('|') && TABLE_SEP.test(lines[i + 1])) {
                    flush();
                    let html = `<div class="sm-table"><table><thead><tr>${cells(line).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>`;
                    i += 2;
                    while (i < lines.length && lines[i].includes('|') && lines[i].trim()) html += `<tr>${cells(lines[i++]).map((c) => `<td>${c}</td>`).join('')}</tr>`;
                    i--;
                    out.push(html + '</tbody></table></div>');
                    continue;
                }
                if ((m = line.match(LIST))) {
                    flush();
                    const base = m[1].length;
                    const ordered = /\d/.test(m[2]);
                    const start = ordered ? parseInt(m[2], 10) : 1;
                    const items = [];
                    while (i < lines.length) {
                        const cur = lines[i];
                        const li = cur.match(LIST);
                        if (li && li[1].length <= base + 1) {
                            if (li[1].length < base || /\d/.test(li[2]) !== ordered) break;
                            items.push([li[3]]);
                        } else if (!cur.trim()) {
                            // A blank line ends the list unless the next line continues it
                            const next = lines[i + 1];
                            const nextLi = next && next.match(LIST);
                            if (!next || !(/^\s{2,}\S/.test(next) || (nextLi && nextLi[1].length === base && /\d/.test(nextLi[2]) === ordered))) break;
                            items[items.length - 1].push('');
                        } else if (li || /^\s{2,}/.test(cur)) {
                            items[items.length - 1].push(cur);
                        } else break;
                        i++;
                    }
                    i--;
                    const body = items.map((it) => {
                        const rest = it.slice(1);
                        const indents = rest.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length);
                        const cut = indents.length ? Math.min(...indents) : 0;
                        const tail = rest.map((l) => l.slice(cut));
                        return `<li>${inline(it[0])}${tail.some((l) => l.trim()) ? blocks(tail) : ''}</li>`;
                    }).join('');
                    out.push(ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>${body}</ol>` : `<ul>${body}</ul>`);
                    continue;
                }
                para.push(line.trim());
            }
            flush();
            return out.join('');
        }

        let html = blocks(s.split('\n'));
        for (let pass = 0; pass < 3 && html.includes('\u0001'); pass++) {
            html = html.replace(/\u0001(\d+)\u0002/g, (_, n) => stash[Number(n)]);
        }
        return html;
    }

    function drawMath(root) {
        const nodes = Array.from(root.querySelectorAll('.sm-math:not([data-drawn])'));
        if (!nodes.length) return Promise.resolve();
        return loadKatex().then((katex) => {
            nodes.forEach((el) => {
                try {
                    katex.render(el.dataset.tex, el, { displayMode: el.classList.contains('sm-math-block'), throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500 });
                    el.dataset.drawn = '1';
                } catch (_) { el.textContent = el.dataset.tex; }
            });
        }).catch(() => {}); // offline: the LaTeX source stays visible, left to right
    }

    function renderInto(el, text) {
        if (!el) return Promise.resolve();
        const src = String(text === null || text === undefined ? '' : text);
        el.classList.add('sm-rich');
        el.dir = !HEBREW.test(src) && /[A-Za-z]{3}/.test(src.replace(/\$[^$]*\$/g, '')) ? 'ltr' : 'rtl';
        el.innerHTML = toHtml(src);
        return drawMath(el);
    }

    // ---------------- MathJax (CHTML) -> LaTeX ----------------
    const TEX_CHARS = {
        'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'ε': '\\varepsilon', 'ϵ': '\\epsilon', 'ζ': '\\zeta', 'η': '\\eta', 'θ': '\\theta', 'ϑ': '\\vartheta',
        'ι': '\\iota', 'κ': '\\kappa', 'λ': '\\lambda', 'μ': '\\mu', 'ν': '\\nu', 'ξ': '\\xi', 'π': '\\pi', 'ρ': '\\rho', 'ϱ': '\\varrho', 'σ': '\\sigma', 'ς': '\\varsigma',
        'τ': '\\tau', 'υ': '\\upsilon', 'φ': '\\varphi', 'ϕ': '\\phi', 'χ': '\\chi', 'ψ': '\\psi', 'ω': '\\omega',
        'Γ': '\\Gamma', 'Δ': '\\Delta', 'Θ': '\\Theta', 'Λ': '\\Lambda', 'Ξ': '\\Xi', 'Π': '\\Pi', 'Σ': '\\Sigma', 'Υ': '\\Upsilon', 'Φ': '\\Phi', 'Ψ': '\\Psi', 'Ω': '\\Omega',
        '∂': '\\partial', '∇': '\\nabla', '∞': '\\infty', '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '±': '\\pm', '∓': '\\mp',
        '×': '\\times', '⋅': '\\cdot', '·': '\\cdot', '÷': '\\div', '∗': '*', '≤': '\\le', '≥': '\\ge', '≠': '\\ne', '≈': '\\approx', '≡': '\\equiv', '∼': '\\sim', '≅': '\\cong', '∝': '\\propto',
        '≪': '\\ll', '≫': '\\gg', '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow', '⇔': '\\Leftrightarrow', '⟹': '\\implies', '⟺': '\\iff', '↦': '\\mapsto', '⟸': '\\impliedby', '⟶': '\\longrightarrow', '⟵': '\\longleftarrow', '⇓': '\\Downarrow', '⇑': '\\Uparrow', '↓': '\\downarrow', '↑': '\\uparrow', '◼': '\\blacksquare', '□': '\\square',
        '∈': '\\in', '∉': '\\notin', '⊂': '\\subset', '⊆': '\\subseteq', '∪': '\\cup', '∩': '\\cap', '∅': '\\emptyset', '∀': '\\forall', '∃': '\\exists', '∧': '\\wedge', '∨': '\\vee', '¬': '\\neg',
        '⊥': '\\perp', '∥': '\\parallel', '∠': '\\angle', '∘': '\\circ', '⊗': '\\otimes', '⊕': '\\oplus', '√': '\\surd', '…': '\\dots', '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots',
        '′': "'", '″': "''", '−': '-', 'ℓ': '\\ell', 'ℏ': '\\hbar', '⟨': '\\langle', '⟩': '\\rangle', '‖': '\\|', '{': '\\{', '}': '\\}', '%': '\\%', '&': '\\&', '#': '\\#', '$': '\\$', '_': '\\_'
    };
    const ACCENTS = { '^': '\\hat', 'ˆ': '\\hat', '~': '\\tilde', '˜': '\\tilde', '¯': '\\bar', '\u0304': '\\bar', '\u0302': '\\hat', '\u0303': '\\tilde', '\u0307': '\\dot', '\u0308': '\\ddot', '‾': '\\overline', '―': '\\overline', '→': '\\vec', '⃗': '\\vec', '˙': '\\dot', '.': '\\dot', '¨': '\\ddot', '⏞': '\\overbrace' };

    function codepointsOf(el) {
        const m = String(el.getAttribute('class') || '').match(/mjx-c([0-9A-F]{2,6})\b/);
        if (!m) return el.textContent || '';
        const ch = String.fromCodePoint(parseInt(m[1], 16));
        if (/[\u2061-\u2064]/.test(ch)) return ''; // invisible "apply function" characters
        return ch.normalize('NFKC');
    }
    const join = (parts) => parts.filter(Boolean).reduce((acc, p) => acc + (/\\[A-Za-z]+$/.test(acc) && /^[A-Za-z0-9]/.test(p) ? ' ' : '') + p, '');
    const child = (el, name) => el.querySelector(`:scope > ${name}, :scope > mjx-row > ${name}`);

    function mjx(el) {
        if (!el) return '';
        if (el.nodeType === 3) return el.nodeValue.trim();
        if (el.nodeType !== 1) return '';
        const tag = el.tagName.toLowerCase();
        const kids = () => join(Array.from(el.childNodes).map(mjx));
        switch (tag) {
            case 'mjx-c': {
                return Array.from(codepointsOf(el)).map((ch) => TEX_CHARS[ch] || ch).reduce((a, b) => join([a, b]), '');
            }
            case 'mjx-stretchy-v':
            case 'mjx-stretchy-h': {
                const own = String(el.getAttribute('class') || '').match(/mjx-c([0-9A-F]{2,6})\b/);
                const ch = own ? codepointsOf(el) : '';
                return TEX_CHARS[ch] || ch;
            }
            case 'mjx-mi':
            case 'mjx-mo': {
                const chars = Array.from(el.querySelectorAll('mjx-c'));
                if (chars.length > 1) {
                    const word = chars.map(codepointsOf).join('');
                    if (/^[A-Za-z]{2,}$/.test(word)) return /^(sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|arcsin|arccos|arctan|ln|log|exp|lim|max|min|det|dim|sup|inf|gcd|arg|ker)$/.test(word) ? `\\${word}` : `\\mathrm{${word}}`;
                }
                return kids();
            }
            case 'mjx-mtext': {
                const t = el.querySelector('mjx-c') ? Array.from(el.querySelectorAll('mjx-c, mjx-utext')).map((c) => c.tagName.toLowerCase() === 'mjx-c' ? codepointsOf(c) : c.textContent).join('') : el.textContent;
                return t.trim() ? `\\text{${t}}` : '\\ ';
            }
            case 'mjx-utext': return HEBREW.test(el.textContent) ? `\\text{${el.textContent}}` : el.textContent;
            case 'mjx-mfrac': {
                return `\\frac{${mjx(el.querySelector('mjx-num'))}}{${mjx(el.querySelector('mjx-den'))}}`;
            }
            case 'mjx-msqrt': return `\\sqrt{${mjx(el.querySelector('mjx-box'))}}`;
            case 'mjx-mroot': return `\\sqrt[${mjx(el.querySelector('mjx-root'))}]{${mjx(el.querySelector('mjx-box'))}}`;
            case 'mjx-msub':
            case 'mjx-msup':
            case 'mjx-msubsup': {
                const script = el.querySelector(':scope > mjx-script');
                const base = join(Array.from(el.childNodes).filter((n) => n !== script).map(mjx));
                if (!script) return base;
                if (tag === 'mjx-msub') return `${base}_{${mjx(script)}}`;
                if (tag === 'mjx-msup') { const e = mjx(script); return /^'+$/.test(e) ? base + e : `${base}^{${e}}`; }
                const parts = Array.from(script.children).filter((n) => n.tagName.toLowerCase() !== 'mjx-spacer');
                return `${base}_{${mjx(parts[1])}}^{${mjx(parts[0])}}`;
            }
            case 'mjx-munder':
            case 'mjx-mover':
            case 'mjx-munderover': {
                const base = mjx(el.querySelector('mjx-base'));
                const over = tag === 'mjx-munder' ? null : (child(el, 'mjx-over') || el.querySelector('mjx-over'));
                const under = tag === 'mjx-mover' ? null : (child(el, 'mjx-under') || el.querySelector('mjx-under'));
                const overStretch = over && over.querySelector('mjx-stretchy-h');
                const overText = over ? (overStretch && !String(overStretch.getAttribute('class') || '').match(/mjx-c[0-9A-F]/) ? '\\overline' : mjx(over)) : '';
                const underStretch = under && under.querySelector('mjx-stretchy-h');
                let res = base;
                if (over && overText.trim()) {
                    const raw = over.querySelector('mjx-c') && over.querySelectorAll('mjx-c').length === 1 ? codepointsOf(over.querySelector('mjx-c')) : '';
                    const own = overStretch ? codepointsOf(overStretch) : '';
                    const accent = ACCENTS[own] || ACCENTS[raw.trim()] || (overText === '\\overline' ? '\\overline' : '');
                    if (accent) res = `${accent}{${res}}`;
                    else if (/^\\(sum|prod|int|oint|lim|max|min)/.test(base)) res = `${res}^{${overText}}`;
                    else if (/^\\over(brace|line)/.test(base)) res = `${res}^{${overText}}`;
                    else res = `\\overset{${overText}}{${res}}`;
                }
                if (under) {
                    const own = underStretch ? codepointsOf(underStretch) : '';
                    const text = mjx(under);
                    if (own === '⏟' || text === '⏟') res = `\\underbrace{${res}}`;
                    else if ((underStretch && !text) || /^[-–_―¯‾]$/.test(text)) res = `\\underline{${res}}`;
                    else if (/^\\(sum|prod|int|oint|lim|max|min|underbrace)/.test(res)) res = `${res}_{${text}}`;
                    else res = `\\underset{${text}}{${res}}`;
                }
                return res;
            }
            case 'mjx-menclose': {
                const inner = join(Array.from(el.querySelectorAll(':scope > mjx-box')).map(mjx));
                return el.querySelector(':scope > mjx-ustrike, :scope > mjx-dstrike') ? `\\cancel{${inner}}` : `\\boxed{${inner}}`;
            }
            case 'mjx-mtable': {
                const rows = Array.from(el.querySelectorAll('mjx-mtr, mjx-mlabeledtr')).filter((r) => r.closest('mjx-mtable') === el);
                const body = rows.map((r) => Array.from(r.children).filter((c) => c.tagName.toLowerCase() === 'mjx-mtd').map(mjx).join(' & ')).join(' \\\\ ');
                return `\\begin{matrix}${body}\\end{matrix}`;
            }
            case 'mjx-mspace': return ' ';
            case 'mjx-assistive-mml':
            case 'mjx-nstrut': case 'mjx-dstrut': case 'mjx-tstrut': case 'mjx-line': case 'mjx-spacer': case 'mjx-surd':
            case 'mjx-ustrike': case 'mjx-dstrike': case 'mjx-strut':
                return '';
            default: return kids();
        }
    }

    function mathToTex(container) {
        const root = container.querySelector ? (container.querySelector('mjx-math') || container) : container;
        return mjx(root).replace(/[ \t]{2,}/g, ' ').trim();
    }

    const BLOCK_TAGS = /^(P|DIV|LI|UL|OL|H[1-6]|TR|TABLE|BLOCKQUOTE|SECTION|ARTICLE|FIGURE|PRE|DL|DT|DD)$/;
    // Reads a page fragment as text, with formulas as $LaTeX$ and diagrams as a short marker
    function nodeToText(node) {
        const walk = (n) => {
            if (n.nodeType === 3) return n.nodeValue.replace(/\s+/g, ' ');
            if (n.nodeType !== 1 && n.nodeType !== 11) return '';
            if (n.nodeType === 1) {
                const tag = n.tagName.toUpperCase();
                if (/^(SCRIPT|STYLE|NOSCRIPT|BUTTON|TEMPLATE)$/.test(tag) || n.hasAttribute('data-semestero-ui')) return '';
                if (tag === 'MJX-CONTAINER') {
                    const tex = mathToTex(n);
                    if (!tex) return '';
                    return n.getAttribute('display') === 'true' ? `\n$$${tex}$$\n` : `$${tex}$`;
                }
                if (tag === 'BR') return '\n';
                if (tag === 'IMG') return ' [תרשים] ';
                if (tag === 'SVG') return '';
                const inner = Array.from(n.childNodes).map(walk).join('');
                if (tag === 'LI') return `\n- ${inner.trim()}`;
                if (tag === 'TD' || tag === 'TH') return `${inner} | `;
                return BLOCK_TAGS.test(tag) ? `\n${inner}\n` : inner;
            }
            return Array.from(n.childNodes).map(walk).join('');
        };
        return walk(node).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    global.SemesteroAIRender = { toHtml, renderInto, drawMath, mathToTex, nodeToText, escapeHtml };
})(window);
