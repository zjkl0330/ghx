package dev.zjkl.ghx;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;

/**
 * 「系统里有没有应用能接这个链接」。
 *
 * 和 {@link LinkTarget} 分开是为了让那一边保持零 android 依赖：
 * 纯字符串判断能在 JVM 上跑单测，这里必须用 PackageManager，只能在设备上跑。
 *
 * Android 11 起的包可见性会影响结果：没在清单里声明 `<queries>` 时，
 * 对第三方应用一律返回 null —— 所有链接都会被误判成「没人能开」，
 * 全部塞进内置内核，装了浏览器的手机也会被夺走。清单里那两段 queries
 * 是这个判断的前提，不是可选项。
 */
final class BrowserIntent {

    private BrowserIntent() {}

    /**
     * 兜底返回 false：解析过程自己抛错时，宁可用内置内核打开（能看到内容），
     * 也不要交给一个可能不存在的接收者（用户看到的是没反应）。
     */
    static boolean canOpen(Context ctx, String url) {
        if (ctx == null || !LinkTarget.isWeb(url)) return false;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            return ctx.getPackageManager()
                    .resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY) != null;
        } catch (Throwable t) {
            return false;
        }
    }
}
