package com.technion.semestero.wear;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.util.Log;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/**
 * Gets the classes and tasks straight from Semestero on the computer, over the home Wi-Fi, also when the phone is away.
 * Wi-Fi costs a watch a lot of battery, so it is used only when the app is opened, on a tap, and while charging, and is released right after.
 */
final class WatchPcSync {
    static final String ACTION_PC_STATE = "com.technion.semestero.wear.PC_STATE";
    private static final String TAG = "WatchPcSync";
    private static final int WIFI_WAIT_MS = 15000;
    private static final long FRESH_MS = 2 * 60000L;
    private static final long SEARCH_AGAIN_MS = 10 * 60000L;
    private static final long CHARGING_EVERY_MS = 3 * 3600000L;
    private static final int JOB_ID = 1501;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean syncing = new AtomicBoolean();
    private static volatile Object joining; // the running request to join, or null
    private static volatile String number = "";
    private static volatile String problem = "";
    private static volatile long lastSearchAt;

    private WatchPcSync() {}

    // ---- For the screen ----

    static boolean isJoining() {
        return joining != null;
    }

    static boolean isSyncing() {
        return syncing.get();
    }

    /** The number to compare with the computer's screen, or empty while the computer is still being searched. */
    static String number() {
        return number;
    }

    static String problem() {
        return problem;
    }

    static boolean isLinked(Context context) {
        return fileOf(context).exists();
    }

    static long lastAt(Context context) {
        return timeOf(load(context), "lastAt");
    }

    // ---- Joining and leaving ----

    static void join(Context context) {
        if (joining != null) return;
        Context app = context.getApplicationContext();
        Object mine = new Object();
        joining = mine;
        number = "";
        problem = "";
        changed(app);
        worker.execute(() -> {
            String failed = "";
            boolean joined = false;
            try (Wifi wifi = Wifi.open(app)) {
                PcLink pc = new PcLink(wifi.network.getSocketFactory(), PcLink.PORT);
                PcLink.Computer computer = PcLink.pick(pc.find(wifi.ownAddress));
                PcLink.Approval approval = pc.join(computer, "שעון " + Build.MODEL, value -> {
                    if (joining != mine) return;
                    number = value;
                    changed(app);
                }, () -> joining != mine);
                if (approval != null && joining == mine) {
                    Properties link = new Properties();
                    link.setProperty("pcId", approval.pcId);
                    link.setProperty("deviceId", approval.deviceId);
                    link.setProperty("key", approval.key);
                    link.setProperty("host", computer.host);
                    save(app, link);
                    joined = true;
                }
            } catch (PcLink.Problem p) {
                failed = explain(p.getMessage(), true);
            } catch (Exception e) {
                failed = explain("", true);
            }
            if (joining == mine) {
                joining = null;
                number = "";
                problem = failed;
            }
            changed(app);
            if (joined) {
                scheduleWhileCharging(app);
                sync(app, true, null);
            }
        });
    }

    static void stopJoining(Context context) {
        joining = null;
        number = "";
        changed(context);
    }

    static void leave(Context context) {
        fileOf(context).delete();
        problem = "";
        context.getSystemService(JobScheduler.class).cancel(JOB_ID);
        changed(context);
    }

    // ---- Syncing ----

    /** byHand: the person asked, so it always runs and says what went wrong. Otherwise a computer that is off is not reported. */
    static void sync(Context context, boolean byHand, Runnable done) {
        Context app = context.getApplicationContext();
        Properties link = load(app);
        boolean fresh = Math.abs(System.currentTimeMillis() - timeOf(link, "lastAt")) < FRESH_MS;
        if (link.isEmpty() || (fresh && !byHand) || !syncing.compareAndSet(false, true)) {
            if (done != null) done.run();
            return;
        }
        worker.execute(() -> {
            String failed = "";
            try {
                syncNow(app, link, byHand);
            } catch (PcLink.Problem p) {
                failed = byHand || "unknown".equals(p.getMessage()) ? explain(p.getMessage(), false) : "";
            } catch (Exception e) {
                Log.w(TAG, "Sync with the computer failed: " + e.getMessage());
                failed = byHand ? explain("", false) : "";
            }
            problem = failed;
            syncing.set(false);
            changed(app);
            if (done != null) done.run();
        });
    }

    private static void syncNow(Context app, Properties link, boolean byHand) throws Exception {
        String data;
        PcLink.Computer computer;
        try (Wifi wifi = Wifi.open(app)) {
            PcLink pc = new PcLink(wifi.network.getSocketFactory(), PcLink.PORT);
            computer = find(pc, wifi.ownAddress, link, byHand);
            data = pc.read(computer, new PcLink.Approval(link.getProperty("pcId"), link.getProperty("deviceId"), link.getProperty("key")));
        }
        if (!WearDataSyncService.applyFromComputer(app, new JSONObject(data))) throw new PcLink.Problem("account");
        if (!link.getProperty("deviceId").equals(load(app).getProperty("deviceId"))) return; // disconnected in the meantime
        link.setProperty("host", computer.host);
        link.setProperty("lastAt", String.valueOf(System.currentTimeMillis()));
        save(app, link);
    }

