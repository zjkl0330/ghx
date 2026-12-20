package dev.zjkl.ghx;

import java.net.URI;
import java.util.Locale;

/**
 * 「这个地址该由谁打开」的判断。
 *
 * 单独拎成一个类是为了能在 JVM 上直接测（{@code android/test-jvm}）：
 * 手表上没有浏览器这件事没法在模拟器里复现，但「什么算网页地址」
 * 「什么算应用自己的地址」是纯字符串判断，可以一条条钉死。
 *
 * 两条结论：
 * - {@link #isWeb}      普通 http(s) 网页，可能交给浏览器，也可能交给内置内核；
 * - {@link #isInternal} 应用自己的资源（Capacitor 本地页），任何情况下都不能拦。
 *
 * 「系统里有没有人接这个 Intent」需要 PackageManager，放在
 * {@link BrowserIntent} 里 —— 那个类进不了 JVM 单测，这里刻意不碰 android.*。
 */
final class LinkTarget {

    private LinkTarget() {}

    /**
     * 能当网页加载的地址：http/https，且必须有主机名。
     *
     * 用 {@link URI} 而不是 {@code android.net.Uri}：前者是 JDK 的，
     * 在 JVM 单测里也能跑；两者对这类地址的解析结果一致。
     *
     * 主机名判空不能省 —— `https:///path` 这种畸形串能被解析出 scheme，
     * 但没有 host，交给 WebView 只会得到一个空白页。
     */
    static boolean isWeb(String raw) {
        if (raw == null || raw.isEmpty()) return false;
        try {
            URI u = new URI(raw);
            String scheme = u.getScheme();
            if (scheme == null) return false;
            scheme = scheme.toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) return false;
            String host = u.getHost();
            return host != null && !host.isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 应用自己的页面。
     *
     * Capacitor 的页面跑在 `https://localhost` 上；打包资源也可能走
     * `capacitor://localhost`。这些地址如果被当作外链拦下来，主界面自己
     * 就崩了，所以判断必须放在最前面。
     *
     * `about:` / `data:` / `javascript:` / `file:` 也归到这里 —— 它们的共同点
     * 是「不该交给系统应用」，而不是「真的是应用自己的页面」。名字沿用
     * isInternal 是为了调用处读起来顺，语义看这里的注释。
     */
    static boolean isInternal(String raw) {
        if (raw == null || raw.isEmpty()) return true;
        try {
            URI u = new URI(raw);
            String scheme = u.getScheme();
            if (scheme == null) return true; // 相对地址，一定留在当前文档
            scheme = scheme.toLowerCase(Locale.ROOT);
            if (scheme.equals("capacitor") || scheme.equals("file") || scheme.equals("about")
                    || scheme.equals("data") || scheme.equals("javascript")) {
                return true;
            }
            if (!scheme.equals("http") && !scheme.equals("https")) return false;
            String host = u.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            return host.equals("localhost") || host.equals("127.0.0.1") || host.equals("[::1]");
        } catch (Exception e) {
            return true;
        }
    }

    /**
     * 这个地址该不该交给内置内核。
     *
     * 决策本身只有一行，但它是整个兜底的闸门，所以单独成函数、单独测：
     * - 不是网页（mailto、intent、file）→ 不接管；
     * - 是应用自己的页面 → 不接管（接管了主界面会白屏）；
     * - 系统里有人能开 → 不接管（装了浏览器的手机不能被夺走）；
     * - 其余 → 内置内核。
     */
    static boolean useInApp(String url, boolean systemCanOpen) {
        if (!isWeb(url)) return false;
        if (isInternal(url)) return false;
        return !systemCanOpen;
    }

    /**
     * 能不能明确交给 GitHub App：只认 github.com / gist.github.com 的 https 地址，且必须有路径。
     *
     * 和网页层 `isGithubWebUrl` 是同一条规则的两份实现：网页层挡住伪协议，
     * 这里再挡一次，原生插件不信任调用方传进来的字符串。
     */
    static boolean isGithubWebUrl(String raw) {
        if (!isWeb(raw)) return false;
        try {
            URI u = new URI(raw);
            if (!"https".equalsIgnoreCase(u.getScheme())) return false;
            if (u.getUserInfo() != null) return false;
            String host = u.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            if (!host.equals("github.com") && !host.equals("gist.github.com")) return false;
            String path = u.getPath();
            return path != null && path.length() > 1;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 地址栏里显示的主机名：去掉 `www.`、统一小写。
     * 手表上一行只放得下十来个字符，`www.` 是最不值得占位的那四个。
     */
    static String hostOf(String raw) {
        if (raw == null) return "";
        try {
            String host = new URI(raw).getHost();
            if (host == null) return "";
            host = host.toLowerCase(Locale.ROOT);
            return host.startsWith("www.") ? host.substring(4) : host;
        } catch (Exception e) {
            return "";
        }
    }

}
