package dev.zjkl.ghx;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * 应用内下载 + 安装的 JS 门面。
 *
 * 下载本体在 {@link DownloadHub}，续航保障在 {@link DownloadService} ——
 * 这个类只负责三件事：把 JS 参数翻成 Java、把事件转发成 notifyListeners、
 * 以及调起安装器。
 *
 * **销毁时不再取消下载。** 以前 handleOnDestroy 会断连接，于是熄屏、切后台、
 * 页面重建都会让下载半路夭折。现在 Plugin 可以随时重建，下载照跑，回来时
 * 用 status() 对账。
 */
@CapacitorPlugin(name = "Downloader")
public class DownloadPlugin extends Plugin {

    private DownloadHub.Listener bridge;

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("缺少下载地址");
            return;
        }
        if (DownloadHub.isRunning()) {
            call.reject("已有下载正在进行");
            return;
        }

        String fileName = call.getString("fileName", "download.bin");
        Long expectBoxed = call.getLong("expectBytes");
        long expect = expectBoxed == null ? 0L : expectBoxed;
        Map<String, String> headers = readHeaders(call.getObject("headers"));
        // 来源信息只用于「界面已销毁时也能补一条下载记录」，缺了不影响下载
        String repo = call.getString("repo", "");
        String kind = call.getString("kind", "");
        String tag = call.getString("tag", "");
        // 分片路数：JS 传 1 表示单线程。夹在 [1, ChunkPlan.MAX_PARTS] 之间，
        // 免得某个手滑的值把手机的连接数打爆。
        Integer partsBoxed = call.getInt("parts");
        int parts = partsBoxed == null ? 8 : partsBoxed;
        parts = Math.max(1, Math.min(parts, ChunkPlan.MAX_PARTS));
        // 断点续传默认开：上次没下完的接着下。用户点「重新下载」时传 resume=false
        Boolean resumeBoxed = call.getBoolean("resume");
        boolean resume = resumeBoxed == null || resumeBoxed;
        Boolean resetBoxed = call.getBoolean("reset");
        if (resetBoxed != null && resetBoxed) {
            DownloadHub.discard(fileName);
            resume = false;
        }

        // 先挂监听再起线程：否则第一帧进度可能早于监听注册
        attachBridge(call);

        boolean ok = DownloadHub.start(
                getContext().getApplicationContext(), url.trim(), fileName, expect, headers,
                repo == null ? "" : repo, kind == null ? "" : kind, tag == null ? "" : tag, parts,
                resume);
        if (!ok) {
            detachBridge();
            call.reject("已有下载正在进行");
            return;
        }
        // 通知栏是用户唯一能看见下载的地方，Android 13+ 没授权就什么都看不到，
        // 所以在真正开始下载这一瞬要一次 —— 此刻用户刚点过下载，上下文最清楚
        ensureNotifyPermission();
        startKeepAliveService();
    }

    /**
     * 要一次通知权限。只发起、不等结果：给了就看得见进度，不给也不影响下载，
     * 界面下次查 notifyState 就知道到底能不能看见。
     */
    private void ensureNotifyPermission() {
        if (Build.VERSION.SDK_INT < 33) return;
        try {
            if (getContext().checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                return;
            }
            final android.app.Activity act = getActivity();
            if (act == null) return;
            act.runOnUiThread(() -> {
                try {
                    act.requestPermissions(
                            new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 0x6a2);
                } catch (Exception ignored) {
                    // 系统拒绝弹窗（比如 Activity 正在销毁）就当没问过
                }
            });
        } catch (Exception ignored) {
            // 同上
        }
    }

    /**
     * 取走「下载完了但界面没来得及记」的那一条。
     *
     * 页面正常活着时，下载一结束就会来取；页面被销毁重建、或者下载期间
     * 用户退出了 App，就等下次启动再来取。取走即清空，不会重复记。
     */
    /**
     * 插件创建时把 Context 交给下载中枢，并记一笔阶段。
     *
     * <p>这一句就是「打开就闪退」的补丁。冷启动时页面一定会调一次 {@code status()}
     * 对账，而 {@code DownloadHub} 以前要等到 {@code start()} 才有 Context，
     * 于是「这条手机重来没在这个进程里下过东西」时，snapshot() 里的
     * {@code getExternalFilesDir(...)} 直接打在 null 上 —— NPE 抛在插件线程，
     * 没人接，进程当场消失。表现就是开屏动画放完就闪退。
     */
    @Override
    public void load() {
        try {
            DownloadHub.install(getContext());
        } catch (Throwable ignored) {
            // 实在拿不到 Context 也不会崩：DownloadHub 里所有用到 Context 的地方都已判空
        }
    }

    @PluginMethod
    public void takePending(PluginCall call) {
        try {
            String raw = DownloadHub.takePending(getContext());
            JSObject ret = new JSObject();
            if (raw != null) ret.put("raw", raw);
            call.resolve(ret);
        } catch (Throwable t) {
            // 插件方法里抛出去会被 Capacitor 包成 RuntimeException 打死整个进程，
            // 所以这里一律就地转成 JS 侧的错误
            call.reject("读取待认领记录失败: " + t);
        }
    }

    /**
     * 回来对账。WebView 被回收重建后，页面拿不到原来的 call，
     * 只能靠这个查询「下载是不是还在跑、结果是什么」。
     */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            DownloadHub.Snapshot s = DownloadHub.snapshot();
            ret.put("running", s.running);
            ret.put("hasResult", s.hasResult);
            ret.put("bytes", s.bytes);
            ret.put("total", s.total);
            ret.put("kbps", s.kbps);
            ret.put("fileName", s.fileName);
            ret.put("ms", s.ms);
            ret.put("parts", s.parts);
            ret.put("chunked", s.chunked);
            ret.put("resumeBytes", s.resumeBytes);
            ret.put("resumable", s.resumable);
            ret.put("resumed", s.resumed);
            if (s.path != null) ret.put("path", s.path);
            if (s.error != null) ret.put("error", s.error);
            call.resolve(ret);
        } catch (Throwable t) {
            // 对账失败不该让 App 打不开：给一个「没有在跑」的空状态，页面照常渲染
            try {
                ret.put("running", false);
                ret.put("hasResult", false);
                ret.put("error", "状态查询失败: " + t);
                call.resolve(ret);
            } catch (Throwable ignored) {
                // 连 resolve 都不行就没别的办法了
            }
        }
    }

    /**
     * 下载面板关闭、交给后台时调用；APK 下完后 DownloadService 会尝试自动
     * 跳转安装器。新下载开始会自动清掉这个标记。
     */
    @PluginMethod
    public void setBackground(PluginCall call) {
        try {
            Boolean on = call.getBoolean("on");
            DownloadHub.setBackgroundInstall(on == null || on);
            call.resolve();
        } catch (Throwable t) {
            call.reject("设置后台下载状态失败: " + t);
        }
    }

    /** 历史记录里那些落盘文件还在不在（用户可能清理过 App 存储） */
    @PluginMethod
    public void exists(PluginCall call) {
        JSObject ret = new JSObject();
        JSObject map = new JSObject();
        ret.put("exists", map);
        try {
            com.getcapacitor.JSArray paths = call.getArray("paths");
            if (paths != null) {
                for (int i = 0; i < paths.length(); i += 1) {
                    String p = paths.optString(i, "");
                    if (p == null || p.isEmpty()) continue;
                    File f = new File(p);
                    map.put(p, f.exists() && f.length() > 0);
                }
            }
            call.resolve(ret);
        } catch (Throwable t) {
            // 同上：插件方法里绝不外抛
            try {
                call.resolve(ret);
            } catch (Throwable ignored) {
                // 无计可施
            }
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        DownloadHub.cancel();
        call.resolve();
    }

    /**
     * 丢掉断点。界面上的「清除断点，重新下载」走这里 ——
     * 用户明确不想接着上次那条半截文件时，才删 .part 与账本。
     */
    @PluginMethod
    public void discard(PluginCall call) {
        String name = call.getString("fileName", "");
        if (name == null || name.trim().isEmpty()) {
            call.reject("缺少文件名");
            return;
        }
        DownloadHub.discard(name.trim());
        call.resolve();
    }

    /**
     * 下载目录里有什么、占了多少。
     *
     * 这个目录是 {@code Android/data/dev.zjkl.ghx/files/Download}，Android 11 起
     * 文件管理器进不去 —— 不给接口，用户既看不见又删不掉，只能卸载应用。
     */
    @PluginMethod
    public void list(PluginCall call) {
        JSObject ret = new JSObject();
        JSArray arr = new JSArray();
        long total = 0;
        try {
            for (DownloadStore.Entry e : DownloadHub.files()) {
                JSObject o = new JSObject();
                o.put("name", e.name);
                o.put("bytes", e.bytes);
                o.put("at", e.at);
                o.put("part", e.part);
                o.put("apk", e.apk);
                arr.put(o);
                total += e.bytes;
            }
            ret.put("files", arr);
            ret.put("totalBytes", total);
            ret.put("count", arr.length());
            call.resolve(ret);
        } catch (Throwable t) {
            // 插件线程上绝不外抛：抛出去没人接，进程会直接被杀
            ret.put("files", arr);
            ret.put("totalBytes", 0);
            ret.put("count", 0);
            ret.put("error", "读取下载目录失败");
            try {
                call.resolve(ret);
            } catch (Throwable ignored) {
                // 无计可施
            }
        }
    }

    /** 清空下载目录；正在下载的那个跳过，结果里如实说 */
    @PluginMethod
    public void clear(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            long[] r = DownloadHub.clearFiles();
            ret.put("removed", r[0]);
            ret.put("bytes", r[1]);
            ret.put("skipped", r[2]);
            call.resolve(ret);
        } catch (Throwable t) {
            ret.put("removed", 0);
            ret.put("bytes", 0);
            ret.put("skipped", 0);
            ret.put("error", "清理失败：" + t.getMessage());
            try {
                call.resolve(ret);
            } catch (Throwable ignored) {
                // 同上
            }
        }
    }

    /**
     * 用别的软件打开安装包。
     *
     * 先把包投到公共「下载/ghx」（MediaStore Downloads），再弹系统「用哪个应用打开」——
     * 系统安装器、压缩软件、网盘都能选。这是「能不能拿给别人 / 换个安装器装」的答案，
     * 光靠私有目录里的 FileProvider 做不到。
     */
    @PluginMethod
    public void share(PluginCall call) {
        String path = call.getString("path");
        ApkInstaller.Result r = ApkInstaller.share(getActivity(), path == null ? null : path.trim());
        if (r.error != null) {
            call.reject(r.error);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("opened", r.opened);
        if (r.needPermission) ret.put("needPermission", true);
        if (r.exported) ret.put("exported", true);
        call.resolve(ret);
    }

    /**
     * 申请「安装未知应用」授权后回到 App 时，onResume 会调这里补装；
     * 装完再把私有目录里的包删掉。两条安装入口（面板、通知栏）共用同一份逻辑。
     */
    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        Boolean auto = call.getBoolean("autoDelete", Boolean.TRUE);
        boolean cleanup = auto == null || auto;
        ApkInstaller.Result r = ApkInstaller.install(getActivity(), path == null ? null : path.trim(), cleanup);
        if (r.error != null) {
            call.reject(r.error);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("opened", r.opened);
        if (r.needPermission) ret.put("needPermission", true);
        call.resolve(ret);
    }

    /**
     * 通知栏进度能不能看见。
     *
     * Android 13 起 POST_NOTIFICATIONS 是运行时权限，没给时前台服务照旧跑、下载照旧，
     * 但通知被系统丢弃 —— 用户看到的就是「消息栏里什么都没有」。设置页用它来提示。
     */
    @PluginMethod
    public void notifyState(PluginCall call) {
        JSObject ret = new JSObject();
        boolean needed = Build.VERSION.SDK_INT >= 33;
        boolean granted = true;
        if (needed) {
            granted = getContext().checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }
        // 权限给了但系统里把本应用通知总开关关掉，一样看不见
        boolean enabled = true;
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager)
                    getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && Build.VERSION.SDK_INT >= 24) enabled = nm.areNotificationsEnabled();
        } catch (Exception ignored) {
            // 查不到就按「能看见」处理，别把正常的机器误报成关了
        }
        ret.put("needed", needed);
        ret.put("granted", granted);
        ret.put("enabled", enabled);
        ret.put("visible", granted && enabled);
        call.resolve(ret);
    }

    /** 跳到本应用的通知设置页（被用户关掉时给一条自救的路） */
    @PluginMethod
    public void openNotifySettings(PluginCall call) {
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                i.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开通知设置：" + e.getMessage());
        }
    }

    /* ---------------- 内部 ---------------- */

    private void attachBridge(PluginCall call) {
        detachBridge();
        bridge = new DownloadHub.Listener() {
            @Override
            public void onProgress(long bytes, long total, double kbps) {
                JSObject p = new JSObject();
                p.put("bytes", bytes);
                p.put("total", total);
                p.put("kbps", kbps);
                // 界面要显示「4 路并行」，探测完才知道实际几路，所以每帧带上
                p.put("parts", DownloadHub.currentParts());
                try {
                    notifyListeners("progress", p);
                } catch (Exception ignored) {
                    // 页面已销毁就当没人听；下载本身不受影响
                }
            }

            @Override
            public void onDone(String path, long bytes, long ms) {
                JSObject ret = new JSObject();
                ret.put("path", path);
                ret.put("bytes", bytes);
                ret.put("ms", ms);
                try {
                    call.resolve(ret);
                } catch (Exception ignored) {
                    // bridge 已销毁；结果留在 DownloadHub，由 status() 取
                }
                detachBridge();
            }

            @Override
            public void onError(String message) {
                try {
                    call.reject(message);
                } catch (Exception ignored) {
                    // 同上
                }
                detachBridge();
            }
        };
        DownloadHub.addListener(bridge);
    }

    private void detachBridge() {
        if (bridge != null) {
            DownloadHub.removeListener(bridge);
            bridge = null;
        }
    }

    /** 起前台服务。失败不影响下载，只是失去「不被冻结」的保障 */
    private void startKeepAliveService() {
        try {
            Context ctx = getContext().getApplicationContext();
            Intent i = new Intent(ctx, DownloadService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(i);
            } else {
                ctx.startService(i);
            }
        } catch (Exception ignored) {
            // 后台启动限制等情况下会被拒；下载已经跑起来了，不因此报错
        }
    }

    /** 请求头从 JS 传过来；CI 产物要带 Authorization，公开资源传空即可 */
    private static Map<String, String> readHeaders(JSObject obj) {
        Map<String, String> out = new HashMap<>();
        if (obj == null) return out;
        Iterator<String> it = obj.keys();
        while (it.hasNext()) {
            String k = it.next();
            Object v = obj.opt(k);
            if (v instanceof String && !((String) v).isEmpty()) out.put(k, (String) v);
        }
        return out;
    }

    @Override
    protected void handleOnDestroy() {
        // 只解绑转发，不动下载 —— 这是这次改动的全部意义
        detachBridge();
        super.handleOnDestroy();
    }
}
