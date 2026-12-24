package app.loltube.tv.ui

import android.graphics.Outline
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.Playback
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Streams
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The preview box, like the old Loltube's: a card that stays selected plays its video, with sound, in a box
 * under (or above) its row, and it keeps playing while you move along that row. DOWN selects the box, OK on it
 * opens the video full screen from where the preview is, UP goes back to the row, BACK stops it.
 * In Home's banner the box sits on the banner's right side.
 */
class Preview(private val main: MainActivity) {
	private val handler = Handler(Looper.getMainLooper())
	private var pending: Runnable? = null
	private var looking: Runnable? = null
	private var keyAt = 0L
	private var job: Job? = null
	private var player: ExoPlayer? = null
	private var box: LinearLayout? = null
	private var frame: FrameLayout? = null
	private var row: Any? = null
	private var card: View? = null
	private var item: Item? = null

	val showing: Boolean get() = box != null

	fun isBox(v: View?): Boolean = v != null && v === box

	/**
	 * A card got the selection. [rowKey] names its row: while the box plays for this row it keeps playing.
	 * [banner]: the banner the box goes into instead of next to the card.
	 */
	fun cardFocused(item: Item, card: View, rowKey: Any, banner: View? = null) {
		looking?.let { handler.removeCallbacks(it) }
		looking = null
		if (item.isVideo) {
			val r = Runnable {
				// (Moved by you: Home's banner goes on by itself, all day if the TV is left there.)
				val moved = android.os.SystemClock.uptimeMillis() - keyAt < 2_000
				if (moved && (card.hasFocus() || card.isFocused) && onScreen()) Streams.lookedAt(item.id)
			}
			looking = r
			handler.postDelayed(r, LOOK_MS)
		}
		if (box != null && rowKey == row) {
			this.card = card
			return
		}
		stop()
		if (!main.prefs.previews || !item.isVideo || !onScreen()) return
		val r = Runnable { if ((card.hasFocus() || card.isFocused) && onScreen()) open(item, card, rowKey, banner) }
		pending = r
		handler.postDelayed(r, main.prefs.previewDelay.coerceIn(1, 30) * 1000L)
	}

	private companion object {
		/** Resting on a card this long counts as looking at it (running past it doesn't). */
		const val LOOK_MS = 500L
	}

