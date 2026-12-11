package app.fiksa.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps the app alive while the editor exports (FiksaPlugin.render): a foreground service
 * with the progress in a notification, so Android does not close a minimised app halfway
 * through. The export itself runs in the plugin; this only holds the process and shows it.
 * The texts come from the page, in the app's language.
 */
class ExportService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = build(this, intent?.getStringExtra("title").orEmpty(), -1, ongoing = true)
        // Android 15+ has a type for exactly this; before it, dataSync is the one that fits.
        val type = if (Build.VERSION.SDK_INT >= 35) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
        else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        startForeground(ID, n, type)
        return START_NOT_STICKY
    }

    companion object {
        private const val ID = 7301
        private const val DONE_ID = 7302
        private const val CHANNEL = "export"

        private fun manager(ctx: Context) = ctx.getSystemService(NotificationManager::class.java)

        private fun build(ctx: Context, title: String, percent: Int, ongoing: Boolean, text: String? = null): Notification {
            manager(ctx).createNotificationChannel(NotificationChannel(CHANNEL, "Export", NotificationManager.IMPORTANCE_LOW))
            val open = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
            val tap = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            return Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle(title)
                .apply { if (text != null) setContentText(text) }
                .apply { if (ongoing) setProgress(100, percent.coerceAtLeast(0), percent < 0) }
                .setOngoing(ongoing)
                .setAutoCancel(!ongoing)
                .setOnlyAlertOnce(true)
                .setContentIntent(tap)
                .build()
        }

        fun start(ctx: Context, title: String) {
            manager(ctx).cancel(DONE_ID)
            ctx.startForegroundService(Intent(ctx, ExportService::class.java).putExtra("title", title))
        }

        fun progress(ctx: Context, title: String, percent: Int) {
            manager(ctx).notify(ID, build(ctx, title, percent, ongoing = true, text = "$percent %"))
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, ExportService::class.java))
        }

        /** Done or failed, once the service is gone: a notification that stays until tapped. */
        fun finished(ctx: Context, title: String, text: String?) {
            manager(ctx).notify(DONE_ID, build(ctx, title, 100, ongoing = false, text = text))
        }
    }
}
