package dev.zjkl.ghx;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 「在 GitHub App 中打开」的原生通道。
 *
 * 以前网页层把地址改成 `https://github.com/...`，指望 Capacitor 的
 * Bridge.launchIntent 转成隐式 ACTION_VIEW 让系统自己挑应用。问题是系统
 * 可能没把 github.com 的 App Links 默认交给 GitHub App（选择状态被禁用、
 * 或用户选了浏览器），于是点了只进浏览器，甚至弹选择器。
 *
 * 这里改成显式指定 GitHub App 的包名，绕过系统选择。不再用
 * queryIntentActivities 预检：Android 11+ 的包可见性在部分 ROM（ColorOS 等）
 * 上会把查询结果裁成空列表，导致明明装了 GitHub App 也被判成「接不住」。
 * 直接发起显式 Intent，只有系统真的抛异常时才返回 `opened=false`，
 * 让网页层走原来的隐式跳转兜底。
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
        Intent explicit = explicitIntent(url);
        if (getActivity() == null) {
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
        } catch (ActivityNotFoundException | SecurityException e) {
            // 没装 GitHub App、被卸载/禁用、或 ROM 拒绝跨应用启动：
            // 按未打开处理，由网页层兜底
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

}