	/** Only while LolTube is on screen (resumed): a preview never plays behind the player or after you left. */
	private fun onScreen(): Boolean =
		main.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) && !main.isFinishing

	fun stop() {
		pending?.let { handler.removeCallbacks(it) }
		pending = null
		job?.cancel()
		job = null
		player?.release()
		player = null
		box?.let { (it.parent as? ViewGroup)?.removeView(it) }
		box = null
		frame = null
		row = null
	}

	/** BACK: true when it stopped the box. */
	fun onBack(): Boolean {
		val b = box ?: return false
		val wasFocused = b.hasFocus() || b.isFocused
		val back = card
		stop()
		if (wasFocused) back?.requestFocus()
		return true
	}

	/** Keys for the box; true = handled. */
	fun onKey(event: KeyEvent): Boolean {
		if (event.action == KeyEvent.ACTION_DOWN) keyAt = event.eventTime
		val b = box ?: return false
		if (event.action != KeyEvent.ACTION_DOWN) return false
		val focus = main.currentFocus
		if (focus === b) {
			when (event.keyCode) {
				KeyEvent.KEYCODE_DPAD_UP -> {
					card?.requestFocus()
					return true
				}
				KeyEvent.KEYCODE_DPAD_DOWN -> {
					val from = card
					val next = from?.focusSearch(View.FOCUS_DOWN)
					stop()
					if (next != null) next.requestFocus() else from?.requestFocus()
					return true
				}
				KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
					val current = item
					val at = player?.currentPosition ?: 0L
					val back = card
					stop()
					back?.requestFocus()
					if (current != null) main.play(current.id, current.title, current.playlistId, startMs = at)
					return true
				}
				KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> return true
			}
			return false
		}
		if (event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN && focus != null && focus === card) {
			b.requestFocus()
			return true
		}
		return false
	}

	private fun open(item: Item, card: View, rowKey: Any, banner: View?) {
		pending = null
		val root = main.overlay()
		val rootLoc = IntArray(2)
		root.getLocationInWindow(rootLoc)
		val h = root.height
		val w = root.width
		if (h == 0 || w == 0) return
		val info = Theme.dp(62)
		var bw: Int
		var bh: Int
		val x: Int
		val y: Int
		if (banner != null) {
			val loc = IntArray(2)
			banner.getLocationInWindow(loc)
			val left = loc[0] - rootLoc[0]
			val top = loc[1] - rootLoc[1]
			bh = minOf(banner.height - Theme.dp(40) - info, banner.width / 2 * 9 / 16)
			bw = bh * 16 / 9
			x = left + banner.width - bw - Theme.dp(34)
			y = top + Theme.dp(14)
		} else {
			val loc = IntArray(2)
			card.getLocationInWindow(loc)
			val left = loc[0] - rootLoc[0]
			val top = loc[1] - rootLoc[1]
			val bottom = top + card.height
			val topLimit = Theme.dp(main.barHeightDp() + if (main.prefs.navPosition == "left") 20 else 10)
			val below = h - bottom - Theme.dp(12)
			val above = top - topLimit - Theme.dp(12)
			val room = maxOf(below, above) - info - Theme.dp(8)
			val most = when (main.prefs.previewSize) {
				0 -> 210
				2 -> 380
				else -> 300
			}
			bh = room.coerceIn(Theme.dp(120), Theme.dp(most))
			bw = bh * 16 / 9
			val edge = (w - main.contentWidthPx()).coerceAtLeast(0)
			if (bw > w - edge - Theme.dp(60)) {
				bw = w - edge - Theme.dp(60)
				bh = bw * 9 / 16
			}
			x = (left + card.width / 2 - bw / 2).coerceIn(edge + Theme.dp(30), maxOf(edge + Theme.dp(30), w - Theme.dp(30) - bw))
			val wantY = if (below >= above) bottom + Theme.dp(10) else top - Theme.dp(10) - info - bh - Theme.dp(20)
			y = wantY.coerceIn(topLimit, maxOf(topLimit, h - bh - info - Theme.dp(24)))
		}
		if (bw <= 0 || bh <= 0) return

		val b = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.states(Theme.hud(18), Theme.rect(Theme.HUD, 18, Theme.ACCENT, 3))
			setPadding(Theme.dp(8), Theme.dp(8), Theme.dp(8), Theme.dp(10))
			elevation = Theme.dpf(18f)
		}
		val f = FrameLayout(main).apply {
			setBackgroundColor(0xFF000000.toInt())
			outlineProvider = object : ViewOutlineProvider() {
				override fun getOutline(view: View, outline: Outline) {
					outline.setRoundRect(0, 0, view.width, view.height, Theme.dpf(12f))
				}
			}
			clipToOutline = true
		}
		f.addView(ProgressBar(main).apply {
			isIndeterminate = true
			indeterminateTintList = android.content.res.ColorStateList.valueOf(Theme.ACCENT)
		}, FrameLayout.LayoutParams(Theme.dp(40), Theme.dp(40), Gravity.CENTER))
		b.addView(f, LinearLayout.LayoutParams(bw, bh))
		b.addView(Theme.text(main, item.title, 16f, Theme.TEXT, Theme.bold).apply { setPadding(Theme.dp(6), Theme.dp(9), Theme.dp(6), 0) },
			LinearLayout.LayoutParams(bw, ViewGroup.LayoutParams.WRAP_CONTENT))
		val meta = LinearLayout(main).apply { orientation = LinearLayout.HORIZONTAL }
		meta.addView(Theme.text(main, listOf(item.channel, item.meta).filter { it.isNotBlank() }.joinToString("  •  "), 12.5f, Theme.TEXT2),
			LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		val hint = if (banner != null) "OK: watch" else "Down, OK: full screen  ·  Back: stop"
		meta.addView(Theme.text(main, hint, 12f, Theme.TEXT3).apply { setPadding(Theme.dp(10), 0, 0, 0) })
		b.addView(meta, LinearLayout.LayoutParams(bw, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			topMargin = Theme.dp(4)
			leftMargin = Theme.dp(6)
		})
		b.setOnClickListener {
			val at = player?.currentPosition ?: 0L
			val back = this.card
			stop()
			back?.requestFocus()
			main.play(item.id, item.title, item.playlistId, startMs = at)
		}
		root.addView(b, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			leftMargin = x - Theme.dp(8)
			topMargin = y - Theme.dp(8)
		})
		box = b
		frame = f
		row = rowKey
		this.card = card
		this.item = item

		job = main.scope.launch {
			val si = try {
				// (Kept: you may want to watch it in a moment.)
				withContext(Dispatchers.IO) { Streams.load(item.id, quick = true).also { app.loltube.tv.yt.Ahead.put(item.id, it) } }
			} catch (e: kotlinx.coroutines.CancellationException) {
				throw e // you moved on: whatever is on screen now belongs to another card
			} catch (e: Exception) {
				Diag.log("preview ${item.id}: ${e.message}")
				if (box === b) stop()
				return@launch
			}
			if (box !== b || !onScreen()) {
				if (box === b) stop()
				return@launch
			}
			val videos = Playback.pickVideos(main, main.prefs, si, 1080, allowHdr = false)
			val audio = Playback.pickAudio(si, null)
			val source = try {
				Playback.source(si, videos, audio)
			} catch (e: Exception) {
				stop()
				return@launch
			}
			val tv = TextureView(main)
			tv.alpha = 0f
			f.addView(tv, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
			// A few seconds in a small box: no need to load a minute ahead.
			val p = ExoPlayer.Builder(main).setLoadControl(Playback.loadControl(8_000, 15_000, 1_000, 2_000, 32)).build()
			p.setVideoTextureView(tv)
			p.volume = if (main.prefs.previewSound) 1f else 0f
			p.addListener(object : Player.Listener {
				override fun onRenderedFirstFrame() {
					tv.animate().alpha(1f).setDuration(300L).start()
					for (i in 0 until f.childCount) {
						val c = f.getChildAt(i)
						if (c is ProgressBar) c.visibility = View.GONE
					}
				}

				override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
					Diag.log("preview error ${error.errorCodeName}")
					if (box === b) stop()
				}
			})
			p.setMediaSource(source, 0L)
			p.prepare()
			p.playWhenReady = true
			player = p
		}
	}
}
