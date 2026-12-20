package dev.zjkl.ghx;

/**
 * 外链判定的 JVM 测试。不需要模拟器 —— LinkTarget 刻意不依赖 android.*。
 *
 * 这几条判断的分量比看上去重：判错一次，要么把应用自己的页面当成外链拦下来
 * （主界面直接白屏），要么把 `file://` 放进内置内核（能读应用私有目录）。
 * 手表上没有浏览器这件事没法在模拟器里复现，但这部分逻辑可以一条条钉死。
 *
 *   bash scripts/test-link.sh
 */
public final class LinkTargetTest {

    private static int fails;

    public static void main(String[] args) {
        webCases();
        internalCases();
        hostCases();
        boundaryCases();
        useInAppCases();
        githubAppCases();

        System.out.println();
        if (fails > 0) {
            System.out.println(fails + " 项未通过");
            System.exit(1);
        }
        System.out.println("外链判定 " + total + " 条全部通过");
    }

    private static int total;

    private static void webCases() {
        yes("https 普通地址", LinkTarget.isWeb("https://github.com/zjkl0330/ghx"));
        yes("http 也算网页", LinkTarget.isWeb("http://example.com"));
        yes("大写 scheme", LinkTarget.isWeb("HTTPS://GitHub.com/a"));
        yes("带端口", LinkTarget.isWeb("https://example.com:8443/x"));
        no("javascript 不是网页", LinkTarget.isWeb("javascript:alert(1)"));
        no("intent 不是网页", LinkTarget.isWeb("intent://github.com/a/b#Intent;end"));
        no("file 不是网页", LinkTarget.isWeb("file:///etc/passwd"));
        no("data 不是网页", LinkTarget.isWeb("data:text/html,<h1>x</h1>"));
        no("mailto 不是网页", LinkTarget.isWeb("mailto:a@b.com"));
        no("没有主机名的 https", LinkTarget.isWeb("https:///path"));
        no("空串", LinkTarget.isWeb(""));
        no("null", LinkTarget.isWeb(null));
        no("纯路径", LinkTarget.isWeb("/a/b"));
    }

    private static void internalCases() {
        yes("Capacitor 的 localhost", LinkTarget.isInternal("https://localhost/"));
        yes("带端口也是 localhost", LinkTarget.isInternal("https://localhost:8080/index.html"));
        yes("127.0.0.1", LinkTarget.isInternal("http://127.0.0.1:3000/"));
        yes("capacitor scheme", LinkTarget.isInternal("capacitor://localhost/pulls"));
        yes("about:blank", LinkTarget.isInternal("about:blank"));
        yes("file 留在本进程", LinkTarget.isInternal("file:///android_asset/x.html"));
        yes("data 不交给系统", LinkTarget.isInternal("data:text/plain,hi"));
        yes("javascript 不交给系统", LinkTarget.isInternal("javascript:void(0)"));
        yes("相对地址", LinkTarget.isInternal("/pulls/1"));
        no("GitHub 不是内部页", LinkTarget.isInternal("https://github.com/a/b"));
        no("mailto 不是内部页", LinkTarget.isInternal("mailto:a@b.com"));
        no("intent 不是内部页", LinkTarget.isInternal("intent://x#Intent;end"));
    }

    private static void hostCases() {
        eq("去掉 www.", "github.com", LinkTarget.hostOf("https://www.GitHub.com/a/b"));
        eq("保留子域", "gist.github.com", LinkTarget.hostOf("https://gist.github.com/x"));
        eq("带端口只取主机", "example.com", LinkTarget.hostOf("https://example.com:8443/x"));
        eq("非网页没有主机名", "", LinkTarget.hostOf("mailto:a@b.com"));
        eq("空串", "", LinkTarget.hostOf(""));
    }

    /**
     * 最容易写错的两处：
     * 1. `localhost.evil.com` 不能被当成内部页（前缀匹配就会中招）；
     * 2. `https://localhost@evil.com` 的主机是 evil.com，不是 localhost。
     */
    private static void boundaryCases() {
        no("localhost.evil.com 不是内部页",
                LinkTarget.isInternal("https://localhost.evil.com/"));
        no("userinfo 里的 localhost 不算主机",
                LinkTarget.isInternal("https://localhost@evil.com/"));
        no("带 userinfo 的 GitHub 仍是外链",
                LinkTarget.isInternal("https://localhost@github.com/a"));
    }

    /** 兜底闸门：只有「是网页 + 不是本站 + 系统没人接」三条同时成立才接管 */
    private static void useInAppCases() {
        yes("外链 + 系统没人接 → 内置", LinkTarget.useInApp("https://github.com/a/b", false));
        no("外链 + 系统能开 → 交给系统", LinkTarget.useInApp("https://github.com/a/b", true));
        no("应用自己的页面永不接管", LinkTarget.useInApp("https://localhost/", false));
        no("mailto 不进内置", LinkTarget.useInApp("mailto:a@b.com", false));
        no("空地址", LinkTarget.useInApp(null, false));
    }

    /** 交给 GitHub App 的地址白名单：和网页层 isGithubWebUrl 保持同一条规则 */
    private static void githubAppCases() {
        yes("仓库地址", LinkTarget.isGithubWebUrl("https://github.com/zjkl0330/ghx"));
        yes("仓库子路径", LinkTarget.isGithubWebUrl("https://github.com/zjkl0330/ghx/tree/main/src"));
        yes("gist 地址", LinkTarget.isGithubWebUrl("https://gist.github.com/zjkl0330/abc123"));
        yes("大写主机", LinkTarget.isGithubWebUrl("https://GitHub.com/zjkl0330/ghx?tab=readme"));
        no("http 不进 App", LinkTarget.isGithubWebUrl("http://github.com/zjkl0330/ghx"));
        no("别的域名", LinkTarget.isGithubWebUrl("https://evil.com/github.com/zjkl0330"));
        no("后缀伪装", LinkTarget.isGithubWebUrl("https://github.com.evil.com/zjkl0330"));
        no("api 子域", LinkTarget.isGithubWebUrl("https://api.github.com/repos/zjkl0330/ghx"));
        no("只有域名", LinkTarget.isGithubWebUrl("https://github.com"));
        no("只有斜杠", LinkTarget.isGithubWebUrl("https://github.com/"));
        no("伪协议", LinkTarget.isGithubWebUrl("javascript:alert(1)"));
        no("空串", LinkTarget.isGithubWebUrl(""));
        no("null", LinkTarget.isGithubWebUrl(null));
    }

    private static void yes(String name, boolean ok) {
        total++;
        if (ok) return;
        fails++;
        System.out.println("✗ " + name + "：期望 true，实际 false");
    }

    private static void no(String name, boolean ok) {
        total++;
        if (!ok) return;
        fails++;
        System.out.println("✗ " + name + "：期望 false，实际 true");
    }

    private static void eq(String name, String want, String got) {
        total++;
        if (want.equals(got)) return;
        fails++;
        System.out.println("✗ " + name + "：期望 [" + want + "]，实际 [" + got + "]");
    }
}
