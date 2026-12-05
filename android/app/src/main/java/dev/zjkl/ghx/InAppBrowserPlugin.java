package dev.zjkl.ghx;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 内置浏览器的 JS 通道。
 *
 * 只回答两个问题：「系统能不能打开这个地址」「用你自己的内核打开它」。
 * 决策放在网页层（openExternal）而不是这里 —— 那里还有「下载类链接绝不进
 * 内置内核」的规则，原生不该替它判断。
 */
@CapacitorPlugin(name = "InAppBrowser")
public class InAppBrowserPlugin extends Plugin {

    /**
     * 系统里有没有应用能接这个链接。
     *
     * 返回两个字段：
     * - web    地址本身是不是普通网页（http/https）；
     * - system 系统里有没有接收者。
     *
     * 两个都给，是为了让网页层能区分「不是网页」和「是网页但没人能开」，
     * 前者仍走原来的系统 Intent（mailto、应用深链），后者才退回内置内核。
     */
    @PluginMethod
    public void canOpen(PluginCall call) {
        String url = call.getString("url", "");
        JSObject ret = new JSObject();
        ret.put("web", LinkTarget.isWeb(url));
        ret.put("system", BrowserIntent.canOpen(getContext(), url));
        call.resolve(ret);
    }

    /** 用内置内核打开。只接受 http(s)，其余一律拒绝 —— 这一页不提供文件访问能力 */
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (!LinkTarget.isWeb(url)) {
            call.reject("只支持 http/https 地址");
            return;
        }
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", true));
        getActivity().runOnUiThread(() -> {
            InAppBrowserActivity.start(getActivity(), url, dark);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        });
    }
}
