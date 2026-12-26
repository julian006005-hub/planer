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

// 1b. Add real `planer.` notification icons (monochrome white `p.` smallIcon + colored largeIcon)
const drawableDir = path.join(resDir, "drawable");
fs.mkdirSync(drawableDir, { recursive: true });
fs.writeFileSync(
  path.join(drawableDir, "ic_stat_planer.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <!-- Cleanes monochromes "p." fuer Android Statusleiste & Notifications -->
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M5.5,5.5H8.3V7.2C9.0,6.1 10.2,5.3 11.9,5.3C14.7,5.3 16.7,7.6 16.7,10.9C16.7,14.2 14.7,16.5 11.9,16.5C10.3,16.5 9.1,15.8 8.4,14.7V20.5H5.5V5.5ZM11.1,7.8C9.4,7.8 8.3,9.1 8.3,10.9C8.3,12.7 9.4,14.0 11.1,14.0C12.8,14.0 13.8,12.7 13.8,10.9C13.8,9.1 12.8,7.8 11.1,7.8Z" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M18.6,13.1C19.65,13.1 20.5,13.95 20.5,15.0C20.5,16.05 19.65,16.9 18.6,16.9C17.55,16.9 16.7,16.05 16.7,15.0C16.7,13.95 17.55,13.1 18.6,13.1Z" />
</vector>
`,
  "utf8"
);
const largeIconSrc = path.join(root, "src-tauri", "icons", "128x128.png");
if (fs.existsSync(largeIconSrc)) {
  fs.copyFileSync(largeIconSrc, path.join(drawableDir, "ic_planer_large.png"));
  console.log("[configure-android] Wrote res/drawable/ic_stat_planer.xml + ic_planer_large.png");
} else {
  console.warn("[configure-android] Warning: src-tauri/icons/128x128.png not found for largeIcon");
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

if (!manifest.includes("android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION")) {
  manifest = manifest.replace(
    /<application\b/,
    `    <uses-permission android:name="android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION" />\n\n    <application`
  );
  console.log("[configure-android] Added UPDATE_PACKAGES_WITHOUT_USER_ACTION permission");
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

if (!manifest.includes("PlanerInstallReceiver")) {
  const receiverXml = `
        <receiver
            android:name=".PlanerInstallReceiver"
            android:exported="false" />
    </application>`;
  if (!manifest.includes("</application>")) {
    throw new Error("Could not find </application> in AndroidManifest.xml");
  }
  manifest = manifest.replace("</application>", receiverXml);
  console.log("[configure-android] Added PlanerInstallReceiver for PackageInstaller sessions");
}

if (!manifest.includes("PlanerUpdatedReceiver")) {
  const updatedXml = `
        <receiver
            android:name=".PlanerUpdatedReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    </application>`;
  manifest = manifest.replace("</application>", updatedXml);
  console.log("[configure-android] Added PlanerUpdatedReceiver for post-update cleanup & relaunch");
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

// 5. Write PlanerInstallReceiver.kt & PlanerUpdaterBridge.kt next to MainActivity.kt
//    Uses Android's modern PackageInstaller.Session API with:
//    - UPDATE_PACKAGES_WITHOUT_USER_ACTION (allows silent self-updates on Android 12–16 when eligible)
//    - Foreground Activity launch for STATUS_PENDING_USER_ACTION (never blocked by Android BAL rules)
//    - Full status/error forwarding back to JS + in-app FileProvider fallback (no browser redirect!)
const receiverPath = path.join(mainActivityDir, "PlanerInstallReceiver.kt");
const receiverKt = `package ${pkgName}

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.webkit.WebView
import android.widget.Toast
import org.json.JSONObject
import java.lang.ref.WeakReference

class PlanerInstallReceiver : BroadcastReceiver() {
    companion object {
        @Volatile
        private var activityRef: WeakReference<Activity>? = null

        @Volatile
        private var webViewRef: WeakReference<WebView>? = null

        @Volatile
        private var pendingConfirmIntent: Intent? = null

        @Volatile
        var lastApkPath: String? = null

        fun attach(activity: Activity, webView: WebView?) {
            activityRef = WeakReference(activity)
            if (webView != null) {
                webViewRef = WeakReference(webView)
            }
            val pending = pendingConfirmIntent
            if (pending != null) {
                pendingConfirmIntent = null
                launchConfirm(activity, pending)
            }
        }

        fun detach(activity: Activity) {
            if (activityRef?.get() === activity) {
                activityRef = null
            }
        }

        fun notifyJs(code: String, message: String) {
            val wv = webViewRef?.get() ?: return
            val act = activityRef?.get()
            if (act != null && (act.isFinishing || act.isDestroyed)) return
            val safeCode = JSONObject.quote(code)
            val safeMsg = JSONObject.quote(message)
            val run = Runnable {
                try {
                    if (act != null && (act.isFinishing || act.isDestroyed)) return@Runnable
                    wv.evaluateJavascript(
                        "window.__planerOnInstallStatus && window.__planerOnInstallStatus($safeCode, $safeMsg);",
                        null
                    )
                } catch (_: Exception) {}
            }
            if (act != null) {
                act.runOnUiThread(run)
            } else {
                wv.post(run)
            }
        }

        private fun launchConfirm(activity: Activity, confirmIntent: Intent) {
            if (activity.isFinishing || activity.isDestroyed) {
                pendingConfirmIntent = confirmIntent
                return
            }
            activity.runOnUiThread {
                try {
                    if (activity.isFinishing || activity.isDestroyed) {
                        pendingConfirmIntent = confirmIntent
                        return@runOnUiThread
                    }
                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    activity.startActivity(confirmIntent)
                } catch (e: Exception) {
                    notifyJs("ERROR", "Dialog konnte nicht geöffnet werden: \${e.localizedMessage ?: "Unbekannt"}")
                }
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val rawMsg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirmIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmIntent != null) {
                    notifyJs("PENDING_USER_ACTION", "Installationsdialog geöffnet – bitte auf ‚Aktualisieren‘ tippen.")
                    val act = activityRef?.get()
                    if (act != null) {
                        launchConfirm(act, confirmIntent)
                    } else {
                        pendingConfirmIntent = confirmIntent
                        try {
                            confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            context.startActivity(confirmIntent)
                        } catch (_: Exception) {
                            // wird in MainActivity.onResume() sofort nachgeholt
                        }
                    }
                } else {
                    notifyJs("ERROR", "Android hat keinen Installationsdialog geliefert.")
                }
            }

            PackageInstaller.STATUS_SUCCESS -> {
                try {
                    lastApkPath?.let { java.io.File(it).delete() }
                } catch (_: Exception) {}
                notifyJs("SUCCESS", "Update installiert! App wird neu gestartet…")
            }

            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                notifyJs("ABORTED", "Installation abgebrochen.")
            }

            else -> {
                val label = when (status) {
                    PackageInstaller.STATUS_FAILURE_BLOCKED -> "Von Android blockiert"
                    PackageInstaller.STATUS_FAILURE_CONFLICT -> "Signatur- oder Versionskonflikt"
                    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "APK nicht kompatibel"
                    PackageInstaller.STATUS_FAILURE_INVALID -> "APK ungültig"
                    PackageInstaller.STATUS_FAILURE_STORAGE -> "Nicht genügend Speicherplatz"
                    else -> "Installationsfehler ($status)"
                }
                val detail = if (rawMsg.isNotBlank()) "$label: $rawMsg" else label
                notifyJs("ERROR", detail)
                val act = activityRef?.get()
                if (act != null) {
                    act.runOnUiThread {
                        Toast.makeText(act, detail, Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }
}
`;
fs.writeFileSync(receiverPath, receiverKt, "utf8");
console.log(`[configure-android] Wrote ${path.relative(root, receiverPath)}`);

const updatedReceiverPath = path.join(mainActivityDir, "PlanerUpdatedReceiver.kt");
const updatedReceiverKt = `package ${pkgName}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File

class PlanerUpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try {
            File(context.cacheDir, "planer-update.apk").delete()
            File(context.cacheDir, "planer-update.apk.part").delete()
        } catch (_: Exception) {}
        try {
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                context.startActivity(launch)
            }
        } catch (_: Exception) {
            // Android kann Auto-Start nach Background-Update drosseln
        }
    }
}
`;
fs.writeFileSync(updatedReceiverPath, updatedReceiverKt, "utf8");
console.log(`[configure-android] Wrote ${path.relative(root, updatedReceiverPath)}`);

const bridgePath = path.join(mainActivityDir, "PlanerUpdaterBridge.kt");
const bridgeKt = `package ${pkgName}

import android.app.Activity
import android.app.PendingIntent
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileInputStream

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
        PlanerInstallReceiver.lastApkPath = file.absolutePath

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
                } catch (_: Exception) {}
            }
            return "PERMISSION_REQUIRED"
        }

        return installViaSession(file)
    }

    @JavascriptInterface
    fun openLegacyInstaller(): String {
        val saved = PlanerInstallReceiver.lastApkPath ?: return "ERROR:Keine APK im Cache."
        val file = File(saved)
        if (!file.exists()) return "ERROR:APK-Datei fehlt."
        return launchLegacyViewInstaller(file)
    }

    fun resumePendingInstallIfAllowed() {
        val pending = pendingApkPath ?: return
        if (!canInstallPackages()) return
        pendingApkPath = null
        val file = File(pending)
        if (file.exists() && file.length() >= 1024L * 1024L) {
            installViaSession(file)
        }
    }

    private fun installViaSession(file: File): String {
        PlanerInstallReceiver.notifyJs("INSTALLING", "Update wird an Android übergeben…")
        Thread {
            var session: PackageInstaller.Session? = null
            try {
                val packageInstaller = activity.packageManager.packageInstaller
                // Alte/hängende Update-Sessions sauber abbrechen, damit kein Cache-/Quota-Konflikt entsteht
                try {
                    for (info in packageInstaller.mySessions) {
                        if (info.installerPackageName == activity.packageName) {
                            try { packageInstaller.abandonSession(info.sessionId) } catch (_: Exception) {}
                        }
                    }
                } catch (_: Exception) {}
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    params.setAppPackageName(activity.packageName)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }

                val sessionId = packageInstaller.createSession(params)
                session = packageInstaller.openSession(sessionId)

                session.openWrite("base.apk", 0, file.length()).use { out ->
                    FileInputStream(file).use { input ->
                        val buffer = ByteArray(65536)
                        var read: Int
                        while (input.read(buffer).also { read = it } != -1) {
                            out.write(buffer, 0, read)
                        }
                    }
                    session.fsync(out)
                }

                val callbackIntent = Intent(activity, PlanerInstallReceiver::class.java).apply {
                    action = "\${activity.packageName}.ACTION_INSTALL_RESULT"
                }
                val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        PendingIntent.FLAG_MUTABLE
                    } else {
                        0
                    }
                val pendingIntent = PendingIntent.getBroadcast(
                    activity,
                    sessionId,
                    callbackIntent,
                    pendingFlags
                )

                session.commit(pendingIntent.intentSender)
                session.close()
            } catch (e: Exception) {
                try { session?.abandon() } catch (_: Exception) {}
                val fallback = launchLegacyViewInstaller(file)
                if (fallback.startsWith("ERROR:")) {
                    PlanerInstallReceiver.notifyJs(
                        "ERROR",
                        e.localizedMessage ?: fallback.removePrefix("ERROR:")
                    )
                }
            }
        }.start()
        return "OK"
    }

    private fun launchLegacyViewInstaller(file: File): String {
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
                clipData = ClipData.newUri(activity.contentResolver, "planer-update.apk", uri)
            }
            activity.runOnUiThread {
                activity.startActivity(intent)
            }
            PlanerInstallReceiver.notifyJs("PENDING_USER_ACTION", "Installationsdialog geöffnet – bitte auf ‚Aktualisieren‘ tippen.")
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
    PlanerInstallReceiver.attach(this, webView)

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
    PlanerInstallReceiver.attach(this, appWebView)
    updaterBridge?.resumePendingInstallIfAllowed()
  }

  override fun onPause() {
    PlanerInstallReceiver.detach(this)
    super.onPause()
  }
`
  );

  fs.writeFileSync(mainActivityPath, mainActivity, "utf8");
  console.log(`[configure-android] Patched ${path.relative(root, mainActivityPath)}`);
}

// 7. Keep @JavascriptInterface methods safe from R8/ProGuard shrinking
const proguardPath = path.join(appDir, "proguard-rules.pro");
const keepRule = `\n-keepclassmembers class ${pkgName}.PlanerUpdaterBridge {\n    @android.webkit.JavascriptInterface <methods>;\n}\n-keep class ${pkgName}.PlanerInstallReceiver { *; }\n-keep class ${pkgName}.PlanerUpdatedReceiver { *; }\n`;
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
