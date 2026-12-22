#!/usr/bin/env node
'use strict';

/**
 * Cross-platform Windows x64 Electron packager wrapper (avoids cmd.exe quote/pipe parsing bugs in GitHub Actions).
 */
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

if (process.platform === 'win32') {
    try {
        execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                "Get-Process -Name 'Semestero ME' -ErrorAction SilentlyContinue | Stop-Process -Force"
            ],
            { stdio: 'ignore' }
        );
    } catch (_) {
        // Ignore if no running Electron instance exists
    }
}

const ignorePattern = String.raw`[\\/](dist|dist_build|releases|backups|_backup_widgets|graphify-out|android|ios|tests|scripts|\.git|www)($|[\\/])|app_restored\.js|technion_sap_database\.js|cheesefork_courses.*\.min\.js|raw_cheesefork\.json|google_calendars_snapshot\.json|\.(zip|apk|exe|py|bat)$`;

const packagerCli = path.join(ROOT, 'node_modules', '@electron', 'packager', 'bin', 'electron-packager.js');
const legacyPackagerCli = path.join(ROOT, 'node_modules', 'electron-packager', 'bin', 'electron-packager.js');
const fs = require('fs');
const cliPath = fs.existsSync(legacyPackagerCli) ? legacyPackagerCli : packagerCli;

const args = [
    cliPath,
    '.',
    'Semestero ME',
    '--platform=win32',
    '--arch=x64',
    '--icon=icon.ico',
    '--out=dist',
    '--overwrite',
    `--ignore=${ignorePattern}`
];

console.log('[pack_windows] Packaging Windows x64 Electron binary...');
execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
console.log('[pack_windows] Packaging completed.');
