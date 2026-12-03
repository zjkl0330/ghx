package dev.zjkl.ghx;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * 备份文件的保存与读取。
 *
 * 为什么不加 @capacitor/filesystem + @capacitor/share：
 *
 * - filesystem 只能写 App 自己的目录，用户拿不到，也放不进云盘；
 * - share 面板里「Google 云端硬盘」不一定注册，能不能出现看机型与版本。
 *
 * 这里走 SAF（Storage Access Framework）：
 *
 *   ACTION_CREATE_DOCUMENT → 系统「保存到」面板 → 用户选云端硬盘 / 下载 / OneDrive
 *   ACTION_OPEN_DOCUMENT   → 系统文件选择器 → 读成文本交回网页层
 *
 * 这条路不申请任何存储权限，也不需要 Drive 的 OAuth —— 用户在选择器里点到哪儿就存到哪儿，
 * Android 会把那次授权以 Uri 的形式一次性交给本应用。选 Google 云端硬盘时由 Drive 的
 * DocumentsProvider 负责上传，本应用只管往这个 Uri 里写字节。
 *
 * 写文件用 UTF-8、「wt」模式（truncate）：覆盖同名文件时不会残留上一份的尾巴。
 */
@CapacitorPlugin(name = "Exporter")
public class ExporterPlugin extends Plugin {

    /** 备份文件上限。正常几十 KB，超过这个数的多半是选错了文件 */
    private static final int MAX_BYTES = 2 * 1024 * 1024;

    /**
     * 待写入的内容。
     *
     * 为什么不从回调里的 PluginCall 再读一次：能读，但一旦 Capacitor 在保存调用时
     * 丢掉参数，用户会拿到一个 0 字节的备份文件，而且界面显示「已保存」。
     * 存在插件实例上（每个 Bridge 一个单例）最稳，回调只要取字段。
     */
    private String pendingText = "";

