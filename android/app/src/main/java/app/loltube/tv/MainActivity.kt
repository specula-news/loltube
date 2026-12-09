package app.loltube.tv

import android.annotation.SuppressLint
import android.app.UiModeManager
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Loltube: YouTube's TV interface in a full-screen WebView, with the Loltube script
 * (assets/loltube.js) added before YouTube's own scripts run.
 */
class MainActivity : ComponentActivity() {
	lateinit var prefs: Prefs
		private set
	private lateinit var webView: WebView
	private lateinit var root: FrameLayout
	private var splash: View? = null
	private var errorView: View? = null
	private val main = Handler(Looper.getMainLooper())
	private var isTv = false
	private var scriptInjectedAtStart = false
	private lateinit var bridge: Bridge

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		// The window (and its decor view) must exist before the system bars can be hidden.
		root = FrameLayout(this)
		root.setBackgroundColor(Color.parseColor("#131110"))
		setContentView(root)
		goFullScreen()

		// Loltube stopped last time: show why (so it can be reported) instead of failing again silently.
		val crash = LoltubeApp.takeLastCrash(this)
		if (crash != null) showProblem("Loltube stopped last time", crash, canStart = true)
		else start()
	}

	private fun start() {
		try {
			isTv = detectTv()
			prefs = Prefs(this, isTv)
			applyOrientation()
			// adb shell am start -n app.loltube.tv/.MainActivity --ez loltube.debug true → inspect the page in Chrome.
			if (intent?.getBooleanExtra(EXTRA_DEBUG, false) == true) {
				WebView.setWebContentsDebuggingEnabled(true)
				// --es loltube.ua tizen (or a whole user agent): try how YouTube treats another TV.
				intent?.getStringExtra("loltube.ua")?.let { prefs.override = it }
			}
			webView = createWebView()
		} catch (e: Throwable) {
			val noWebView = e.javaClass.name.contains("WebView") || (e.message ?: "").contains("WebView")
			val title = if (noWebView) "Loltube needs Android System WebView" else "Loltube could not start"
			val hint = if (noWebView) "Install or update \"Android System WebView\" from the Play Store, then open Loltube again.\n\n" else ""
			showProblem(title, hint + LoltubeApp.describe(e), canStart = false)
			return
		}
		root.addView(webView, 0, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
		splash = createSplash()
		root.addView(splash, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = onBack()
		})

		// If the script never says it's ready, don't keep the splash forever.
		main.postDelayed({ hideSplash() }, 15_000)
		webView.loadUrl(startUrl(intent))
		webView.requestFocus()
	}

	private val started get() = ::webView.isInitialized

	override fun onNewIntent(intent: Intent) {
		super.onNewIntent(intent)
		if (!started) return
		val target = videoUrl(intent) ?: return
		webView.loadUrl(target)
	}

	override fun onResume() {
		super.onResume()
		if (started) webView.onResume()
		goFullScreen()
	}

	override fun onPause() {
		if (started) webView.onPause()
		CookieManager.getInstance().flush()
		super.onPause()
	}

	override fun onDestroy() {
		if (started) {
			root.removeView(webView)
			webView.destroy()
		}
		super.onDestroy()
	}

	override fun onWindowFocusChanged(hasFocus: Boolean) {
		super.onWindowFocusChanged(hasFocus)
		if (hasFocus) goFullScreen()
	}

	// ── WebView ──────────────────────────────────────────────────────────────────
	@SuppressLint("SetJavaScriptEnabled")
	private fun createWebView(): WebView {
		val wv = WebView(this)
		val s = wv.settings
		s.javaScriptEnabled = true
		s.domStorageEnabled = true
		s.mediaPlaybackRequiresUserGesture = false
		s.userAgentString = prefs.userAgentString()
		s.useWideViewPort = true
		s.loadWithOverviewMode = true
		s.setSupportZoom(false)
		s.builtInZoomControls = false
		s.displayZoomControls = false
		s.cacheMode = WebSettings.LOAD_DEFAULT
		s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

		val cookies = CookieManager.getInstance()
		cookies.setAcceptCookie(true)
		cookies.setAcceptThirdPartyCookies(wv, true)

		wv.setBackgroundColor(Color.parseColor("#131110"))
		wv.isVerticalScrollBarEnabled = false
		wv.isHorizontalScrollBarEnabled = false
		wv.isFocusable = true
		wv.isFocusableInTouchMode = true
		wv.setLayerType(View.LAYER_TYPE_HARDWARE, null)
		viewportScale()?.let { wv.setInitialScale(it) }

		bridge = Bridge(this)
		wv.addJavascriptInterface(bridge, "LoltubeAndroid")

		// Loltube must run before YouTube's own scripts (its hooks catch the ads).
		val script = buildScript()
		if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
			WebViewCompat.addDocumentStartJavaScript(wv, script, setOf("https://www.youtube.com"))
			scriptInjectedAtStart = true
		}

		wv.webViewClient = object : WebViewClient() {
			override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
				super.onPageStarted(view, url, favicon)
				if (!scriptInjectedAtStart && isYouTube(url)) view.evaluateJavascript(script, null)
			}

			override fun onPageFinished(view: WebView, url: String?) {
				super.onPageFinished(view, url)
				// Older WebViews: make sure Loltube is there (it ignores a second copy).
				if (!scriptInjectedAtStart && isYouTube(url)) view.evaluateJavascript(script, null)
				CookieManager.getInstance().flush()
				main.postDelayed({ hideSplash() }, 2500)
			}

			override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
				super.onReceivedError(view, request, error)
				if (request.isForMainFrame) showError(error.description?.toString() ?: "No connection")
			}

			// YouTube's page stopped (out of memory on a small TV box, or it crashed). Without this,
			// Android closes the whole app; Loltube starts the page again instead.
			override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
				main.post { if (started && view === webView) restartPage() }
				return true
			}

			override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
				// Google sign-in and YouTube stay inside Loltube.
				return false
			}
		}

		wv.webChromeClient = object : WebChromeClient() {
			override fun onCloseWindow(window: WebView?) {
				finish()
			}

			// No grey "play" picture before videos start.
			override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
		}
		return wv
	}

	private var pageRestarts = 0
	private var lastPageRestart = 0L

	private fun restartPage() {
		val now = System.currentTimeMillis()
		if (now - lastPageRestart > 120_000) pageRestarts = 0
		lastPageRestart = now
		pageRestarts++
		val old = webView
		root.removeView(old)
		old.destroy()
		if (pageRestarts > 3) {
			showProblem(
				"YouTube keeps stopping",
				"The YouTube page ran out of memory or stopped ${pageRestarts} times in a row.\nClose other apps (or restart the TV box) and open Loltube again.",
				canStart = false
			)
			return
		}
		webView = createWebView()
		root.addView(webView, 0, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
		if (splash == null) {
			splash = createSplash()
			root.addView(splash, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
		}
		main.postDelayed({ hideSplash() }, 15_000)
		webView.loadUrl(HOME_URL)
		webView.requestFocus()
	}

	private fun isYouTube(url: String?): Boolean = url != null && Uri.parse(url).host?.endsWith("youtube.com") == true

	/** What the page learns about this device before Loltube starts, plus Loltube itself. */
	private fun buildScript(): String {
		val dm = realMetrics()
		val inches = sqrt((dm.widthPixels / dm.xdpi).let { it * it } + (dm.heightPixels / dm.ydpi).let { it * it })
		val info = JSONObject()
			.put("appVersion", BuildConfig.VERSION_NAME)
			.put("versionCode", BuildConfig.VERSION_CODE)
			.put("tv", isTv)
			.put("touch", packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN))
			.put("car", isCar())
			.put("screenInches", (inches * 10).roundToInt() / 10.0)
			.put("viewport", prefs.viewport)
			.put("keys", true)
			.put("video", VideoCaps.get(this)) // what the TV's video chip plays: the page keeps only those streams
			.put(
				"prefs",
				JSONObject()
					.put(Prefs.KEY_VIEWPORT, prefs.viewport)
					.put(Prefs.KEY_UA, prefs.userAgent)
					.put(Prefs.KEY_ORIENTATION, prefs.orientation)
					.put(Prefs.KEY_AUTO_UPDATE, prefs.autoUpdate)
			)
		val loltube = assets.open("loltube.js").bufferedReader().use { it.readText() }
		return "window.__LOLTUBE_NATIVE__=$info;\n$loltube"
	}

	/** WebView zoom that fits the 4K / 1080p layout to the screen (see the page's viewport tag). */
	private fun viewportScale(): Int? {
		val width = when (prefs.viewport) {
			"4k" -> 3840f
			"hd" -> 1920f
			else -> return null
		}
		val dm = realMetrics()
		val longSide = maxOf(dm.widthPixels, dm.heightPixels) / dm.density
		return (longSide / width * 100f).roundToInt().coerceAtLeast(1)
	}

	@Suppress("DEPRECATION")
	private fun realMetrics(): DisplayMetrics {
		val dm = DisplayMetrics()
		windowManager.defaultDisplay.getRealMetrics(dm)
		return dm
	}

	private fun startUrl(intent: Intent?): String = videoUrl(intent) ?: HOME_URL

	/** A YouTube link opened with Loltube → that video in the TV player. */
	private fun videoUrl(intent: Intent?): String? {
		val data = intent?.data ?: return null
		val host = data.host ?: return null
		val id = when {
			host.endsWith("youtu.be") -> data.pathSegments.firstOrNull()
			data.path?.startsWith("/shorts/") == true -> data.pathSegments.getOrNull(1)
			else -> data.getQueryParameter("v")
		} ?: return null
		if (!Regex("^[A-Za-z0-9_-]{6,20}$").matches(id)) return null
		return "$HOME_URL#/watch?v=$id"
	}

	fun runJs(js: String) {
		main.post {
			if (!isFinishing && started) webView.evaluateJavascript(js, null)
		}
	}

	// ── Remote control ───────────────────────────────────────────────────────────
	private fun onBack() {
		if (errorView != null) {
			finish()
			return
		}
		webView.evaluateJavascript("(window.__loltube&&window.__loltube.onBack)?window.__loltube.onBack():null") { result ->
			when (result) {
				"true" -> Unit // Loltube used it
				"null" -> if (webView.url?.let { isYouTube(it) } == true) webView.evaluateJavascript(BACK_TO_YOUTUBE, null) else finish()
				else -> webView.evaluateJavascript(BACK_TO_YOUTUBE, null) // YouTube's own screens
			}
		}
	}

	override fun dispatchKeyEvent(event: KeyEvent): Boolean {
		// Colour buttons and Menu → Loltube shortcuts (red/Menu = Settings, green = Classic YouTube).
		val code = when (event.keyCode) {
			KeyEvent.KEYCODE_PROG_RED, KeyEvent.KEYCODE_MENU -> 403
			KeyEvent.KEYCODE_PROG_GREEN -> 404
			KeyEvent.KEYCODE_PROG_YELLOW -> 405
			KeyEvent.KEYCODE_PROG_BLUE -> 406
			else -> 0
		}
		if (code != 0 && started) {
			if (event.action == KeyEvent.ACTION_UP) {
				webView.evaluateJavascript(
					"(function(){var o={keyCode:$code,which:$code,bubbles:true,cancelable:true};" +
						"window.dispatchEvent(new KeyboardEvent('keydown',o));window.dispatchEvent(new KeyboardEvent('keyup',o));})()",
					null
				)
			}
			return true
		}
		return super.dispatchKeyEvent(event)
	}

	// ── Things the page asks for ─────────────────────────────────────────────────
	/** Types a real remote key into the page (Loltube answering YouTube's hidden screens). */
	fun sendKeyToPage(code: Int) {
		if (!started) return
		val now = SystemClock.uptimeMillis()
		webView.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0))
		webView.dispatchKeyEvent(KeyEvent(now, now + 40, KeyEvent.ACTION_UP, code, 0))
	}

	fun onScriptReady() {
		main.postDelayed({ hideSplash() }, 400)
	}

	fun keepScreenOn(on: Boolean) {
		if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
	}

	fun restart() {
		CookieManager.getInstance().flush()
		recreate()
	}

	fun applyOrientation() {
		requestedOrientation = when (prefs.orientation) {
			"landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
			"portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
			else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
		}
	}

	// ── Screens of our own: splash and "no connection" ──────────────────────────
	private fun dp(v: Int): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).roundToInt()

	private fun createSplash(): View {
		val box = LinearLayout(this)
		box.orientation = LinearLayout.VERTICAL
		box.gravity = Gravity.CENTER
		box.setBackgroundColor(Color.parseColor("#131110"))
		val logo = ImageView(this)
		logo.setImageResource(R.drawable.ic_launcher)
		box.addView(logo, LinearLayout.LayoutParams(dp(112), dp(112)))
		val title = TextView(this)
		title.text = getString(R.string.app_name)
		title.setTextColor(Color.parseColor("#F5EDDD"))
		title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
		title.typeface = Typeface.DEFAULT_BOLD
		title.gravity = Gravity.CENTER
		val tp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
		tp.topMargin = dp(18)
		box.addView(title, tp)
		val spinner = ProgressBar(this)
		spinner.isIndeterminate = true
		val sp = LinearLayout.LayoutParams(dp(36), dp(36))
		sp.topMargin = dp(22)
		box.addView(spinner, sp)
		return box
	}

	private fun hideSplash() {
		val s = splash ?: return
		splash = null
		s.animate().alpha(0f).setDuration(250).withEndAction { root.removeView(s) }.start()
	}

	/** Full-screen message with the technical details (for a screenshot or a GitHub issue). */
	private fun showProblem(title: String, details: String, canStart: Boolean) {
		val box = LinearLayout(this)
		box.orientation = LinearLayout.VERTICAL
		box.setPadding(dp(32), dp(28), dp(32), dp(20))
		box.setBackgroundColor(Color.parseColor("#131110"))
		val head = TextView(this)
		head.text = title
		head.setTextColor(Color.parseColor("#F5EDDD"))
		head.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
		head.typeface = Typeface.DEFAULT_BOLD
		box.addView(head)
		val sub = TextView(this)
		sub.text = "Please send a photo of this screen to github.com/specula-news/loltube/issues"
		sub.setTextColor(Color.parseColor("#B3A895"))
		sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
		box.addView(sub)
		val scroll = ScrollView(this)
		scroll.isFocusable = true
		val text = TextView(this)
		text.text = details
		text.setTextColor(Color.parseColor("#E8DCC8"))
		text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
		text.typeface = Typeface.MONOSPACE
		text.setTextIsSelectable(true)
		scroll.addView(text)
		val sp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
		sp.topMargin = dp(14)
		box.addView(scroll, sp)
		val row = LinearLayout(this)
		row.orientation = LinearLayout.HORIZONTAL
		val rp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
		rp.topMargin = dp(16)
		box.addView(row, rp)
		fun button(label: String, onClick: () -> Unit): TextView {
			val b = TextView(this)
			b.text = label
			b.setTextColor(Color.parseColor("#131110"))
			b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
			b.typeface = Typeface.DEFAULT_BOLD
			b.setPadding(dp(26), dp(12), dp(26), dp(12))
			b.setBackgroundColor(Color.parseColor("#F0A63A"))
			b.isFocusable = true
			b.isClickable = true
			b.setOnFocusChangeListener { v, has -> v.alpha = if (has) 1f else 0.7f }
			b.alpha = 0.7f
			b.setOnClickListener { onClick() }
			val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
			lp.marginEnd = dp(14)
			row.addView(b, lp)
			return b
		}
		val first = if (canStart) button("Start Loltube") {
			root.removeView(box)
			start()
		} else null
		val close = button("Close") { finish() }
		root.addView(box, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
		(first ?: close).requestFocus()
	}

	private fun showError(message: String) {
		if (errorView != null) return
		hideSplash()
		val box = LinearLayout(this)
		box.orientation = LinearLayout.VERTICAL
		box.gravity = Gravity.CENTER
		box.setBackgroundColor(Color.parseColor("#131110"))
		val title = TextView(this)
		title.text = "Can't reach YouTube"
		title.setTextColor(Color.parseColor("#F5EDDD"))
		title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
		title.typeface = Typeface.DEFAULT_BOLD
		box.addView(title)
		val text = TextView(this)
		text.text = "Check the internet connection. ($message)"
		text.setTextColor(Color.parseColor("#B3A895"))
		text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
		text.gravity = Gravity.CENTER
		val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
		lp.topMargin = dp(10)
		box.addView(text, lp)
		val retry = TextView(this)
		retry.text = "Try again"
		retry.setTextColor(Color.parseColor("#131110"))
		retry.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
		retry.typeface = Typeface.DEFAULT_BOLD
		retry.setPadding(dp(28), dp(12), dp(28), dp(12))
		retry.setBackgroundColor(Color.parseColor("#F0A63A"))
		retry.isFocusable = true
		retry.isClickable = true
		retry.setOnClickListener {
			root.removeView(box)
			errorView = null
			webView.reload()
			webView.requestFocus()
		}
		val rp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
		rp.topMargin = dp(24)
		box.addView(retry, rp)
		root.addView(box, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
		errorView = box
		retry.requestFocus()
	}

	// ── Device ───────────────────────────────────────────────────────────────────
	private fun detectTv(): Boolean {
		val ui = getSystemService(UI_MODE_SERVICE) as? UiModeManager
		return ui?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
			packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
	}

	private fun isCar(): Boolean {
		val ui = getSystemService(UI_MODE_SERVICE) as? UiModeManager
		return ui?.currentModeType == Configuration.UI_MODE_TYPE_CAR ||
			packageManager.hasSystemFeature(PackageManager.FEATURE_AUTOMOTIVE)
	}

	@Suppress("DEPRECATION")
	private fun goFullScreen() {
		try {
			// Through the decor view: Window.getInsetsController() fails on Android 11+ before
			// the window has its decor (that made Loltube close right after opening).
			val decor = window.decorView
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
				decor.windowInsetsController?.let {
					it.hide(WindowInsets.Type.systemBars())
					it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
				}
			} else {
				fullScreenLegacy(decor)
			}
		} catch (e: Exception) {
			// Full screen is nice to have; never worth stopping the app for.
		}
	}

	@Suppress("DEPRECATION")
	private fun fullScreenLegacy(decor: View) {
		run {
			decor.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
				or View.SYSTEM_UI_FLAG_FULLSCREEN
				or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
				or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
				or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
				or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
		}
	}

	companion object {
		const val HOME_URL = "https://www.youtube.com/tv"
		const val EXTRA_DEBUG = "loltube.debug"

		/** YouTube's TV screens go back with Escape. */
		const val BACK_TO_YOUTUBE =
			"(function(){var o={key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true};" +
				"document.dispatchEvent(new KeyboardEvent('keydown',o));document.dispatchEvent(new KeyboardEvent('keyup',o));})()"
	}
}
