package dev.zjkl.ghx;

import android.app.Activity;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * 渲染进程死掉时，别让系统顺手杀掉整个 App。
 *
 * 背景：WebView 的页面跑在独立沙箱进程里。它一死，Android 会回调
 * {@link WebViewClient#onRenderProcessGone}；**如果实现返回 false（或不实现），
 * 系统就认为应用没有能力处理，直接把宿主进程一并杀掉** —— 连异常栈都没有一条。
 * Capacitor 自带的 BridgeWebViewClient 正是返回 false，所以现象就是
 * 「开屏动画放完，App 瞬间消失」，logcat 里干干净净。
 *
 * 这一版有两条兜底：RenderGuard（注册在 Bridge 的 WebViewListener 上，会记日志、
 * 清缓存、给「重新加载 / 兼容模式」两个选项）与这里的返回值。**先走前者**：
 * 它才是产品化的恢复路径；没人处理时才把这句「渲染进程崩了」摆到屏幕上，
 * 至少让用户能截图。两条路都返回 true —— 进程必须活下来。
 */
final class GhxWebViewClient extends BridgeWebViewClient {

    private final Bridge bridge;

    GhxWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    @android.annotation.TargetApi(26)
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        // 交给 Bridge 的监听器链（RendererGuard 在里面）。它返回 true 就说明已经接管了，
        // 用户会看到「重新加载 / 兼容模式重启」，这里不要再叠一个面板。
        boolean handled = false;
        try {
            handled = super.onRenderProcessGone(view, detail);
        } catch (Throwable ignored) {
            // 监听器自己抛错也不能让进程死掉，落到下面那句提示
        }
        if (!handled) {
            try {
                boolean crash = detail != null && detail.didCrash();
                Activity act = bridge == null ? null : bridge.getActivity();
                if (act != null && !act.isFinishing()) {
                    String url = "?";
                    try {
                        url = String.valueOf(view == null ? null : view.getUrl());
                    } catch (Throwable ignored) {
                        // WebView 已经不可用，取 URL 也可能抛
                    }
                    BootFailure.show(act, "渲染进程已终止",
                            new IllegalStateException(
                                    (crash
                                            ? "页面渲染进程崩溃（多半是内存不足或 WebView 内核问题）"
                                            : "页面渲染进程被系统回收（内存紧张）")
                                            + "\n地址 " + url));
                }
            } catch (Throwable ignored) {
                // 兜底代码自己不能成为新的崩溃源
            }
        }
        // true = 已处理。返回 true 系统才不会杀进程。
        return true;
    }

    /**
     * 外链的最后一层兜底：系统里没人能接，就用自己的内核打开。
     *
     * Capacitor 的 {@link com.getcapacitor.Bridge#launchIntent(Uri)} 在
     * `startActivity` 抛 ActivityNotFoundException 时是**吞掉异常并返回 true** 的
     * （源码里留着一句 TODO）。手表上没有浏览器，于是每个外链都变成
     * 「点了没反应」—— 这正是用户反馈的问题。
     *
     * 这里只接管一种情况：非本站、是普通网页、且系统解析不到接收者。
     * 其余一律交回 super，保持原有行为（GitHub App、允许导航的域名、
     * mailto 之类都不受影响）。
     */
    private boolean fallbackToInApp(WebView view, String url) {
        try {
            if (url == null || view == null) return false;
            // 应用自己的页面（appUrl 配成别的域名时）照旧由 Capacitor 处理
            if (bridge != null) {
                Uri app = Uri.parse(bridge.getAppUrl());
                Uri u = Uri.parse(url);
                if (app.getScheme() != null && app.getScheme().equals(u.getScheme())
                        && app.getHost() != null && app.getHost().equals(u.getHost())) {
                    return false;
                }
            }
            if (!LinkTarget.useInApp(url, BrowserIntent.canOpen(view.getContext(), url))) return false;
            InAppBrowserActivity.start(view.getContext(), url, true);
            return true;
        } catch (Throwable t) {
            // 兜底逻辑自己不能成为新的崩溃源；返回 false 让 Capacitor 按老路走
            return false;
        }
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        String url = request == null || request.getUrl() == null ? null : request.getUrl().toString();
        if (fallbackToInApp(view, url)) return true;
        return super.shouldOverrideUrlLoading(view, request);
    }

    @SuppressWarnings("deprecation")
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        if (fallbackToInApp(view, url)) return true;
        return super.shouldOverrideUrlLoading(view, url);
    }

    /**
     * 页面每次加载完补一次手表形态。
     *
     * index.html 的内联脚本只能按视口猜，猜出来是方屏；圆屏的内缩要靠
     * Configuration.isScreenRound()。启动时那四次全在导航完成前，多半落在 about:blank 上，
     * 这里才是页面真正可执行 JS 的第一个稳定时机。
     */
    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        try {
            WatchBridge.apply(view.getContext(), view, true);
        } catch (Throwable ignored) {
            // 形态没推上去只是圆屏多留一点边距，不该影响页面本身
        }
        try {
            if (bridge != null && bridge.getActivity() instanceof MainActivity) {
                ((MainActivity) bridge.getActivity()).flushWidgetEntry();
            }
        } catch (Throwable ignored) {
            // 小组件入口推不出去不该影响页面
        }
    }
}
