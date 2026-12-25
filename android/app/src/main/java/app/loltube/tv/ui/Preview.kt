package app.loltube.tv.ui

import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.SurfaceView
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
import app.loltube.tv.yt.StreamInfo
import app.loltube.tv.yt.Streams
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The preview box: a card that stays selected plays its video, with sound, in a box under (or above) its row, and it
 * keeps playing while you move along that row. DOWN selects the box: then DOWN goes on to the next row and UP back to the
 * card, LEFT or RIGHT starts moving the box (all four arrows then), and holding OK changes its size. OK or BACK keeps it
 * there and goes back to the cards: that place and size are yours from now on, for every preview, and this one stays,
 * playing, whatever you select, until BACK closes it. DOWN from its row selects it again: OK is full screen then.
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
	/** You put it where it is, or made it as big as it is. */
	private var moved = false
	/** The arrows move the box, or change its size. */
	private var moving = false
	private var sizing = false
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
	/** The page of the row the box belongs to. */
	private var home: Page? = null
	/** The page whose row went up for the preview. */
	private var raised: Page? = null
	private var relay: Relay? = null
	private var streams: StreamInfo? = null
	/** The tallest picture asked for (480, 720 or 1080 lines). */
	private var lines = 0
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
				if (moved && (card.hasFocus() || card.isFocused) && onScreen()) Streams.lookedAt(item.id, calm = true)
			}
			looking = r
			handler.postDelayed(r, LOOK_MS)
		}
		if (locked) {
			// It belongs to the row it started from. On another page, or when that row is gone, to the one you came to.
			val gone = main.page !== home || row !is String && this.card?.isAttachedToWindow != true
			if (gone || sameRow(rowKey, row)) {
				row = rowKey
				home = main.page
				this.card = card
			}
			return
		}
		if (box != null && rowKey == row) {
			this.card = card
			return
		}
		stop()
		if (!main.prefs.previews || !item.isVideo || !onScreen() || main.live.showing) return // (one moving picture at a time)
		val r = Runnable { if ((card.hasFocus() || card.isFocused) && onScreen() && !main.live.showing) open(item, card, rowKey, banner) }
		pending = r
		handler.postDelayed(r, main.prefs.previewDelay.coerceIn(1, 30) * 1000L)
	}

	/** (The banner turns to other videos under the same buttons.) */
	private fun sameRow(a: Any, b: Any?): Boolean = a == b || a is String && b is String && a.startsWith("banner:") && b.startsWith("banner:")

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
		home = null
		relay = null
		streams = null
		locked = false
		moved = false
		moving = false
		sizing = false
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

	/** Selects the box. (Only then can it be selected at all: moving through the cards never lands on it.) */
	private fun select(b: View) {
		moving = false
		sizing = false
		b.isFocusable = true
		b.requestFocus()
	}

	/** Where the locked preview is in video [id], for OK on its card; 0 when it plays another. */
	fun positionOf(id: String): Long = if (locked && item?.id == id) player?.currentPosition ?: 0L else 0L

	/** BACK: keeps a box you are changing where it is, closes any other. True when there was one. */
	fun onBack(): Boolean {
		val b = box ?: return false
		if (selected(b) && (!locked || moving || sizing)) lock() else close()
		return true
	}

	/** The box stays as it is now, and the selection goes back to the cards. */
	private fun lock() {
		locked = true
		moving = false
		sizing = false
		if (moved) box?.let { b ->
			val (w, h) = room(b)
			main.prefs.previewX = part(x, w)
			main.prefs.previewY = part(y, h)
			main.prefs.previewWidth = part(b.layoutParams.width - Theme.dp(EDGE_DP) * 2, main.overlay().width)
		}
		// Much bigger now: a sharper picture, from the same place.
		val p = player
		val si = streams
		if (p != null && si != null && tall() > lines) feed(p, si, p.currentPosition)
		if (box?.let { selected(it) } == true) toCard()
		showCaption(true)
	}

	/** How many lines the picture needs in this box: a small one doesn't need more, and the TV has more left for the page. */
	private fun tall(): Int = (picture?.layoutParams?.height ?: 0).let { if (it <= 500) 480 else if (it <= 800) 720 else 1080 }

	/** Gives the player the streams that fit the box, from [at]. False when there are none it can play. */
	private fun feed(p: ExoPlayer, si: StreamInfo, at: Long): Boolean {
		lines = tall()
		val upright = si.videos.any { it.height > it.width } // (Shorts: as wide as others are tall)
		val videos = Playback.pickVideos(main, main.prefs, si, if (upright) lines * 16 / 9 + 2 else lines, allowHdr = false)
		val source = try {
			Playback.source(si, videos, Playback.pickAudio(si, null), relay = relay)
		} catch (e: Exception) {
			return false
		}
		p.setMediaSource(source, at)
		p.prepare()
		return true
	}

	private fun fullScreen() {
		val current = item ?: return
		val at = player?.currentPosition ?: 0L
		close()
		main.play(current.id, current.title, current.playlistId, startMs = at)
	}

	/** [a] of [whole] in thousandths, and back: rounded, so that keeping it again and again changes nothing. */
	private fun part(a: Int, whole: Int): Int = if (whole > 0) Math.round(a * 1000f / whole).coerceIn(0, 1000) else 0
	private fun whole(part: Int, of: Int): Int = Math.round(of.coerceAtLeast(0) * part.coerceIn(0, 1000) / 1000f)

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
		moved = true
	}

	private fun startSizing() {
		val b = box ?: return
		if (!selected(b)) return
		val (w, h) = room(b)
		fromLeft = if (w > 0) x.toFloat() / w else 0.5f
		fromTop = if (h > 0) y.toFloat() / h else 0.5f
		moving = false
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
				if (locked && !moving && !sizing) fullScreen() else lock()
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
				moving -> move(b, if (left) -step else if (right) step else 0, if (up) -step else if (down) step else 0)
				// You may only be on your way through the page.
				up -> toCard()
				down -> {
					if (locked) toCard() else close()
					return false // on from the card, to the next row
				}
				else -> {
					moving = true
					move(b, if (left) -step else step, 0)
					showCaption(true)
				}
			}
			return true
		}
		if (event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN && focus != null && focus === card) {
			select(b)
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
			sizing -> "Arrows: bigger or smaller  ·  OK or Back: keep it so"
			moving -> "Arrows: move  ·  Hold OK: size  ·  OK or Back: keep it here"
			sel && locked -> "Left or Right: move  ·  Hold OK: size  ·  OK: full screen  ·  Back: close"
			sel -> "Left or Right: move  ·  Hold OK: size  ·  OK or Back: keep it here"
			locked -> "Kept here  ·  Down: change it  ·  Back: close"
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
			// A little bigger than the cards, unless you chose otherwise.
			val most = when (main.prefs.previewSize) {
				0 -> card.width * 9 / 16
				2 -> Theme.dp(420)
				else -> card.width * 11 / 10 * 9 / 16
			}
			val free = maxOf(below, above) - edge - Theme.dp(10)
			val tight = free < Theme.dp(120) // (very big cards: hardly anything under the row)
			bh = minOf(if (tight) Theme.dp(170) else free, most)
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
		}
		// Your own place and size, always: under a row or in the banner, and whatever is behind it.
		val px = main.prefs.previewX
		val py = main.prefs.previewY
		if (px >= 0 && py >= 0) {
			val own = main.prefs.previewWidth
			if (own > 0) {
				bw = whole(own, w).coerceIn(Theme.dp(120), minOf(w - edge, (h - edge) * 16 / 9))
				bh = bw * 9 / 16
			}
			x = whole(px, w - bw - edge)
			y = whole(py, h - bh - edge)
		}
		if (bw <= 0 || bh <= 0) return

		val b = FrameLayout(main).apply {
			isFocusable = false // (see [select])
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
		b.setOnFocusChangeListener { v, has ->
			if (!has) {
				v.isFocusable = false
				moving = false
				sizing = false
			}
			showCaption(true)
		}
		b.setOnClickListener { if (locked) fullScreen() else lock() }
		b.translationX = x.toFloat()
		b.translationY = y.toFloat()
		root.addView(b, FrameLayout.LayoutParams(bw + edge, bh + edge, Gravity.TOP or Gravity.LEFT))
		box = b
		picture = f
		caption = words
		hint = keys
		row = rowKey
		home = main.page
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
			// (YouTube ends its quick way after a minute: the preview goes on through the other one, like the player.)
			relay = Streams.relay(si)
			streams = si
			// The picture has a layer of its own (SurfaceView), under a hole in the page. In a TextureView every picture of
			// the video makes the whole page draw again, and Home is a lot to draw: the TV got slow with a preview on.
			val screen: View = if (android.os.Build.VERSION.SDK_INT >= 24) SurfaceView(main) else TextureView(main).apply { alpha = 0f }
			f.addView(screen, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
			// A few seconds in a small box: no need to load a minute ahead.
			val p = ExoPlayer.Builder(main).setLoadControl(Playback.loadControl(8_000, 15_000, 1_000, 2_000, 32)).build()
			if (screen is SurfaceView) p.setVideoSurfaceView(screen) else if (screen is TextureView) p.setVideoTextureView(screen)
			p.volume = if (main.prefs.previewSound) 1f else 0f
			p.addListener(object : Player.Listener {
				override fun onRenderedFirstFrame() {
					if (screen is TextureView) screen.animate().alpha(1f).setDuration(300L).start()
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
			player = p
			if (!feed(p, si, 0L)) {
				close()
				return@launch
			}
			p.playWhenReady = true
		}
	}
}
