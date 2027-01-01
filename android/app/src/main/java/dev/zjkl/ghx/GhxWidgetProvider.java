package dev.zjkl.ghx;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * 最小的主屏幕小组件：一个快捷入口（打开通知 / 搜索）。
 * 纯原生 RemoteViews，不依赖 JS 层；点击直接拉起 MainActivity 并带入对应入口参数。
 */
public class GhxWidgetProvider extends AppWidgetProvider {

    static final String EXTRA_ENTRY = "dev.zjkl.ghx.WIDGET_ENTRY";
    static final String ENTRY_NOTIFICATIONS = "notifications";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.ghx_widget);
            view.setTextViewText(R.id.ghx_widget_title, "ghx 通知");
            view.setOnClickPendingIntent(R.id.ghx_widget_root, entryIntent(context));
            appWidgetManager.updateAppWidget(id, view);
        }
    }

    private PendingIntent entryIntent(Context context) {
        Intent i = new Intent(context, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        i.putExtra(EXTRA_ENTRY, ENTRY_NOTIFICATIONS);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, 0, i, flags);
    }
}
