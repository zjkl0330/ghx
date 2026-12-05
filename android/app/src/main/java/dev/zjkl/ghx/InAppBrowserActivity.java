package dev.zjkl.ghx;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

/**
 * 内置浏览器：一块 WebView + 一条只放得下三样东西的工具栏。
 *
 * 为什么需要它：Wear OS 上通常没有预装浏览器，`ACTION_VIEW` 解析不到任何
 * Activity。主界面的外链走 Capacitor 的 Browser 插件（Custom Tabs），
 * 底层还是 startActivity —— 抛出的 ActivityNotFoundException 在 Java 侧被吞掉，
 * 用户只看到「点了没反应」。这一页就是那条路断掉之后的兜底，
 * 也是手表上唯一能看网页的地方。
 *
 * 刻意做得很小：
 * - 不引第三方内核（会多 20MB，和 mini 包的体积纪律冲突），用系统 WebView；
 * - 不做标签页、书签、历史 —— 它是「点开看一眼」的备用通道，不是浏览器；
 * - 不注册任何 intent-filter，只能由 App 自己拉起，外部应用调不到。
 *
 * 圆屏上顶部栏两侧各收 13%：表盘是圆的，顶部那条弦比中间窄得多，
 * 不收内缩的话返回键和刷新键会被切到弧线外面（和主界面 data-form='watch-round'
 * 用同一个比例）。
 */
public class InAppBrowserActivity extends AppCompatActivity {

    static final String EXTRA_URL = "dev.zjkl.ghx.BROWSER_URL";
    static final String EXTRA_DARK = "dev.zjkl.ghx.BROWSER_DARK";

    /** 圆屏水平内缩比例，与 theme.css 里的 13vw 保持一致 */
    private static final float ROUND_INSET = 0.13f;

    private WebView web;
    private TextView hostView;
    private ProgressBar progress;
    private LinearLayout errorBox;
    private TextView errorHost;
    private boolean dark = true;

