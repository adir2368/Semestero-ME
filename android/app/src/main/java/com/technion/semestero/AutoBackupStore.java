package com.technion.semestero;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.regex.Pattern;

/**
 * Pure file storage and validation for Android Auto Backup snapshots.
 * Keeps no Android framework imports so unit tests can compile and run it directly with javac/java.
 * Only files inside filesDir/auto_backup/ are included in backup_rules.xml and data_extraction_rules.xml;
 * temporary writes happen in filesDir/auto_backup.tmp so partial data is never backed up.
 */
final class AutoBackupStore {
    static final String DIR_NAME = "auto_backup";
    static final String FILE_NAME = "snapshot.json";
    static final String TMP_NAME = "auto_backup.tmp";
    static final int MAX_BYTES = 20 * 1024 * 1024; // 20 MB cap (under Android Auto Backup's 25 MB limit)

    private static final Pattern VERSION_ONE_PATTERN = Pattern.compile("\"version\"\\s*:\\s*1(?:\\s*[,}])");
    private static final Pattern SAVED_AT_PATTERN = Pattern.compile("\"savedAt\"\\s*:\\s*(\\d{1,16})");
    private static final String[] FORBIDDEN_MARKERS = {
        "\"semestero_byok_ai_config\"",
        "\"ast_cloud_session_v1\"",
        "\"ast_device_auth_nonce_v3\"",
        "\"ast_auth_verified_v3\"",
        "\"semestero_wifi_pair\"",
        "\"semestero_wifi_host\"",
        "\"passwordHash\"",
        "\"account_password\"",
        "\"account_password_hash\"",
        "\"github_gist_token\"",
        "\"academic_skill_tree_github_token\"",
        "\"ast_supabase_config\""
    };

    private AutoBackupStore() {}

    static File snapshotFile(File filesDir) {
        return new File(new File(filesDir, DIR_NAME), FILE_NAME);
    }

    static File tempFile(File filesDir) {
        return new File(filesDir, TMP_NAME);
    }

    static boolean isSafeSnapshot(String json) {
        if (json == null) return false;
        String trimmed = json.trim();
        if (trimmed.length() < 2 || !trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
        if (!VERSION_ONE_PATTERN.matcher(trimmed).find()) return false;
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) return false;
        for (String marker : FORBIDDEN_MARKERS) {
            if (json.contains(marker)) return false;
        }
        return true;
    }

    /** Writes snapshot atomically if valid and different from disk. Returns true when file changed. */
    static synchronized boolean write(File filesDir, String json) {
        if (filesDir == null || !isSafeSnapshot(json)) return false;
        byte[] next = json.getBytes(StandardCharsets.UTF_8);
        File target = snapshotFile(filesDir);
        File dir = target.getParentFile();
        if (dir == null) return false;
        try {
            if (target.isFile() && target.length() == next.length) {
                byte[] current = readAllBytes(target);
                if (Arrays.equals(current, next)) return false;
            }
            if (!filesDir.exists() && !filesDir.mkdirs()) return false;
            if (!dir.exists() && !dir.mkdirs()) return false;
            File tmp = tempFile(filesDir);
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(next);
                out.flush();
                out.getFD().sync();
            }
            try {
                Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
            return true;
        } catch (IOException e) {
            try {
                File tmp = tempFile(filesDir);
                if (tmp.exists()) tmp.delete();
            } catch (Exception ignored) {}
            return false;
        }
    }

    /** Reads only the first 96 bytes of snapshot.json to return savedAt without reading the whole file. */
    static synchronized long peekSavedAt(File filesDir) {
        if (filesDir == null) return 0L;
        File target = snapshotFile(filesDir);
        if (!target.isFile() || target.length() <= 0 || target.length() > MAX_BYTES) return 0L;
        byte[] head = new byte[96];
        try (FileInputStream in = new FileInputStream(target)) {
            int n = in.read(head);
            if (n <= 0) return 0L;
            String prefix = new String(head, 0, n, StandardCharsets.UTF_8);
            java.util.regex.Matcher m = SAVED_AT_PATTERN.matcher(prefix);
            return m.find() ? Long.parseLong(m.group(1)) : 0L;
        } catch (IOException | NumberFormatException e) {
            return 0L;
        }
    }

    /** Reads snapshot as UTF-8, or "" if missing, oversized, or unsafe. */
    static synchronized String read(File filesDir) {
        if (filesDir == null) return "";
        File target = snapshotFile(filesDir);
        if (!target.isFile() || target.length() <= 0 || target.length() > MAX_BYTES) return "";
        try {
            String json = new String(readAllBytes(target), StandardCharsets.UTF_8);
            return isSafeSnapshot(json) ? json : "";
        } catch (IOException e) {
            return "";
        }
    }

    /** Deletes snapshot and any leftover temporary file. Returns true if anything was removed. */
    static synchronized boolean clear(File filesDir) {
        if (filesDir == null) return false;
        boolean removed = false;
        File target = snapshotFile(filesDir);
        if (target.exists() && target.delete()) removed = true;
        File tmp = tempFile(filesDir);
        if (tmp.exists() && tmp.delete()) removed = true;
        return removed;
    }

    private static byte[] readAllBytes(File file) throws IOException {
        try (FileInputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.min(file.length(), MAX_BYTES))) {
            byte[] buf = new byte[16384];
            int count;
            int total = 0;
            while ((count = in.read(buf)) > 0) {
                total += count;
                if (total > MAX_BYTES) throw new IOException("Snapshot exceeds MAX_BYTES");
                out.write(buf, 0, count);
            }
            return out.toByteArray();
        }
    }
}
