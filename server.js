const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1');
const BASE_DIR = __dirname;
const RESOLVED_BASE_DIR = path.resolve(BASE_DIR);

const MIME_TYPES = {
    '.html': 'text/html; charset=UTF-8',
    '.css': 'text/css; charset=UTF-8',
    '.js': 'application/javascript; charset=UTF-8',
    '.json': 'application/json; charset=UTF-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml'
};

function getLocalIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return 'localhost';
}

const server = http.createServer(async (req, res) => {
    let reqPath;
    try {
        reqPath = decodeURIComponent(req.url.split('?')[0]);
    } catch (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=UTF-8' });
        res.end('400 Bad Request');
        return;
    }

    // Local CORS-free proxy for Technion Moodle ICS calendar feeds
    if (reqPath === '/api/moodle-ics') {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type, Accept'
            });
            res.end();
            return;
        }
        try {
            const parsedReqUrl = new URL(req.url, 'http://localhost');
            const targetUrl = (parsedReqUrl.searchParams.get('url') || '').trim();
            if (!targetUrl) {
                res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: 'Missing url parameter' }));
                return;
            }
            if (!/^https:\/\/moodle\d*\.technion\.ac\.il\/calendar\/export_execute\.php/i.test(targetUrl)) {
                res.writeHead(403, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
                res.end(JSON.stringify({ error: 'Only Technion Moodle ICS URLs are allowed' }));
                return;
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 12000);
            try {
                const upstream = await fetch(targetUrl, {
                    signal: controller.signal,
                    headers: {
                        'Accept': 'text/calendar, text/plain, */*',
                        'User-Agent': 'Semestero-MoodleSync/3.2.1'
                    }
                });
                const text = await upstream.text();
                if (!upstream.ok || !text.includes('BEGIN:VCALENDAR')) {
                    res.writeHead(upstream.ok ? 502 : upstream.status, {
                        'Content-Type': 'application/json',
                        'Access-Control-Allow-Origin': '*'
                    });
                    res.end(JSON.stringify({ error: `Upstream returned HTTP ${upstream.status}` }));
                    return;
                }
                res.writeHead(200, {
                    'Content-Type': 'text/calendar; charset=utf-8',
                    'Access-Control-Allow-Origin': '*',
                    'Cache-Control': 'no-store'
                });
                res.end(text);
                return;
            } finally {
                clearTimeout(timer);
            }
        } catch (err) {
            res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ error: err?.message || 'Proxy fetch failed' }));
            return;
        }
    }

    // Same-origin zero-loss clean reader proxy for Pangea (idofangbentov.uk Quartz)
    if (reqPath === '/api/pangea-clean') {
        const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        try {
            const parsedReqUrl = new URL(req.url, 'http://localhost');
            const targetUrl = (parsedReqUrl.searchParams.get('url') || '').trim();
            const theme = parsedReqUrl.searchParams.get('theme') === 'light' ? 'light' : 'dark';
            const scrollRaw = parsedReqUrl.searchParams.get('scroll');
            const initScroll = (scrollRaw !== null && scrollRaw !== '' && Number.isFinite(Number(scrollRaw)))
                ? Math.max(0, Math.round(Number(scrollRaw)))
                : null;
            if (!targetUrl) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Missing url parameter' }));
                return;
            }
            let parsedTarget;
            try {
                parsedTarget = new URL(targetUrl);
            } catch (_) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Invalid url parameter' }));
                return;
            }
            if (parsedTarget.protocol !== 'https:' || parsedTarget.hostname !== 'idofangbentov.uk') {
                res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Only https://idofangbentov.uk/ URLs are allowed' }));
                return;
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 15000);
            try {
                const upstream = await fetch(parsedTarget.href, {
                    signal: controller.signal,
                    redirect: 'follow',
                    headers: {
                        'Accept': 'text/html,application/xhtml+xml,*/*',
                        'User-Agent': 'Semestero-PangeaCleanReader/3.3.13'
                    }
                });
                const finalUrl = String(upstream.url || parsedTarget.href);
                const parsedFinal = new URL(finalUrl);
                if (parsedFinal.protocol !== 'https:' || parsedFinal.hostname !== 'idofangbentov.uk') {
                    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ error: 'Blocked redirect outside idofangbentov.uk' }));
                    return;
                }
                if (!upstream.ok) {
                    res.writeHead(upstream.status, { 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end(`Upstream Pangea returned HTTP ${upstream.status}`);
                    return;
                }
                let html = await upstream.text();
                const canonicalUrl = finalUrl.split('#')[0];

                // Skip unused left-sidebar search index download for fast chapter loads (zero content loss)
                html = html.replace(/fetch\((['"])[^'"]*contentIndex\.json\1\)\.then\s*\(\s*[a-zA-Z_$][\w$]*\s*=>\s*[a-zA-Z_$][\w$]*\.json\(\)\s*\)/g, 'Promise.resolve({})');

                const headInject = [
                    `<base href="${escAttr(canonicalUrl)}">`,
                    `<script spa-preserve>(function(){try{localStorage.setItem('theme',${JSON.stringify(theme)});}catch(_){}document.documentElement.setAttribute('saved-theme',${JSON.stringify(theme)});})();</script>`,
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
</style>`
                ].join('\n');

                if (/<head[^>]*>/i.test(html)) {
                    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${headInject}`);
                } else {
                    html = headInject + html;
                }

                const bridgeScript = `<script id="semestero-pangea-bridge" spa-preserve>
(function(){
  const UPSTREAM_URL = ${JSON.stringify(canonicalUrl)};
  const THEME = ${JSON.stringify(theme)};
  const INIT_SCROLL = ${JSON.stringify(initScroll)};
  let userScrolled = false;
  let scrollTimer = null;

  const markUserScrolled = () => { userScrolled = true; };
  window.addEventListener('wheel', markUserScrolled, { passive: true });
  window.addEventListener('touchmove', markUserScrolled, { passive: true });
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
    if (typeof INIT_SCROLL === 'number' && INIT_SCROLL >= 0) {
      window.scrollTo(0, INIT_SCROLL);
    } else if (window.location.hash && window.location.hash.length > 1) {
      scrollToHash(window.location.hash);
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    try { document.documentElement.setAttribute('saved-theme', THEME); } catch (_) {}
    restorePosition();
    postToParent({
      type: 'semestero-pangea-loaded',
      url: UPSTREAM_URL + (window.location.hash || ''),
      title: getPageTitle(),
      scrollY: getCurrentScrollY()
    });
  });

  window.addEventListener('load', () => {
    restorePosition();
    setTimeout(restorePosition, 200);
  });

  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      postToParent({
        type: 'semestero-pangea-scroll',
        url: UPSTREAM_URL + (window.location.hash || ''),
        scrollY: getCurrentScrollY()
      });
    }, 180);
  }, { passive: true });

  const handleInPageHash = (hash) => {
    const fromScrollY = getCurrentScrollY();
    const fromUrl = UPSTREAM_URL + (window.location.hash || '');
    postToParent({
      type: 'semestero-pangea-anchor',
      fromUrl,
      fromScrollY,
      toUrl: UPSTREAM_URL + hash,
      title: getPageTitle()
    });
    try {
      history.replaceState(null, '', window.location.pathname + window.location.search + hash);
    } catch (_) {}
    scrollToHash(hash);
  };

  window.addEventListener('click', (e) => {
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
      const cleanDest = '/api/pangea-clean?url=' + encodeURIComponent(targetNoHash) + '&theme=' + encodeURIComponent(THEME) + (resolved.hash || '');
      if (window.parent && window.parent !== window) {
        postToParent({
          type: 'semestero-pangea-navigate',
          fromUrl: UPSTREAM_URL + (window.location.hash || ''),
          fromScrollY: getCurrentScrollY(),
          toUrl: resolved.href,
          linkTitle: (a.textContent || '').trim()
        });
      } else {
        window.location.assign(cleanDest);
      }
    } else if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      e.preventDefault();
      e.stopImmediatePropagation();
      window.open(resolved.href, '_blank', 'noopener,noreferrer');
    }
  }, true);
})();
</script>`;

                if (/<\/body>/i.test(html)) {
                    html = html.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
                } else if (/<\/html>/i.test(html)) {
                    html = html.replace(/<\/html>/i, `${bridgeScript}\n</html>`);
                } else {
                    html += `\n${bridgeScript}`;
                }

                res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'no-store'
                });
                res.end(html);
                return;
            } finally {
                clearTimeout(timer);
            }
        } catch (err) {
            res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: err?.message || 'Clean Pangea proxy failed' }));
            return;
        }
    }

    if (reqPath === '/' || reqPath === '') reqPath = '/index.html';
    if (reqPath.includes('\0')) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=UTF-8' });
        res.end('400 Bad Request');
        return;
    }
    const relTarget = reqPath.replace(/^[/\\]+/, '');
    const segments = relTarget.split(/[/\\]+/).filter(Boolean);
    if (segments.some(seg => seg === '..' || seg === '.git' || seg.startsWith('.env'))) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=UTF-8' });
        res.end('403 Forbidden');
        return;
    }
    const filePath = path.resolve(RESOLVED_BASE_DIR, relTarget);
    if (filePath !== RESOLVED_BASE_DIR && !filePath.startsWith(RESOLVED_BASE_DIR + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=UTF-8' });
        res.end('403 Forbidden');
        return;
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=UTF-8' });
            res.end('404 Not Found: ' + reqPath);
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        const headers = {
            'Content-Type': contentType,
            'Content-Length': stats.size,
            'Access-Control-Allow-Origin': '*'
        };

        if (ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json' || reqPath === '/sw.js') {
            headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
            headers['Pragma'] = 'no-cache';
            headers['Expires'] = '0';
        }

        res.writeHead(200, headers);

        const readStream = fs.createReadStream(filePath);
        readStream.pipe(res);
    });
});

server.listen(PORT, HOST, () => {
    console.log('====================================================');
    console.log('🚀 Academic Skill Tree - Local PWA Server Live!');
    console.log('====================================================');
    if (HOST === '0.0.0.0') {
        const ip = getLocalIp();
        console.log(`📱 On your phone (same Wi-Fi), open:`);
        console.log(`   👉 http://${ip}:${PORT}`);
        console.log('');
    } else {
        console.log(`🔒 Bound to ${HOST} only (pass --lan or HOST=0.0.0.0 for Wi-Fi access).`);
    }
    console.log(`💻 On your PC browser, open:`);
    console.log(`   👉 http://localhost:${PORT}`);
    console.log('====================================================');
});
