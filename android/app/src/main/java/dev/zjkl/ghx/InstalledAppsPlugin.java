package dev.zjkl.ghx;

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 读取预置应用目录里那些包的本机版本。
 *
 * 只接受网页层传入的包名列表（目录是固定的），不枚举全部已安装应用；
 * Android 11+ 通过 AndroidManifest 的 <queries> 显式声明这些包名，
 * 因此不需要 QUERY_ALL_PACKAGES 权限。
 */
@CapacitorPlugin(name = "InstalledApps")
public class InstalledAppsPlugin extends Plugin {

    @PluginMethod
    public void list(PluginCall call) {
        JSObject ret = new JSObject();
        JSArray apps = new JSArray();
        try {
            PackageManager pm = getContext().getPackageManager();
            JSArray packages = call.getArray("packages");
            if (packages != null) {
                for (int i = 0; i < packages.length(); i += 1) {
                    String pkg = packages.optString(i, "");
                    if (pkg == null || pkg.trim().isEmpty()) continue;
                    pkg = pkg.trim();
                    try {
                        PackageInfo pi;
                        if (Build.VERSION.SDK_INT >= 33) {
                            pi = pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0));
                        } else {
                            pi = pm.getPackageInfo(pkg, 0);
                        }
                        ApplicationInfo ai = pi.applicationInfo;
                        if (ai == null) continue;
                        JSObject o = new JSObject();
                        o.put("packageName", pkg);
                        o.put("label", String.valueOf(pm.getApplicationLabel(ai)));
                        o.put("versionName", pi.versionName == null ? "" : pi.versionName);
                        if (Build.VERSION.SDK_INT >= 28) {
                            o.put("versionCode", pi.getLongVersionCode());
                        } else {
                            o.put("versionCode", pi.versionCode);
                        }
                        apps.put(o);
                    } catch (PackageManager.NameNotFoundException ignored) {
                        // 未安装：直接跳过，不把错误抛给整个列表
                    }
                }
            }
            ret.put("apps", apps);
            call.resolve(ret);
        } catch (Throwable t) {
            try {
                ret.put("apps", apps);
                call.resolve(ret);
            } catch (Throwable ignored) {
                call.reject("读取本机应用信息失败");
            }
        }
    }
}
