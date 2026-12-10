package dev.zjkl.ghx;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import java.io.File;
import java.util.Locale;

/**
 * 调起系统安装器。
 *
 * 单独抽出来是因为有两个入口：页面里点「安装」（走 Plugin），
 * 和通知栏上点「安装」（走 MainActivity 的 intent）。逻辑重复一遍迟早会漂。
 *
 * Android 8 起安装未知来源应用要逐应用授权，没授权直接 startActivity 会被系统
 * 静默丢掉（用户只看到「点了没反应」）。所以先查 canRequestPackageInstalls，
 * 没有就跳到本应用的「安装未知应用」设置页，并告诉调用方 needPermission。
 */
final class ApkInstaller {

    static final class Result {
        /** 安装器已经起来了 */
        boolean opened;
        /** 缺「安装未知应用」授权，已把用户送到设置页 */
        boolean needPermission;
        /** 顺手投到了公共「下载/ghx」（能拿给别人 / 别的应用打开） */
        boolean exported;
        String error;
    }

    private ApkInstaller() {}

    static Result install(Activity act, String path) {
        return install(act, path, true);
    }

    /**
     * @param cleanupAfter 装完后是否删掉 App 私有目录里的这个包。
     *                     只标记、不当场删 —— 安装器还要读文件；真正删除发生在
     *                     用户从安装器回到 App 的 onResume，而且要先确认确实装上了。
     */
    static Result install(Activity act, String path, boolean cleanupAfter) {
        Result r = new Result();
        if (act == null) {
            r.error = "界面已关闭";
            return r;
        }
        if (path == null || path.trim().isEmpty()) {
            r.error = "缺少文件路径";
            return r;
        }
        File f = new File(path);
        if (!f.exists() || f.length() <= 0) {
            r.error = "安装包不存在或为空";
            return r;
        }
        if (!path.toLowerCase(Locale.US).endsWith(".apk")) {
            r.error = "不是 APK 文件";
            return r;
        }

        try {
            if (!canInstall(act)) {
                // 用户授权后会回到本应用，由 MainActivity 在 onResume 里补一次安装
                act.startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + act.getPackageName())));
                r.needPermission = true;
                return r;
            }

            Uri uri = FileProvider.getUriForFile(
                    act, act.getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            act.startActivity(i);
            if (cleanupAfter) DownloadHub.markCleanup(f.getAbsolutePath());
            r.opened = true;
            return r;
        } catch (Exception e) {
            r.error = "无法调起安装器：" + e.getMessage();
            return r;
        }
    }

    /**
     * 「用别的软件打开」：把包投到公共「下载/ghx」，再发一个 content:// 的
     * ACTION_VIEW 让用户挑应用（系统安装器、压缩软件、网盘…）。
     *
     * 公开目录那份是副本，不是断点续传用的那份 —— 所以清理范围只到私有目录。
     */
    static Result share(Activity act, String path) {
        Result r = new Result();
        if (act == null) {
            r.error = "界面已关闭";
            return r;
        }
        if (path == null || path.trim().isEmpty()) {
            r.error = "缺少文件路径";
            return r;
        }
        File f = new File(path);
        if (!f.isFile() || f.length() <= 0) {
            r.error = "文件不存在或为空";
            return r;
        }
        /*
         * 「安装未知应用」这个开关只跟 APK 有关。
         *
         * 这条 share 现在也被 CI 产物（zip）用着 —— 对 zip 去要安装权限，
         * 用户会看到一句完全不相干的「允许安装未知应用」，然后把下载失败的原因
         * 归到 App 身上。非 APK 直接按普通文件分享。
         */
        boolean apk = f.getName().toLowerCase(Locale.US).endsWith(".apk");
        if (apk && !canInstall(act)) {
            // 交给别的软件也要用户点「打开」，但系统限制一样存在：先把他送到开关
            act.startActivity(new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + act.getPackageName())));
            r.needPermission = true;
            return r;
        }
        try {
            String mime = ApkExporter.mimeOf(f.getName());
            String uri = ApkExporter.export(act, f.getParentFile(), f.getName(), mime);
            Intent i = ApkExporter.viewIntent(act, f.getName(), mime);
            if (i == null) throw new IllegalStateException("导出后找不到条目");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(i, "用哪个应用打开 " + f.getName());
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            act.startActivity(chooser);
            r.opened = true;
            r.exported = uri != null;
            return r;
        } catch (Exception e) {
            r.error = "无法分享：" + e.getMessage();
            return r;
        }
    }

    /** 「安装未知应用」是否已放行；Android 8 以下不存在这个开关 */
    static boolean canInstall(Activity act) {
        if (act == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return act.getPackageManager().canRequestPackageInstalls();
    }
}
