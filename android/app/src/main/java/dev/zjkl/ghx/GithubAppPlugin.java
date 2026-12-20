package dev.zjkl.ghx;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * 「在 GitHub App 中打开」的原生通道。
 *
 * 以前网页层把地址改成 `https://github.com/...`，指望 Capacitor 的
 * Bridge.launchIntent 转成隐式 ACTION_VIEW 让系统自己挑应用。问题是系统
 * 可能没把 github.com 的 App Links 默认交给 GitHub App（选择状态被禁用、
 * 或用户选了浏览器），于是点了只进浏览器，甚至弹选择器。
 *
 * 这里改成显式指定 GitHub App 的包名，绕过系统选择。只有确认 GitHub App
 * 能接这个地址时才发起；接不住就返回 `opened=false`，让网页层走原来的
 * 隐式跳转兜底。
 */
@CapacitorPlugin(name = "GithubApp")
public class GithubAppPlugin extends Plugin {

    /** 官方 GitHub App 的包名 */
    static final String GITHUB_PACKAGE = "com.github.android";

    /**
     * 打开 GitHub App。只接受 GitHub 网页地址。
     *
     * 返回：
     * - opened  是否已成功发起显式 Intent；
     * - package 发起时指定的包名。
     */
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (!LinkTarget.isGithubWebUrl(url)) {
            call.reject("只支持 github.com / gist.github.com 的 https 地址");
            return;
        }
        Context ctx = getContext();
        Intent explicit = explicitIntent(url);
        if (ctx == null || !canResolve(ctx, explicit)) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            ret.put("package", GITHUB_PACKAGE);
            call.resolve(ret);
            return;
        }
        try {
            getActivity().startActivity(explicit);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            ret.put("package", GITHUB_PACKAGE);
            call.resolve(ret);
        } catch (ActivityNotFoundException e) {
            // 解析通过但真正启动时 App 被卸载/禁用，按未打开处理，由网页层兜底
            JSObject ret = new JSObject();
            ret.put("opened", false);
            ret.put("package", GITHUB_PACKAGE);
            call.resolve(ret);
        }
    }

    /** 显式指向 GitHub App 的 VIEW Intent */
    static Intent explicitIntent(String url) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.setPackage(GITHUB_PACKAGE);
        i.addCategory(Intent.CATEGORY_BROWSABLE);
        return i;
    }

    /**
     * GitHub App 能不能接这个地址。
     *
     * 用 queryIntentActivities 而不是 resolveActivity：显式指定包名时
     * resolveActivity 可能返回 null（没有默认处理者），而 query 能列出候选。
     * 只要列表非空就说明该包里至少有一个 Activity 匹配这个 VIEW Intent。
     */
    static boolean canResolve(Context ctx, Intent intent) {
        try {
            PackageManager pm = ctx.getPackageManager();
            List<ResolveInfo> list = pm.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
            return list != null && !list.isEmpty();
        } catch (Throwable t) {
            return false;
        }
    }
}
