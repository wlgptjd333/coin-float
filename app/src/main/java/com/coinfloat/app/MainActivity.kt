package com.coinfloat.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.coinfloat.app.ui.SettingsScreen
import com.coinfloat.app.ui.SettingsViewModel
import com.coinfloat.app.ui.theme.CoinFloatTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    companion object {
        const val EXTRA_TARGET_TAB = "TARGET_TAB"
        const val EXTRA_TARGET_SYMBOL = "TARGET_SYMBOL"
        const val EXTRA_TARGET_INTERVAL = "TARGET_INTERVAL"
    }

    private val viewModel: SettingsViewModel by viewModels()

    private val requestNotificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        viewModel.refreshPermissions()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // After a recreation the launch intent still carries its extras; handling them again would
        // throw the user back to the tab/symbol they originally arrived with.
        if (savedInstanceState == null) {
            handleIntent(intent)
        }
        requestNotificationPermissionOnce()

        // the saved theme colours, so the first frame is already in the user's theme
        com.coinfloat.app.ui.ChartTheme.syncSystemDark(this)
        setContent {
            CoinFloatTheme {
                SettingsScreen(
                    viewModel = viewModel,
                    onRequestNotificationPermission = {
                        requestNotificationPermissionIfNeeded(fromButton = true)
                    }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        com.coinfloat.app.market.AppNetwork.start(this)
        viewModel.setAppForegroundActive(true)
    }

    override fun onResume() {
        super.onResume()
        com.coinfloat.app.ui.ChartTheme.syncSystemDark(this)
        viewModel.refreshPermissions()
        // notifications may have been switched on in the system settings: alerts paused for them start again
        val app = applicationContext
        lifecycleScope.launch(Dispatchers.IO) {
            val alerts = com.coinfloat.app.alerts.AlertStore(app)
            if (alerts.enabled && !alerts.checkMuted) {
                val needLiveRefresh = alerts.mutedPaused != !com.coinfloat.app.alerts.AlertNotifier.reachable(app)
                com.coinfloat.app.alerts.AlertScheduler.schedule(app)
                if (needLiveRefresh) com.coinfloat.app.alerts.LiveAlertMonitor.refresh(app)
            }
        }
    }

    override fun onStop() {
        super.onStop()
        viewModel.setAppForegroundActive(false)
        com.coinfloat.app.market.AppNetwork.stop(this)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        // Opened again from Recents: Android hands back the intent the task started with, extras and all (an alert's
        // tap days ago), so the app jumped to that old coin instead of where the user left it.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val targetTab = intent.getIntExtra(EXTRA_TARGET_TAB, -1)
        if (targetTab >= 0) {
            viewModel.selectTab(targetTab)
        }
        val targetSymbol = intent.getStringExtra(EXTRA_TARGET_SYMBOL)?.trim()?.uppercase()
        if (!targetSymbol.isNullOrBlank() && Regex("^[A-Z0-9][A-Z0-9-]{1,39}$").matches(targetSymbol)) {
            viewModel.selectChartSymbol(targetSymbol)
        }
        intent.getStringExtra(EXTRA_TARGET_INTERVAL)?.let { viewModel.showChartInterval(it) }
        // Consume the request so it is applied exactly once.
        intent.removeExtra(EXTRA_TARGET_TAB)
        intent.removeExtra(EXTRA_TARGET_SYMBOL)
        intent.removeExtra(EXTRA_TARGET_INTERVAL)
    }

    private fun requestNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val prefs = getSharedPreferences("cf_ui", MODE_PRIVATE)
        val installed = runCatching { packageManager.getPackageInfo(packageName, 0).firstInstallTime }.getOrDefault(0L)
        if (!NotifAsk.due(prefs.getBoolean("notif_prompted", false), NotifAsk.marker(this).exists(), installed)) {
            runCatching { NotifAsk.marker(this).createNewFile() }
            return
        }
        prefs.edit().putBoolean("notif_prompted", true).apply()
        runCatching { NotifAsk.marker(this).createNewFile() }
        requestNotificationPermissionIfNeeded()
    }

    private fun requestNotificationPermissionIfNeeded(fromButton: Boolean = false) {
        // allowed, but the app's notifications are switched off in the system settings: only that page can turn them on
        val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (fromButton && granted) {
            val nmc = androidx.core.app.NotificationManagerCompat.from(this)
            val appEnabled = nmc.areNotificationsEnabled()
            val chImp = nmc.getNotificationChannel(com.coinfloat.app.alerts.AlertNotifier.CHANNEL_ID)?.importance
            if (com.coinfloat.app.alerts.AlertNotifier.onlyChannelOff(appEnabled, chImp)) {
                val settings = android.content.Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                    .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, com.coinfloat.app.alerts.AlertNotifier.CHANNEL_ID)
                if (runCatching { startActivity(settings) }.isSuccess) return
            } else if (!appEnabled) {
                val settings = android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                if (runCatching { startActivity(settings) }.isSuccess) return
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                // After the ask was declined for good, Android drops further asks without showing anything, so the
                // "알림 허용" button did nothing. Open the app's notification settings instead.
                val prompted = getSharedPreferences("cf_ui", MODE_PRIVATE).getBoolean("notif_prompted", false)
                if (fromButton && prompted && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                    val settings = android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                    if (runCatching { startActivity(settings) }.isSuccess) return
                }
                requestNotificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}

/**
 * The first-launch ask for notifications. Its flag in cf_ui travels with Android's backup, the permission does not: on a
 * reinstall or a new phone the ask was skipped and every restored alert was dropped unseen. A file in the never-backed-up
 * folder tells this phone's ask apart from a restored one.
 */
internal object NotifAsk {
    fun marker(context: android.content.Context) = java.io.File(context.noBackupFilesDir, "notif_asked_here")
    /** Installs older than the marker (1.99.110) asked with the flag alone: not asked again after the update. */
    const val MARKER_SINCE = 1_797_984_000_000L        // 2026-12-23 00:00 UTC

    /** Ask unless this install already asked (a restored flag alone does not count). */
    fun due(flag: Boolean, markerHere: Boolean, installedAt: Long): Boolean =
        !(flag && (markerHere || installedAt in 1 until MARKER_SINCE))
}