    /** The computer's address can change, so when it doesn't answer there the whole Wi-Fi is searched. */
    private static PcLink.Computer find(PcLink pc, String ownAddress, Properties link, boolean byHand) throws PcLink.Problem {
        String id = link.getProperty("pcId");
        try {
            PcLink.Computer computer = pc.greet(link.getProperty("host"), 3000);
            if (id.equals(computer.id())) return computer;
        } catch (PcLink.Problem moved) {
            // search below
        }
        long now = System.currentTimeMillis();
        if (byHand || Math.abs(now - lastSearchAt) > SEARCH_AGAIN_MS) {
            lastSearchAt = now;
            for (PcLink.Computer computer : pc.find(ownAddress)) if (id.equals(computer.id())) return computer;
        }
        throw new PcLink.Problem("unreachable");
    }

    /** Runs about once per charge. The system starts it, also after a restart. */
    static void scheduleWhileCharging(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (!isLinked(context) || jobs.getPendingJob(JOB_ID) != null) return; // scheduling it again would start its time over
        jobs.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(context, PcSyncJob.class))
            .setRequiresCharging(true).setPeriodic(CHARGING_EVERY_MS).setPersisted(true).build());
    }

    private static String explain(String name, boolean whileJoining) {
        switch (name) {
            case "wifi": return "אין חיבור ל-Wi-Fi";
            case "first": return "במחשב, לחץ בהגדרות על ״חבר מכשיר״ ונסה שוב";
            case "old": return "צריך לעדכן את Semestero במחשב";
            case "several": return "נמצאו כמה מחשבים. לחץ במחשב שלך על ״חבר מכשיר״";
            case "refused": return "החיבור לא אושר במחשב";
            case "waiting": return "מכשיר אחר מחכה לאישור. נסה שוב עוד רגע";
            case "account": return "במחשב מחובר חשבון אחר";
            case "unknown": return "המחשב לא מכיר את השעון. נתק וחבר מחדש";
            case "unreachable": return "המחשב לא נמצא. פתח בו את Semestero, באותו Wi-Fi";
            default: return whileJoining ? "החיבור לא הצליח. נסה שוב" : "העדכון מהמחשב לא הצליח";
        }
    }

    private static void changed(Context context) {
        context.sendBroadcast(new Intent(ACTION_PC_STATE).setPackage(context.getPackageName()));
    }

    // ---- What is kept: outside the backup, because of the key ----

    private static File fileOf(Context context) {
        return new File(context.getNoBackupFilesDir(), "computer.properties");
    }

    private static synchronized Properties load(Context context) {
        Properties link = new Properties();
        try (InputStream in = new FileInputStream(fileOf(context))) {
            link.load(in);
        } catch (IOException notLinked) {
            link.clear();
        }
        return link;
    }

    private static synchronized void save(Context context, Properties link) throws IOException {
        try (OutputStream out = new FileOutputStream(fileOf(context))) {
            link.store(out, null);
        }
    }

    private static long timeOf(Properties link, String name) {
        return Long.parseLong(link.getProperty(name, "0"));
    }

    /** The Wi-Fi itself. While a phone is near, the watch sends everything through Bluetooth, which doesn't reach the computer. */
    private static final class Wifi implements AutoCloseable {
        private final ConnectivityManager manager;
        private final CountDownLatch ready = new CountDownLatch(1);
        private volatile Network network;
        private volatile String ownAddress;
        private final ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onLinkPropertiesChanged(Network found, LinkProperties link) {
                for (LinkAddress address : link.getLinkAddresses()) {
                    String text = address.getAddress().getHostAddress();
                    if (!(address.getAddress() instanceof Inet4Address) || !PcLink.isHomeAddress(text)) continue;
                    network = found;
                    ownAddress = text;
                    ready.countDown();
                }
            }

            @Override
            public void onUnavailable() {
                ready.countDown();
            }
        };

        private Wifi(ConnectivityManager manager) {
            this.manager = manager;
        }

        static Wifi open(Context context) throws PcLink.Problem, InterruptedException {
            Wifi wifi = new Wifi(context.getSystemService(ConnectivityManager.class));
            wifi.manager.requestNetwork(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), wifi.callback, WIFI_WAIT_MS);
            wifi.ready.await(WIFI_WAIT_MS + 1000, TimeUnit.MILLISECONDS);
            if (wifi.network == null) {
                wifi.close();
                throw new PcLink.Problem("wifi");
            }
            return wifi;
        }

        @Override
        public void close() {
            try {
                manager.unregisterNetworkCallback(callback);
            } catch (IllegalArgumentException alreadyReleased) {
                // the system releases it by itself when no Wi-Fi was found
            }
        }
    }
}
