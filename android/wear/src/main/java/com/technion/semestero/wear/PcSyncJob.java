package com.technion.semestero.wear;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Syncs with the computer while the watch charges. */
public class PcSyncJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        WatchPcSync.sync(this, false, () -> jobFinished(params, false));
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
