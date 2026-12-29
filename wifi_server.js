// The computer's side of syncing over the home Wi-Fi (Electron main process): the network, and the file with the paired devices.
// What is said on it is in wifi_host.js.
const net = require('net'), fs = require('fs'); const { createWifiHost } = require('./wifi_host');

const PORT = 47631; // also in WifiSync.java
const MAX_LINE = 12 * 1024 * 1024;
const isHomeAddress = address => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(String(address || ''));

// file: where the paired devices are kept. seal/unseal: protects that file. The rest is explained in wifi_host.js
function createWifiServer({ file, seal = t => Buffer.from(t), unseal = b => b.toString('utf8'), onSync, onWatch = () => ({ error: 'busy' }), account, onChange = () => {}, onJoin, port = PORT }) {
    let server = null, problem = '', saved = null;
    try { saved = JSON.parse(unseal(fs.readFileSync(file))); } catch (_) {}
    const host = createWifiHost({ saved, store: value => fs.writeFileSync(file, seal(JSON.stringify(value))), listen, onSync, onWatch, account, onChange, onJoin });

    function onConnection(socket) {
        if (!isHomeAddress(socket.remoteAddress)) { socket.destroy(); return; }
        const parts = []; let size = 0, busy = false;
        socket.setTimeout(30000, () => socket.destroy()); socket.on('error', () => socket.destroy());
        socket.write(JSON.stringify(host.greeting()) + '\n');
        socket.on('data', async chunk => {
            if (busy) return;
            size += chunk.length; if (size > MAX_LINE) { socket.destroy(); return; }
            const end = chunk.indexOf(10); parts.push(end < 0 ? chunk : chunk.subarray(0, end)); if (end < 0) return;
            busy = true; let reply;
            try { reply = await host.answer(Buffer.concat(parts).toString('utf8')); } catch (_) { reply = { error: 'busy' }; }
            if (!socket.destroyed) socket.end(JSON.stringify(reply) + '\n');
        });
    }
    function listen(wanted) {
        if (wanted && !server) {
            const s = net.createServer(onConnection); s.maxConnections = 40; server = s; problem = '';
            s.on('error', e => { if (server === s) { server = null; problem = e.code || 'error'; onChange(); } });
            s.listen(port, '0.0.0.0');
        } else if (!wanted && server) { server.close(); server = null; }
    }
    const withProblem = act => (...args) => { const status = act(...args); return { ...status, problem }; };
    return { ...host, startPairing: withProblem(host.startPairing), stopPairing: withProblem(host.stopPairing), answerRequest: withProblem(host.answerRequest), forget: withProblem(host.forget), status: withProblem(host.status),
        close: () => { host.close(); if (server) server.close(); server = null; } };
}

module.exports = { createWifiServer, isHomeAddress, PORT };
