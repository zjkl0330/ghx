package dev.zjkl.ghx;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.List;

/**
 * 下载目录账本的真跑测试：建临时目录、摆文件、删，断言删除范围。
 *
 * 不依赖 android.*，用 javac + java 直接跑：
 *   bash scripts/test-dlstore.sh
 *
 * 重点不是「delete 能不能删」，而是「不该删的有没有被删」：
 * 正在下载的成品、它的 .part 与账本必须留下 —— 删了连接就写坏了。
 */
public final class DownloadStoreTest {

    private static int passed;
    private static int failed;

    public static void main(String[] args) throws Exception {
        File root = new File(System.getProperty("java.io.tmpdir"),
                "ghx-store-" + System.nanoTime());
        if (!root.mkdirs()) throw new IOException("建不了临时目录：" + root);
        try {
            listSkipsBookkeeping(root);
            listSortsNewestFirst(root);
            clearKeepsRunning(root);
            clearKeepsRunningPart(root);
            deleteRefusesTraversal(root);
            deleteRemovesPartAndLedger(root);
        } finally {
            wipe(root);
        }
        System.out.println();
        System.out.println(passed + " passed, " + failed + " failed");
        if (failed > 0) System.exit(1);
    }

    private static void listSkipsBookkeeping(File dir) throws Exception {
        wipe(dir);
        touch(new File(dir, "a.apk"), 100);
        touch(new File(dir, "b.apk.part"), 50);
        touch(new File(dir, "b.apk.part.resume"), 10);
        touch(new File(dir, ".hidden"), 5);
        if (!new File(dir, "sub").mkdirs()) throw new IOException("建不了子目录");

        List<DownloadStore.Entry> got = DownloadStore.list(dir);
        check("list 只列 a.apk 与 b.apk.part", got.size() == 2, "实际 " + got.size());
        boolean hasApk = false;
        boolean hasPart = false;
        for (DownloadStore.Entry e : got) {
            if (e.name.equals("a.apk")) {
                hasApk = e.apk && !e.part && e.bytes == 100;
            }
            if (e.name.equals("b.apk.part")) {
                hasPart = e.part && !e.apk && e.bytes == 50;
            }
        }
        check("apk 标记正确", hasApk, "a.apk");
        check("part 标记正确", hasPart, "b.apk.part");
    }

    private static void listSortsNewestFirst(File dir) throws Exception {
        wipe(dir);
        File old = touch(new File(dir, "old.apk"), 10);
        File fresh = touch(new File(dir, "new.apk"), 10);
        // 显式改时间，别依赖两次创建的毫秒差
        if (!old.setLastModified(1_700_000_000_000L)) throw new IOException("改不了时间");
        if (!fresh.setLastModified(1_700_000_100_000L)) throw new IOException("改不了时间");
        List<DownloadStore.Entry> got = DownloadStore.list(dir);
        check("按修改时间倒序", got.size() == 2 && got.get(0).name.equals("new.apk"),
                got.isEmpty() ? "空" : got.get(0).name);
    }

    private static void clearKeepsRunning(File dir) throws Exception {
        wipe(dir);
        File running = touch(new File(dir, "running.apk"), 200);
        touch(new File(dir, "done.apk"), 300);
        long[] r = DownloadStore.clear(dir, running.getAbsolutePath());
        check("clear 删掉非运行文件", r[0] == 1 && r[1] == 300, "removed=" + r[0] + " bytes=" + r[1]);
        check("clear 跳过运行中的成品", r[2] == 1, "skipped=" + r[2]);
        check("运行中的文件还在", running.isFile(), running.getPath());
        check("已完成的文件没了", !new File(dir, "done.apk").exists(), "done.apk");
    }

    private static void clearKeepsRunningPart(File dir) throws Exception {
        wipe(dir);
        File running = new File(dir, "running.apk");   // 成品还不存在
        File part = touch(new File(dir, "running.apk.part"), 120);
        File ledger = touch(new File(dir, "running.apk.part.resume"), 20);
        touch(new File(dir, "other.apk.part"), 40);
        DownloadStore.clear(dir, running.getAbsolutePath());
        check("运行中的 .part 保留", part.isFile(), part.getPath());
        check("运行中的账本保留", ledger.isFile(), ledger.getPath());
        check("别的 .part 被删", !new File(dir, "other.apk.part").exists(), "other.apk.part");
    }

    private static void deleteRefusesTraversal(File dir) throws Exception {
        wipe(dir);
        File outside = touch(new File(dir.getParentFile(), "ghx-outside-" + System.nanoTime() + ".bin"), 9);
        long r = DownloadStore.delete(dir, "../" + outside.getName());
        check("拒绝 ../ 路径", r == -1, "返回 " + r);
        check("目录外的文件没被删", outside.isFile(), outside.getPath());
        //noinspection ResultOfMethodCallIgnored
        outside.delete();
    }

    private static void deleteRemovesPartAndLedger(File dir) throws Exception {
        wipe(dir);
        File apk = touch(new File(dir, "x.apk"), 70);
        File part = touch(new File(dir, "x.apk.part"), 5);
        File ledger = touch(new File(dir, "x.apk.part.resume"), 3);
        long bytes = DownloadStore.delete(dir, "x.apk");
        check("delete 返回释放字节", bytes == 70, "返回 " + bytes);
        check("成品已删", !apk.exists(), apk.getPath());
        check("半截文件一起删", !part.exists(), part.getPath());
        check("账本一起删", !ledger.exists(), ledger.getPath());
    }

    /* ---------------- 小工具 ---------------- */

    private static File touch(File f, int bytes) throws IOException {
        File parent = f.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("建不了目录：" + parent);
        }
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(new byte[bytes]);
        }
        return f;
    }

    private static void wipe(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                wipe(f);
            }
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static void check(String name, boolean ok, String detail) {
        if (ok) {
            passed++;
            System.out.println("  ✓ " + name);
        } else {
            failed++;
            System.out.println("  ✗ " + name + "  → " + detail);
        }
    }
}
