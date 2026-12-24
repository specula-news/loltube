package app.loltube.tv.ui

import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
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
import android.widget.TextView
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.Playback
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Relay
import app.loltube.tv.yt.Streams
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The preview box: a card that stays selected plays its video, with sound, in a box under (or above) its row, and it
 * keeps playing while you move along that row. DOWN selects the box; DOWN again goes on to the next row and UP back to
 * the card, but once LEFT or RIGHT has moved the box, all four arrows move it anywhere on the screen. Holding OK changes
 * its size (the arrows, then OK or BACK). OK or BACK locks it there: it stays, playing, whatever you select, until BACK
 * closes it; new previews open in the same place and size. OK on the locked box opens the video full screen from where
 * it is; an arrow goes back to the cards.
 * In Home's banner the box sits on the banner's right side.
 */
class Preview(private val main: MainActivity) {
	private val handler = Handler(Looper.getMainLooper())
	private var pending: Runnable? = null
	private var looking: Runnable? = null
	private var keyAt = 0L
	private var job: Job? = null
	private var player: ExoPlayer? = null
	private var box: FrameLayout? = null
	private var picture: View? = null
	private var caption: View? = null
	private var hint: TextView? = null
	private var row: Any? = null
	private var card: View? = null
	private var item: Item? = null
	/** Stays where it is, whatever you select, until BACK. */
	private var locked = false
	/** You put it where it is. */
	private var moved = false
	/** The arrows change its size, not its place. */
	private var sizing = false
	private var sized = false
	/** How far across and down the free way it was when its size began to change (0..1): a corner stays a corner. */
	private var fromLeft = 0.5f
	private var fromTop = 0.5f
	private var okDown = false
	private val okHeld = Runnable {
		okDown = false
		startSizing()
	}
	/** Where the box is, or is on its way to. */
	private var x = 0
	private var y = 0
	/** The page whose row went up for the preview. */
	private var raised: Page? = null
	private var relay: Relay? = null
	private val hideCaption = Runnable { showCaption(false) }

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
		if (locked) return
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
		/** From the picture's edge to the box's. */
		const val EDGE_DP = 3
		const val HOLD_MS = 550L
		const val SMALLEST_DP = 160
	}

	/** Only while LolTube is on screen (resumed): a preview never plays behind the player or after you left. */
	private fun onScreen(): Boolean =
		main.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) && !main.isFinishing

	/** The selection went to the menu or another page: only a locked box goes on. */
	fun leave() {
		if (!locked) stop() else pending?.let { handler.removeCallbacks(it) }
	}

	fun stop() {
		pending?.let { handler.removeCallbacks(it) }
		pending = null
		handler.removeCallbacks(hideCaption)
		handler.removeCallbacks(okHeld)
		okDown = false
		job?.cancel()
		job = null
		player?.release()
		player = null
		box?.let { (it.parent as? ViewGroup)?.removeView(it) }
		box = null
		picture = null
		caption = null
		hint = null
		row = null
		relay = null
		locked = false
		moved = false
		sizing = false
		sized = false
		raised?.lower()
		raised = null
	}

	private fun selected(b: View): Boolean = b.hasFocus() || b.isFocused

	/** Back to the card the box belongs to (or the page, when that card is gone). */
	private fun toCard() {
		val c = card
		if (c == null || !c.isAttachedToWindow || !c.isShown || !c.requestFocus()) main.page?.restoreFocus()
	}

	/** (The selection leaves the box before it goes: it would land anywhere else.) */
	private fun close() {
		val b = box ?: return
		if (selected(b)) toCard()
		stop()
	}

	/** BACK: locks a box you are moving or sizing, closes any other. True when there was one. */
	fun onBack(): Boolean {
		val b = box ?: return false
		if (selected(b) && (!locked || sizing)) lock() else close()
		return true
	}

	private fun lock() {
		locked = true
		sizing = false
		relay?.begin() // it may play for long now: YouTube's quick way ends after a minute
		if (moved) box?.let { b ->
			val (w, h) = room(b)
			main.prefs.previewX = if (w > 0) x * 1000 / w else 0
			main.prefs.previewY = if (h > 0) y * 1000 / h else 0
			if (sized) main.prefs.previewWidth = (b.layoutParams.width - Theme.dp(EDGE_DP) * 2) * 1000 / main.overlay().width.coerceAtLeast(1)
		}
		showCaption(true)
	}

	private fun fullScreen() {
		val current = item ?: return
		val at = player?.currentPosition ?: 0L
		close()
		main.play(current.id, current.title, current.playlistId, startMs = at)
	}

	/** How far the box can go across and down. */
	private fun room(b: View): Pair<Int, Int> {
		val root = main.overlay()
		return (root.width - b.layoutParams.width).coerceAtLeast(0) to (root.height - b.layoutParams.height).coerceAtLeast(0)
	}

	private fun move(b: View, dx: Int, dy: Int) {
		val (w, h) = room(b)
		x = (x + dx).coerceIn(0, w)
		y = (y + dy).coerceIn(0, h)
		b.animate().translationX(x.toFloat()).translationY(y.toFloat()).setDuration(110L).start()
		if (!moved) {
			moved = true
			showCaption(true)
		}
	}

	private fun startSizing() {
		val b = box ?: return
		if (!selected(b)) return
		val (w, h) = room(b)
		fromLeft = if (w > 0) x.toFloat() / w else 0.5f
		fromTop = if (h > 0) y.toFloat() / h else 0.5f
		sizing = true
		showCaption(true)
	}

	private fun resize(b: View, by: Int) {
		val root = main.overlay()
		val edge = Theme.dp(EDGE_DP) * 2
		val most = minOf(root.width - edge, (root.height - edge) * 16 / 9)
		val bw = (b.layoutParams.width - edge + by).coerceIn(minOf(Theme.dp(SMALLEST_DP), most), most)
		val bh = bw * 9 / 16
		b.layoutParams = b.layoutParams.apply {
			width = bw + edge
			height = bh + edge
		}
		picture?.let { p ->
			p.layoutParams = p.layoutParams.apply {
				width = bw
				height = bh
			}
		}
		val (w, h) = room(b)
		x = (w * fromLeft).toInt()
		y = (h * fromTop).toInt()
		b.animate().cancel()
		b.translationX = x.toFloat()
		b.translationY = y.toFloat()
		moved = true
		sized = true
	}

	/** Keys for the box; true = handled. */
	fun onKey(event: KeyEvent): Boolean {
		if (event.action == KeyEvent.ACTION_DOWN) keyAt = event.eventTime
		val b = box ?: return false
		val focus = main.currentFocus
		if (event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER || event.keyCode == KeyEvent.KEYCODE_ENTER || event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
			if (focus !== b) return false
			if (event.action == KeyEvent.ACTION_DOWN) {
				if (event.repeatCount == 0) {
					okDown = true
					handler.postDelayed(okHeld, HOLD_MS)
				}
			} else if (okDown) { // (let go before it counted as held)
				okDown = false
				handler.removeCallbacks(okHeld)
				if (locked && !sizing) fullScreen() else lock()
			}
			return true
		}
		if (event.action != KeyEvent.ACTION_DOWN) return false
		if (focus === b) {
			// (Holding an arrow: faster and faster.)
			val step = Theme.dp((22 + event.repeatCount * 3).coerceAtMost(52))
			val up = event.keyCode == KeyEvent.KEYCODE_DPAD_UP
			val down = event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN
			val left = event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT
			val right = event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT
			when {
				!up && !down && !left && !right -> return false
				sizing -> resize(b, if (up || right) step else -step)
				locked -> toCard()
				// Not moved yet: you may only be on your way through the page.
				!moved && up -> toCard()
				!moved && down -> {
					close()
					return false // on from the card, to the next row
				}
				else -> move(b, if (left) -step else if (right) step else 0, if (up) -step else if (down) step else 0)
			}
			return true
		}
		if (!locked && event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN && focus != null && focus === card) {
			b.requestFocus()
			return true
		}
		return false
	}

	/** The title and what the keys do, over the bottom of the picture: a while, and as long as the box is selected. */
	private fun showCaption(on: Boolean) {
		val b = box ?: return
		handler.removeCallbacks(hideCaption)
		val sel = selected(b)
		hint?.text = when {
			sizing -> "Arrows: bigger or smaller  ·  OK or Back: done"
			sel && locked -> "Locked here  ·  OK: full screen  ·  Hold OK: size  ·  Back: close"
			sel && !moved -> "Left or Right: move it  ·  Hold OK: size  ·  OK or Back: lock it here"
			sel -> "Arrows: move  ·  Hold OK: size  ·  OK or Back: lock it here"
			locked -> "Back: close"
			else -> "Down: move it or change its size  ·  Back: close"
		}
		caption?.animate()?.alpha(if (on || sel) 1f else 0f)?.setDuration(220L)?.start()
		if (on && !sel) handler.postDelayed(hideCaption, 5_000)
	}

	private fun open(item: Item, card: View, rowKey: Any, banner: View?) {
		pending = null
		val root = main.overlay()
		val rootLoc = IntArray(2)
		root.getLocationInWindow(rootLoc)
		val h = root.height
		val w = root.width
		if (h == 0 || w == 0) return
		val edge = Theme.dp(EDGE_DP) * 2
		val gap = Theme.dp(12)
		val side = (w - main.contentWidthPx()).coerceAtLeast(0)
		val loc = IntArray(2)
		var bh: Int
		var bw: Int
		moved = false
		if (banner != null) {
			banner.getLocationInWindow(loc)
			bh = minOf(banner.height - Theme.dp(28) - edge, banner.width / 2 * 9 / 16)
			bw = bh * 16 / 9
			x = loc[0] - rootLoc[0] + banner.width - bw - edge - Theme.dp(14)
			y = loc[1] - rootLoc[1] + Theme.dp(14)
		} else {
			// The row goes to the top first: what is under it is the preview's.
			val page = main.page
			val up = page?.raise(card) ?: 0
			raised = page
			card.getLocationInWindow(loc)
			val left = loc[0] - rootLoc[0]
			val top = loc[1] - rootLoc[1] - up
			val cw = (card.width * card.scaleX).toInt() // (as it is on screen, grown a little)
			val bottom = top + (card.height * card.scaleY).toInt()
			val topLimit = Theme.dp(main.barHeightDp() + 8)
			val below = h - bottom - gap
			val above = top - topLimit - gap
			val most = when (main.prefs.previewSize) {
				0 -> 210
				2 -> 420
				else -> 320
			}
			val free = maxOf(below, above) - edge - Theme.dp(10)
			val tight = free < Theme.dp(120) // (very big cards: hardly anything under the row)
			bh = minOf(if (tight) Theme.dp(170) else free, Theme.dp(most))
			bw = bh * 16 / 9
			if (bw > w - side - Theme.dp(60)) {
				bw = w - side - Theme.dp(60)
				bh = bw * 9 / 16
			}
			x = (left + cw / 2 - (bw + edge) / 2).coerceIn(side + Theme.dp(30), maxOf(side + Theme.dp(30), w - Theme.dp(30) - bw - edge))
			y = if (below >= above) bottom + gap else (top - gap - bh - edge).coerceAtLeast(topLimit)
			if (tight) { // the bottom corner away from the card, over the row's other cards
				val m = Theme.dp(12)
				x = if (left + cw / 2 < side + (w - side) / 2) w - bw - edge - m else side + m
				y = h - bh - edge - m
			}
			// Where you locked the last one, as big as you made it, unless that is over the card you are on.
			val px = main.prefs.previewX
			val py = main.prefs.previewY
			val own = main.prefs.previewWidth.let { if (it > 0) (w * it.coerceAtMost(1000) / 1000).coerceIn(Theme.dp(120), minOf(w - edge, (h - edge) * 16 / 9)) else 0 }
			if (px >= 0 && py >= 0) {
				val ow = if (own > 0) own else bw
				val oh = ow * 9 / 16
				val ox = (w - ow - edge).coerceAtLeast(0) * px.coerceAtMost(1000) / 1000
				val oy = (h - oh - edge).coerceAtLeast(0) * py.coerceAtMost(1000) / 1000
				val over = ox < left + cw && ox + ow + edge > left && oy < bottom && oy + oh + edge > top
				if (!over) {
					x = ox
					y = oy
					bw = ow
					bh = oh
				}
			}
		}
		if (bw <= 0 || bh <= 0) return

		val b = FrameLayout(main).apply {
			isFocusable = true
			isClickable = true
			background = Theme.states(Theme.hud(14), Theme.rect(Theme.HUD, 14, Theme.ACCENT, EDGE_DP))
			val p = Theme.dp(EDGE_DP)
			setPadding(p, p, p, p)
			elevation = Theme.dpf(18f)
		}
		val f = FrameLayout(main).apply {
			setBackgroundColor(0xFF000000.toInt())
			outlineProvider = object : ViewOutlineProvider() {
				override fun getOutline(view: View, outline: Outline) {
					outline.setRoundRect(0, 0, view.width, view.height, Theme.dpf(11f))
				}
			}
			clipToOutline = true
		}
		f.addView(ProgressBar(main).apply {
			isIndeterminate = true
			indeterminateTintList = android.content.res.ColorStateList.valueOf(Theme.ACCENT)
		}, FrameLayout.LayoutParams(Theme.dp(40), Theme.dp(40), Gravity.CENTER))
		// The words go over the picture, so that all the room is the picture's.
		val words = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xE6000000.toInt(), 0x99000000.toInt(), 0x00000000))
			setPadding(Theme.dp(12), Theme.dp(26), Theme.dp(12), Theme.dp(9))
		}
		words.addView(Theme.text(main, item.title, 15f, 0xFFFFFFFF.toInt(), Theme.bold))
		val meta = listOf(item.channel, item.meta).filter { it.isNotBlank() }.joinToString("  •  ")
		if (meta.isNotEmpty()) words.addView(Theme.text(main, meta, 12f, 0xE6FFFFFF.toInt()).apply { setPadding(0, Theme.dp(3), 0, 0) })
		val keys = Theme.text(main, "", 12f, Theme.ACCENT, Theme.bold, lines = 2).apply { setPadding(0, Theme.dp(4), 0, 0) }
		words.addView(keys)
		f.addView(words, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
		b.addView(f, FrameLayout.LayoutParams(bw, bh))
		b.setOnFocusChangeListener { _, _ -> showCaption(true) }
		b.setOnClickListener { if (locked) fullScreen() else lock() }
		b.translationX = x.toFloat()
		b.translationY = y.toFloat()
		root.addView(b, FrameLayout.LayoutParams(bw + edge, bh + edge, Gravity.TOP or Gravity.LEFT))
		box = b
		picture = f
		caption = words
		hint = keys
		row = rowKey
		this.card = card
		this.item = item
		showCaption(true)

		job = main.scope.launch {
			val si = try {
				// (Kept: you may want to watch it in a moment.)
				withContext(Dispatchers.IO) { Streams.load(item.id, quick = true).also { app.loltube.tv.yt.Ahead.put(item.id, it) } }
			} catch (e: kotlinx.coroutines.CancellationException) {
				throw e // you moved on: whatever is on screen now belongs to another card
			} catch (e: Exception) {
				Diag.log("preview ${item.id}: ${e.message}")
				if (box === b) close()
				return@launch
			}
			if (box !== b || !onScreen()) {
				if (box === b) close()
				return@launch
			}
			val videos = Playback.pickVideos(main, main.prefs, si, 1080, allowHdr = false)
			val audio = Playback.pickAudio(si, null)
			// (YouTube ends its quick way after a minute: the preview goes on through the other one, like the player.)
			val way = Streams.relay(si)
			val source = try {
				Playback.source(si, videos, audio, relay = way)
			} catch (e: Exception) {
				close()
				return@launch
			}
			relay = way
			if (locked) way?.begin()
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

				override fun onPlaybackStateChanged(state: Int) {
					if (state == Player.STATE_ENDED && box === b) close()
				}

				override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
					Diag.log("preview error ${error.errorCodeName}")
					if (box === b) close()
				}
			})
			p.setMediaSource(source, 0L)
			p.prepare()
			p.playWhenReady = true
			player = p
		}
	}
}
