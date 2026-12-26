package dev.zjkl.ghx;

import android.app.Activity;
import android.content.ClipData;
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
        try {
            String mime = ApkExporter.mimeOf(f.getName());
            /*
             * 分享/用其他应用打开不要求 ghx 自己有「安装未知应用」权限 —— 那是
             * 本应用调安装器才需要的。以前先卡这道权限，用户只是想换个文件管理器
             * 打开也会被送去设置页；现在直接走 FileProvider。
             *
             * 公共「下载/ghx」的副本仍然尽力投一份，方便文件管理器查找；但它
             * 只是附带结果，失败也不该阻止打开（部分 ROM 的 MediaStore 会拒收）。
             */
            boolean exported = false;
            try {
                exported = ApkExporter.export(act, f.getParentFile(), f.getName(), mime) != null;
            } catch (Throwable ignored) {
                // 公共目录导出失败不挡分享
            }
            Uri uri = null;
            try {
                uri = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", f);
            } catch (Throwable ignored) {
                // 个别 ROM 的 FileProvider 路径异常时退回公共副本
            }
            if (uri == null && exported) uri = ApkExporter.publicUri(act, f.getName());
            if (uri == null) throw new IllegalStateException("找不到可分享的文件地址");

            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, mime);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.setClipData(ClipData.newRawUri(f.getName(), uri));
            Intent chooser = Intent.createChooser(i, "用哪个应用打开 " + f.getName());
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            act.startActivity(chooser);
            r.opened = true;
            r.exported = exported;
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
