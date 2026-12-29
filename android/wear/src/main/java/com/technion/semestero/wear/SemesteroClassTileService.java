package com.technion.semestero.wear;

import androidx.wear.protolayout.DimensionBuilders;
import androidx.wear.protolayout.LayoutElementBuilders;
import androidx.wear.protolayout.ResourceBuilders;
import androidx.wear.protolayout.TimelineBuilders;
import androidx.wear.tiles.RequestBuilders;
import androidx.wear.tiles.TileBuilders;
import androidx.wear.tiles.TileService;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.Calendar;

/**
 * The next class, in the design of the app's first screen. A tap opens that screen.
 * The tile carries its own next 90 minutes, one state after the other, so the countdown is right without a refresh every minute.
 */
public class SemesteroClassTileService extends TileService {
    private static final int MINUTES_AHEAD = 90;

    @Override
    protected ListenableFuture<TileBuilders.Tile> onTileRequest(RequestBuilders.TileRequest requestParams) {
        WearScheduleHelper.scheduleNextBoundaryUpdate(this);
        return Futures.immediateFuture(new TileBuilders.Tile.Builder()
            .setResourcesVersion(TileParts.RESOURCES_VERSION)
            .setTileTimeline(timeline(Calendar.getInstance()))
            .setFreshnessIntervalMillis(30 * 60000L)
            .build());
    }

    private TimelineBuilders.Timeline timeline(Calendar now) {
        TimelineBuilders.Timeline.Builder timeline = new TimelineBuilders.Timeline.Builder();
        Calendar minute = (Calendar) now.clone();
        minute.set(Calendar.SECOND, 0);
        minute.set(Calendar.MILLISECOND, 0);
        long from = minute.getTimeInMillis();
        WearScheduleHelper.ScheduleResolution shown = WearScheduleHelper.resolve(this, minute);
        for (int i = 1; i <= MINUTES_AHEAD; i++) {
            minute.add(Calendar.MINUTE, 1);
            WearScheduleHelper.ScheduleResolution next = WearScheduleHelper.resolve(this, minute);
            if (stateOf(next).equals(stateOf(shown))) continue;
            timeline.addTimelineEntry(entry(shown, from, minute.getTimeInMillis()));
            from = minute.getTimeInMillis();
            shown = next;
        }
        return timeline.addTimelineEntry(entry(shown, from, Long.MAX_VALUE)).build();
    }

    private static String stateOf(WearScheduleHelper.ScheduleResolution res) {
        return res.tileHeadline + "|" + res.courseTitle + "|" + res.timeText + "|" + res.roomText + "|" + res.screenDetail + "|" + res.ringLeft + "|" + res.color;
    }

    private TimelineBuilders.TimelineEntry entry(WearScheduleHelper.ScheduleResolution res, long from, long until) {
        return new TimelineBuilders.TimelineEntry.Builder()
            .setValidity(new TimelineBuilders.TimeInterval.Builder().setStartMillis(from).setEndMillis(until).build())
            .setLayout(new LayoutElementBuilders.Layout.Builder().setRoot(layout(res)).build())
            .build();
    }

    private LayoutElementBuilders.LayoutElement layout(WearScheduleHelper.ScheduleResolution res) {
        int color = res.isActive ? TileParts.GREEN : (res.isStartingSoon ? TileParts.AMBER : TileParts.BLUE);
        LayoutElementBuilders.Column.Builder column = TileParts.column();
        if (res.isFreeDay) {
            column.addContent(TileParts.title(this, res.courseTitle, 2, TileParts.WHITE)).addContent(TileParts.gap(4))
                .addContent(new LayoutElementBuilders.Box.Builder()
                    .setWidth(DimensionBuilders.dp(180))
                    .addContent(TileParts.text(this, res.screenDetail, 14, TileParts.SOFT, false, 3))
                    .build());
        } else {
            column.addContent(TileParts.text(this, res.tileHeadline, 15, color, true, 1)).addContent(TileParts.gap(2))
                .addContent(TileParts.title(this, res.courseTitle, 2, CourseColors.text(res.color, TileParts.WHITE))).addContent(TileParts.gap(3));
            if (!res.roomText.isEmpty()) {
                column.addContent(TileParts.room(this, res.roomText, WearScheduleHelper.screenRoomName(res.roomText))).addContent(TileParts.gap(3));
            }
            // The mark at the start keeps the hours in the order "10:30 - 14:30" also when the watch is in Hebrew
            column.addContent(TileParts.text(this, "\u200E" + res.timeText, 16, TileParts.WHITE, true, 1));
        }
        return TileParts.root(0, TileParts.ring(res.ringLeft, CourseColors.text(res.color, color)), column.build());
    }

    @Override
    protected ListenableFuture<ResourceBuilders.Resources> onTileResourcesRequest(RequestBuilders.ResourcesRequest requestParams) {
        return Futures.immediateFuture(TileParts.resources());
    }
}
