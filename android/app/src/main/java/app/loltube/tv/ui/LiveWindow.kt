package app.loltube.tv.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.KeyEvent
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import app.loltube.tv.Diag
import app.loltube.tv.Live
import app.loltube.tv.LiveNow
import app.loltube.tv.LiveRoom
import app.loltube.tv.MainActivity
import app.loltube.tv.Playback
import app.loltube.tv.R
import app.loltube.tv.UpdateServer
import app.loltube.tv.yt.Streams
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The small window that opens when somebody goes live, and plays it: a friend on your streaming page (its tv.html, in a
 * WebView), or a YouTube channel you subscribe to. It opens without sound, with the selection on it: OK makes it as big as the
 * screen, with sound; BACK makes it small again, and closes it. An arrow goes back to the page, and it plays on in its corner.
 *
 * It is a window of its own over LolTube's, so that its moving picture doesn't make the page under it draw again. Android
 * gives it no keys: [onKey] gets them first, from the main window.
 */
class LiveWindow(private val main: MainActivity) {
	private val handler = Handler(Looper.getMainLooper())
	private var live: Live? = null
	private var box: FrameLayout? = null
	private var at: WindowManager.LayoutParams? = null
	private var words: View? = null
	private var hint: TextView? = null
	private var spinner: View? = null
	private var web: WebView? = null
	private var player: ExoPlayer? = null
	private var job: Job? = null
	private var big = false
	private var sound = false
	private var selected = false
	private var selectedAt = 0L
	private var okDown = false

	/** The page takes the remote over the whole screen (several streams at once, sound, its menu): what it says it shows, else null. */
	private var mode: String? = null
	private var alsoLive = 0
	private val several: Boolean get() = big && (mode == "split" || mode == "menu")
	private val hideWords = Runnable { showWords(false) }
	private val okHeld = Runnable {
		okDown = false
		if (big) press("hold") else menu()
	}
	private val noContact = Runnable {
		main.toast("No contact with ${live?.name ?: "the stream"} yet. It is under LIVE in the menu.")
		close()
	}

	val showing: Boolean get() = box != null

	fun isFor(l: Live): Boolean = showing && live?.key == l.key

