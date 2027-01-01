package __ANDROID_PACKAGE__

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.reactnativecommunity.webview.CCAdBlockEngine
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class CCBrowserBridgeModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        CCAdBlockEngine.ensureLoaded(reactContext.applicationContext)
        CCAdBlockEngine.setMediaListener { url, kind, referer, origin, userAgent ->
            try {
                if (reactContext.hasActiveReactInstance()) {
                    val payload = JSONObject()
                    payload.put("url", url)
                    payload.put("kind", kind)
                    if (referer.isNotEmpty()) payload.put("referer", referer)
                    if (origin.isNotEmpty()) payload.put("origin", origin)
                    if (userAgent.isNotEmpty()) payload.put("userAgent", userAgent)
                    reactContext
                        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("CCWebViewMedia", payload.toString())
                }
            } catch (_: Throwable) {
            }
        }
    }

    private val ioExecutor = java.util.concurrent.Executors.newFixedThreadPool(2)
    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
    @Volatile
    private var immersiveEnabled: Boolean = false
    private val pendingImmersiveTasks = ArrayList<Runnable>()

    override fun getName(): String = "CCBrowserBridge"

    override fun invalidate() {
        try {
            CCAdBlockEngine.setMediaListener(null)
        } catch (_: Throwable) {
        }
        try {
            cancelPendingImmersiveTasks()
        } catch (_: Throwable) {
        }
        try {
            ioExecutor.shutdownNow()
        } catch (_: Throwable) {
        }
        super.invalidate()
    }

    private fun cancelPendingImmersiveTasks() {
        synchronized(pendingImmersiveTasks) {
            for (r in pendingImmersiveTasks) {
                mainHandler.removeCallbacks(r)
            }
            pendingImmersiveTasks.clear()
        }
    }

    @Suppress("VisibleForTests")
    private fun collectAllAppWindows(activity: android.app.Activity): List<android.view.Window> {
        val result = ArrayList<android.view.Window>()
        val seen = java.util.IdentityHashMap<android.view.Window, Boolean>()
        fun addWindow(w: android.view.Window?) {
            if (w != null && !seen.containsKey(w)) {
                seen[w] = true
                result.add(w)
            }
        }
        fun walkForModals(v: android.view.View?) {
            if (v == null) return
            if (v is com.facebook.react.views.modal.ReactModalHostView) {
                val dlgWin = v.dialog?.window
                if (dlgWin != null && !seen.containsKey(dlgWin)) {
                    addWindow(dlgWin)
                    walkForModals(dlgWin.decorView)
                }
            }
            if (v is android.view.ViewGroup) {
                for (i in 0 until v.childCount) {
                    walkForModals(v.getChildAt(i))
                }
            }
        }
        addWindow(activity.window)
        walkForModals(activity.window?.decorView)
        // Best-effort fallback for non-React dialogs on Android <= 14 (ignored cleanly on API 35+)
        try {
            val wmgClass = Class.forName("android.view.WindowManagerGlobal")
            val wmg = wmgClass.getMethod("getInstance").invoke(null)
            val rootsField = wmgClass.getDeclaredField("mRoots")
            rootsField.isAccessible = true
            val roots = rootsField.get(wmg) as? List<*>
            roots?.forEach { root ->
                try {
                    val viewField = root?.javaClass?.getDeclaredField("mView")
                    viewField?.isAccessible = true
                    val decor = viewField?.get(root) as? android.view.View
                    val winField = decor?.javaClass?.getDeclaredField("mWindow")
                    winField?.isAccessible = true
                    addWindow(winField?.get(decor) as? android.view.Window)
                } catch (_: Throwable) {}
            }
        } catch (_: Throwable) {}
        return result
    }

    private fun applyHighRefreshRateToWindow(win: android.view.Window) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
            val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                win.context?.display ?: reactContext.currentActivity?.display
            } else {
                @Suppress("DEPRECATION")
                win.windowManager?.defaultDisplay
            } ?: return
            val currentMode = display.mode ?: return
            val supported = display.supportedModes ?: return
            var bestMode = currentMode
            for (m in supported) {
                if (
                    m.physicalWidth == currentMode.physicalWidth &&
                    m.physicalHeight == currentMode.physicalHeight &&
                    m.refreshRate > bestMode.refreshRate
                ) {
                    bestMode = m
                }
            }
            val lp = win.attributes ?: return
            var changed = false
            if (lp.preferredDisplayModeId != bestMode.modeId) {
                lp.preferredDisplayModeId = bestMode.modeId
                changed = true
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && lp.preferredRefreshRate != bestMode.refreshRate) {
                lp.preferredRefreshRate = bestMode.refreshRate
                changed = true
            }
            if (changed) {
                win.attributes = lp
            }
        } catch (_: Throwable) {
        }
    }

    private fun applyImmersiveToWindow(win: android.view.Window, isDialog: Boolean, enabled: Boolean) {
        try {
            applyHighRefreshRateToWindow(win)
            androidx.core.view.WindowCompat.setDecorFitsSystemWindows(win, false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val lp = win.attributes
                if (lp != null) {
                    lp.layoutInDisplayCutoutMode = if (enabled) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                        } else {
                            android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        }
                    } else {
                        android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
                    win.attributes = lp
                }
            }
            @Suppress("DEPRECATION")
            win.statusBarColor = android.graphics.Color.TRANSPARENT
            @Suppress("DEPRECATION")
            win.navigationBarColor = android.graphics.Color.TRANSPARENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                win.isNavigationBarContrastEnforced = false
                win.isStatusBarContrastEnforced = false
            }
            if (enabled) {
                @Suppress("DEPRECATION")
                win.addFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN)
                if (isDialog) {
                    win.setLayout(
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                        android.view.ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    val contentParent = win.decorView.findViewById<android.view.ViewGroup>(android.R.id.content)
                    if (contentParent != null) {
                        contentParent.fitsSystemWindows = false
                        contentParent.setPadding(0, 0, 0, 0)
                        for (i in 0 until contentParent.childCount) {
                            val child = contentParent.getChildAt(i)
                            child?.fitsSystemWindows = false
                            child?.setPadding(0, 0, 0, 0)
                        }
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                win.clearFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN)
            }

            val compat = androidx.core.view.WindowCompat.getInsetsController(win, win.decorView)
            if (enabled) {
                compat?.systemBarsBehavior =
                    androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                compat?.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            } else {
                compat?.show(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val controller = win.insetsController
                if (controller != null) {
                    if (enabled) {
                        controller.systemBarsBehavior =
                            android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        controller.hide(android.view.WindowInsets.Type.systemBars())
                    } else {
                        controller.show(android.view.WindowInsets.Type.systemBars())
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                val decorView = win.decorView
                if (enabled) {
                    @Suppress("DEPRECATION")
                    decorView.systemUiVisibility = (
                        android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            or android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            or android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                    )
                } else {
                    @Suppress("DEPRECATION")
                    decorView.systemUiVisibility = (
                        android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    )
                }
            }
            win.decorView.requestApplyInsets()
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setAdblockEnabled(enabled: Boolean) {
        CCAdBlockEngine.setEnabled(enabled)
    }

    @ReactMethod
    fun setCustomBlockedDomains(domainsJson: String) {
        try {
            val list = ArrayList<String>()
            if (domainsJson.isNotBlank()) {
                val arr = JSONArray(domainsJson)
                for (i in 0 until arr.length()) {
                    val d = arr.optString(i, "").trim()
                    if (d.isNotEmpty()) list.add(d)
                }
            }
            CCAdBlockEngine.setCustomBlockedDomains(list)
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setAllowedServerHost(host: String) {
        try {
            CCAdBlockEngine.setAllowedServerHost(host)
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setRemoteBlockedDomains(domainsJson: String) {
        try {
            ioExecutor.execute {
                try {
                    val list = ArrayList<String>()
                    if (domainsJson.isNotBlank()) {
                        val arr = JSONArray(domainsJson)
                        list.ensureCapacity(arr.length())
                        for (i in 0 until arr.length()) {
                            val d = arr.optString(i, "").trim()
                            if (d.isNotEmpty()) list.add(d)
                        }
                    }
                    CCAdBlockEngine.setRemoteBlockedDomains(list)
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun getNativeBlockedCount(promise: Promise) {
        try {
            promise.resolve(CCAdBlockEngine.getBlockedCount().toDouble())
        } catch (t: Throwable) {
            promise.reject("ADBLOCK_COUNT_ERR", t)
        }
    }

    @ReactMethod
    fun getCookiesForUrl(url: String, promise: Promise) {
        try {
            val cm = CookieManager.getInstance()
            cm.flush()
            promise.resolve(cm.getCookie(url) ?: "")
        } catch (t: Throwable) {
            promise.resolve("")
        }
    }

    @ReactMethod
    fun enqueueNativeDownload(
        url: String,
        title: String,
        filename: String,
        headersJson: String,
        promise: Promise
    ) {
        try {
            val cleanUrl = url.trim()
            if (!cleanUrl.startsWith("http://", ignoreCase = true) && !cleanUrl.startsWith("https://", ignoreCase = true)) {
                promise.reject("INVALID_URL", "Only http/https download URLs are permitted")
                return
            }
            val dm = reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val safeFilename = filename
                .replace(Regex("[\\/:*?\"<>|]+"), "_")
                .trim()
                .ifBlank { "video_" + System.currentTimeMillis() + ".mp4" }

            val req = DownloadManager.Request(Uri.parse(cleanUrl))
                .setTitle(title.ifBlank { safeFilename })
                .setDescription("Lumio")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)
                .setDestinationInExternalFilesDir(reactContext, Environment.DIRECTORY_DOWNLOADS, safeFilename)

            var hasCookie = false
            if (headersJson.isNotBlank()) {
                val obj = JSONObject(headersJson)
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val rawVal = obj.optString(key, "").replace("\r", "").replace("\n", "").trim()
                    if (rawVal.isNotEmpty()) {
                        req.addRequestHeader(key, rawVal)
                        if (key.equals("Cookie", ignoreCase = true)) {
                            hasCookie = true
                        }
                    }
                }
            }

            if (!hasCookie) {
                try {
                    val cm = CookieManager.getInstance()
                    // Only attach cookies scoped to the exact download URL — never fall back to Referer cookies.
                    val cookie = cm.getCookie(cleanUrl) ?: ""
                    if (cookie.isNotBlank()) {
                        req.addRequestHeader("Cookie", cookie)
                    }
                } catch (_: Throwable) {
                }
            }

            val id = dm.enqueue(req)
            promise.resolve(id.toString())
        } catch (t: Throwable) {
            promise.reject("ENQUEUE_ERR", t.message ?: "Download enqueue failed", t)
        }
    }

    @ReactMethod
    fun queryNativeDownloads(idsJson: String, promise: Promise) {
        try {
            val dm = reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val arr = if (idsJson.isNotBlank()) JSONArray(idsJson) else JSONArray()
            val idList = ArrayList<Long>()
            for (i in 0 until arr.length()) {
                val parsed = arr.optString(i, "").toLongOrNull()
                if (parsed != null) idList.add(parsed)
            }
            val result = JSONObject()
            if (idList.isEmpty()) {
                promise.resolve(result.toString())
                return
            }

            val query = DownloadManager.Query().setFilterById(*idList.toLongArray())
            dm.query(query)?.use { cursor ->
                val idIdx = cursor.getColumnIndex(DownloadManager.COLUMN_ID)
                val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val bytesIdx = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val totalIdx = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                val reasonIdx = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)

                while (cursor.moveToNext()) {
                    val id = if (idIdx >= 0) cursor.getLong(idIdx) else -1L
                    if (id < 0) continue
                    val rawStatus = if (statusIdx >= 0) cursor.getInt(statusIdx) else DownloadManager.STATUS_PENDING
                    val statusStr = when (rawStatus) {
                        DownloadManager.STATUS_PENDING -> "pending"
                        DownloadManager.STATUS_RUNNING -> "running"
                        DownloadManager.STATUS_PAUSED -> "paused"
                        DownloadManager.STATUS_SUCCESSFUL -> "successful"
                        DownloadManager.STATUS_FAILED -> "failed"
                        else -> "pending"
                    }
                    val itemObj = JSONObject()
                    itemObj.put("status", statusStr)
                    itemObj.put("downloadedBytes", if (bytesIdx >= 0) cursor.getLong(bytesIdx).coerceAtLeast(0L) else 0L)
                    itemObj.put("totalBytes", if (totalIdx >= 0) cursor.getLong(totalIdx).coerceAtLeast(0L) else 0L)
                    itemObj.put("localUri", if (uriIdx >= 0) (cursor.getString(uriIdx) ?: "") else "")
                    itemObj.put("reason", if (reasonIdx >= 0) cursor.getInt(reasonIdx) else 0)
                    result.put(id.toString(), itemObj)
                }
            }
            promise.resolve(result.toString())
        } catch (t: Throwable) {
            promise.reject("QUERY_ERR", t.message ?: "Download query failed", t)
        }
    }

    @ReactMethod
    fun cancelNativeDownload(downloadIdStr: String, promise: Promise) {
        try {
            val id = downloadIdStr.toLongOrNull()
            if (id != null) {
                val dm = reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.remove(id)
            }
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun installDownloadedApk(fileUri: String, promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !reactContext.packageManager.canRequestPackageInstalls()
            ) {
                val settingsIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + reactContext.packageName)
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(settingsIntent)
                promise.resolve("permission_required")
                return
            }

            val contentUri = if (fileUri.startsWith("content://")) {
                Uri.parse(fileUri)
            } else {
                val parsedPath = if (fileUri.startsWith("file://")) Uri.parse(fileUri).path else fileUri
                if (parsedPath.isNullOrBlank()) {
                    promise.reject("INSTALL_ERR", "Invalid APK file path")
                    return
                }
                val apkFile = File(parsedPath)
                if (!apkFile.exists()) {
                    promise.reject("INSTALL_ERR", "APK file not found on device")
                    return
                }
                val authority = reactContext.packageName + ".ccapkprovider"
                FileProvider.getUriForFile(reactContext, authority, apkFile)
            }
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(installIntent)
            promise.resolve("launched")
        } catch (t: Throwable) {
            promise.reject("INSTALL_ERR", t.message ?: "Failed to start APK installer", t)
        }
    }

    @ReactMethod
    fun getActualSystemBrightness(promise: Promise) {
        try {
            val cr = reactContext.contentResolver
            try {
                val f = Settings.System.getFloat(cr, "screen_brightness_float")
                if (!f.isNaN() && !f.isInfinite() && f in 0.0f..1.0f) {
                    val clamped = kotlin.math.max(0.02, kotlin.math.min(1.0, f.toDouble()))
                    promise.resolve(clamped)
                    return
                }
            } catch (_: Throwable) {
                // Fall back to integer SCREEN_BRIGHTNESS below
            }

            val raw = Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS)
            var maxVal = 255
            try {
                val res = android.content.res.Resources.getSystem()
                val resId = res.getIdentifier("config_screenBrightnessSettingMaximum", "integer", "android")
                if (resId != 0) {
                    val v = res.getInteger(resId)
                    if (v > 0) maxVal = v
                }
            } catch (_: Throwable) {
                // Keep 255 default
            }
            if (raw > maxVal) {
                maxVal = when {
                    raw <= 1023 -> 1023
                    raw <= 2047 -> 2047
                    raw <= 4095 -> 4095
                    else -> raw
                }
            }
            val norm = kotlin.math.max(0.02, kotlin.math.min(1.0, raw.toDouble() / maxVal.toDouble()))
            promise.resolve(norm)
        } catch (_: Throwable) {
            promise.resolve(-1.0)
        }
    }

    @ReactMethod
    fun setKeepScreenOn(enabled: Boolean) {
        try {
            val activity = reactContext.currentActivity ?: return
            activity.runOnUiThread {
                try {
                    for (win in collectAllAppWindows(activity)) {
                        if (enabled) {
                            win.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        } else {
                            win.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        }
                    }
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun enableHighRefreshRate() {
        try {
            val activity = reactContext.currentActivity ?: return
            activity.runOnUiThread {
                try {
                    for (win in collectAllAppWindows(activity)) {
                        applyHighRefreshRateToWindow(win)
                    }
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setImmersiveMode(enabled: Boolean) {
        immersiveEnabled = enabled
        cancelPendingImmersiveTasks()
        try {
            val activity = reactContext.currentActivity ?: return
            activity.runOnUiThread {
                try {
                    val windows = collectAllAppWindows(activity)
                    val actWin = activity.window
                    for (win in windows) {
                        applyImmersiveToWindow(win, win !== actWin, enabled)
                    }
                } catch (_: Throwable) {
                }
            }
            if (enabled) {
                // Re-apply after orientation rotation and Modal Dialog creation settle on Android 14-16
                val delays = longArrayOf(120L, 380L, 850L)
                synchronized(pendingImmersiveTasks) {
                    for (delayMs in delays) {
                        val task = Runnable {
                            if (immersiveEnabled) {
                                val act = reactContext.currentActivity ?: return@Runnable
                                val windows = collectAllAppWindows(act)
                                val actWin = act.window
                                for (win in windows) {
                                    applyImmersiveToWindow(win, win !== actWin, true)
                                }
                            }
                        }
                        pendingImmersiveTasks.add(task)
                        mainHandler.postDelayed(task, delayMs)
                    }
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setWebViewsPaused(paused: Boolean) {
        try {
            val activity = reactContext.currentActivity ?: return
            activity.runOnUiThread {
                try {
                    fun walkViews(v: android.view.View?) {
                        if (v == null) return
                        if (v is android.webkit.WebView) {
                            try {
                                if (paused) {
                                    v.onPause()
                                } else {
                                    v.onResume()
                                }
                            } catch (_: Throwable) {}
                            return
                        }
                        if (v is android.view.ViewGroup) {
                            for (i in 0 until v.childCount) {
                                walkViews(v.getChildAt(i))
                            }
                        }
                    }
                    for (win in collectAllAppWindows(activity)) {
                        walkViews(win.decorView)
                    }
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun getVideoDimensions(fileUri: String, promise: Promise) {
        try {
            ioExecutor.execute {
                val retriever = android.media.MediaMetadataRetriever()
                try {
                    if (fileUri.startsWith("content://", ignoreCase = true)) {
                        retriever.setDataSource(reactContext, Uri.parse(fileUri))
                    } else {
                        val path = if (fileUri.startsWith("file://", ignoreCase = true)) {
                            Uri.parse(fileUri).path ?: fileUri.removePrefix("file://")
                        } else {
                            fileUri
                        }
                        retriever.setDataSource(path)
                    }
                    val rawW = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                    val rawH = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                    val rot = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
                    val swapped = (rot == 90 || rot == 270)
                    val w = if (swapped) rawH else rawW
                    val h = if (swapped) rawW else rawH
                    val obj = JSONObject()
                    obj.put("width", w)
                    obj.put("height", h)
                    promise.resolve(obj.toString())
                } catch (_: Throwable) {
                    promise.resolve("")
                } finally {
                    try { retriever.release() } catch (_: Throwable) {}
                }
            }
        } catch (_: Throwable) {
            promise.resolve("")
        }
    }

    @ReactMethod
    fun generateVideoThumbnail(fileUri: String, outputPath: String, promise: Promise) {
        try {
            ioExecutor.execute {
                val retriever = android.media.MediaMetadataRetriever()
                var rawBmp: android.graphics.Bitmap? = null
                var bmp: android.graphics.Bitmap? = null
                var tmpFile: File? = null
                try {
                    if (fileUri.startsWith("content://", ignoreCase = true)) {
                        retriever.setDataSource(reactContext, Uri.parse(fileUri))
                    } else {
                        val path = if (fileUri.startsWith("file://", ignoreCase = true)) {
                            Uri.parse(fileUri).path ?: fileUri.removePrefix("file://")
                        } else {
                            fileUri
                        }
                        retriever.setDataSource(path)
                    }
                    val durMs = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                    val targetUs = if (durMs > 4000L) (durMs * 150L) else 1500000L
                    val maxW = 480
                    rawBmp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                        retriever.getScaledFrameAtTime(
                            targetUs,
                            android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                            maxW,
                            maxW
                        ) ?: retriever.getScaledFrameAtTime(
                            0L,
                            android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                            maxW,
                            maxW
                        )
                    } else {
                        retriever.getFrameAtTime(targetUs, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                            ?: retriever.getFrameAtTime(0L, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    }
                    val src = rawBmp
                    if (src == null) {
                        promise.resolve("")
                        return@execute
                    }
                    bmp = if (src.width > maxW && src.height > 0) {
                        val scaledH = (src.height.toFloat() * (maxW.toFloat() / src.width.toFloat())).toInt().coerceAtLeast(1)
                        android.graphics.Bitmap.createScaledBitmap(src, maxW, scaledH, true)
                    } else {
                        src
                    }
                    val cleanOut = if (outputPath.startsWith("file://", ignoreCase = true)) {
                        Uri.parse(outputPath).path ?: outputPath.removePrefix("file://")
                    } else {
                        outputPath
                    }
                    val outFile = File(cleanOut)
                    outFile.parentFile?.mkdirs()
                    tmpFile = File(outFile.parentFile, outFile.name + ".tmp")
                    var compressed = false
                    java.io.FileOutputStream(tmpFile).use { fos ->
                        compressed = bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, fos)
                        fos.flush()
                    }
                    if (!compressed || tmpFile.length() <= 0L) {
                        tmpFile.delete()
                        promise.resolve("")
                        return@execute
                    }
                    if (outFile.exists()) {
                        outFile.delete()
                    }
                    if (!tmpFile.renameTo(outFile)) {
                        tmpFile.copyTo(outFile, overwrite = true)
                        tmpFile.delete()
                    }
                    tmpFile = null
                    promise.resolve("file://" + outFile.absolutePath)
                } catch (_: Throwable) {
                    try { tmpFile?.delete() } catch (_: Throwable) {}
                    promise.resolve("")
                } finally {
                    try {
                        if (bmp != null && bmp !== rawBmp && !bmp.isRecycled) bmp.recycle()
                    } catch (_: Throwable) {}
                    try {
                        if (rawBmp != null && !rawBmp.isRecycled) rawBmp.recycle()
                    } catch (_: Throwable) {}
                    try { retriever.release() } catch (_: Throwable) {}
                }
            }
        } catch (_: Throwable) {
            promise.resolve("")
        }
    }

    @ReactMethod
    fun updateDownloadService(activeCount: Int, title: String, progressPct: Int, detailText: String) {
        try {
            val safeProgress = progressPct.coerceIn(0, 100)
            if (activeCount > 0) {
                CCDownloadService.desiredActive = true
                if (CCDownloadService.updateIfRunning(activeCount, title, safeProgress, detailText)) {
                    return
                }
                val intent = Intent(reactContext, CCDownloadService::class.java)
                intent.action = CCDownloadService.ACTION_UPDATE
                intent.putExtra(CCDownloadService.EXTRA_COUNT, activeCount)
                intent.putExtra(CCDownloadService.EXTRA_TITLE, title)
                intent.putExtra(CCDownloadService.EXTRA_PROGRESS, safeProgress)
                intent.putExtra(CCDownloadService.EXTRA_DETAIL, detailText)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    reactContext.startForegroundService(intent)
                } else {
                    reactContext.startService(intent)
                }
            } else {
                CCDownloadService.desiredActive = false
                // Avoid Android 12-15 ForegroundServiceDidNotStartInTimeException when stopping before startForeground runs
                if (!CCDownloadService.stopIfRunning()) {
                    val intent = Intent(reactContext, CCDownloadService::class.java)
                    intent.action = CCDownloadService.ACTION_STOP
                    reactContext.stopService(intent)
                }
            }
        } catch (_: Throwable) {
            // Avoid Android 12+ ForegroundServiceStartNotAllowedException crashing JS caller
        }
    }
}
