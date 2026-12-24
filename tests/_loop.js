// Temporary: runs one test many times, a few at a time, and prints each result as soon as it is there.
const { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const [file, total, atOnce] = [process.argv[2], +process.argv[3], +process.argv[4]]; let left = total, bad = 0;
const one = n => new Promise(done => {
    const t0 = Date.now(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-')); let out = '', over = false;
    const c = spawn(process.execPath, [file], { env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir } });
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d);
    const end = why => { if (over) return; over = true; clearTimeout(timer); if (why !== 0) bad++;
        console.log(`RUN ${n} exit ${why} ${Math.round((Date.now() - t0) / 1000)}s`); if (why !== 0) console.log(out.slice(-9000));
        try { process.platform === 'win32' ? execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='chrome.exe'\\" | Where-Object { $_.CommandLine -like '*${path.basename(dir)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore', timeout: 60000 }) : execSync(`pkill -f ${path.basename(dir)}`, { stdio: 'ignore' }); } catch {}
        done(); };
    const timer = setTimeout(() => { c.kill(); end('timeout'); }, 6 * 60000);
    c.on('exit', code => setTimeout(() => end(code), 300));
});
Promise.all(Array.from({ length: atOnce }, async () => { while (left > 0) await one(left--); })).then(() => { console.log(`FAILED ${bad} of ${total}`); process.exit(bad ? 1 : 0); });