    /** 由其他页面拉起。非 Activity 的 Context 必须带 NEW_TASK，否则直接抛异常 */
    static void start(Context ctx, String url, boolean dark) {
        if (ctx == null || !LinkTarget.isWeb(url)) return;
        Intent i = new Intent(ctx, InAppBrowserActivity.class);
        i.putExtra(EXTRA_URL, url);
        i.putExtra(EXTRA_DARK, dark);
        if (!(ctx instanceof android.app.Activity)) {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        }
        try {
            ctx.startActivity(i);
        } catch (Throwable ignored) {
            // 启动失败只影响这一次跳转，不该把调用方（可能是主界面的点击）带崩
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        dark = getIntent().getBooleanExtra(EXTRA_DARK, true);
        String url = getIntent().getStringExtra(EXTRA_URL);
        // 只认 http(s)：插件侧已经卡过一次，这里再卡一次 —— Activity 虽然是
        // exported=false，多一道校验也只花一次字符串判断，但能挡住「以后有人
        // 不小心把它导出去」这种改动。
        if (!LinkTarget.isWeb(url)) {
            finish();
            return;
        }

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }

        boolean watch = WatchBridge.isWatch(this);
        boolean round = WatchBridge.isRound(this);
        setContentView(buildContentView(watch, round));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        // 登录类站点要靠 Cookie；内置内核和主 WebView 是两个实例，不共享 localStorage
        s.setDatabaseEnabled(true);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);
        // 网页里再开新窗口没有意义（这一页没有标签栏），交给同一块 WebView 加载
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        // 手表屏幕小，双指缩放是唯一的阅读手段；缩放按钮不显示，只留手势
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // 内核只加载网络内容：文件访问一律关掉，免得被构造的页面读到应用私有目录
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            s.setSafeBrowsingEnabled(true);
        }

        web.setBackgroundColor(bg());
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        // 这一页不接管下载：手表上没有文件管理器，下了也打不开。
        // 明确说一句，别让用户以为链接坏了。
        web.setDownloadListener((u, ua, cd, mime, len) ->
                Toast.makeText(this, "内置浏览器不下载文件，请在手机上打开", Toast.LENGTH_SHORT).show());

        web.loadUrl(url);
    }

    private View buildContentView(boolean watch, boolean round) {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(bg());

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        root.addView(column, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // ── 顶部栏 ──
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(barBg());

        final int side = round
                ? Math.round(getResources().getDisplayMetrics().widthPixels * ROUND_INSET)
                : dp(8);
        final int barH = dp(watch ? 38 : 46);
        bar.setPadding(side, 0, side, 0);

        TextView back = tool("‹", watch ? 24 : 26);
        back.setContentDescription("返回");
        back.setOnClickListener(v -> goBack());

        hostView = new TextView(this);
        hostView.setTextColor(fg());
        hostView.setTextSize(TypedValue.COMPLEX_UNIT_SP, watch ? 11 : 13);
        hostView.setSingleLine(true);
        hostView.setEllipsize(TextUtils.TruncateAt.END);
        hostView.setGravity(Gravity.CENTER);
        hostView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        LinearLayout.LayoutParams hostLp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        hostLp.setMargins(dp(4), 0, dp(4), 0);

        TextView reload = tool("↻", watch ? 20 : 22);
        reload.setContentDescription("刷新");
        reload.setOnClickListener(v -> {
            hideError();
            web.reload();
        });

        bar.addView(back, new LinearLayout.LayoutParams(dp(watch ? 30 : 36), barH));
        bar.addView(hostView, hostLp);
        bar.addView(reload, new LinearLayout.LayoutParams(dp(watch ? 30 : 36), barH));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(ColorStateList.valueOf(accent()));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(Color.TRANSPARENT));
        progress.setVisibility(View.GONE);

        column.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, barH));
        column.addView(progress, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(2)));

        // ── 内容区：WebView 与错误页叠在一起，用可见性切换 ──
        FrameLayout content = new FrameLayout(this);
        column.addView(content, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        web = new WebView(this);
        content.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        errorBox = new LinearLayout(this);
        errorBox.setOrientation(LinearLayout.VERTICAL);
        errorBox.setGravity(Gravity.CENTER);
        errorBox.setBackgroundColor(bg());
        errorBox.setVisibility(View.GONE);

        TextView title = new TextView(this);
        title.setText("打不开这个页面");
        title.setTextColor(fg());
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, watch ? 14 : 17);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));

        errorHost = new TextView(this);
        errorHost.setTextColor(sub());
        errorHost.setTextSize(TypedValue.COMPLEX_UNIT_SP, watch ? 10 : 12);
        errorHost.setGravity(Gravity.CENTER);
        errorHost.setSingleLine(true);
        errorHost.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        LinearLayout.LayoutParams ehLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ehLp.topMargin = dp(4);

        TextView retry = new TextView(this);
        retry.setText("重试");
        retry.setTextColor(accent());
        retry.setTextSize(TypedValue.COMPLEX_UNIT_SP, watch ? 12 : 14);
        retry.setGravity(Gravity.CENTER);
        retry.setPadding(dp(16), dp(8), dp(16), dp(8));
        retry.setOnClickListener(v -> {
            hideError();
            web.reload();
        });
        LinearLayout.LayoutParams retryLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        retryLp.topMargin = dp(10);

        errorBox.addView(title);
        errorBox.addView(errorHost, ehLp);
        errorBox.addView(retry, retryLp);

        content.addView(errorBox, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 系统栏让位：只给顶部栏补状态栏高度，内容区不额外加 padding，
        // 长网页滚到顶部时不会空出一条深色带。
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            bar.setPadding(side, bars.top, side, 0);
            LinearLayout.LayoutParams lp =
                    (LinearLayout.LayoutParams) bar.getLayoutParams();
            lp.height = barH + bars.top;
            bar.setLayoutParams(lp);
            // 底部手势条同样让位，否则网页最下面一行按钮点不到
            column.setPadding(0, 0, 0, bars.bottom);
            return insets;
        });

        return root;
    }

    private TextView tool(String text, int sizeSp) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(accent());
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        t.setGravity(Gravity.CENTER);
        t.setIncludeFontPadding(false);
        TypedValue out = new TypedValue();
        if (getTheme().resolveAttribute(
                android.R.attr.selectableItemBackgroundBorderless, out, true)) {
            t.setBackgroundResource(out.resourceId);
        }
        return t;
    }

    private void goBack() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        finish();
    }

    @Override
    public void onBackPressed() {
        goBack();
    }

    private void showError(String url) {
        if (errorBox == null) return;
        errorHost.setText(LinkTarget.hostOf(url));
        errorBox.setVisibility(View.VISIBLE);
        progress.setVisibility(View.GONE);
    }

    private void hideError() {
        if (errorBox != null) errorBox.setVisibility(View.GONE);
    }

    /** 页面内部的跳转与外部 scheme 的分流 */
    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request == null ? null : request.getUrl();
            return route(u == null ? null : u.toString());
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return route(url);
        }

        /**
         * 返回 true 表示「这一页不用 WebView 加载」。
         * 网页地址自己加载；其余（mailto、tel、intent）再试一次系统，
         * 失败就明确告诉用户，而不是静默。
         */
        private boolean route(String url) {
            if (LinkTarget.isWeb(url)) {
                hideError();
                return false;
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (ActivityNotFoundException e) {
                Toast.makeText(InAppBrowserActivity.this,
                        "这个链接需要别的应用才能打开", Toast.LENGTH_SHORT).show();
            } catch (Throwable ignored) {
                // 畸形 URI 之类的异常同样只影响这一次点击
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            hideError();
            hostView.setText(LinkTarget.hostOf(url));
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            progress.setVisibility(View.GONE);
            hostView.setText(LinkTarget.hostOf(url));
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            super.onReceivedError(view, request, error);
            // 只认主框架：图片、统计脚本挂掉不该把整页换成错误页
            if (request != null && request.isForMainFrame()) {
                showError(request.getUrl() == null ? null : request.getUrl().toString());
            }
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            if (progress == null) return;
            if (newProgress >= 100) {
                progress.setVisibility(View.GONE);
                return;
            }
            progress.setVisibility(View.VISIBLE);
            progress.setProgress(newProgress);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            try {
                web.setWebChromeClient(null);
                web.setWebViewClient(null);
                web.destroy();
            } catch (Throwable ignored) {
                // 销毁失败不影响进程退出
            }
            web = null;
        }
        super.onDestroy();
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private int bg() {
        return dark ? 0xFF0D1117 : 0xFFFFFFFF;
    }

    private int barBg() {
        return dark ? 0xFF161B22 : 0xFFF6F8FA;
    }

    private int fg() {
        return dark ? 0xFFE6EDF3 : 0xFF1F2328;
    }

    private int sub() {
        return dark ? 0xFF8B949E : 0xFF6E7781;
    }

    private int accent() {
        return dark ? 0xFF58A6FF : 0xFF0969DA;
    }
}