	/** Opens the window for [l]: small in its corner ([wide] = false) or on the whole screen. */
	fun show(l: Live, wide: Boolean) {
		if (isFor(l)) {
			if (wide) grow() else select(true)
			return
		}
		val item = l.item
		if (wide && item != null) {
			close()
			main.play(item.id, item.title)
			return
		}
		close()
		main.preview.stop()
		if (main.isFinishing || main.isDestroyed || main.window.decorView.windowToken == null) return
		live = l
		big = wide
		sound = wide
		val b = FrameLayout(main)
		val picture = FrameLayout(main).apply { setBackgroundColor(0xFF000000.toInt()) }
		b.addView(picture, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val wait = ProgressBar(main).apply {
			isIndeterminate = true
			indeterminateTintList = android.content.res.ColorStateList.valueOf(Theme.ACCENT)
		}
		b.addView(wait, FrameLayout.LayoutParams(Theme.dp(36), Theme.dp(36), Gravity.CENTER))
		val text = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xE6000000.toInt(), 0x99000000.toInt(), 0x00000000))
			setPadding(Theme.dp(12), Theme.dp(26), Theme.dp(12), Theme.dp(9))
		}
		text.addView(liveLine(main, l.name, 15f))
		text.addView(Theme.text(main, l.title, 12f, 0xE6FFFFFF.toInt()).apply { setPadding(0, Theme.dp(3), 0, 0) })
		val keys = Theme.text(main, "", 12f, Theme.ACCENT, Theme.bold, lines = 2).apply { setPadding(0, Theme.dp(4), 0, 0) }
		text.addView(keys)
		b.addView(text, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
		b.setOnClickListener { if (big) showWords(true) else grow() } // (a finger, where there is a touch screen)
		val p = WindowManager.LayoutParams(
			0, 0, WindowManager.LayoutParams.TYPE_APPLICATION_PANEL,
			WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
				WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
			PixelFormat.TRANSLUCENT,
		).apply {
			gravity = Gravity.TOP or Gravity.LEFT
			token = main.window.decorView.windowToken
		}
		at = p
		box = b
		words = text
		hint = keys
		spinner = wait
		selected = !wide
		selectedAt = SystemClock.uptimeMillis()
		place()
		try {
			main.windowManager.addView(b, p)
		} catch (e: Exception) {
			Diag.log("live window: ${e.javaClass.simpleName} ${e.message}")
			box = null
			close()
			return
		}
		look()
		if (item == null) openStream(l, picture) else openChannel(item, picture)
	}

	// ── The picture ──────────────────────────────────────────────────────────────
	@SuppressLint("SetJavaScriptEnabled")
	private fun openStream(l: Live, picture: FrameLayout) {
		val server = UpdateServer.base ?: return close()
		val w = try {
			WebView(main)
		} catch (e: Exception) {
			Diag.log("live window: no WebView (${e.message})")
			main.toast("This TV can't show the stream: its WebView is missing")
			return close()
		}
		web = w
		mode = null
		alsoLive = 0
		w.setBackgroundColor(0xFF000000.toInt())
		w.isFocusable = false
		w.settings.javaScriptEnabled = true
		w.settings.domStorageEnabled = true
		w.settings.mediaPlaybackRequiresUserGesture = false
		w.settings.allowFileAccess = false
		w.settings.allowContentAccess = false
		w.addJavascriptInterface(Ears(w), "LolTube")
		val page = "$server/${LiveRoom.SITE}/tv.html"
		w.webViewClient = object : WebViewClient() {
			// (Only this page, nowhere else.)
			override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = request.url.toString().substringBefore('#') != page

			override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
				if (request.isForMainFrame) failed(w, "error ${error.errorCode}")
			}

			override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
				if (request.isForMainFrame) failed(w, "HTTP ${response.statusCode}")
			}

			override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
				failed(w, "the WebView stopped")
				return true
			}
		}
		picture.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		w.loadUrl("$page#w=${Uri.encode(l.dev)}&o=${Uri.encode(l.name)}&n=${Uri.encode("LolTube on the TV")}${if (sound) "&s=1" else ""}")
		handler.postDelayed(noContact, 45_000)
	}

	private fun failed(w: WebView, why: String) {
		if (web !== w) return
		Diag.log("live window: $why")
		main.toast("${live?.name ?: "The stream"} can't be shown right now ($why)")
		close()
	}

	/** What tv.html says: "wait", "on" or "gone". */
	private inner class Ears(private val w: WebView) {
		/** {mode: one | split | menu, dev, name, live}: only from a page that takes the remote. */
		@JavascriptInterface
		fun keys(said: String?) {
			val o = try {
				org.json.JSONObject(said.orEmpty())
			} catch (e: Exception) {
				return
			}
			handler.post { if (web === w) shows(o.optString("mode"), o.optString("dev"), o.optInt("live")) }
		}

		@JavascriptInterface
		fun state(state: String?, @Suppress("UNUSED_PARAMETER") name: String?) {
			handler.post {
				if (web !== w) return@post
				spinner?.visibility = if (state == "wait") View.VISIBLE else View.GONE
				if (state != "wait") handler.removeCallbacks(noContact)
				// It says so on the picture; then there is nothing left to look at.
				handler.removeCallbacks(ended)
				if (state == "gone") handler.postDelayed(ended, 4_000)
			}
		}
	}

	private val ended = Runnable { close() }

	private fun press(what: String) {
		web?.evaluateJavascript("key('$what')", null)
	}

	/** The page: what it shows now, whose picture is chosen, and how many are live. */
	private fun shows(now: String, dev: String, live: Int) {
		val new = mode == null || alsoLive != live
		val was = several
		mode = now
		alsoLive = live
		if (!several && dev.isNotEmpty() && dev != this.live?.dev) others().firstOrNull { it.dev == dev }?.let {
			// another one of them is left on the screen
			this.live = it
			handler.removeCallbacks(ended)
			(words as? LinearLayout)?.let { w ->
				w.removeViewAt(0)
				w.addView(liveLine(main, it.name, 15f), 0)
			}
		}
		if (big && (new || was != several)) look()
	}

	private fun openChannel(item: app.loltube.tv.yt.Item, picture: FrameLayout) {
		val b = box
		job = main.scope.launch {
			val si = try {
				withContext(Dispatchers.IO) { Streams.load(item.id, quick = true).also { app.loltube.tv.yt.Ahead.put(item.id, it) } }
			} catch (e: CancellationException) {
				throw e
			} catch (e: Exception) {
				Diag.log("live window ${item.id}: ${e.message}")
				if (box === b) close()
				return@launch
			}
			if (box !== b) return@launch
			val screen = SurfaceView(main)
			picture.addView(screen, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
			val p = ExoPlayer.Builder(main).setLoadControl(Playback.loadControl(8_000, 15_000, 1_000, 2_000, 32)).build()
			player = p
			p.setVideoSurfaceView(screen)
			p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setMaxVideoSize(1280, 720).build()
			p.volume = if (sound) 1f else 0f
			p.addListener(object : Player.Listener {
				override fun onRenderedFirstFrame() {
					if (box === b) spinner?.visibility = View.GONE
				}

				override fun onPlaybackStateChanged(state: Int) {
					if (state == Player.STATE_ENDED && box === b) close()
				}

				override fun onPlayerError(error: PlaybackException) {
					Diag.log("live window error ${error.errorCodeName}")
					if (box === b) close()
				}
			})
			val source = try {
				Playback.source(si, if (si.isLive) emptyList() else Playback.pickVideos(main, main.prefs, si, 480, allowHdr = false), Playback.pickAudio(si, null))
			} catch (e: Exception) {
				close()
				return@launch
			}
			p.setMediaSource(source)
			p.prepare()
			p.playWhenReady = true
		}
	}

	private fun hear(on: Boolean) {
		sound = on
		player?.volume = if (on) 1f else 0f
		web?.evaluateJavascript("sound($on)", null)
	}

	// ── Where it is and how it looks ─────────────────────────────────────────────
	private fun place() {
		val p = at ?: return
		val b = box ?: return
		val root = main.overlay()
		val edge = if (big) 0 else Theme.dp(EDGE_DP)
		b.setPadding(edge, edge, edge, edge)
		if (big) {
			p.x = 0
			p.y = 0
			p.width = ViewGroup.LayoutParams.MATCH_PARENT
			p.height = ViewGroup.LayoutParams.MATCH_PARENT
			return
		}
		// Where you put the previews, as big as you made them; else the bottom right corner, a third of the screen.
		val own = main.prefs.previewWidth
		val w = (if (own > 0) root.width * own / 1000 else root.width * 36 / 100).coerceIn(Theme.dp(180), maxOf(Theme.dp(180), root.width * 6 / 10))
		p.width = w + edge * 2
		p.height = w * 9 / 16 + edge * 2
		val across = (root.width - p.width).coerceAtLeast(0)
		val down = (root.height - p.height).coerceAtLeast(0)
		val px = main.prefs.previewX
		val py = main.prefs.previewY
		p.x = if (px >= 0 && py >= 0) across * px / 1000 else (across - Theme.dp(28)).coerceAtLeast(0)
		p.y = if (px >= 0 && py >= 0) down * py / 1000 else (down - Theme.dp(28)).coerceAtLeast(0)
	}

	/** The ring, the words and the darker page behind it say where the selection is. */
	private fun look() {
		val b = box ?: return
		val p = at ?: return
		b.background = if (big) null else Theme.rect(Theme.HUD, 5, if (selected) Theme.ACCENT else Theme.BORDER, EDGE_DP)
		val dim = selected && !big
		p.flags = if (dim) p.flags or WindowManager.LayoutParams.FLAG_DIM_BEHIND else p.flags and WindowManager.LayoutParams.FLAG_DIM_BEHIND.inv()
		p.dimAmount = if (dim) 0.45f else 0f
		if (b.isAttachedToWindow) try {
			main.windowManager.updateViewLayout(b, p)
		} catch (e: Exception) {
			// on its way out
		}
		hint?.text = when {
			big && mode != null && alsoLive > 1 -> "Left or right: side by side  ·  Up or down: one above the other  ·  Hold OK: more  ·  Back: small window"
			big && mode != null -> "Back: small window  ·  Hold OK: sound"
			big -> "Back: small window" + if (others().size > 1) "  ·  Left or Right: who else is live" else ""
			selected -> "OK: full screen  ·  Hold OK: sound and more  ·  Back: close"
			else -> "Back: close  ·  LIVE in the menu: back to it"
		}
		showWords(!several) // (then the page says it on each picture)
	}

	private fun showWords(on: Boolean) {
		handler.removeCallbacks(hideWords)
		words?.animate()?.alpha(if (on) 1f else 0f)?.setDuration(220L)?.start()
		if (on && !(selected && !big)) handler.postDelayed(hideWords, 5_000)
	}

	private fun select(on: Boolean) {
		selected = on
		selectedAt = SystemClock.uptimeMillis()
		handler.removeCallbacks(okHeld)
		okDown = false
		look()
	}

	private fun grow() {
		val l = live ?: return
		val item = l.item
		if (item != null) {
			close()
			main.play(item.id, item.title)
			return
		}
		big = true
		selected = false
		hear(true)
		place()
		look()
	}

	/** BACK. True when the window took it. */
	fun onBack(): Boolean {
		if (!showing) return false
		if (several) {
			press("back")
			return true
		}
		if (big) {
			big = false
			place()
			select(true)
		} else close()
		return true
	}

	fun close() {
		handler.removeCallbacks(hideWords)
		handler.removeCallbacks(okHeld)
		handler.removeCallbacks(noContact)
		handler.removeCallbacks(ended)
		job?.cancel()
		job = null
		player?.release()
		player = null
		val w = web
		web = null
		box?.let {
			try {
				main.windowManager.removeViewImmediate(it)
			} catch (e: Exception) {
				// it never came up
			}
		}
		// The page says goodbye first: whoever streams stops sending at once.
		if (w != null) {
			w.evaluateJavascript("leave()", null)
			handler.postDelayed({
				(w.parent as? ViewGroup)?.removeView(w)
				w.destroy()
			}, 700)
		}
		live = null
		box = null
		at = null
		words = null
		hint = null
		spinner = null
		big = false
		selected = false
		okDown = false
	}

	// ── Keys ─────────────────────────────────────────────────────────────────────
	private fun others(): List<Live> = LiveNow.list.filter { it.friend }

	/** Keys for the window; true = handled. (BACK comes through [onBack].) */
	fun onKey(event: KeyEvent): Boolean {
		if (!showing) return false
		val code = event.keyCode
		val ok = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER
		val arrow = code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
		if (!ok && !arrow || !big && !selected) return false
		val pressed = event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0
		// It has only just come up: this press was meant for the page.
		if (event.downTime < selectedAt || SystemClock.uptimeMillis() - selectedAt < JUST_CAME_MS) return true
		if (big && mode != null) {
			if (arrow) {
				if (pressed) press(when (code) {
					KeyEvent.KEYCODE_DPAD_LEFT -> "left"
					KeyEvent.KEYCODE_DPAD_RIGHT -> "right"
					KeyEvent.KEYCODE_DPAD_UP -> "up"
					else -> "down"
				})
			} else if (pressed) {
				okDown = true
				handler.postDelayed(okHeld, HOLD_MS)
			} else if (event.action == KeyEvent.ACTION_UP && okDown) {
				okDown = false
				handler.removeCallbacks(okHeld)
				press("ok")
			}
			if (pressed && !several) showWords(true)
			return true
		}
		if (big) {
			if (pressed && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) other(if (code == KeyEvent.KEYCODE_DPAD_RIGHT) 1 else -1)
			else if (pressed) showWords(true)
			return true
		}
		if (arrow) {
			if (pressed) select(false)
			return true
		}
		if (pressed) {
			okDown = true
			handler.postDelayed(okHeld, HOLD_MS)
		} else if (event.action == KeyEvent.ACTION_UP && okDown) {
			okDown = false
			handler.removeCallbacks(okHeld)
			grow()
		}
		return true
	}

	private fun other(step: Int) {
		val all = others()
		val i = all.indexOfFirst { it.key == live?.key }
		if (all.size < 2) return showWords(true)
		show(all[(i + step + all.size) % all.size], wide = true)
	}

	private fun menu() {
		val l = live ?: return
		val items = arrayListOf(
			MenuItem("Full screen", icon = R.drawable.ic_play) { if (isFor(l)) grow() },
			MenuItem(if (sound) "Sound off" else "Sound on", icon = R.drawable.ic_audio) { if (isFor(l)) hear(!sound) },
		)
		if (!l.friend) items.add(MenuItem("Don't pop up for ${l.name}", "It still is under LIVE in the menu", icon = R.drawable.ic_bell) {
			LiveNow.setQuiet(l.name, true)
			if (isFor(l)) close()
		})
		items.add(MenuItem("Close the window") { if (isFor(l)) close() })
		Menus.show(main, l.name, items, subtitle = l.title)
	}

	companion object {
		private const val EDGE_DP = 3
		private const val HOLD_MS = 550L
		private const val JUST_CAME_MS = 700L

		/** "● LIVE  name" */
		fun liveLine(context: Context, name: String, size: Float): View = LinearLayout(context).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			addView(Theme.text(context, "LIVE", size - 3f, 0xFFFFFFFF.toInt(), Theme.bold).apply {
				background = Theme.rect(RED, 5)
				setPadding(Theme.dp(6), Theme.dp(2), Theme.dp(6), Theme.dp(2))
			})
			addView(Theme.text(context, name, size, 0xFFFFFFFF.toInt(), Theme.bold), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = Theme.dp(8) })
		}

		const val RED = 0xFFE5383B.toInt()
	}
}