    @PluginMethod
    public void saveFile(PluginCall call) {
        String fileName = call.getString("fileName", "ghx-backup.json");
        String mime = call.getString("mime", "application/json");
        if (fileName == null || fileName.trim().isEmpty()) {
            fileName = "ghx-backup.json";
        }
        if (mime == null || mime.trim().isEmpty()) {
            mime = "application/json";
        }
        String text = call.getString("text", "");
        pendingText = text == null ? "" : text;

        final Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        // EXTRA_TITLE 决定系统面板里预填的文件名，也是 Drive 里保存的名字
        intent.putExtra(Intent.EXTRA_TITLE, fileName);

        final PluginCall pending = call;
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("当前没有可用的界面");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                startActivityForResult(pending, intent, "saveDone");
            } catch (Throwable t) {
                pending.reject("打不开系统保存面板：" + t.getMessage());
            }
        });
    }

    @ActivityCallback
    private void saveDone(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            // 用户按了返回：这不是错误，交给网页层按「已取消」处理
            JSObject ret = new JSObject();
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }

        String text = pendingText;
        if (text == null || text.isEmpty()) {
            // 字段丢了（进程被回收后重建）再从调用参数捞一次，别写空文件
            String again = call.getString("text", "");
            text = again == null ? "" : again;
        }
        if (text.isEmpty()) {
            call.reject("没有可写入的内容");
            return;
        }
        pendingText = "";

        try {
            ContentResolver resolver = getContext().getContentResolver();
            try (OutputStream os = resolver.openOutputStream(uri, "wt")) {
                if (os == null) {
                    call.reject("无法写入所选位置");
                    return;
                }
                os.write(text.getBytes(StandardCharsets.UTF_8));
                os.flush();
            }
            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("name", displayName(uri));
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("写入失败：" + t.getMessage());
        }
    }

    @PluginMethod
    public void pickFile(PluginCall call) {
        String mime = call.getString("mime", "*/*");
        if (mime == null || mime.trim().isEmpty()) {
            mime = "*/*";
        }

        final Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        // 云端硬盘里的文件也能直接选；不写这一行部分设备只列出本地存储
        intent.putExtra(Intent.EXTRA_LOCAL_ONLY, false);

        final PluginCall pending = call;
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("当前没有可用的界面");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                startActivityForResult(pending, intent, "pickDone");
            } catch (Throwable t) {
                pending.reject("打不开文件选择器：" + t.getMessage());
            }
        });
    }

    @ActivityCallback
    private void pickDone(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        try {
            ContentResolver resolver = getContext().getContentResolver();
            String text;
            try (InputStream is = resolver.openInputStream(uri)) {
                if (is == null) {
                    call.reject("读不到这个文件");
                    return;
                }
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[16 * 1024];
                int n;
                int total = 0;
                while ((n = is.read(chunk)) > 0) {
                    total += n;
                    if (total > MAX_BYTES) {
                        call.reject("文件超过 2 MB，不像是备份文件");
                        return;
                    }
                    buf.write(chunk, 0, n);
                }
                text = new String(buf.toByteArray(), StandardCharsets.UTF_8);
            }
            // 去掉 BOM：某些编辑器保存时会带上，JSON.parse 会直接报错
            if (!text.isEmpty() && text.charAt(0) == '\uFEFF') {
                text = text.substring(1);
            }
            JSObject ret = new JSObject();
            ret.put("name", displayName(uri));
            ret.put("text", text);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("读取失败：" + t.getMessage());
        }
    }

    /* ---------------- 二进制选择（上传到仓库用） ---------------- */

    /**
     * 二进制选择的上限。
     *
     * <p>和备份的 2 MB 分开：那个是「备份文件不可能是这么大」的合理性检查，
     * 这个要容纳手机截图（2–5 MB）、字体（几 MB）。再大的东西不该进 git。
     */
    private static final int MAX_PICK_BYTES = 8 * 1024 * 1024;

    /** 回调里可能读不到参数（进程重建），和 pendingPath 一样存在实例上 */
    private int pendingPickMax = MAX_PICK_BYTES;

    /**
     * 选一个文件读成 Base64，给「上传到仓库」用。
     *
     * <p>为什么不复用 {@link #pickFile}：那条路把字节按 UTF-8 解成 String，
     * 图片第一个非法字节就变成 U+FFFD，传上去的图是坏的，而且 size 也对不上。
     * 回调方法名必须不同（pickDoneB64），否则 Capacitor 会把结果交给文本那个。
     */
    @PluginMethod
    public void pickFileBase64(PluginCall call) {
        pendingPickMax = Math.max(1024, call.getInt("maxBytes", MAX_PICK_BYTES));

        final Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        // 云端硬盘里的文件也能直接选
        intent.putExtra(Intent.EXTRA_LOCAL_ONLY, false);

        final PluginCall pending = call;
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("当前没有可用的界面");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                startActivityForResult(pending, intent, "pickDoneB64");
            } catch (Throwable t) {
                pending.reject("打不开文件选择器：" + t.getMessage());
            }
        });
    }

    @ActivityCallback
    private void pickDoneB64(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        try {
            ContentResolver resolver = getContext().getContentResolver();
            byte[] bytes;
            try (InputStream is = resolver.openInputStream(uri)) {
                if (is == null) {
                    call.reject("读不到这个文件");
                    return;
                }
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[32 * 1024];
                int n;
                int total = 0;
                while ((n = is.read(chunk)) > 0) {
                    total += n;
                    if (total > pendingPickMax) {
                        call.reject("文件超过 " + (pendingPickMax / 1024 / 1024) + " MB，不适合放进仓库");
                        return;
                    }
                    buf.write(chunk, 0, n);
                }
                bytes = buf.toByteArray();
            }
            JSObject ret = new JSObject();
            ret.put("name", displayName(uri));
            ret.put("size", bytes.length);
            // NO_WRAP：换行会让 JS 侧的 atob 解析失败
            ret.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject("读取失败：" + t.getMessage());
        }
    }

    /* ---------------- 把下好的文件另存到用户能看到的地方 ---------------- */

    /**
     * 等待复制的源文件。
     *
     * <p>和 {@link #pendingText} 同理：回调里能重新读参数，但只要 Capacitor 或进程
     * 重建把参数弄丢，用户就会拿到一个 0 字节的包、界面还显示「已保存」。
     * 存在插件实例上最稳。
     */
    private String pendingPath = "";

    /**
     * 另存一份下好的文件。
     *
     * <p>为什么不在下载时就写公共目录：原生下载器是 32 路切片 + 断点续传，
     * 靠 {@code RandomAccessFile} 在固定偏移上写；MediaStore 的 content:// 给不了
     * 可 seek 的句柄，换过去等于把续传和并行全废掉。所以做成「下完再拷」——
     * 下载链路一个字不动，用户照样能在文件管理器里拿到包。
     *
     * <p>mode=system：直接写「下载/ghx」，Android 10+ 走 MediaStore（不需要任何权限），
     * 更老的系统退回公共目录 + WRITE_EXTERNAL_STORAGE。
     * mode=ask：拉起系统「保存到」面板，用户选哪儿（含云盘）就写哪儿。
     */
    @PluginMethod
    public void saveDownload(PluginCall call) {
        String path = call.getString("path", "");
        final String fileName = safeName(call.getString("fileName", "download.bin"));
        final String mime = mimeOf(fileName, call.getString("mime", ""));
        final String mode = call.getString("mode", "system");

        if (path == null || path.trim().isEmpty()) {
            call.reject("没有可另存的文件");
            return;
        }
        File src = new File(path);
        if (!src.exists() || src.length() == 0) {
            call.reject("文件已经不在了，可能被清理掉了");
            return;
        }

        if ("ask".equals(mode)) {
            pendingPath = src.getAbsolutePath();
            final Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_TITLE, fileName);
            final PluginCall pending = call;
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("当前没有可用的界面");
                return;
            }
            activity.runOnUiThread(() -> {
                try {
                    startActivityForResult(pending, intent, "saveDownloadDone");
                } catch (Throwable t) {
                    pendingPath = "";
                    pending.reject("打不开系统保存面板：" + t.getMessage());
                }
            });
            return;
        }

        // Android 9 及以下没有免权限的「下载」集合，写公共目录要存储权限 ——
        // 本应用不申请那个权限，所以直接换成「让用户选」，不能默默失败
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            pendingPath = src.getAbsolutePath();
            final Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_TITLE, fileName);
            final PluginCall pending = call;
            Activity activity = getActivity();
            if (activity == null) {
                call.reject("当前没有可用的界面");
                return;
            }
            activity.runOnUiThread(() -> {
                try {
                    startActivityForResult(pending, intent, "saveDownloadDone");
                } catch (Throwable t) {
                    pendingPath = "";
                    pending.reject("打不开系统保存面板：" + t.getMessage());
                }
            });
            return;
        }

        try {
            JSObject ret = copyToDownloads(src, fileName, mime);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            ret.put("error", "写不进系统下载目录：" + brief(t));
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void saveDownloadDone(PluginCall call, ActivityResult result) {
        String srcPath = pendingPath;
        pendingPath = "";
        if (call == null) {
            return;
        }
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            // 用户按了返回：不是错误，界面按「跳过另存」处理
            JSObject ret = new JSObject();
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null || srcPath.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        try (InputStream is = new FileInputStream(srcPath);
             OutputStream os = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (os == null) {
                throw new java.io.IOException("无法写入所选位置");
            }
            byte[] buf = new byte[256 * 1024];
            int n;
            long total = 0;
            while ((n = is.read(buf)) > 0) {
                os.write(buf, 0, n);
                total += n;
            }
            os.flush();
            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("uri", uri.toString());
            ret.put("display", displayName(uri));
            ret.put("where", displayName(uri));
            ret.put("bytes", total);
            call.resolve(ret);
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            ret.put("error", "写入失败：" + brief(t));
            call.resolve(ret);
        }
    }

    /**
     * 写到公共「下载/ghx」。
     *
     * <p>Android 10 起 MediaStore 的 Downloads 集合不需要权限，也不需要用户点任何东西，
     * 文件就在 {@code /sdcard/Download/ghx/} 下 —— 文件管理器和第三方安装器都能打开。
     * 先用 IS_PENDING=1 占位，写完再清零，这样复制到一半被看见也不会是个坏包。
     *
     * <p>Android 9 及以下没有这个集合，只能写公共目录的 File；那需要存储权限，
     * 本应用没申请（只下自己的包，犯不上为一个入口要全盘读写）。写不进去就明说，
     * 让用户改用「每次询问」——那条走 SAF，任何版本都不需要权限。
     */
    private JSObject copyToDownloads(File src, String fileName, String mime) throws Exception {
        String sub = "ghx";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
            cv.put(MediaStore.Downloads.MIME_TYPE, mime);
            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + sub);
            cv.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new java.io.IOException("系统没给下载集合分配条目");

            boolean ok = false;
            try (InputStream is = new FileInputStream(src);
                 OutputStream os = resolver.openOutputStream(uri)) {
                if (os == null) throw new java.io.IOException("打不开目标文件");
                byte[] buf = new byte[256 * 1024];
                int n;
                while ((n = is.read(buf)) > 0) os.write(buf, 0, n);
                os.flush();
                ok = true;
            } finally {
                if (ok) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(uri, done, null, null);
                } else {
                    // 失败了就把半截条目删掉，别在「下载」里留个坏包
                    try {
                        resolver.delete(uri, null, null);
                    } catch (Throwable ignored) {
                        // 删不掉也只能作罢
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("uri", uri.toString());
            ret.put("display", fileName);
            ret.put("where", Environment.DIRECTORY_DOWNLOADS + "/" + sub + "/" + fileName);
            return ret;
        }

        // 走到这里说明 SDK 判定和上面的闸门不一致 —— 只有一种可能：系统版本被谎报。
        // 宁可明说，也不要偷偷写公共目录（那需要本应用没申请的存储权限）。
        throw new java.io.IOException("当前系统版本不支持免权限写入下载目录");
    }

    /** 文件名兜底：去掉路径分隔符，别让「另存」写到用户选的目录外面去 */
    private static String safeName(String raw) {
        String s = raw == null ? "" : raw.trim();
        s = s.replaceAll("[\\\\/:*?\"<>|]", "_").replaceAll("[\\u0000-\\u001f]", "");
        while (s.startsWith(".")) s = s.substring(1);
        return s.isEmpty() ? "download.bin" : s;
    }

    private static String mimeOf(String fileName, String given) {
        if (given != null && !given.trim().isEmpty()) return given.trim();
        String n = fileName.toLowerCase();
        if (n.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (n.endsWith(".zip")) return "application/zip";
        if (n.endsWith(".gz") || n.endsWith(".tgz")) return "application/gzip";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".txt") || n.endsWith(".md")) return "text/plain";
        return "application/octet-stream";
    }

    /** 异常信息太长会把设置页那行撑爆，截一段就够 */
    private static String brief(Throwable t) {
        String m = t == null ? "" : (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
        return m.length() > 80 ? m.substring(0, 80) : m;
    }

    /** 从 Uri 取显示名；取不到就给个兜底，界面上不能出现空标题 */
    private String displayName(Uri uri) {        String name = null;
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    name = c.getString(idx);
                }
            }
        } catch (Throwable ignored) {
            // 某些 DocumentsProvider 不支持查询，走兜底
        }
        if (name == null || name.trim().isEmpty()) {
            name = uri.getLastPathSegment();
        }
        return name == null ? "backup.json" : name;
    }
}
