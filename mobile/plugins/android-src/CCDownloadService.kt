package __ANDROID_PACKAGE__

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

class CCDownloadService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    @Volatile
    private var isForeground = false
    private var channelCreated = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_UPDATE
        if (action == ACTION_STOP || !desiredActive) {
            // Satisfy Android O+ startForegroundService() contract even if ACTION_STOP arrived first
            if (!isForeground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val notif = buildNotification("Downloads finished", "", 100)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                    } else {
                        startForeground(NOTIF_ID, notif)
                    }
                    isForeground = true
                } catch (_: Throwable) {
                }
            }
            stopAndRelease()
            return START_NOT_STICKY
        }

        val count = (intent?.getIntExtra(EXTRA_COUNT, 1) ?: 1).coerceAtLeast(1)
        val title = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank {
            if (count == 1) "Downloading video" else "Downloading " + count + " files"
        }
        val progress = (intent?.getIntExtra(EXTRA_PROGRESS, 0) ?: 0).coerceIn(0, 100)
        val detail = intent?.getStringExtra(EXTRA_DETAIL).orEmpty().ifBlank {
            if (progress > 0) progress.toString() + "%" else "Downloading in background..."
        }

        acquireLocks()
        val notif = buildNotification(title, detail, progress)
        if (isForeground) {
            try {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.notify(NOTIF_ID, notif)
            } catch (_: Throwable) {
            }
            activeInstance = this
            return START_NOT_STICKY
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_ID, notif)
            }
            isForeground = true
            activeInstance = this
        } catch (_: Throwable) {
            stopAndRelease()
            return START_NOT_STICKY
        }
        return START_NOT_STICKY
    }

    internal fun postNotificationUpdate(count: Int, rawTitle: String, progress: Int, rawDetail: String) {
        val safeCount = count.coerceAtLeast(1)
        val title = rawTitle.ifBlank {
            if (safeCount == 1) "Downloading video" else "Downloading " + safeCount + " files"
        }
        val safeProgress = progress.coerceIn(0, 100)
        val detail = rawDetail.ifBlank {
            if (safeProgress > 0) safeProgress.toString() + "%" else "Downloading in background..."
        }
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_ID, buildNotification(title, detail, safeProgress))
        } catch (_: Throwable) {
        }
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopAndRelease()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        stopAndRelease()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isForeground = false
        if (activeInstance === this) {
            activeInstance = null
        }
        releaseLocks()
        super.onDestroy()
    }

    private fun stopAndRelease() {
        isForeground = false
        if (activeInstance === this) {
            activeInstance = null
        }
        releaseLocks()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Throwable) {
        }
        stopSelf()
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CloudCinema:DownloadWakeLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld != true) {
                wakeLock?.acquire(60 * 60 * 1000L)
            }
        } catch (_: Throwable) {
        }

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "CloudCinema:DownloadWifiLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld != true) {
                wifiLock?.acquire()
            }
        } catch (_: Throwable) {
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Throwable) {
        }
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Throwable) {
        }
    }

    private fun buildNotification(title: String, detail: String, progress: Int): Notification {
        if (!channelCreated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Lumio Downloads",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                setShowBadge(false)
                enableVibration(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(channel)
            channelCreated = true
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val contentIntent = if (launchIntent != null) {
            PendingIntent.getActivity(this, 0, launchIntent, piFlags)
        } else {
            null
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(detail)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setProgress(100, progress, progress <= 0)
            .apply {
                if (contentIntent != null) setContentIntent(contentIntent)
            }
            .build()
    }

    companion object {
        @Volatile
        private var activeInstance: CCDownloadService? = null

        @Volatile
        var desiredActive: Boolean = false

        fun updateIfRunning(count: Int, title: String, progress: Int, detail: String): Boolean {
            val svc = activeInstance ?: return false
            if (!svc.isForeground) return false
            svc.postNotificationUpdate(count, title, progress, detail)
            return true
        }

        fun stopIfRunning(): Boolean {
            val svc = activeInstance ?: return false
            if (!svc.isForeground) return false
            svc.stopAndRelease()
            return true
        }

        const val CHANNEL_ID = "cc_downloads_bg"
        const val NOTIF_ID = 4401
        const val ACTION_UPDATE = "com.cloudcinema.app.action.DOWNLOAD_UPDATE"
        const val ACTION_STOP = "com.cloudcinema.app.action.DOWNLOAD_STOP"
        const val EXTRA_COUNT = "extra_count"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_PROGRESS = "extra_progress"
        const val EXTRA_DETAIL = "extra_detail"
    }
}
