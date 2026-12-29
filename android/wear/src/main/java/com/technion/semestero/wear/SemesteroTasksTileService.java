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
import java.util.List;

/** The first two open tasks and how many more there are, or the next exam when there is room for it. A tap opens the tasks. */
public class SemesteroTasksTileService extends TileService {

    @Override
    protected ListenableFuture<TileBuilders.Tile> onTileRequest(RequestBuilders.TileRequest requestParams) {
        return Futures.immediateFuture(new TileBuilders.Tile.Builder()
            .setResourcesVersion(TileParts.RESOURCES_VERSION)
            .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout()))
            .setFreshnessIntervalMillis(30 * 60000L) // new tasks and midnight refresh it at once
            .build());
    }

    private LayoutElementBuilders.LayoutElement layout() {
        List<WearCarouselAdapter.TaskItem> tasks = MainActivity.openTasks(this);
        String exam = MainActivity.examLine(this);
        LayoutElementBuilders.Column.Builder column = TileParts.column();

        if (tasks.isEmpty() && !MainActivity.hasSynced(this)) {
            column.addContent(TileParts.title(this, "עוד אין נתונים", 1, TileParts.WHITE)).addContent(TileParts.gap(4))
                .addContent(new LayoutElementBuilders.Box.Builder()
                    .setWidth(DimensionBuilders.dp(170))
                    .addContent(TileParts.text(this, "פתח את סמסטרו בטלפון כדי לשלוח אותם לשעון", 14, TileParts.SOFT, false, 3))
                    .build());
            return TileParts.root(2, column.build());
        }

        if (tasks.isEmpty()) {
            column.addContent(TileParts.icon(TileParts.ICON_CHECK, 34)).addContent(TileParts.gap(4))
                .addContent(TileParts.text(this, "אין משימות פתוחות", 20, TileParts.WHITE, true, 1));
        } else {
            column.addContent(TileParts.text(this, tasks.size() == 1 ? "משימה פתוחה אחת" : tasks.size() + " משימות פתוחות", 15, TileParts.BLUE, true, 1));
            for (int i = 0; i < Math.min(2, tasks.size()); i++) {
                WearCarouselAdapter.TaskItem task = tasks.get(i);
                int color = task.urgency >= 2 ? TileParts.RED : (task.urgency == 1 ? TileParts.AMBER : TileParts.WHITE);
                column.addContent(TileParts.gap(5)).addContent(TileParts.card(this, task.title, task.course, task.due, color, task.color));
            }
        }

        if (tasks.size() > 2) {
            column.addContent(TileParts.gap(5)).addContent(TileParts.text(this, "ועוד " + (tasks.size() - 2), 14, TileParts.SOFT, true, 1));
        } else if (tasks.size() < 2 && !exam.isEmpty()) {
            column.addContent(TileParts.gap(12)).addContent(TileParts.text(this, "המבחן הקרוב", 14, TileParts.SOFT, false, 1))
                .addContent(TileParts.text(this, exam, 18, TileParts.BLUE, true, 1));
        }
        return TileParts.root(2, column.build());
    }

    @Override
    protected ListenableFuture<ResourceBuilders.Resources> onTileResourcesRequest(RequestBuilders.ResourcesRequest requestParams) {
        return Futures.immediateFuture(TileParts.resources());
    }
}
