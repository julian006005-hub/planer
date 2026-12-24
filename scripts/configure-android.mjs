import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const androidDir = path.join(root, "src-tauri", "gen", "android");
const appDir = path.join(androidDir, "app");
const mainDir = path.join(appDir, "src", "main");
const resDir = path.join(mainDir, "res");
const iconsSrcDir = path.join(root, "src-tauri", "icons", "android");

if (!fs.existsSync(mainDir)) {
  console.error(`Android project not found at: ${mainDir}`);
  process.exit(1);
}

// 1. Copy custom Android launcher icons (fixes default Tauri icon after `tauri android init`)
function copyRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

if (fs.existsSync(iconsSrcDir)) {
  copyRecursive(iconsSrcDir, resDir);
  const anydpiDir = path.join(resDir, "mipmap-anydpi-v26");
  const launcherXml = path.join(anydpiDir, "ic_launcher.xml");
  const roundXml = path.join(anydpiDir, "ic_launcher_round.xml");
  if (fs.existsSync(launcherXml) && !fs.existsSync(roundXml)) {
    fs.copyFileSync(launcherXml, roundXml);
  }
  console.log("[configure-android] Copied custom icons from src-tauri/icons/android -> res/");
} else {
  console.warn("[configure-android] Warning: src-tauri/icons/android not found!");
}

