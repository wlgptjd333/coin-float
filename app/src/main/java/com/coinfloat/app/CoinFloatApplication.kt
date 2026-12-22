package com.coinfloat.app

import android.app.Application
import com.coinfloat.app.market.MarketDataRepository
import com.coinfloat.app.notification.CoinFloatNotification
import com.coinfloat.app.settings.SettingsRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class CoinFloatApplication : Application() {

    private val applicationScope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    override fun onCreate() {
        super.onCreate()
        CoinFloatNotification.createNotificationChannel(this)
        com.coinfloat.app.alerts.AlertNotifier.ensureChannel(this)

        // Initialize repositories
        SettingsRepository.getInstance(this)
        val marketRepo = MarketDataRepository.getInstance()
        marketRepo.symbolCacheFile = java.io.File(filesDir, "symbols_v1.tsv")

        // Restore alert alarms off the main thread (UI & overlay service load exchangeInfo on demand so background
        // alarm wakeups never download 1.1 MB of Binance/Variational JSON or block Hyperliquid alert lookups).
        applicationScope.launch {
            com.coinfloat.app.alerts.AlertScheduler.schedule(this@CoinFloatApplication)
        }
        // The shared HTTP client loads the platform's TLS setup and trust store when first built (tens of ms). Build it
        // here off the main thread, so the first socket the screen opens (on the main thread) does not pay for it.
        applicationScope.launch { com.coinfloat.app.market.HttpClients.shared }
    }
}
