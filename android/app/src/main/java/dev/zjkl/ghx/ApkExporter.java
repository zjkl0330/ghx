package dev.zjkl.ghx;

import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;

/**
 * 把私有目录里的安装包投到公共「下载/ghx」，让别的软件也能打开。
 *
 * 为什么必须这一步：App 私有目录（Android/data/…）Android 11 起连文件管理器
 * 都进不去，系统「下载」应用里也确实看不到它。以前把安装包列成「应用内下载」
 * 是做不到的 —— 手一滑回到「交给浏览器」，点了就把用户送进仓库页。
 *
 * 现在：列进 MediaStore Downloads 并写好「文件路径」列，系统文档 UI 认得出来；
 * 自己再从列表里点，用 PackageInstaller 直接开（不走浏览器）。
 *
 * **纯静态、只碰 android.content / provider / os**，不碰 Activity，
 * 这样能被 DownloadHub 直接调用，也不会因为 Context 缺失而 NPE。
 */
final class ApkExporter {

    /** 公共下载目录下的子目录名，与「另存到」共用 */
    static final String SUBDIR = "ghx";

    /** 把 fileName 从 dir 投到公共下载目录；同名旧条目先删掉，避免堆一堆 (1)(2) */
    static String export(Context ctx, File dir, String fileName) throws IOException {
        return export(ctx, dir, fileName, "application/vnd.android.package-archive");
    }

    /**
     * 同上，但 MIME 由调用方给。
     *
     * CI 产物是 zip，写成 APK 的 MIME 会把系统带进安装器，报「无法解析软件包」——
     * 文件本身没问题，错在类型。列表那一行里点开才看得见这个区别。
     */
    static String export(Context ctx, File dir, String fileName, String mime) throws IOException {
        if (ctx == null || dir == null || fileName == null) throw new IOException("参数缺失");
        File src = new File(dir, fileName);
        if (!src.isFile() || src.length() <= 0) throw new IOException("文件不存在");
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            throw new IOException("当前系统版本不支持免权限写入下载目录");
        }

        android.content.ContentResolver resolver = ctx.getContentResolver();
        removeExisting(resolver, fileName);

        ContentValues cv = new ContentValues();
        cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
        cv.put(MediaStore.Downloads.MIME_TYPE, mime == null || mime.isEmpty()
                ? "application/vnd.android.package-archive" : mime);
        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + SUBDIR);
        cv.put(MediaStore.Downloads.IS_PENDING, 1);

        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
        if (uri == null) throw new IOException("系统没给下载集合分配条目");

        boolean ok = false;
        try (InputStream in = new java.io.FileInputStream(src);
             java.io.OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new IOException("打不开目标文件");
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.flush();
            ok = true;
        } finally {
            if (ok) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
            } else {
                try {
                    resolver.delete(uri, null, null);
                } catch (Throwable ignored) {
                    // 删不掉也只能作罢，别在「下载」里留个坏包
                }
            }
        }
        return uri.toString();
    }

    /** 公共下载目录里有没有同名文件（投过了就不用再投） */
    static boolean exported(Context ctx, String fileName) {
        if (ctx == null || fileName == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
        try (Cursor c = ctx.getContentResolver().query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                new String[]{MediaStore.Downloads._ID},
                MediaStore.Downloads.DISPLAY_NAME + "=? AND " + MediaStore.Downloads.RELATIVE_PATH + " LIKE ?",
                new String[]{fileName, Environment.DIRECTORY_DOWNLOADS + "/" + SUBDIR + "%"},
                null)) {
            return c != null && c.moveToFirst();
        } catch (Throwable t) {
            return false;
        }
    }

    private static void removeExisting(android.content.ContentResolver resolver, String fileName) {
        try (Cursor c = resolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                new String[]{MediaStore.Downloads._ID},
                MediaStore.Downloads.DISPLAY_NAME + "=? AND " + MediaStore.Downloads.RELATIVE_PATH + " LIKE ?",
                new String[]{fileName, Environment.DIRECTORY_DOWNLOADS + "/" + SUBDIR + "%"},
                null)) {
            while (c != null && c.moveToNext()) {
                long id = c.getLong(0);
                resolver.delete(ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id), null, null);
            }
        } catch (Throwable ignored) {
            // 删不掉旧条目不致命，最多在列表里多一行
        }
    }

    /** 让第三方应用打开这个文件：给一个 content:// 加 ACTION_VIEW */
    static Intent viewIntent(Context ctx, String fileName) {
        return viewIntent(ctx, fileName, "application/vnd.android.package-archive");
    }

    /** 同上，MIME 由调用方给 —— zip 用 application/zip，系统会去找解压 / 查看类应用 */
    static Intent viewIntent(Context ctx, String fileName, String mime) {
        Uri uri = publicUri(ctx, fileName);
        if (uri == null) return null;
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, mime == null || mime.isEmpty()
                ? "application/vnd.android.package-archive" : mime);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return i;
    }

    /** 按扩展名猜 MIME：只用于「交给别的应用打开」，写错只影响候选列表 */
    static String mimeOf(String fileName) {
        String n = fileName == null ? "" : fileName.toLowerCase(java.util.Locale.US);
        if (n.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (n.endsWith(".zip")) return "application/zip";
        if (n.endsWith(".tar.gz") || n.endsWith(".tgz")) return "application/gzip";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".txt") || n.endsWith(".md")) return "text/plain";
        return "application/octet-stream";
    }

    static Uri publicUri(Context ctx, String fileName) {
        if (ctx == null || fileName == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null;
        try (Cursor c = ctx.getContentResolver().query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                new String[]{MediaStore.Downloads._ID},
                MediaStore.Downloads.DISPLAY_NAME + "=? AND " + MediaStore.Downloads.RELATIVE_PATH + " LIKE ?",
                new String[]{fileName, Environment.DIRECTORY_DOWNLOADS + "/" + SUBDIR + "%"},
                MediaStore.Downloads.DATE_ADDED + " DESC")) {
            if (c != null && c.moveToFirst()) {
                return ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0));
            }
        } catch (Throwable ignored) {
            // 查不到就当没有
        }
        return null;
    }
}