// 2. Write FileProvider paths XML for internal cache APK updates
const xmlDir = path.join(resDir, "xml");
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(
  path.join(xmlDir, "planer_updater_paths.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <cache-path name="planer_updates" path="." />
</paths>
`,
  "utf8"
);
console.log("[configure-android] Wrote res/xml/planer_updater_paths.xml");

// 3. Patch AndroidManifest.xml with REQUEST_INSTALL_PACKAGES + FileProvider
const manifestPath = path.join(mainDir, "AndroidManifest.xml");
let manifest = fs.readFileSync(manifestPath, "utf8");

if (!manifest.includes("android.permission.REQUEST_INSTALL_PACKAGES")) {
  manifest = manifest.replace(
    /<application\b/,
    `    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application`
  );
  console.log("[configure-android] Added REQUEST_INSTALL_PACKAGES permission");
}

if (!manifest.includes("planer_updater_provider")) {
  const providerXml = `
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.planer_updater_provider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/planer_updater_paths" />
        </provider>
    </application>`;
  if (!manifest.includes("</application>")) {
    throw new Error("Could not find </application> in AndroidManifest.xml");
  }
  manifest = manifest.replace("</application>", providerXml);
  console.log("[configure-android] Added FileProvider for in-app APK updates");
}

fs.writeFileSync(manifestPath, manifest, "utf8");

// 4. Find generated MainActivity.kt (supports package folders under java/ or kotlin/)
function findFile(dir, targetName) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, targetName);
      if (found) return found;
    } else if (entry.name === targetName) {
      return full;
    }
  }
  return null;
}

const mainActivityPath = findFile(path.join(mainDir, "java"), "MainActivity.kt")
  ?? (fs.existsSync(path.join(mainDir, "kotlin")) ? findFile(path.join(mainDir, "kotlin"), "MainActivity.kt") : null);

if (!mainActivityPath) {
  throw new Error("Could not find generated MainActivity.kt");
}

const mainActivityDir = path.dirname(mainActivityPath);
let mainActivity = fs.readFileSync(mainActivityPath, "utf8");
const pkgMatch = mainActivity.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
if (!pkgMatch) {
  throw new Error(`Could not detect package name in ${mainActivityPath}`);
}
const pkgName = pkgMatch[1];

// 5. Write PlanerUpdaterBridge.kt next to MainActivity.kt
const bridgePath = path.join(mainActivityDir, "PlanerUpdaterBridge.kt");
const bridgeKt = `package ${pkgName}

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import java.io.File

class PlanerUpdaterBridge(private val activity: Activity) {
    @Volatile
    private var pendingApkPath: String? = null

    @JavascriptInterface
    fun canInstallPackages(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            activity.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    @JavascriptInterface
    fun installApk(path: String): String {
        val file = File(path)
        if (!file.exists() || file.length() < 1024L * 1024L) {
            return "ERROR:APK-Datei fehlt oder ist unvollständig."
        }

        if (!canInstallPackages()) {
            pendingApkPath = file.absolutePath
            activity.runOnUiThread {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        val settingsIntent = Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:\${activity.packageName}")
                        ).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        activity.startActivity(settingsIntent)
                    }
                } catch (_: Exception) {
                    // Fallback: generic security settings handled by user
                }
            }
            return "PERMISSION_REQUIRED"
        }

        return launchInstaller(file)
    }

    fun resumePendingInstallIfAllowed() {
        val pending = pendingApkPath ?: return
        if (!canInstallPackages()) return
        pendingApkPath = null
        val file = File(pending)
        if (file.exists() && file.length() >= 1024L * 1024L) {
            launchInstaller(file)
        }
    }

    private fun launchInstaller(file: File): String {
        return try {
            val uri = FileProvider.getUriForFile(
                activity,
                "\${activity.packageName}.planer_updater_provider",
                file
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.runOnUiThread {
                activity.startActivity(intent)
            }
            "OK"
        } catch (e: Exception) {
            "ERROR:\${e.localizedMessage ?: "Installer konnte nicht gestartet werden."}"
        }
    }
}
`;
fs.writeFileSync(bridgePath, bridgeKt, "utf8");
console.log(`[configure-android] Wrote ${path.relative(root, bridgePath)}`);

// 6. Patch MainActivity.kt (preserve package & TauriActivity base class)
//    - Register PlanerUpdaterBridge (in-app APK install)
//    - Register native OnBackPressedCallback AFTER WryActivity's callback so
//      Android 3-button Back & gesture Back navigate inside the app first!
if (!mainActivity.includes("PlanerBackCallback")) {
  if (!mainActivity.includes("import android.webkit.WebView")) {
    mainActivity = mainActivity.replace(
      /(^\s*package\s+[A-Za-z0-9_.]+[^\r\n]*\r?\n)/m,
      `$1\nimport android.webkit.WebView\n`
    );
  }
  if (!mainActivity.includes("import androidx.activity.OnBackPressedCallback")) {
    mainActivity = mainActivity.replace(
      /(^\s*package\s+[A-Za-z0-9_.]+[^\r\n]*\r?\n)/m,
      `$1\nimport androidx.activity.OnBackPressedCallback\n`
    );
  }

  const classRegex = /class\s+MainActivity\s*:\s*TauriActivity\s*\(\s*\)\s*\{/;
  if (!classRegex.test(mainActivity)) {
    throw new Error("Could not find 'class MainActivity : TauriActivity() {' in MainActivity.kt");
  }

  mainActivity = mainActivity.replace(
    classRegex,
    `class MainActivity : TauriActivity() {
  private var updaterBridge: PlanerUpdaterBridge? = null
  private var appWebView: WebView? = null
  private var backRegistered: Boolean = false

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView

    val bridge = PlanerUpdaterBridge(this)
    updaterBridge = bridge
    webView.addJavascriptInterface(bridge, "PlanerUpdater")

    if (!backRegistered) {
      backRegistered = true
      onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
        // Marker: PlanerBackCallback
        override fun handleOnBackPressed() {
          val wv = appWebView
          if (wv == null) {
            isEnabled = false
            this@MainActivity.onBackPressedDispatcher.onBackPressed()
            isEnabled = true
            return
          }
          wv.evaluateJavascript(
            "(function(){try{return (window.__planerHandleBack && window.__planerHandleBack()) ? '1' : '0';}catch(e){return '0';}})()"
          ) { result ->
            if (result != "\\\"1\\\"") {
              runOnUiThread {
                isEnabled = false
                this@MainActivity.onBackPressedDispatcher.onBackPressed()
                isEnabled = true
              }
            }
          }
        }
      })
    }
  }

  override fun onResume() {
    super.onResume()
    updaterBridge?.resumePendingInstallIfAllowed()
  }
`
  );

  fs.writeFileSync(mainActivityPath, mainActivity, "utf8");
  console.log(`[configure-android] Patched ${path.relative(root, mainActivityPath)}`);
}

// 7. Keep @JavascriptInterface methods safe from R8/ProGuard shrinking
const proguardPath = path.join(appDir, "proguard-rules.pro");
const keepRule = `\n-keepclassmembers class ${pkgName}.PlanerUpdaterBridge {\n    @android.webkit.JavascriptInterface <methods>;\n}\n`;
if (fs.existsSync(proguardPath)) {
  const existing = fs.readFileSync(proguardPath, "utf8");
  if (!existing.includes("PlanerUpdaterBridge")) {
    fs.writeFileSync(proguardPath, existing + keepRule, "utf8");
    console.log("[configure-android] Added ProGuard keep rule for PlanerUpdaterBridge");
  }
} else {
  fs.writeFileSync(proguardPath, keepRule, "utf8");
  console.log("[configure-android] Created proguard-rules.pro with PlanerUpdaterBridge keep rule");
}
