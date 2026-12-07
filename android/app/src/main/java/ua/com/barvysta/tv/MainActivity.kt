package ua.com.barvysta.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.Settings
import android.util.Log
import android.view.KeyEvent
import android.view.PointerIcon
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast

/** One full-screen WebView with the display page. No UI of its own. */
class MainActivity : Activity() {
    private val app get() = application as BarvystaApp
    private val handler = Handler(Looper.getMainLooper())

    private lateinit var root: FrameLayout
    private var webView: WebView? = null

    private var mainFrameFailed = false
    private var retryDelayMs = RETRY_MIN_MS
    private var retryTask: Runnable? = null
    private var pruneTask: Runnable? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        setContentView(root)
        hideSystemUi()

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        setUpServiceWorkers()
        createWebView()
        watchNetwork()
        askOverlayPermissionOnce()
    }

    // ---- WebView ----

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createWebView() {
        val wv = WebView(this)
        with(wv.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }
        wv.setBackgroundColor(Color.BLACK)
        wv.isVerticalScrollBarEnabled = false
        wv.isHorizontalScrollBarEnabled = false
        wv.overScrollMode = View.OVER_SCROLL_NEVER
        // No text selection, no context menu, no mouse pointer.
        wv.isLongClickable = false
        wv.setOnLongClickListener { true }
        wv.isHapticFeedbackEnabled = false
        wv.pointerIcon = PointerIcon.getSystemIcon(this, PointerIcon.TYPE_NULL)

        wv.addJavascriptInterface(
            TvBridge(app.device, app.offline, { webView }, { restartApp() }),
            JS_NAME,
        )
        wv.webViewClient = Client()
        wv.webChromeClient = Chrome()

        root.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        webView = wv
        wv.loadUrl(BuildConfig.DISPLAY_URL)
    }

    private fun recreateWebView() {
        val old = webView
        webView = null
        if (old != null) {
            root.removeView(old)
            try {
                old.destroy()
            } catch (_: Exception) {
            }
        }
        createWebView()
    }

    /** If the page registers a service worker, its requests use the same offline store. */
    private fun setUpServiceWorkers() {
        try {
            val swc = ServiceWorkerController.getInstance()
            swc.serviceWorkerWebSettings.apply {
                allowContentAccess = false
                allowFileAccess = false
                blockNetworkLoads = false
            }
            swc.setServiceWorkerClient(object : ServiceWorkerClient() {
                override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? =
                    app.interceptor.intercept(request)
            })
        } catch (e: Exception) {
            Log.w(TAG, "service worker setup failed", e)
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            app.interceptor.intercept(request)

        /** Kiosk: the page stays on its own site. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            request.isForMainFrame && !app.router.isSameOrigin(request.url.toString())

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            mainFrameFailed = false
        }

        override fun onPageFinished(view: WebView, url: String?) {
            view.evaluateJavascript(NO_CURSOR_JS, null)
            if (!mainFrameFailed) {
                retryDelayMs = RETRY_MIN_MS
                if (app.interceptor.lastDocumentFromNetwork) schedulePrune()
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            Log.w(TAG, "page load error ${error.errorCode}: ${error.description}")
            mainFrameFailed = true
            scheduleRetry()
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (!request.isForMainFrame || response.statusCode < 500) return
            Log.w(TAG, "page HTTP error ${response.statusCode}")
            mainFrameFailed = true
            scheduleRetry()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.e(TAG, "WebView renderer gone (crash=${detail.didCrash()}), recreating")
            if (view === webView) handler.post { recreateWebView() }
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        /** A transparent poster instead of the grey play icon before a video starts. */
        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)

        override fun onConsoleMessage(message: ConsoleMessage): Boolean {
            if (BuildConfig.DEBUG) Log.d("BarvystaJS", "${message.message()} (${message.sourceId()}:${message.lineNumber()})")
            return true
        }
    }

    // ---- retry with backoff ----

    private fun scheduleRetry() {
        if (retryTask != null) return
        val delay = retryDelayMs
        retryDelayMs = (retryDelayMs * 2).coerceAtMost(RETRY_MAX_MS)
        val task = Runnable {
            retryTask = null
            webView?.loadUrl(BuildConfig.DISPLAY_URL)
        }
        retryTask = task
        handler.postDelayed(task, delay)
        Log.i(TAG, "retry in ${delay / 1000} s")
    }

    private fun retryNow() {
        retryTask?.let { handler.removeCallbacks(it) }
        retryTask = null
        webView?.loadUrl(BuildConfig.DISPLAY_URL)
    }

    private fun watchNetwork() {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handler.post {
                    if (mainFrameFailed || retryTask != null) retryNow()
                }
            }
        }
        try {
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (e: Exception) {
            Log.w(TAG, "network callback failed", e)
        }
    }

    /** Shell files of older page versions: delete the ones not saved again for 14 days. */
    private fun schedulePrune() {
        pruneTask?.let { handler.removeCallbacks(it) }
        val task = Runnable {
            pruneTask = null
            Thread {
                val removed = app.offline.shell.pruneSavedBefore(System.currentTimeMillis() - SHELL_MAX_AGE_MS)
                if (removed > 0) Log.i(TAG, "pruned $removed old shell files")
            }.start()
        }
        pruneTask = task
        handler.postDelayed(task, PRUNE_DELAY_MS)
    }

    // ---- restart ----

    /**
     * Hard restart (new process) when Android lets the app start itself from the background.
     * Without that permission the process would not come back, so the app only recreates the WebView.
     */
    private fun restartApp() {
        handler.post {
            if (Restarter.canStartFromBackground(this)) {
                Restarter.schedule(this, 1_000)
                finishAffinity()
                Process.killProcess(Process.myPid())
            } else {
                Log.w(TAG, "restartApp: no overlay permission, recreating the WebView only")
                recreateWebView()
            }
        }
    }

    // ---- system UI, keys ----

    private fun hideSystemUi() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            @Suppress("DEPRECATION")
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                )
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    /** The Back button does nothing. Home still leaves the app. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) return true
        return super.dispatchKeyEvent(event)
    }

    @Deprecated("Back is ignored")
    @Suppress("MissingSuperCall")
    override fun onBackPressed() {
        // ignored
    }

    // ---- "Display over other apps" ----

    private fun askOverlayPermissionOnce() {
        if (Restarter.canStartFromBackground(this) || app.device.overlayAsked) return
        app.device.overlayAsked = true
        try {
            startActivity(
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")),
            )
        } catch (_: ActivityNotFoundException) {
            // Google TV often hides this page. README.md has the adb command.
            Toast.makeText(this, R.string.overlay_hint, Toast.LENGTH_LONG).show()
        } catch (_: SecurityException) {
            Toast.makeText(this, R.string.overlay_hint, Toast.LENGTH_LONG).show()
        }
    }

    // ---- lifecycle ----

    override fun onResume() {
        super.onResume()
        hideSystemUi()
        webView?.onResume()
        webView?.resumeTimers()
    }

    override fun onPause() {
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        networkCallback?.let {
            try {
                getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it)
            } catch (_: Exception) {
            }
        }
        webView?.let {
            root.removeView(it)
            it.destroy()
        }
        webView = null
        super.onDestroy()
    }

    private companion object {
        const val TAG = "BarvystaTV"
        const val JS_NAME = "BarvystaTV"
        const val RETRY_MIN_MS = 2_000L
        const val RETRY_MAX_MS = 60_000L
        const val PRUNE_DELAY_MS = 60_000L
        const val SHELL_MAX_AGE_MS = 14L * 24 * 60 * 60 * 1000

        const val NO_CURSOR_JS = "(function(){if(document.getElementById('barvysta-tv-css'))return;" +
            "var s=document.createElement('style');s.id='barvysta-tv-css';" +
            "s.textContent='*{cursor:none!important;-webkit-user-select:none!important;user-select:none!important;" +
            "-webkit-tap-highlight-color:transparent!important}';" +
            "(document.head||document.documentElement).appendChild(s);})()"
    }
}