/**
 * The player's word that somebody is live, for a few seconds at the top right, over the video you watch: OK watches it, BACK
 * puts it away, and every other key goes to the player as always.
 */
class LiveBanner(context: Context, private val root: FrameLayout, live: Live, private val onOk: () -> Unit, private val onGone: () -> Unit) {
	private val since = SystemClock.uptimeMillis()
	private val view = LinearLayout(context).apply {
		orientation = LinearLayout.VERTICAL
		background = Theme.rect(0xF01D1A16.toInt(), 16, Theme.ACCENT, 2)
		setPadding(Theme.dp(18), Theme.dp(13), Theme.dp(18), Theme.dp(13))
		addView(LiveWindow.liveLine(context, live.name, 17f))
		addView(Theme.text(context, live.title, 13f, Theme.TEXT2, lines = 2).apply { maxWidth = Theme.dp(330) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(5) })
		addView(Theme.text(context, "OK: watch  ·  Back: not now", 13f, Theme.ACCENT, Theme.bold), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(8) })
	}
	private val over = Runnable { hide() }
	private var pressed = false
	private var gone = false

	init {
		root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply { setMargins(0, Theme.dp(30), Theme.dp(36), 0) })
		view.postDelayed(over, 12_000)
	}

	fun hide() {
		if (gone) return
		gone = true
		view.removeCallbacks(over)
		root.removeView(view)
		onGone()
	}

	/** True when OK was for the banner. (A press in its first second was meant for the player.) */
	fun onKey(event: KeyEvent): Boolean {
		val code = event.keyCode
		if (code != KeyEvent.KEYCODE_DPAD_CENTER && code != KeyEvent.KEYCODE_ENTER && code != KeyEvent.KEYCODE_NUMPAD_ENTER) return false
		if (event.downTime < since + 1_000) return false
		if (event.action == KeyEvent.ACTION_DOWN) pressed = true
		else if (event.action == KeyEvent.ACTION_UP && pressed) {
			hide()
			onOk()
		}
		return true
	}
}
