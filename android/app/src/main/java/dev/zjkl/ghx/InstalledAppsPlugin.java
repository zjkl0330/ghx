package dev.zjkl.ghx;

import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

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

    /**
     * 列出本机有启动图标的应用，供用户添加自定义更新条目时选择。
     *
     * 只在用户主动点「选择已安装应用」时调用；Android 11+ 需要清单里声明
     * MAIN/LAUNCHER 的 intent 查询（见 AndroidManifest.xml），不需要
     * QUERY_ALL_PACKAGES。
     */
    @PluginMethod
    public void launcherApps(PluginCall call) {
        JSObject ret = new JSObject();
        JSArray apps = new JSArray();
        try {
            PackageManager pm = getContext().getPackageManager();
            Intent intent = new Intent(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> found = pm.queryIntentActivities(intent, 0);
            Set<String> seen = new HashSet<>();
            for (ResolveInfo ri : found) {
                if (ri == null || ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (pkg == null || !seen.add(pkg)) continue;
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
                    // 查询过程中被卸载，跳过
                }
            }
            ret.put("apps", apps);
            call.resolve(ret);
        } catch (Throwable t) {
            try {
                ret.put("apps", apps);
                call.resolve(ret);
            } catch (Throwable ignored) {
                call.reject("读取已安装应用失败");
            }
        }
    }
}
