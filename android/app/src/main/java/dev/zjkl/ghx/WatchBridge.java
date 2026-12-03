package dev.zjkl.ghx;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * 把「这是不是手表、圆屏还是方屏」交给页面。
 *
 * 为什么不在网页里判断：
 * Wear OS 的 WebView User-Agent 与手机完全一样（`Android 11; ... wv`），
 * 靠 UA 只会在真机上把手表认成手机；靠视口尺寸能认出手表，但分不出圆屏与方屏 ——
 * 圆屏需要额外 13vw 的水平内缩，猜错就会把标题和按钮切到表盘弧线外面。
 * `Configuration.isScreenRound()` 是系统给的确定答案，只有原生拿得到。
 *
 * 注入的只是一个 `data-form` 属性，所有尺寸都在 theme.css 里按它展开；
 * 这里不参与排版计算，避免原生与 CSS 两套数值互相漂移。
 */
final class WatchBridge {

    static final String PHONE = "phone";
    static final String ROUND = "watch-round";
    static final String SQUARE = "watch-square";

    /** 上一次推给页面的值。页面导航会丢掉属性，所以补推必须 force，不能只靠去重 */
    private static String lastForm;

    private WatchBridge() {}

    /** Wear OS 2/3 都会把 UiMode 报成 WATCH；FEATURE_WATCH 是给少数只声明特性的 ROM 兜底 */
    static boolean isWatch(Context ctx) {
        if (ctx == null) return false;
        try {
            UiModeManager um = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
            if (um != null && um.getCurrentModeType() == Configuration.UI_MODE_TYPE_WATCH) {
                return true;
            }
        } catch (Throwable ignored) {
            // 个别 ROM 的 UiModeManager 会抛，落到特性判断
        }
        try {
            return ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_WATCH);
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** API 23 起可用，minSdk 正好 23，不需要版本分支 */
    static boolean isRound(Context ctx) {
        if (ctx == null) return false;
        try {
            return ctx.getResources().getConfiguration().isScreenRound();
        } catch (Throwable ignored) {
            return false;
        }
    }

    static String formOf(Context ctx) {
        if (!isWatch(ctx)) return PHONE;
        return isRound(ctx) ? ROUND : SQUARE;
    }

    /** 从 Activity 取 WebView 再推一次；onResume / onCreate 都走这里 */
    static void sync(Activity activity, boolean force) {
        if (!(activity instanceof BridgeActivity)) return;
        try {
            WebView wv = ((BridgeActivity) activity).getBridge().getWebView();
            if (wv != null) apply(activity, wv, force);
        } catch (Throwable ignored) {
            // 页面还没准备好就跳过，后面的补推会再来
        }
    }

    static void apply(Context ctx, WebView wv, boolean force) {
        if (ctx == null || wv == null) return;
        String form = formOf(ctx);
        if (!force && form.equals(lastForm)) return;
        lastForm = form;

        String js = "(function(){var d=document.documentElement;"
                + "if(!d)return;"
                + "d.setAttribute('data-form','" + form + "');"
                + "})();";
        wv.post(() -> {
            try {
                wv.evaluateJavascript(js, null);
            } catch (Throwable ignored) {
                // WebView 已销毁：下一次导航会重新打属性
            }
        });
    }
}
