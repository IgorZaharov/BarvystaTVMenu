package ua.com.barvysta.tv

import android.app.Application
import android.util.Log
import ua.com.barvysta.tv.offline.OfflineStore
import ua.com.barvysta.tv.offline.Router
import ua.com.barvysta.tv.offline.WebInterceptor
import java.io.File

class BarvystaApp : Application() {
    lateinit var offline: OfflineStore
        private set
    lateinit var router: Router
        private set
    lateinit var interceptor: WebInterceptor
        private set
    lateinit var device: DeviceIdentity
        private set

    override fun onCreate() {
        super.onCreate()
        installCrashRestart()
        device = DeviceIdentity(this)
        // filesDir: app-internal storage. Android does not delete it to free space,
        // and clearing WebView data does not touch it.
        offline = OfflineStore(File(filesDir, "offline"))
        router = Router(BuildConfig.DISPLAY_URL)
        interceptor = WebInterceptor(offline, router)
    }

    /** An uncaught crash schedules a restart in 10 s, then lets Android end the process as usual. */
    private fun installCrashRestart() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                Log.e(TAG, "crash, restart in 10 s", error)
                Restarter.schedule(this, CRASH_RESTART_DELAY_MS)
            } catch (_: Throwable) {
            }
            if (previous != null) {
                previous.uncaughtException(thread, error)
            } else {
                android.os.Process.killProcess(android.os.Process.myPid())
                System.exit(10)
            }
        }
    }

    companion object {
        private const val TAG = "BarvystaTV"
        const val CRASH_RESTART_DELAY_MS = 10_000L
    }
}
