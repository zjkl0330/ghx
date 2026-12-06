package dev.zjkl.ghx;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * 下载目录的账本：列出文件、算占用、删干净。
 *
 * **纯 java.io，不 import android** —— 这样能在普通 JVM 上对着临时目录真跑，
 * 不用为了测「删文件」去连真机或起模拟器。
 *
 * 存在的理由：原生下载器只能写 App 私有目录（断点续传要 RandomAccessFile 定位）。
 * 那个目录在 Android 11 起文件管理器进不去，安装包装完还躺着，用户既看不见也删不掉。
 * 这个类给上层一个「有多少、删得掉」的入口。
 */
final class DownloadStore {

    /** 一个落盘文件。part 表示半截文件，apk 表示可安装的成品 */
    static final class Entry {
        final String name;
        final long bytes;
        final long at;
        final boolean part;
        final boolean apk;

        Entry(String name, long bytes, long at, boolean part, boolean apk) {
            this.name = name;
            this.bytes = bytes;
            this.at = at;
            this.part = part;
            this.apk = apk;
        }
    }

    private DownloadStore() {}

    /**
     * 列出下载目录里的成品与半截文件，按修改时间倒序。
     *
     * 断点账本（`*.part.resume`）不列：它不是用户下的东西，只是半截文件的附属；
     * 清理时会跟着 .part 一起删。
     */
    static List<Entry> list(File dir) {
        List<Entry> out = new ArrayList<>();
        if (dir == null || !dir.isDirectory()) return out;
        File[] files = dir.listFiles();
        if (files == null) return out;
        for (File f : files) {
            if (f == null || !f.isFile()) continue;
            String name = f.getName();
            if (name.startsWith(".") || name.endsWith(".resume")) continue;
            boolean part = name.endsWith(".part");
            out.add(new Entry(
                    name,
                    f.length(),
                    f.lastModified(),
                    part,
                    !part && name.toLowerCase(java.util.Locale.US).endsWith(".apk")));
        }
        out.sort((a, b) -> Long.compare(b.at, a.at));
        return out;
    }

    /**
     * 清空下载目录。
     *
     * @param keepPath 正在写的文件路径（成品或 .part）。删了会把连接写坏，
     *                 所以它与它的账本要跳过；null 表示没有下载在跑。
     * @return {已删个数, 释放字节, 跳过个数}
     */
    static long[] clear(File dir, String keepPath) {
        long removed = 0;
        long bytes = 0;
        long skipped = 0;
        if (dir == null || !dir.isDirectory()) return new long[]{0, 0, 0};
        File[] files = dir.listFiles();
        if (files == null) return new long[]{0, 0, 0};
        for (File f : files) {
            if (f == null || !f.isFile()) continue;
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (isKept(f.getAbsolutePath(), keepPath)) {
                skipped++;
                continue;
            }
            long len = f.length();
            if (f.delete()) {
                removed++;
                bytes += len;
            } else {
                skipped++;
            }
        }
        return new long[]{removed, bytes, skipped};
    }

    /** 删掉一个成品，连带它的 .part 与账本。返回释放的字节数；删不掉返回 -1 */
    static long delete(File dir, String name) {
        if (dir == null || name == null || name.trim().isEmpty()) return -1;
        String clean = name.trim();
        // 只允许删目录里的直接子项，挡掉 ../ 之类的路径
        if (clean.contains("/") || clean.contains("\\") || clean.equals(".") || clean.equals("..")) return -1;
        File f = new File(dir, clean);
        if (!f.isFile()) return -1;
        long len = f.length();
        if (!f.delete()) return -1;
        // 顺手带走半截文件与账本：同一个名字不会既有成品又有断点，但清了更干净
        deleteQuietly(new File(dir, clean + ".part"));
        deleteQuietly(new File(dir, clean + ".part.resume"));
        deleteQuietly(new File(dir, clean + ".resume"));
        return len;
    }

    private static boolean isKept(String abs, String keepPath) {
        if (keepPath == null) return false;
        return abs.equals(keepPath)
                || abs.equals(keepPath + ".part")
                || abs.equals(keepPath + ".part.resume");
    }

    private static void deleteQuietly(File f) {
        if (f != null && f.isFile()) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }
}
