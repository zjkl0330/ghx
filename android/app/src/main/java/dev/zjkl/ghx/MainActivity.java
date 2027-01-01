package dev.zjkl.ghx;

import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** 主屏幕小组件点击时带的入口参数（如 notifications） */
    static final String EXTRA_WIDGET_ENTRY = GhxWidgetProvider.EXTRA_ENTRY;
    /** 待处理的小组件入口：onCreate 时 Bridge 还没加载完，等页面就绪后注入 */
    private String pendingWidgetEntry;
    /** 页面未就绪时的重试计数，最多 10 次（约 4 秒） */
    private int widgetEntryAttempts;

    /** 页面加载完时由 GhxWebViewClient 回调：把还没推出去的小组件入口补上 */
    void flushWidgetEntry() {
        syncWidgetEntry();
    }

    /** 通知栏「安装」按钮带过来的安装包路径 */
    static final String EXTRA_INSTALL_PATH = "dev.zjkl.ghx.INSTALL_PATH";

    /** 待安装的包：授权「安装未知应用」会离开本页，回来时要接着装 */
    private String pendingInstall;

    /** 渲染进程兜底；兼容模式下也靠它把 ?safe=1 拼到首页地址上 */
    private RendererGuard rendererGuard;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        /*
         * 第一件事：给整个进程装一个兜底处理器。
         *
         * 正常情况下 GhxApplication 已经装过了（那边更早），这里再叫一次是幂等的，
         * 只是为了防止有人把清单里的 application 改回去。
         */
        BootFailure.installCrashSink(getApplicationContext());

        /*
         * 启动记账：必须在 super.onCreate 之前，也必须早于下面读 isSafe。
         * 若上次是「前台启动阶段直接死」，这里会把连续失败次数 +1，
         * 连续两次就直接打开兼容模式 —— 那种崩溃收不到任何 Java 回调。
         */
        try {
            RendererGuard.beginBoot(getApplicationContext());
        } catch (Throwable t) {
            BootFailure.note(this, "boot-guard", t);
        }

        // 自定义插件要在 super 之前登记：BridgeActivity 在 onCreate 里就把 Bridge 建好了。
        // 登记失败不该拖垮整个启动 —— 网页层发现插件缺失会自己降级成「浏览器下载」。
        try {
            registerPlugin(ImmersivePlugin.class);
            registerPlugin(DownloadPlugin.class);
            // 备份文件的保存/读取（系统保存面板，可选 Google 云端硬盘）
            registerPlugin(ExporterPlugin.class);
            // 内置浏览器：手表上没有浏览器 App 时，外链退回自己的 WebView
            registerPlugin(InAppBrowserPlugin.class);
            // 显式唤起 GitHub App：绕过系统对 App Links 的默认处理选择
            registerPlugin(GithubAppPlugin.class);
            // 只读取预置目录里列出的应用版本（用于 GitHub 最新版检测）
            registerPlugin(InstalledAppsPlugin.class);
        } catch (Throwable t) {
            BootFailure.note(this, "registerPlugin", t);
        }

        // 必须先 super：BridgeActivity 会在这里把主题从启动屏主题切到 AppTheme.NoActionBar，
        // 切换会重新 apply 一遍窗口属性。反过来先设窗口再 super，颜色会被主题覆盖回去。
        try {
            super.onCreate(savedInstanceState);
        } catch (Throwable t) {
            // WebView 初始化失败、主题资源缺失、Bridge 装配异常都落在这里
            BootFailure.show(this, "super.onCreate", t);
            return;
        }

        /*
         * 渲染进程兜底。
         *
         * 网页渲染进程被杀时 Capacitor 默认不接管，系统会把 App 一起带走 ——
         * 用户只看到「闪一下回桌面」，连崩溃弹窗都没有。监听要在首页加载前挂上，
         * 所以紧跟在 super 之后登记。
         */
        try {
            if (getBridge() != null) {
                rendererGuard = new RendererGuard(this);
                getBridge().addWebViewListener(rendererGuard);
            }
        } catch (Throwable t) {
            BootFailure.note(this, "renderer-guard", t);
        }

        try {
            setupWindow();
        } catch (Throwable t) {
            // 已经进了页面就还能用，全屏/insets 出问题只影响观感
            BootFailure.note(this, "setupWindow", t);
        }

        /*
         * 覆盖升级或上次渲染进程崩过：先清一次 WebView 缓存再重载。
         * 升级包里网页资源的文件名会变，个别 ROM 会拿着上一版的缓存把渲染进程带崩；
         * 清 HTTP/资源缓存不动 localStorage 与保险库，代价只是重新读一遍包内资源。
         *
         * 上次崩过时同时进兼容模式：系统字体 + 不画毛玻璃 + 精简动效。
         */
        try {
            boolean safe = RendererGuard.isSafe(this);
            // 两个条件都要算：短路会让 versionChanged 没机会记住当前版本
            boolean crashClear = RendererGuard.takeClear(this);
            boolean versionClear = RendererGuard.versionChanged(this, versionCode());
            boolean clear = crashClear || versionClear;
            if ((safe || clear) && getBridge() != null && rendererGuard != null) {
                WebView wv = getBridge().getWebView();
                if (clear) {
                    try {
                        wv.clearCache(true);
                        wv.clearHistory();
                    } catch (Throwable ignored) {
                        // 清缓存失败也继续重载，别把启动卡死
                    }
                }
                String appUrl = getBridge().getAppUrl();
                rendererGuard.reload(wv, safe ? RendererGuard.withSafe(appUrl) : appUrl);
            }
            RendererGuard.explainOnce(this);
        } catch (Throwable t) {
            BootFailure.note(this, "safe-mode", t);
        }

        // 从通知栏的「安装」进来的
        try {
            handleInstallIntent(getIntent());
        } catch (Throwable t) {
            BootFailure.note(this, "handleInstallIntent", t);
        }

        // 从主屏幕小组件进来的
        try {
            String entry = getIntent() == null ? null : getIntent().getStringExtra(EXTRA_WIDGET_ENTRY);
            if (entry != null && !entry.isEmpty()) {
                getIntent().removeExtra(EXTRA_WIDGET_ENTRY);
                pendingWidgetEntry = entry;
                syncWidgetEntry();
            }
        } catch (Throwable t) {
            BootFailure.note(this, "widgetEntry", t);
        }
    }

    /**
     * 把小组件入口推给网页层：写 location.hash，页面侧监听 hashchange 并消费。
     */
    private void syncWidgetEntry() {
        if (pendingWidgetEntry == null) return;
        Bridge b = getBridge();
        WebView wv = b == null ? null : b.getWebView();
        String url = wv == null ? null : wv.getUrl();
        // 页面还没加载到应用地址时注入会落在 about:blank 上丢失：延时重试
        if (wv == null || url == null || url.startsWith("about:")) {
            if (widgetEntryAttempts < 10) {
                widgetEntryAttempts += 1;
                new android.os.Handler(getMainLooper())
                        .postDelayed(() -> guarded("widgetEntryRetry", this::syncWidgetEntry), 400);
            }
            return;
        }
        String entry = pendingWidgetEntry;
        pendingWidgetEntry = null;
        widgetEntryAttempts = 0;
        try {
            wv.evaluateJavascript(
                "(function(){ if (location.hash.indexOf('ghx-entry=') === -1) { location.hash = '#ghx-entry=" + entry.replace("'", "") + "'; } })();",
                null);
        } catch (Throwable t) {
            BootFailure.note(this, "widgetEntryPush", t);
        }
    }

    /**
     * 进程级兜底已经搬到 {@link BootFailure#installCrashSink} 与 {@link GhxApplication}：
     * 装在 Application 里能比 Activity 早一步，连 Activity 类加载失败都能接住。
     */

    /**
     * 窗口与 insets 的初始化。从原来的 onCreate 主体原样搬出来，
     * 外面套一层 try —— 这一段依赖 Bridge 已经装好，是最容易 NPE 的地方。
     */
    private void setupWindow() {
        Window window = getWindow();

        /*
         * 铺满全屏（edge-to-edge）：让内容画到状态栏与导航栏下面，再由 WebView 里的
         * --safe-* 变量把可点区域让开。
         *
         * Android 15（API 35）对 targetSdk 35 是强制 edge-to-edge，但老系统不会自动：
         * 少了这一句，Android 14 及以下仍然把 WebView 夹在两条系统栏中间，
         * 顶部一条底色、底部一条底色，看起来就是「没全屏」。
         *
         * 注意别和 Capacitor 的 adjustMarginsForEdgeToEdge 撞车 —— 那个开关会给
         * WebView 直接加四边 margin（内容被整体推离系统栏，页面里再拿 insets 就是重复让位）。
         * 我们在 capacitor.config.ts 里显式 disable 掉它，改成「WebView 铺满 + CSS 变量」。
         */
        WindowCompat.setDecorFitsSystemWindows(window, false);

        // 系统栏全透明，露出来的就是页面自己的底色；页面滚动时内容会从栏下面穿过。
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Android 10 会给透明的系统栏自动盖一层「对比度遮罩」，深色页面上就是一条灰带
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // 刘海/挖孔区域也允许绘制，否则竖屏顶部与横屏左右会各留一条黑边
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attrs);
        }

        // viewport 里的 user-scalable=no 在部分 WebView 上会被忽略，这里再关一次。
        // 双指放大后整页布局被拉大，悬浮玻璃底栏的模糊采样范围跟着变，
        // 身后的正文就会从底栏里透出来，所以手势缩放必须彻底关掉。
        // 不要动 setTextZoom：那是系统「字体大小」的通道，关掉会伤到无障碍。
        WebView webView = getBridge().getWebView();
        WebSettings settings = webView.getSettings();
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        // WebView 自身透明，启动那一瞬与横屏底部不会露出窗口底色
        webView.setBackgroundColor(Color.TRANSPARENT);

        /*
         * 把真实 insets 交给页面。
         *
         * 为什么不直接靠 CSS 的 env(safe-area-inset-*)：Android WebView 对这个函数的
         * 支持并不稳定（多数机型恒为 0），页面于是以为「没有系统栏」，顶部内容被状态栏压住。
         * 这里量一次、写成 --inset-*，CSS 里再和 env() 取 max —— 两边谁给了值就用谁，
         * 也不会出现「重复让位」（max 不是相加）。
         *
         * Capacitor 自己的 CapacitorWebView 只在 adjustMarginsForEdgeToEdge 为 auto/force
         * 时才注册监听；本项目是 disable，这里不会盖掉别人。
         */
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            /*
             * 键盘也得自己让位。
             * decorFitsSystemWindows(false) 之后，adjustResize 不再帮我们缩小窗口，
             * 输入法只会作为 ime insets 报上来。不处理的话搜索框、令牌输入框弹出键盘时
             * 会被整个盖住 —— 这是全屏铺满最容易踩的坑。
             * 判据是 ime.bottom 是否超过系统栏：手势条高度在键盘收起时也非零。
             */
            int keyboard = ime.bottom > bars.bottom ? ime.bottom : 0;
            InsetsBridge.apply(this, webView, bars.top, bars.bottom, bars.left, bars.right, keyboard, false);
            // 不消费：别的监听者（输入法、键盘避让）还要用这份 insets
            return windowInsets;
        });

        /*
         * 启动兜底：必须 force。
         *
         * insets 回调大多发生在页面开始加载之前，那一次 evaluateJavascript 跑在 about:blank 上，
         * 变量随着导航到 https://localhost/ 一起消失。而「值没变就不推」的去重会让后面的补推
         * 直接 return —— v0.6.7 之前顶栏被状态栏压住就是这个原因。
         *
         * 四次覆盖前 5 秒：本地资源一般 1 秒内加载完，慢机型也不会超过 5 秒。
         * 之后由 onResume 与 JS 主动调用 Immersive.syncInsets 兜后续场景。
         */
        webView.postDelayed(guarded("insets.300", () -> InsetsBridge.sync(this, true)), 300);
        webView.postDelayed(guarded("insets.900", () -> InsetsBridge.sync(this, true)), 900);
        webView.postDelayed(guarded("insets.2000", () -> InsetsBridge.sync(this, true)), 2000);
        webView.postDelayed(guarded("insets.4000", () -> InsetsBridge.sync(this, true)), 4000);

        /*
         * 手表形态用同一套节奏补推。
         *
         * 页面里的 index.html 只能按视口猜「像不像手表」，猜出来一律当方屏；
         * 圆屏需要的 13vw 内缩只有 Configuration.isScreenRound() 知道。
         * 首次 evaluateJavascript 很可能落在 about:blank 上（导航还没完成），
         * 所以和 insets 一样四连推，另外 GhxWebViewClient.onPageFinished 再补一次。
         */
        webView.postDelayed(guarded("watch.300", () -> WatchBridge.sync(this, true)), 300);
        webView.postDelayed(guarded("watch.900", () -> WatchBridge.sync(this, true)), 900);
        webView.postDelayed(guarded("watch.2000", () -> WatchBridge.sync(this, true)), 2000);
        webView.postDelayed(guarded("watch.4000", () -> WatchBridge.sync(this, true)), 4000);

        // 首屏稳定：把「启动中」标记清掉，别让正常退出也被记成崩溃
        webView.postDelayed(
                guarded("boot.done", () -> RendererGuard.endBoot(this)),
                RendererGuard.settleMs());

        installRenderGuard();
    }

    /**
     * 给延迟任务套一层保护：抛异常就记账，不让整个进程跟着崩。
     *
     * 主线程上 post 出去的 Runnable 一旦抛未捕获异常，进程会被直接杀掉，
     * 而这类崩法没有任何界面提示 —— 与「闪一下就没了」完全吻合，所以先堵住。
     */
    private Runnable guarded(String stage, Runnable body) {
        return () -> {
            try {
                body.run();
            } catch (Throwable t) {
                BootFailure.note(this, stage, t);
            }
        };
    }

    /**
     * 接管 WebViewClient，只为一件事：渲染进程死掉时别连累整个 App。
     *
     * Capacitor 的 BridgeWebViewClient 在 onRenderProcessGone 里返回 false，
     * 系统的默认反应是把宿主进程也杀掉 —— 这就是「没有任何提示就闪退」的由来。
     * 这里换成自己的子类，日志、弹窗、落盘都还能走。
     */
    private void installRenderGuard() {
        installRenderGuard(0);
    }

    private void installRenderGuard(int attempt) {
        try {
            // RenderProcessGoneDetail 是 API 26 才有的类型，低版本连类都不许加载
            if (Build.VERSION.SDK_INT < 26) return;
            Bridge b = getBridge();
            WebView wv = b == null ? null : b.getWebView();
            if (wv == null) {
                // Bridge 还没建好，等一会儿再试（最多四次）
                if (attempt < 4) {
                    new android.os.Handler(getMainLooper())
                            .postDelayed(() -> installRenderGuard(attempt + 1), 400);
                }
                return;
            }
            wv.setWebViewClient(new GhxWebViewClient(b));
        } catch (Throwable t) {
            BootFailure.note(this, "installRenderGuard", t);
        }
    }

    /**
     * 当前安装包的 versionCode。读不到就返回 0 —— 调用方会跳过「按版本清缓存」
     * 这条路，而不是每次启动都误判成升级。
     */
    private long versionCode() {
        try {
            android.content.pm.PackageInfo p =
                    getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
        } catch (Throwable t) {
            return 0;
        }
    }

    /**
     * 通知栏点「安装」时，Activity 已经在栈里，走的是 onNewIntent 而不是 onCreate。
     * 不处理这一条，用户点了安装会「什么都没发生」。
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        try {
            String entry = intent.getStringExtra(EXTRA_WIDGET_ENTRY);
            if (entry != null && !entry.isEmpty()) {
                intent.removeExtra(EXTRA_WIDGET_ENTRY);
                pendingWidgetEntry = entry;
                syncWidgetEntry();
            }
        } catch (Throwable t) {
            BootFailure.note(this, "widgetEntry", t);
        }
        try {
            handleInstallIntent(intent);
        } catch (Throwable t) {
            BootFailure.note(this, "onNewIntent", t);
        }
    }

    private void handleInstallIntent(Intent intent) {
        if (intent == null) return;
        String path = intent.getStringExtra(EXTRA_INSTALL_PATH);
        if (path == null || path.isEmpty()) return;
        // 消费掉：旋转屏幕、再次进前台都会重新派发 intent，不摘掉会反复弹安装器
        intent.removeExtra(EXTRA_INSTALL_PATH);
        DownloadHub.clearPendingAutoInstall(path);
        pendingInstall = path;
        tryInstallPending();
    }

    private void tryInstallPending() {
        if (pendingInstall == null) return;
        ApkInstaller.Result r = ApkInstaller.install(this, pendingInstall);
        if (r.opened) {
            pendingInstall = null;
        } else if (r.needPermission) {
            // 用户被送到「安装未知应用」设置页，回来在 onResume 里重试
        } else {
            pendingInstall = null;
            if (r.error != null) {
                android.widget.Toast.makeText(this, r.error, android.widget.Toast.LENGTH_SHORT).show();
            }
        }
    }

    /**
     * 切回前台时补一次。
     * 用户可能在别的应用里改了系统栏样式（手势导航、隐藏状态栏、旋转锁定），
     * 回来时窗口不会重新派发 insets，页面里的变量就停在旧值上。
     */
    @Override
    public void onResume() {
        super.onResume();
        /*
         * 窗口标志再写一遍。
         * 主题切换、系统改手势导航、从分屏恢复，都可能让 decorFitsSystemWindows 回到默认值 ——
         * 一旦回到 true，insets 在派发到 WebView 之前就被 decor 消费掉，
         * 页面拿到的永远是 0。这一步是幂等的，代价只有一次属性赋值。
         *
         * 整段包 try：onCreate 走到一半崩过的话 Bridge 可能是 null，
         * 那时回到前台会在这里再崩一次，用户看到的就是「一打开就退」反复循环。
         */
        try {
            Window window = getWindow();
            WindowCompat.setDecorFitsSystemWindows(window, false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            InsetsBridge.sync(this, true);
            // 页面可能刚被重新加载（data-form 会随导航丢掉），回来时补一次精确形状
            WatchBridge.sync(this, true);
        } catch (Throwable t) {
            BootFailure.note(this, "onResume", t);
        }

        // 小组件入口若因为页面还没加载好没推出去，回到前台再补一次
        try {
            syncWidgetEntry();
        } catch (Throwable t) {
            BootFailure.note(this, "syncWidgetEntry", t);
        }

        // 刚从「安装未知应用」设置页回来：放行了就接着装，不用用户再点一次
        try {
            if (pendingInstall == null) {
                String auto = DownloadHub.takePendingAutoInstall();
                if (auto != null && !auto.isEmpty()) pendingInstall = auto;
            }
            if (pendingInstall != null && ApkInstaller.canInstall(this)) {
                tryInstallPending();
            }
        } catch (Throwable t) {
            BootFailure.note(this, "tryInstallPending", t);
        }

        // 从安装器回来：包确实装上了，就把私有目录里那份删掉。
        // 私有目录在 Android 11 起文件管理器进不去，留着用户既看不见也删不掉。
        try {
            DownloadHub.cleanupMarked();
        } catch (Throwable t) {
            BootFailure.note(this, "cleanupMarked", t);
        }
    }

    /**
     * 进过后台就算「开起来了」。
     *
     * 用户按 Home、切到别的应用、从最近任务划掉，都会先走 onStop。
     * 有了这个标记，下次启动就不会把「划掉任务」误判成启动崩溃 ——
     * 否则连续划两次就被塞进兼容模式，正常用户会莫名其妙丢字体和毛玻璃。
     */
    @Override
    public void onStop() {
        super.onStop();
        try {
            RendererGuard.noteStopped(this);
        } catch (Throwable t) {
            BootFailure.note(this, "onStop", t);
        }
    }
}
