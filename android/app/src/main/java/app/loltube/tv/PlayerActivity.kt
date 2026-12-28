package app.loltube.tv

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.dash.manifest.DashManifestParser
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import app.loltube.tv.cast.CastNow
import app.loltube.tv.cast.CastPlayer
import app.loltube.tv.cast.Casting
import app.loltube.tv.ui.Cards
import app.loltube.tv.ui.Images
import app.loltube.tv.ui.MenuItem
import app.loltube.tv.ui.Menus
import app.loltube.tv.ui.Theme
import app.loltube.tv.ui.TimeBar
import app.loltube.tv.ui.pill
import app.loltube.tv.yt.Caption
import app.loltube.tv.yt.Format
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Ahead
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Relay
import app.loltube.tv.yt.Segment
import app.loltube.tv.yt.SponsorBlock
import app.loltube.tv.yt.Storyboard
import app.loltube.tv.yt.StreamInfo
import app.loltube.tv.yt.Streams
import app.loltube.tv.yt.Watching
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.util.Locale

/**
 * Loltube's own player: the stream files straight from YouTube, played by the TV's video chip (ExoPlayer),
 * up to 4K. No ads (there are none in these files), SponsorBlock skips, and the next video when one ends.
 */
class PlayerActivity : ComponentActivity(), LiveNow.Screen, CastPlayer {
	private lateinit var prefs: Prefs
	private lateinit var cards: Cards
	private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
	private val main = Handler(Looper.getMainLooper())

	private lateinit var root: FrameLayout
	private lateinit var playerView: PlayerView
	private lateinit var spinner: ProgressBar
	private lateinit var overlay: FrameLayout
	private lateinit var titleView: TextView
	private lateinit var channelView: TextView
	private lateinit var infoView: TextView
	private lateinit var timeBar: TimeBar
	private lateinit var posView: TextView
	private lateinit var durView: TextView
	private lateinit var buttons: LinearLayout
	private lateinit var playButton: View
	private lateinit var likeButton: ImageView
	private lateinit var dislikeButton: ImageView
	private lateinit var subscribeButton: ImageView
	private lateinit var buttonLabel: TextView
	private lateinit var scrubBubble: TextView
	private lateinit var scrubThumb: ImageView
	private var storyboard: Storyboard? = null
	private val primaryButtons = ArrayList<View>()
	private lateinit var subtitles: SubtitleView
	private lateinit var metaView: TextView
	private var details: app.loltube.tv.yt.VideoDetails? = null
	/** The video's chapters (none: empty, and the Chapters button is hidden). */
	private var chapters: List<app.loltube.tv.yt.Chapter> = emptyList()
	private lateinit var chaptersButton: ImageView
	private var qualityNote = ""
	private lateinit var relatedPanel: LinearLayout
	private lateinit var relatedStrip: LinearLayout
	private lateinit var notice: TextView
	private var errorBox: View? = null
	private var countdownBox: View? = null

	private var player: ExoPlayer? = null
	private var trackSelector: DefaultTrackSelector? = null

	private var videoId = ""
	private var playlistId: String? = null
	private var startPercent = 0
	private var info: StreamInfo? = null
	/** Where [info]'s streams go on when YouTube stops them. */
	private var relay: Relay? = null
	private var chosenVideos: List<Format> = emptyList()
	private var chosenAudio: Format? = null
	private var maxHeightNow = 0
	private var captionIndex = -1
	private var segments: List<Segment> = emptyList()
	private val skipped = HashSet<String>()
	private var upNext: List<Item> = emptyList()
	private var watching: Watching? = null
	private var loadJob: Job? = null
	private var switchJob: Job? = null
	private var lastSwitchAt = 0L
	private var retries = 0
	private var startedLogged = false

	/** The last key pressed, and the Like/Dislike button you moved onto yourself (see [rate]). */
	private var lastKey = 0
	private var rateArmed: View? = null
	private var rateArmedAt = 0L

	/** When the player opened: OK still held from the preview box must not press anything. */
	private val openedAt = android.os.SystemClock.uptimeMillis()
	private val failedClients = HashSet<String>()
	private var pendingSeek: Long = -1
	private var lastWatchPing = 0L

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		prefs = Prefs(this)
		Theme.init(this)
		Theme.apply(this, prefs)
		Images.init(this)
		cards = Cards(this, prefs)
		Places.init(this)
		window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		buildLayout()
		goFullScreen()
		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = onBack()
		})
		fromHome = ForHome.videoOf(intent.data)
		videoId = intent.getStringExtra(EXTRA_VIDEO) ?: fromHome.orEmpty()
		playlistId = intent.getStringExtra(EXTRA_PLAYLIST)
		startPercent = intent.getIntExtra(EXTRA_PROGRESS, 0)
		titleView.text = intent.getStringExtra(EXTRA_TITLE).orEmpty()
		if (videoId.isEmpty()) {
			startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
			finish()
			return
		}
		pressedAt = intent.getLongExtra(EXTRA_PRESSED, 0L)
		if (fromHome != null) {
			// (as when a card here is pressed: both ways at once)
			Streams.lookedAt(videoId)
			val id = videoId
			app.loltube.tv.yt.Ahead.start(id) { Streams.load(id, quick = true) }
		}
		load(videoId, intent.getLongExtra(EXTRA_START_MS, 0L))
		main.post(ticker)
		main.postDelayed(stallCheck, 3_000)
	}

	/** The video LolHome opened the player with: there is no Loltube behind it, Back goes to the home screen. */
	private var fromHome: String? = null

	/** Leaves, and Loltube goes on with what [data] says (a channel, somebody who is live). */
	private fun leaveFor(data: Intent) {
		if (fromHome != null) startActivity(Intent(this, MainActivity::class.java).putExtras(data).setData(data.data).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
		else setResult(RESULT_OK, data)
		finish()
	}

	override fun onResume() {
		super.onResume()
		goFullScreen()
		LiveNow.resumed(this, this)
	}

	/** "X is live", over the video. */
	private var liveBanner: app.loltube.tv.ui.LiveBanner? = null

	override fun liveNews(live: Live): Boolean {
		if (live.key == "y:$videoId") return true // you are watching it
		if (!hasWindowFocus() || errorBox != null || countdownBox != null || relatedPanel.visibility == View.VISIBLE || liveBanner != null) return false
		liveBanner = app.loltube.tv.ui.LiveBanner(this, root, live, onOk = {
			val item = live.item
			if (item != null) playItem(item)
			else leaveFor(Intent().putExtra(RESULT_LIVE, live.key).setData(ForHome.linkTo(live)))
		}, onGone = { liveBanner = null })
		return true
	}

	/** Not on screen (Home pressed, another app, leaving): nothing may start playing until you come back. */
	private var away = false

	override fun onStart() {
		super.onStart()
		away = false
	}

	override fun onPause() {
		super.onPause()
		LiveNow.paused(this)
		keepPlace(last = true)
		// Leaving for good: the sound stops now, not when Android gets round to destroying the player.
		if (isFinishing) {
			away = true
			player?.let {
				it.playWhenReady = false
				it.stop()
			}
		}
	}

	override fun onStop() {
		super.onStop()
		away = true
		keepPlace(last = true)
		reportWatching(force = true)
		player?.pause()
		val app = applicationContext
		Thread({ ForHome.tell(app) }, "for-home").start()
	}

	override fun onDestroy() {
		main.removeCallbacksAndMessages(null)
		scope.cancel()
		player?.release()
		player = null
		super.onDestroy()
	}

	// ── Layout ───────────────────────────────────────────────────────────────────
	private fun buildLayout() {
		root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
		playerView = PlayerView(this).apply {
			useController = false
			setShutterBackgroundColor(Color.BLACK)
			setKeepContentOnPlayerReset(false)
			isFocusable = false
		}
		root.addView(playerView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		// Subtitles: our own view, always centred at the bottom (YouTube's files place them at the left edge).
		playerView.subtitleView?.visibility = View.GONE
		subtitles = SubtitleView(this).apply {
			setStyle(CaptionStyleCompat(Color.WHITE, 0xAA000000.toInt(), Color.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_NONE, Color.BLACK, Theme.medium))
			setFractionalTextSize(0.0533f * prefs.captionSize / 100f)
			setApplyEmbeddedStyles(false)
			setBottomPaddingFraction(0.08f)
		}
		root.addView(subtitles, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		spinner = ProgressBar(this).apply {
			isIndeterminate = true
			indeterminateTintList = android.content.res.ColorStateList.valueOf(Theme.ACCENT)
		}
		root.addView(spinner, FrameLayout.LayoutParams(Theme.dp(64), Theme.dp(64), Gravity.CENTER))

		overlay = FrameLayout(this)
		val topShade = View(this).apply { background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xDD000000.toInt(), 0x00000000)) }
		overlay.addView(topShade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(200), Gravity.TOP))
		val bottomShade = View(this).apply {
			background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xE6000000.toInt(), 0x99000000.toInt(), 0x00000000))
		}
		overlay.addView(bottomShade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(300), Gravity.BOTTOM))
		val top = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(Theme.dp(48), Theme.dp(34), Theme.dp(48), 0)
		}
		titleView = Theme.text(this, "", 28f, Theme.TEXT, Theme.display, lines = 2)
		channelView = Theme.text(this, "", 15f, Theme.ACCENT, Theme.bold)
		metaView = Theme.text(this, "", 14f, Theme.TEXT2, Theme.medium)
		top.addView(channelView)
		top.addView(titleView, LinearLayout.LayoutParams(Theme.dp(760), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(6) })
		top.addView(metaView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(8) })
		overlay.addView(top, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))

		val bottom = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(Theme.dp(34), 0, Theme.dp(34), Theme.dp(28))
		}
		// The timeline across the whole width, the times under it, and a time bubble over it while you scrub.
		timeBar = TimeBar(this)
		bottom.clipChildren = false
		bottom.clipToPadding = false
		val barBox = FrameLayout(this).apply { clipChildren = false; clipToPadding = false }
		barBox.addView(timeBar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(30)))
		scrubThumb = ImageView(this).apply {
			scaleType = ImageView.ScaleType.CENTER_CROP
			background = Theme.rect(0xFF000000.toInt(), 8, Color.WHITE, 2)
			setPadding(Theme.dp(2), Theme.dp(2), Theme.dp(2), Theme.dp(2))
			visibility = View.INVISIBLE
			translationY = -Theme.dpf(32f + 6f + THUMB_H)
		}
		barBox.addView(scrubThumb, FrameLayout.LayoutParams(Theme.dp(THUMB_W.toInt()), Theme.dp(THUMB_H.toInt()), Gravity.TOP or Gravity.START))
		scrubBubble = Theme.text(this, "", 16f, Theme.ACCENT_DARK, Theme.bold).apply {
			background = Theme.rect(Theme.ACCENT, 10)
			gravity = Gravity.CENTER
			setPadding(Theme.dp(12), 0, Theme.dp(12), 0)
			visibility = View.INVISIBLE
			translationY = -Theme.dpf(32f)
		}
		barBox.addView(scrubBubble, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, Theme.dp(28), Gravity.TOP or Gravity.START))
		bottom.addView(barBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(30)))
		val timeRow = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			setPadding(Theme.dp(10), 0, Theme.dp(10), 0)
		}
		posView = Theme.text(this, "0:00", 14f, Theme.TEXT, Theme.bold)
		durView = Theme.text(this, "0:00", 14f, Theme.TEXT2, Theme.bold).apply { gravity = Gravity.END }
		timeRow.addView(posView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		timeRow.addView(durView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		bottom.addView(timeRow)

		// The buttons in three groups, like Loltube's player before: channel on the left, playing in the middle,
		// everything else on the right.
		buttons = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			clipChildren = false
			clipToPadding = false
		}
		val leftGroup = group(Gravity.START)
		val centerGroup = group(Gravity.CENTER)
		val rightGroup = group(Gravity.END)
		// Each group as wide as its buttons, with the free space shared between them (the right group has the most
		// buttons; equal thirds made them spill over the middle).
		buttons.addView(leftGroup, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		buttons.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
		buttons.addView(centerGroup, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		buttons.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
		buttons.addView(rightGroup, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		addButton(leftGroup, "Go to the channel", R.drawable.ic_tv) { openChannel() }
		subscribeButton = addButton(leftGroup, "Subscribe", R.drawable.ic_person_add) { subscribeMenu() }
		// The middle: thumbs left of Play, Comments (and Next) right of it. No skip buttons: ◀ ▶ do that.
		likeButton = addButton(centerGroup, "Like", R.drawable.ic_thumb_up) { rate(like = true) }
		dislikeButton = addButton(centerGroup, "Dislike", R.drawable.ic_thumb_down) { rate(like = false) }
		playButton = addButton(centerGroup, "Pause", R.drawable.ic_pause, primary = true) { togglePlay() }
		addButton(centerGroup, "Comments", R.drawable.ic_comment) { commentsPanel() }
		addButton(centerGroup, "Next video", R.drawable.ic_next) { playNext() }
		chaptersButton = addButton(rightGroup, "Chapters", R.drawable.ic_chapters) { chaptersMenu() }
		chaptersButton.visibility = View.GONE
		addButton(rightGroup, "Description", R.drawable.ic_description) { descriptionPanel() }
		addButton(rightGroup, "Save to Watch later", R.drawable.ic_watch_later) { saveWatchLater() }
		addButton(rightGroup, "Subtitles", R.drawable.ic_subtitles) { captionMenu() }
		addButton(rightGroup, "Speed", R.drawable.ic_speed) { speedMenu() }
		addButton(rightGroup, "Quality", R.drawable.ic_tune) { qualityMenu() }
		addButton(rightGroup, "Sound", R.drawable.ic_audio) { audioMenu() }
		addButton(rightGroup, "Up next", R.drawable.ic_library) { showRelated() }
		bottom.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(10) })
		val labelRow = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
		}
		buttonLabel = Theme.text(this, "", 15f, Theme.TEXT, Theme.bold).apply { gravity = Gravity.CENTER }
		labelRow.addView(buttonLabel, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		infoView = Theme.text(this, "", 13f, Theme.TEXT3)
		labelRow.addView(infoView)
		bottom.addView(labelRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(10) })
		overlay.addView(bottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
		overlay.clipChildren = false
		root.addView(overlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

		relatedPanel = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xF5000000.toInt(), 0xCC000000.toInt(), 0x00000000))
			setPadding(Theme.dp(44), Theme.dp(60), 0, Theme.dp(20))
			visibility = View.GONE
			clipChildren = false
			clipToPadding = false
		}
		relatedPanel.addView(Theme.text(this, "Up next", 20f, Theme.TEXT, Theme.bold))
		val relScroll = HorizontalScrollView(this).apply {
			isHorizontalScrollBarEnabled = false
			clipChildren = false
			clipToPadding = false
		}
		relatedStrip = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			clipChildren = false
			clipToPadding = false
			setPadding(Theme.dp(4), Theme.dp(16), Theme.dp(60), Theme.dp(16))
		}
		relScroll.addView(relatedStrip)
		relatedPanel.addView(relScroll)
		root.addView(relatedPanel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))

		notice = Theme.text(this, "", 16f, Theme.TEXT, Theme.medium, lines = 2).apply {
			background = Theme.rect(0xE62A251F.toInt(), 16, Theme.SURFACE3, 1)
			setPadding(Theme.dp(20), Theme.dp(12), Theme.dp(20), Theme.dp(12))
			visibility = View.GONE
		}
		root.addView(notice, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
			setMargins(0, Theme.dp(30), Theme.dp(40), 0)
		})
		setContentView(root)
		hideControls()
	}

	private fun group(gravity: Int): LinearLayout = LinearLayout(this).apply {
		orientation = LinearLayout.HORIZONTAL
		this.gravity = gravity or Gravity.CENTER_VERTICAL
		clipChildren = false
		clipToPadding = false
	}

	/**
	 * The player's round buttons, as in Loltube's player before: soft glass circles, amber with a white ring when
	 * selected; the play button big and white.
	 */
	private fun addButton(group: LinearLayout, label: String, icon: Int, primary: Boolean = false, onClick: () -> Unit): ImageView {
		val size = Theme.dp(if (primary) 56 else 40)
		val idle = if (primary) Theme.oval(0xF2FFFFFF.toInt()) else Theme.oval(0x24FFFFFF)
		val focused = Theme.oval(Theme.ACCENT).apply { setStroke(Theme.dp(2), Color.WHITE) }
		val b = ImageView(this).apply {
			setImageResource(icon)
			isFocusable = true
			isClickable = true
			scaleType = ImageView.ScaleType.CENTER_INSIDE
			val pad = Theme.dp(if (primary) 15 else 9)
			setPadding(pad, pad, pad, pad)
			background = Theme.states(idle, focused)
			contentDescription = label
			setOnClickListener { onClick() }
		}
		if (primary) primaryButtons.add(b)
		Theme.zoomOnFocus(b, 1.08f) { has ->
			tintButton(b)
			if (has) {
				// Moving onto Like / Dislike never counts as a first press (see rate()).
				if (rateArmed === b) rateArmed = null
				buttonLabel.text = labelFor(b)
			}
		}
		// (tintButton() needs every button made; until a button is selected it is simply white, black on Play.)
		b.imageTintList = android.content.res.ColorStateList.valueOf(if (primary) Color.BLACK else Color.WHITE)
		group.addView(b, LinearLayout.LayoutParams(size, size).apply {
			leftMargin = Theme.dp(if (primary) 8 else 3)
			rightMargin = Theme.dp(if (primary) 8 else 3)
		})
		return b
	}

	/** White normally, amber when on (liked, subscribed), dark on the amber circle when selected. */
	private fun tintButton(b: ImageView) {
		val on = when (b) {
			likeButton -> details?.like == "LIKE"
			dislikeButton -> details?.like == "DISLIKE"
			subscribeButton -> details?.subscribed == true
			else -> false
		}
		val color = when {
			b.isFocused -> Theme.ACCENT_DARK
			b in primaryButtons -> Color.BLACK
			on -> Theme.ACCENT
			else -> Color.WHITE
		}
		b.imageTintList = android.content.res.ColorStateList.valueOf(color)
	}

	private fun labelFor(b: View): String {
		val d = details
		return when (b) {
			likeButton -> (if (d?.like == "LIKE") "Liked" else "Like") + (d?.likeCount?.takeIf { it.isNotEmpty() }?.let { "  ·  $it" } ?: "")
			dislikeButton -> if (d?.like == "DISLIKE") "Disliked" else "Dislike"
			subscribeButton -> {
				val name = d?.channel?.ifEmpty { null } ?: info?.author.orEmpty()
				if (d?.subscribed == true) "Subscribed  ·  $name" else "Subscribe to $name"
			}
			playButton -> if (player?.isPlaying == true) "Pause" else "Play"
			else -> if (::chaptersButton.isInitialized && b === chaptersButton) {
				val now = chapters.getOrNull(chapterAt(player?.currentPosition ?: 0L))?.title?.takeIf { it.isNotBlank() }
				if (now != null) "Chapters  ·  $now" else "Chapters"
			} else b.contentDescription?.toString().orEmpty()
		}
	}

	private fun setPlayLabel(playing: Boolean) {
		(playButton as? ImageView)?.setImageResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
		if (playButton.isFocused) buttonLabel.text = labelFor(playButton)
	}

	/** Title, channel and the facts line at the top. */
	private fun updateInfo() {
		val si = info
		val d = details
		val channel = d?.channel?.ifEmpty { null } ?: si?.author.orEmpty()
		// (The TV app's answer has no title, channel, views or description: what the card said stays until [details] come.)
		if (channel.isNotBlank()) channelView.text = listOf(channel.uppercase(), d?.subscribers.orEmpty()).filter { it.isNotBlank() }.joinToString("  ·  ")
		if (titleView.text.isBlank()) titleView.text = d?.title.orEmpty()
		val views = viewsText()
		val likes = d?.likeCount?.takeIf { it.isNotEmpty() }?.let { "$it likes" }.orEmpty()
		metaView.text = listOf(views, d?.date.orEmpty(), likes).filter { it.isNotBlank() }.joinToString("  •  ")
		infoView.text = qualityNote
		for (b in listOf(likeButton, dislikeButton, subscribeButton)) tintButton(b)
		val focused = currentFocus
		if (focused != null && focused.parent === buttons) buttonLabel.text = labelFor(focused)
	}

	private fun viewsText(): String {
		val n = info?.viewCount ?: 0L
		return if (n > 0) String.format(Locale.getDefault(), "%,d views", n) else details?.views.orEmpty()
	}

	// ── Loading a video ──────────────────────────────────────────────────────────
	private fun load(id: String, startMs: Long) {
		loadJob?.cancel()
		switchJob?.cancel() // a new try for the video before must not come back over this one
		keepPlace(last = true) // (of the video before)
		videoId = id
		loadFrom = startMs
		info = null
		relay = null
		opening = Opening(id, pressedAt.takeIf { it > 0 } ?: android.os.SystemClock.elapsedRealtime())
		pressedAt = 0L
		segments = emptyList()
		skipped.clear()
		timeBar.marks = emptyList()
		setChapters(emptyList())
		watching = null
		details = null
		retries = 0
		startedLogged = false
		storyboard = null
		pausedForScrub = false
		failedClients.clear()
		hideError()
		hideCountdown()
		spinner.visibility = View.VISIBLE
		Casting.changed()
		loadJob = scope.launch {
			val loaded = try {
				withContext(Dispatchers.IO) { Ahead.take(id) ?: Streams.load(id, quick = true) }
			} catch (e: CancellationException) {
				throw e
			} catch (e: Exception) {
				ensureActive() // it can still fail after you moved on: no error over the video you chose since
				spinner.visibility = View.GONE
				Diag.problem(this@PlayerActivity, "playback load", "$id: ${e.message} | ${Streams.lastProblems}")
				showError("This video can't be played", e.message ?: "YouTube gave no streams")
				return@launch
			}
			opening?.streams = android.os.SystemClock.elapsedRealtime()
			info = withTranslation(loaded)
			relay = Streams.relay(loaded)
			storyboard = Storyboard.parse(loaded.storyboard, loaded.durationMs)
			if (loaded.title.isNotBlank()) titleView.text = loaded.title
			updateInfo()
			chosenAudio = Playback.pickAudio(loaded, null)
			captionIndex = defaultCaption(info ?: loaded)
			maxHeightNow = prefs.maxHeight
			val start = if (startMs > 0) startMs else if (loaded.isLive) 0L else Places.start(id, startPercent, loaded.durationMs)
			startPercent = 0
			if (startMs <= 0 && start > 0) toast("Continues from ${time(start)}")
			prepare(start)
			launch {
				if (prefs.sponsorBlock && !loaded.isLive) {
					val cats = SponsorBlock.CATEGORIES.keys.filter { prefs.sbMode(it) != "off" }
					segments = withContext(Dispatchers.IO) { SponsorBlock.segments(id, cats) }
					timeBar.marks = segments.map { Triple(it.startMs, it.endMs, if (prefs.sbMode(it.category) == "skip") 0xFF46A758.toInt() else 0xFFE5C33A.toInt()) }
				}
			}
			launch {
				val w = withContext(Dispatchers.IO) { Watching.start(id) }
				watching = w
				// The picture is often there first: then YouTube hears now that it plays, or it wouldn't be in History.
				val p = player
				if (w != null && startedLogged && p != null) {
					val pos = p.currentPosition / 1000.0
					withContext(Dispatchers.IO) { w.started(pos) }
				}
			}
			launch {
				// (A big answer to read: after the picture has come, or after a moment.)
				var waited = 0
				while (!startedLogged && waited < 3000) {
					delay(100)
					waited += 100
				}
				loadUpNext(id)
			}
		}
	}

	/**
	 * The subtitles to start with: your language (Settings › Subtitles; English unless you chose another), made by
	 * people first, then YouTube's automatic ones, then YouTube's translation into it ([withTranslation]).
	 */
	private fun defaultCaption(si: StreamInfo): Int {
		if (!prefs.captions || si.captions.isEmpty()) return -1
		val lang = prefs.captionLang
		val manual = si.captions.withIndex().filter { !it.value.auto }
		if (lang.isNotEmpty()) {
			manual.firstOrNull { langOf(it.value) == lang }?.let { return it.index }
			si.captions.withIndex().firstOrNull { langOf(it.value) == lang }?.let { return it.index }
		}
		return manual.firstOrNull()?.index ?: 0
	}

	/** "en-GB" → "en". */
	private fun langOf(c: Caption): String = c.lang.substringBefore('-').substringBefore('_').lowercase(Locale.ROOT)

	/** No subtitles in your language: adds YouTube's translation of the video's own subtitles into it. */
	private fun withTranslation(si: StreamInfo): StreamInfo {
		val lang = prefs.captionLang
		if (!prefs.captions || lang.isEmpty() || si.captions.isEmpty() || si.isLive) return si
		if (si.captions.any { langOf(it) == lang }) return si
		val from = si.captions.firstOrNull { !it.auto && it.translatable } ?: si.captions.firstOrNull { it.translatable } ?: return si
		val url = Uri.parse(from.url).buildUpon().appendQueryParameter("tlang", lang).build().toString()
		val name = Locale(lang).let { it.getDisplayLanguage(it) }.replaceFirstChar { it.titlecase(Locale(lang)) }
		val source = from.name.ifEmpty { from.lang }
		return si.withCaptions(si.captions + Caption(url, lang, "$name (translated from $source)", auto = false, translatable = false))
	}

	private fun prepare(startMs: Long) {
		val si = info ?: return
		chosenVideos = if (si.isLive) emptyList() else Playback.pickVideos(this, prefs, si, maxHeightNow)
		val source = try {
			Playback.source(si, chosenVideos, chosenAudio, captionSets(si), relay)
		} catch (e: Exception) {
			showError("This video can't be played", e.message ?: "")
			return
		}
		// Not from the start: the fast streams don't reach that far, so the others are asked for right away.
		if (startMs > FAST_MS) relay?.begin()
		val p = player ?: createPlayer()
		bufferingSince = 0L
		applyTrackParameters()
		p.setMediaSource(source, startMs)
		Playback.timePieces()
		p.prepare()
		// A stream that arrived after you left (a slow answer, a switch to another client) never starts playing.
		p.playWhenReady = !away && !isFinishing
		p.setPlaybackSpeed(prefs.speed / 100f)
		val top = chosenVideos.maxOfOrNull { it.height } ?: 0
		qualityNote = if (si.isLive) "LIVE" else "${chosenVideos.firstOrNull()?.family?.uppercase().orEmpty()} up to ${top}p"
		updateInfo()
	}

	/** Every subtitle track as its own text set of the DASH manifest (switching needs no reload). */
	private fun captionSets(si: StreamInfo): String {
		if (si.captions.isEmpty() || si.isLive) return ""
		val sb = StringBuilder()
		for ((i, c) in si.captions.withIndex()) {
			val label = c.name.ifEmpty { c.lang } + if (c.auto) " (auto)" else ""
			sb.append("<AdaptationSet contentType=\"text\" mimeType=\"text/vtt\" lang=\"").append(esc(c.lang)).append("\">")
			sb.append("<Label>").append(esc(label)).append("</Label>")
			sb.append("<Representation id=\"cap").append(i).append("\" bandwidth=\"256\"><BaseURL>").append(esc(c.url)).append("</BaseURL></Representation>")
			sb.append("</AdaptationSet>\n")
		}
		return sb.toString()
	}

	private fun esc(s: String): String = s.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;")

	private fun createPlayer(): ExoPlayer {
		val selector = DefaultTrackSelector(this)
		trackSelector = selector
		val renderers = DefaultRenderersFactory(this).setEnableDecoderFallback(true)
		val load = Playback.loadControl(20_000, 60_000, 1_000, 3_000, 100)
		val p = ExoPlayer.Builder(this, renderers).setTrackSelector(selector).setLoadControl(load).build()
		p.addListener(object : Player.Listener {
			override fun onPlaybackStateChanged(state: Int) {
				// (New streams on their way, or the next video, whatever the one before does meanwhile: loading too.)
				val waiting = switching || info == null && errorBox == null
				spinner.visibility = if (state == Player.STATE_BUFFERING || waiting) View.VISIBLE else View.GONE
				if (state == Player.STATE_READY) {
					bufferingSince = 0L
					if (!startedLogged) {
						startedLogged = true
						Diag.log("playing $videoId with ${info?.client?.let { Streams.key(it) }} | ${Streams.lastProblems}")
						// The other streams are got ready once the picture runs, before the fast ones end.
						val r = relay
						val long = (info?.durationMs ?: 0L) > FAST_MS
						if (r != null && long && Streams.fastIsCutShort()) main.postDelayed({ if (r === relay && !away && !isFinishing) r.begin() }, 4_000)
					}
					applyCaptionSelection()
					watching?.let { w ->
						val pos = p.currentPosition / 1000.0
						scope.launch(Dispatchers.IO) { w.started(pos) }
					}
				}
				if (state == Player.STATE_ENDED) ended()
				Casting.changed()
			}

			override fun onPositionDiscontinuity(from: Player.PositionInfo, to: Player.PositionInfo, reason: Int) {
				if (reason == Player.DISCONTINUITY_REASON_SEEK) Casting.changed()
			}

			override fun onRenderedFirstFrame() {
				opened()
			}

			override fun onIsPlayingChanged(isPlaying: Boolean) {
				setPlayLabel(isPlaying)
				Casting.changed()
			}

			override fun onCues(cueGroup: androidx.media3.common.text.CueGroup) {
				subtitles.setCues(cueGroup.cues.map { cue ->
					cue.buildUpon()
						.setTextAlignment(android.text.Layout.Alignment.ALIGN_CENTER)
						.setPosition(androidx.media3.common.text.Cue.DIMEN_UNSET)
						.setPositionAnchor(androidx.media3.common.text.Cue.TYPE_UNSET)
						.setLine(androidx.media3.common.text.Cue.DIMEN_UNSET, androidx.media3.common.text.Cue.TYPE_UNSET)
						.setLineAnchor(androidx.media3.common.text.Cue.TYPE_UNSET)
						.setSize(androidx.media3.common.text.Cue.DIMEN_UNSET)
						.build()
				})
			}

			override fun onPlayerError(error: PlaybackException) {
				val http = findHttpCode(error)
				val si = info
				Diag.problem(this@PlayerActivity, "playback error ${si?.client?.let { Streams.key(it) }}", "$videoId: ${error.errorCodeName} http=$http client=${si?.client?.let { Streams.key(it) }} pos=${p.currentPosition / 1000}s ${error.message} | ${Streams.lastProblems}")
				if (away || isFinishing) return
				if (si == null) return // the next video is on its way already; this was the one before
				// The TV's decoder gave up on this codec: same streams, another codec, from the same place.
				val family = chosenVideos.firstOrNull()?.family
				val decoder = error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED ||
					error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED
				if (decoder && family != null && family !in Playback.failedFamilies && retries < 5 &&
					si.videos.any { it.family != family }) {
					retries++
					Playback.failedFamilies.add(family)
					Diag.log("decoder failed on $family: trying another codec")
					val pos = p.currentPosition
					p.stop()
					prepare(pos)
					return
				}
				// Refused while playing: this client wants a PO token now; the next videos ask another one first.
				// (Not when the address had simply run out, after a long pause: the same client gives a new one.)
				val refused = http == 403 && !Playback.expired(chosenVideos.firstOrNull())
				if (refused) Streams.cutOff(Streams.key(si.client))
				switchClient("${error.errorCodeName}${if (http != null) " (HTTP $http)" else ""}", refused)
			}
		})
		playerView.player = p
		player = p
		return p
	}

	/**
	 * The streams failed (a server said no, or they never came): ask YouTube again, as the next app when
	 * [dropCurrent], and go on from the same place. After 5 tries: the error.
	 */
	private fun switchClient(why: String, dropCurrent: Boolean) {
		val si = info
		val p = player
		if (away || isFinishing) return
		// Five tries in a row, not five in a whole long film.
		val now = android.os.SystemClock.elapsedRealtime()
		if (now - lastSwitchAt > 5 * 60_000L) {
			retries = 0
			failedClients.clear()
		}
		lastSwitchAt = now
		if (si == null || p == null || retries >= 5) {
			showError("Playback stopped", why)
			return
		}
		retries++
		if (dropCurrent) failedClients.add(Streams.key(si.client))
		val pos = p.currentPosition
		spinner.visibility = View.VISIBLE
		val without = failedClients.toSet()
		switchJob?.cancel()
		switchJob = scope.launch {
			try {
				val fresh = withContext(Dispatchers.IO) { Streams.load(si.videoId, without) }
				info = withTranslation(fresh)
				relay = Streams.relay(fresh, without)
				if (storyboard == null) storyboard = Storyboard.parse(fresh.storyboard, fresh.durationMs)
				chosenAudio = Playback.pickAudio(fresh, chosenAudio?.audioTrackId)
				prepare(pos)
			} catch (e: CancellationException) {
				throw e
			} catch (e: Exception) {
				ensureActive() // (as in load())
				showError("Playback stopped", e.message ?: why)
			}
		}
	}

	/** Loading for this long without playing means the streams aren't coming: the next app is tried. */
	private var bufferingSince = 0L
	/** (Not a flag: a cancelled try would leave it on until its request ended, and the next video had no stall check.) */
	private val switching: Boolean get() = switchJob?.isActive == true
	private val stallCheck = object : Runnable {
		override fun run() {
			val p = player
			val now = android.os.SystemClock.elapsedRealtime()
			// (No [info]: the next video is still being asked for, and what waits is the one before.)
			val waiting = p != null && info != null && p.playWhenReady && errorBox == null && !switching &&
				(p.playbackState == Player.STATE_BUFFERING || p.playbackState == Player.STATE_IDLE)
			if (!waiting) {
				bufferingSince = 0L
			} else if (bufferingSince == 0L) {
				bufferingSince = now
			} else if (now - bufferingSince > STALL_MS) {
				bufferingSince = 0L
				val si = info
				Diag.problem(this@PlayerActivity, "playback stuck ${si?.client?.let { Streams.key(it) }}",
					"$videoId: client=${si?.client?.let { Streams.key(it) }} pos=${(p?.currentPosition ?: 0) / 1000}s buffered=${(p?.bufferedPosition ?: 0) / 1000}s state=${p?.playbackState} | ${Streams.lastProblems}")
				switchClient("The video kept loading", true)
			}
			main.postDelayed(this, 3_000)
		}
	}

	private fun findHttpCode(error: Throwable): Int? {
		var e: Throwable? = error
		while (e != null) {
			if (e is HttpDataSource.InvalidResponseCodeException) return e.responseCode
			e = e.cause
		}
		return null
	}

	private fun applyTrackParameters() {
		val sel = trackSelector ?: return
		sel.parameters = sel.buildUponParameters()
			.clearViewportSizeConstraints()
			.setForceHighestSupportedBitrate(prefs.keepQuality)
			.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, captionIndex < 0)
			.setPreferredTextLanguage(info?.captions?.getOrNull(captionIndex)?.lang ?: prefs.captionLang.ifEmpty { null })
			.build()
	}

	private fun applyCaptionSelection() {
		val sel = trackSelector ?: return
		val p = player ?: return
		val builder = sel.buildUponParameters().clearOverridesOfType(C.TRACK_TYPE_TEXT).setTrackTypeDisabled(C.TRACK_TYPE_TEXT, captionIndex < 0)
		if (captionIndex >= 0) {
			for (group in p.currentTracks.groups) {
				if (group.type != C.TRACK_TYPE_TEXT) continue
				val id = group.getTrackFormat(0).id.orEmpty()
				if (id == "cap$captionIndex" || id.endsWith(":cap$captionIndex") || id.endsWith("cap$captionIndex")) {
					builder.addOverride(TrackSelectionOverride(group.mediaTrackGroup, 0))
					break
				}
			}
		}
		sel.parameters = builder.build()
	}

	// ── How long opening a video took ────────────────────────────────────────────
	/** The moments between OK and the picture, for the report. */
	private class Opening(val id: String, val pressed: Long) {
		var streams = 0L
	}

	private var pressedAt = 0L
	private var opening: Opening? = null

	/** The picture is on screen: logs how long it took, and tells Li'Server about it once while the app runs. */
	private fun opened() {
		val o = opening ?: return
		opening = null
		if (o.id != videoId || o.streams == 0L) return
		val now = android.os.SystemClock.elapsedRealtime()
		fun s(ms: Long): String = String.format(Locale.US, "%.1f", ms / 1000.0)
		val total = now - o.pressed
		Diag.log("opened ${o.id} in ${s(total)} s: streams ${s(o.streams - o.pressed)}, picture ${s(now - o.streams)} | ${chosenVideos.maxOfOrNull { it.height } ?: 0}p | ${Playback.firstPieces()}")
		val all = synchronized(openings) {
			openings.add(total)
			openings.toList()
		}
		if (all.size == 5) Diag.problem(this, "opening times", all.joinToString(" ") { s(it) } + " s")
	}

	// ── Up next, the end of a video ──────────────────────────────────────────────
	private suspend fun loadUpNext(id: String) {
		val list = try {
			withContext(Dispatchers.IO) {
				val json = InnerTube.next(id, playlistId)
				val parsedDetails = try {
					app.loltube.tv.yt.Details.parse(json)
				} catch (e: Exception) {
					null
				}
				// Chapters: from YouTube's answer, else from the time stamps in the description.
				val si = info
				val dur = si?.durationMs ?: 0L
				val found = try {
					app.loltube.tv.yt.Chapters.fromNext(json, dur).ifEmpty { app.loltube.tv.yt.Chapters.fromDescription(si?.description?.ifEmpty { null } ?: parsedDetails?.description, dur) }
				} catch (e: Exception) {
					emptyList()
				}
				runOnUiThread {
					if (id == videoId) {
						details = parsedDetails
						updateInfo()
						if (found.isNotEmpty()) {
							setChapters(found)
							Diag.log("chapters $id: ${found.size}")
						}
					}
				}
				val feed = Parse.feed(json)
				val out = ArrayList<Item>()
				val pid = playlistId
				if (pid != null) {
					val shelf = feed.shelves.firstOrNull { s -> s.items.any { it.id == id } && s.items.size > 1 }
					if (shelf != null) {
						val i = shelf.items.indexOfFirst { it.id == id }
						out.addAll(shelf.items.drop(i + 1).filter { it.isVideo })
					}
				}
				val seen = HashSet(out.map { it.id })
				seen.add(id)
				for (x in feed.items()) if (x.isVideo && seen.add(x.id)) out.add(x)
				out
			}
		} catch (e: CancellationException) {
			throw e
		} catch (e: Exception) {
			Diag.log("up next: ${e.message}")
			emptyList<Item>()
		}
		if (id != videoId) return
		// (A playlist plays as it is, also with a channel you hid.)
		val hidden = app.loltube.tv.yt.Hidden(if (playlistId == null) prefs.hiddenChannels else emptyList())
		upNext = list.filter { !(prefs.hideShorts && it.kind == app.loltube.tv.yt.Kind.SHORT) && !hidden.has(it) }
		relatedStrip.removeAllViews()
		for (item in upNext.take(30)) {
			cards.addTo(relatedStrip, item, { playItem(it) }, { playItem(it) })
		}
		Casting.changed(all = true)
	}

	private fun playItem(item: Item) {
		hideRelated()
		hideControls()
		titleView.text = item.title
		channelView.text = item.channel
		// Until this video's own list comes, "Next" means the one after it (not this one again).
		upNext = upNext.dropWhile { it.id != item.id }.drop(1).ifEmpty { upNext.filter { it.id != item.id } }
		startPercent = item.progress
		load(item.id, 0L)
	}

	/** What the phone has lined up after this video goes first. */
	private fun playQueued(): Boolean {
		val id = Casting.queue.after(videoId) ?: return false
		Casting.queue.step(1)
		castPlay(id, 1L)
		return true
	}

	private fun playNext() {
		if (playQueued()) return
		val next = upNext.firstOrNull()
		if (next == null) {
			toast("Nothing up next yet")
			return
		}
		playItem(next)
	}

	private fun ended() {
		if (info == null) return // you pressed Next in the last seconds: that one is loading
		reportWatching(force = true)
		if (relay?.handedOver != true) info?.client?.let { Streams.playedThrough(Streams.key(it)) }
		if (playQueued()) return
		val next = upNext.firstOrNull()
		if (!(Casting.autoplay ?: prefs.autoplay) || next == null) {
			showControls(playButton)
			return
		}
		val seconds = prefs.autoplaySeconds
		if (seconds in 1..60) Ahead.start(next.id) { Streams.load(next.id, quick = true) }
		if (seconds <= 0) {
			playItem(next)
			return
		}
		showCountdown(next, seconds)
	}

	private fun showCountdown(next: Item, seconds: Int) {
		hideCountdown()
		val box = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			background = Theme.rect(0xF01D1A16.toInt(), 20, Theme.SURFACE3, 1)
			setPadding(Theme.dp(22), Theme.dp(18), Theme.dp(22), Theme.dp(18))
		}
		val label = Theme.text(this, "", 14f, Theme.TEXT2, Theme.medium)
		box.addView(label)
		box.addView(Theme.text(this, next.title, 18f, Theme.TEXT, Theme.bold, lines = 2), LinearLayout.LayoutParams(Theme.dp(420), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(6) })
		val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
		val now = pill(this, "Play now", R.drawable.ic_play) { playItem(next) }
		row.addView(now, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		row.addView(pill(this, "Cancel", 0) {
			hideCountdown()
			showControls(playButton)
		})
		box.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(14) })
		root.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
			setMargins(0, 0, Theme.dp(44), Theme.dp(44))
		})
		countdownBox = box
		now.requestFocus()
		var left = seconds
		val tick = object : Runnable {
			override fun run() {
				if (countdownBox !== box) return
				if (left <= 0) {
					playItem(next)
					return
				}
				label.text = "Up next in $left"
				left--
				main.postDelayed(this, 1000)
			}
		}
		tick.run()
	}

	private fun hideCountdown() {
		countdownBox?.let { root.removeView(it) }
		countdownBox = null
	}

	// ── Controls ─────────────────────────────────────────────────────────────────
	private val hideRunnable = Runnable { if (player?.isPlaying == true) hideControls() }

	private fun showControls(focus: View?) {
		overlay.visibility = View.VISIBLE
		(focus ?: playButton).requestFocus()
		main.removeCallbacks(hideRunnable)
		main.postDelayed(hideRunnable, CONTROLS_MS)
	}

	private fun hideControls() {
		overlay.visibility = View.GONE
		main.removeCallbacks(hideRunnable)
		root.requestFocus()
	}

	private fun showRelated() {
		if (relatedStrip.childCount == 0) {
			toast("Loading up next…")
			return
		}
		overlay.visibility = View.GONE
		relatedPanel.visibility = View.VISIBLE
		relatedStrip.getChildAt(0)?.requestFocus()
	}

	private fun hideRelated() {
		relatedPanel.visibility = View.GONE
	}

	private fun togglePlay() {
		val p = player ?: return
		if (pausedForScrub) {
			pausedForScrub = false
			main.postDelayed(hideScrub, 600)
		}
		if (p.playbackState == Player.STATE_ENDED) {
			p.seekTo(0)
			p.play()
		} else if (p.isPlaying) p.pause() else p.play()
	}

	/**
	 * Moves through the video. Scrubbing with ◀ ▶ (or ⏩ ⏪) pauses it, like YouTube's TV app: the time and a
	 * preview show where you are, and OK plays from there.
	 */
	private fun seekBy(deltaMs: Long, pause: Boolean = true) {
		val p = player ?: return
		val dur = p.duration.takeIf { it > 0 } ?: return
		if (pause && p.playWhenReady) {
			p.pause()
			pausedForScrub = true
		}
		val from = if (pendingSeek >= 0) pendingSeek else p.currentPosition
		pendingSeek = (from + deltaMs).coerceIn(0, maxOf(0L, dur - 1000))
		timeBar.update(pendingSeek, p.bufferedPosition, dur)
		posView.text = time(pendingSeek)
		showScrub(pendingSeek, dur)
		if (pausedForScrub) buttonLabel.text = "Paused  ·  OK plays from here"
		main.removeCallbacks(seekRunnable)
		main.postDelayed(seekRunnable, 450)
	}

	private var pausedForScrub = false

	private val seekRunnable = Runnable {
		val p = player
		if (p != null && pendingSeek >= 0) p.seekTo(pendingSeek)
		pendingSeek = -1
		if (!pausedForScrub) main.postDelayed(hideScrub, 1_200)
	}

	private val hideScrub = Runnable {
		scrubBubble.visibility = View.INVISIBLE
		scrubThumb.visibility = View.INVISIBLE
	}

	// ── Chapters ─────────────────────────────────────────────────────────────────
	private fun setChapters(list: List<app.loltube.tv.yt.Chapter>) {
		chapters = list
		timeBar.chapters = list.map { it.startMs }
		chaptersButton.visibility = if (list.isEmpty()) View.GONE else View.VISIBLE
	}

	/** The chapter playing at [pos] (its index), or -1. */
	private fun chapterAt(pos: Long): Int {
		var found = -1
		for ((i, c) in chapters.withIndex()) if (c.startMs <= pos) found = i else break
		return found
	}

	/** Next / previous chapter at the top, then every chapter: OK goes there. */
	private fun chaptersMenu() {
		if (chapters.isEmpty()) return
		val p = player ?: return
		val pos = if (pendingSeek >= 0) pendingSeek else p.currentPosition
		val now = chapterAt(pos)
		val items = ArrayList<MenuItem>()
		chapters.getOrNull(now + 1)?.let { next ->
			items.add(MenuItem("Next chapter", next.title.ifBlank { time(next.startMs) }, icon = R.drawable.ic_next) { goToChapter(next) })
		}
		if (now >= 0) {
			// Within the first seconds of a chapter: the one before it; otherwise the start of this one.
			val target = if (pos - chapters[now].startMs < 3_000 && now > 0) chapters[now - 1] else chapters[now]
			items.add(MenuItem(if (target === chapters[now]) "Start of this chapter" else "Previous chapter",
				target.title.ifBlank { time(target.startMs) }, icon = R.drawable.ic_replay) { goToChapter(target) })
		}
		for ((i, c) in chapters.withIndex()) {
			items.add(MenuItem("${time(c.startMs)}   ${c.title.ifBlank { "Chapter ${i + 1}" }}", checked = i == now) { goToChapter(c) })
		}
		Menus.show(this, "Chapters", items, subtitle = "${chapters.size} chapters")
	}

	private fun goToChapter(c: app.loltube.tv.yt.Chapter) {
		val p = player ?: return
		main.removeCallbacks(seekRunnable)
		pendingSeek = -1
		p.seekTo(c.startMs)
		if (pausedForScrub) {
			pausedForScrub = false
			p.play()
		}
		val dur = p.duration.takeIf { it > 0 } ?: return
		timeBar.update(c.startMs, p.bufferedPosition, dur)
		posView.text = time(c.startMs)
		showScrub(c.startMs, dur)
		main.postDelayed(hideScrub, 1_500)
	}

	/** The time bubble (and YouTube's preview picture) over the timeline at [pos]. */
	private fun showScrub(pos: Long, dur: Long) {
		main.removeCallbacks(hideScrub)
		val chapter = chapters.getOrNull(chapterAt(pos))?.title?.takeIf { it.isNotBlank() }
		scrubBubble.text = if (chapter != null) "${time(pos)}  ·  ${if (chapter.length > 42) chapter.take(40) + "…" else chapter}" else time(pos)
		scrubBubble.visibility = View.VISIBLE
		scrubBubble.post {
			val left = timeBar.left + Theme.dpf(10f)
			val w = timeBar.width - Theme.dpf(20f)
			val x = left + w * (pos.toFloat() / dur.coerceAtLeast(1))
			val maxX = (timeBar.right - scrubBubble.width).toFloat().coerceAtLeast(0f)
			scrubBubble.translationX = (x - scrubBubble.width / 2f).coerceIn(0f, maxX)
			val tw = Theme.dpf(THUMB_W)
			scrubThumb.translationX = (x - tw / 2f).coerceIn(0f, (timeBar.right - tw).coerceAtLeast(0f))
		}
		val sb = storyboard ?: return
		val frame = sb.frame(pos) ?: return
		Images.fetch(frame.url) { bmp ->
			if (bmp == null || scrubBubble.visibility != View.VISIBLE) return@fetch
			val fw = bmp.width / frame.cols
			val fh = bmp.height / frame.rows
			if (fw <= 0 || fh <= 0) return@fetch
			try {
				scrubThumb.setImageBitmap(Bitmap.createBitmap(bmp, (frame.col * fw).coerceAtMost(bmp.width - fw), (frame.row * fh).coerceAtMost(bmp.height - fh), fw, fh))
				scrubThumb.visibility = View.VISIBLE
			} catch (e: Exception) {
				// a sheet smaller than it said
			}
		}
	}

	private fun onBack() {
		when {
			liveBanner != null -> liveBanner?.hide()
			errorBox != null -> finish()
			countdownBox != null -> {
				hideCountdown()
				showControls(playButton)
			}
			relatedPanel.visibility == View.VISIBLE -> hideRelated()
			overlay.visibility == View.VISIBLE -> hideControls()
			else -> finish()
		}
	}

	override fun dispatchKeyEvent(event: KeyEvent): Boolean {
		val code = event.keyCode
		val ok = code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER
		// The OK that opened the player (pressed in the preview box) ends here: neither its release nor its repeats
		// press anything in the player.
		if (ok && event.downTime < openedAt) return true
		if (liveBanner?.onKey(event) == true) return true
		if (event.action != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(event)
		lastKey = code
		if (ok && (event.repeatCount > 0 || android.os.SystemClock.uptimeMillis() - openedAt < 800)) {
			// The OK that opened the player (held, or still repeating) is not a press in the player.
			return true
		}
		when (code) {
			KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
				togglePlay()
				return true
			}
			KeyEvent.KEYCODE_MEDIA_PLAY -> {
				if (player?.isPlaying != true) togglePlay()
				return true
			}
			KeyEvent.KEYCODE_MEDIA_PAUSE -> {
				player?.pause()
				return true
			}
			KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
				seekBy(prefs.seekSeconds * 1000L)
				return true
			}
			KeyEvent.KEYCODE_MEDIA_REWIND -> {
				seekBy(-prefs.seekSeconds * 1000L)
				return true
			}
			KeyEvent.KEYCODE_MEDIA_NEXT -> {
				playNext()
				return true
			}
		}
		if (errorBox != null || countdownBox != null) return super.dispatchKeyEvent(event)
		if (relatedPanel.visibility == View.VISIBLE) {
			if (code == KeyEvent.KEYCODE_DPAD_UP) {
				hideRelated()
				showControls(playButton)
				return true
			}
			return super.dispatchKeyEvent(event)
		}
		val step = prefs.seekSeconds * 1000L * (1 + event.repeatCount / 6)
		if (overlay.visibility != View.VISIBLE) {
			when (code) {
				KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
					togglePlay()
					showControls(playButton)
					return true
				}
				KeyEvent.KEYCODE_DPAD_LEFT -> {
					showControls(timeBar)
					seekBy(-step)
					return true
				}
				KeyEvent.KEYCODE_DPAD_RIGHT -> {
					showControls(timeBar)
					seekBy(step)
					return true
				}
				KeyEvent.KEYCODE_DPAD_UP -> {
					showControls(playButton)
					return true
				}
				KeyEvent.KEYCODE_DPAD_DOWN -> {
					showRelated()
					return true
				}
			}
			return super.dispatchKeyEvent(event)
		}
		main.removeCallbacks(hideRunnable)
		main.postDelayed(hideRunnable, CONTROLS_MS)
		if (currentFocus === timeBar) {
			when (code) {
				KeyEvent.KEYCODE_DPAD_LEFT -> {
					seekBy(-step)
					return true
				}
				KeyEvent.KEYCODE_DPAD_RIGHT -> {
					seekBy(step)
					return true
				}
				KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
					togglePlay()
					return true
				}
				KeyEvent.KEYCODE_DPAD_UP -> return true
				KeyEvent.KEYCODE_DPAD_DOWN -> {
					playButton.requestFocus()
					return true
				}
			}
		} else if (code == KeyEvent.KEYCODE_DPAD_DOWN) {
			showRelated()
			return true
		}
		return super.dispatchKeyEvent(event)
	}

	// ── Menus ────────────────────────────────────────────────────────────────────
	private fun qualityMenu() {
		val si = info ?: return
		val all = Playback.pickVideos(this, prefs, si, 0)
		val heights = all.map { it.height }.distinct().sortedDescending()
		val items = ArrayList<MenuItem>()
		items.add(MenuItem("Best this TV plays", "Up to ${heights.firstOrNull() ?: 0}p", checked = maxHeightNow == 0) { changeQuality(0) })
		for (h in heights) items.add(MenuItem(label(h), checked = maxHeightNow == h) { changeQuality(h) })
		items.add(MenuItem(if (prefs.keepQuality) "Keep this quality: on" else "Keep this quality: off", "Off lets the player go lower on a slow network") {
			prefs.keepQuality = !prefs.keepQuality
			applyTrackParameters()
		})
		val now = player?.videoFormat
		Menus.show(this, "Picture quality", items, subtitle = if (now != null) "Playing ${now.height}p · ${now.sampleMimeType?.substringAfter('/') ?: ""}" else "")
	}

	private fun label(h: Int): String = when {
		h >= 4320 -> "8K (${h}p)"
		h >= 2160 -> "4K (${h}p)"
		h >= 1440 -> "${h}p (2K)"
		else -> "${h}p"
	}

	private fun changeQuality(h: Int) {
		maxHeightNow = h
		val pos = player?.currentPosition ?: 0L
		prepare(pos)
	}

	private fun speedMenu() {
		val now = ((player?.playbackParameters?.speed ?: 1f) * 100).toInt()
		Menus.show(this, "Speed", listOf(50, 75, 100, 125, 150, 175, 200).map { s ->
			MenuItem(if (s == 100) "Normal" else "${s / 100.0}×", checked = s == now) { player?.setPlaybackSpeed(s / 100f) }
		})
	}

	private fun captionMenu() {
		val si = info ?: return
		if (si.captions.isEmpty()) {
			toast("This video has no subtitles")
			return
		}
		val items = ArrayList<MenuItem>()
		items.add(MenuItem("Off", checked = captionIndex < 0) {
			captionIndex = -1
			applyCaptionSelection()
		})
		for ((i, c) in si.captions.withIndex()) {
			items.add(MenuItem(c.name.ifEmpty { c.lang } + if (c.auto) " (auto)" else "", checked = captionIndex == i) {
				captionIndex = i
				applyCaptionSelection()
			})
		}
		Menus.show(this, "Subtitles", items)
	}

	private fun audioMenu() {
		val si = info ?: return
		val tracks = si.audios.mapNotNull { a -> a.audioTrackId?.let { it to (a.audioTrackName ?: it) } }.distinctBy { it.first }
		if (tracks.size < 2) {
			toast("This video has one sound track")
			return
		}
		Menus.show(this, "Sound", tracks.map { (id, name) ->
			MenuItem(name, checked = chosenAudio?.audioTrackId == id) {
				chosenAudio = Playback.pickAudio(si, id)
				prepare(player?.currentPosition ?: 0L)
			}
		})
	}

	private fun openChannel() {
		val si = info ?: return
		if (si.channelId.isEmpty()) return
		leaveFor(Intent().putExtra(RESULT_CHANNEL, si.channelId).putExtra(RESULT_CHANNEL_NAME, si.author.ifEmpty { details?.channel.orEmpty() }))
	}

	// ── Like, subscribe, description, comments, Watch later ──────────────────────
	private fun needSignIn(what: String): Boolean {
		if (app.loltube.tv.yt.Auth.signedIn) return false
		toast("Sign in to $what (the person button on the start screen)")
		return true
	}

	private fun rate(like: Boolean) {
		if (needSignIn(if (like) "like videos" else "dislike videos")) return
		val button = if (like) likeButton else dislikeButton
		// Never a like or dislike you didn't mean: OK has to be pressed twice on the button, within 4 seconds.
		val now0 = android.os.SystemClock.uptimeMillis()
		if (rateArmed !== button || now0 - rateArmedAt > 4_000) {
			rateArmed = button
			rateArmedAt = now0
			val undo = details?.like == (if (like) "LIKE" else "DISLIKE")
			buttonLabel.text = when {
				undo -> "Press OK again to take back your ${if (like) "like" else "dislike"}"
				like -> "Press OK again to like this video"
				else -> "Press OK again to dislike this video"
			}
			return
		}
		rateArmed = null
		Diag.log("rate ${if (like) "like" else "dislike"} $videoId (pressed twice)")
		val d = details
		val id = videoId
		val now = d?.like
		val how = when {
			like && now == "LIKE" -> "removelike"
			!like && now == "DISLIKE" -> "removelike"
			like -> "like"
			else -> "dislike"
		}
		scope.launch {
			try {
				withContext(Dispatchers.IO) { app.loltube.tv.yt.Details.rate(id, how) }
				d?.like = when (how) {
					"like" -> "LIKE"
					"dislike" -> "DISLIKE"
					else -> "INDIFFERENT"
				}
				toast(
					when (how) {
						"like" -> "Liked"
						"dislike" -> "Disliked"
						else -> "Removed"
					}
				)
				updateInfo()
			} catch (e: Exception) {
				toast("YouTube didn't take it: ${e.message}")
			}
		}
	}

	private fun subscribeMenu() {
		if (needSignIn("subscribe")) return
		val d = details
		val channelId = d?.channelId ?: info?.channelId?.ifEmpty { null }
		if (d == null || channelId == null) {
			toast("Still loading the channel…")
			return
		}
		val name = d.channel.ifEmpty { info?.author.orEmpty() }
		if (d.subscribed != true) {
			setSubscribed(channelId, true)
			return
		}
		val items = ArrayList<MenuItem>()
		for (bell in d.bell) {
			items.add(MenuItem(bell.label, checked = bell.selected, icon = R.drawable.ic_bell) {
				scope.launch {
					try {
						withContext(Dispatchers.IO) { app.loltube.tv.yt.Details.setBell(bell.params) }
						toast("Notifications: ${bell.label}")
					} catch (e: Exception) {
						toast("YouTube didn't take it: ${e.message}")
					}
				}
			})
		}
		items.add(MenuItem("Unsubscribe", "From $name", icon = R.drawable.ic_logout) { setSubscribed(channelId, false) })
		Menus.show(this, name, items, subtitle = "You subscribe to this channel")
	}

	private fun setSubscribed(channelId: String, on: Boolean) {
		scope.launch {
			try {
				withContext(Dispatchers.IO) { app.loltube.tv.yt.Details.subscribe(channelId, on) }
				details?.subscribed = on
				toast(if (on) "Subscribed" else "Unsubscribed")
				updateInfo()
			} catch (e: Exception) {
				toast("YouTube didn't take it: ${e.message}")
			}
		}
	}

	private fun descriptionPanel() {
		val si = info ?: return
		val d = details
		val facts = listOf(
			viewsText(),
			d?.date.orEmpty(),
			d?.likeCount?.takeIf { it.isNotEmpty() }?.let { "$it likes" }.orEmpty(),
		).filter { it.isNotBlank() }.joinToString("  •  ")
		Menus.show(
			this, si.title.ifEmpty { titleView.text.toString() }, listOf(MenuItem("OK") {}),
			subtitle = listOf(si.author.ifEmpty { d?.channel.orEmpty() }, facts).filter { it.isNotBlank() }.joinToString("\n"),
			body = si.description.ifEmpty { d?.description.orEmpty() }.ifEmpty { "This video has no description." }.take(6000),
			wide = true,
		)
	}

	private fun commentsPanel() {
		val id = videoId
		toast("Loading comments…")
		scope.launch {
			try {
				val token = details?.commentsToken
				val page = withContext(Dispatchers.IO) { app.loltube.tv.yt.Details.firstComments(id, token) }
				if (id == videoId) showComments(page, ArrayList())
			} catch (e: CancellationException) {
				throw e
			} catch (e: Exception) {
				toast("Couldn't load the comments: ${e.message}")
			}
		}
	}

	private fun showComments(page: app.loltube.tv.yt.CommentPage, earlier: ArrayList<app.loltube.tv.yt.Comment>) {
		val all = ArrayList(earlier)
		all.addAll(page.comments)
		if (all.isEmpty()) {
			toast("No comments")
			return
		}
		val items = ArrayList<MenuItem>()
		for (c in all) {
			val head = listOf(c.author, c.time, c.likes.takeIf { it.isNotEmpty() }?.let { "♥ $it" }.orEmpty()).filter { it.isNotBlank() }.joinToString("  ·  ")
			items.add(MenuItem(head, c.text.take(700)) {})
		}
		val next = page.next
		if (next != null) {
			items.add(MenuItem("More comments", icon = R.drawable.ic_refresh) {
				scope.launch {
					try {
						val more = withContext(Dispatchers.IO) { app.loltube.tv.yt.Details.moreComments(next, page.viaWeb) }
						showComments(more, all)
					} catch (e: Exception) {
						toast("Couldn't load more: ${e.message}")
					}
				}
			})
		}
		Menus.show(this, "Comments", items, subtitle = details?.commentsCount.orEmpty(), side = true)
	}

	private fun saveWatchLater() {
		if (needSignIn("save videos")) return
		val id = videoId
		scope.launch {
			try {
				withContext(Dispatchers.IO) { app.loltube.tv.yt.Details.watchLater(id, true) }
				toast("Saved to Watch later")
			} catch (e: Exception) {
				toast("YouTube didn't take it: ${e.message}")
			}
		}
	}

	// ── Errors, notices ──────────────────────────────────────────────────────────
	private fun showError(title: String, text: String) {
		hideError()
		spinner.visibility = View.GONE
		overlay.visibility = View.GONE
		val box = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.CENTER_HORIZONTAL
			background = Theme.rect(0xF01D1A16.toInt(), 22, Theme.SURFACE3, 1)
			setPadding(Theme.dp(34), Theme.dp(28), Theme.dp(34), Theme.dp(26))
		}
		box.addView(Theme.text(this, title, 24f, Theme.TEXT, Theme.display, lines = 2))
		if (text.isNotEmpty()) box.addView(Theme.text(this, text, 15f, Theme.TEXT2, lines = 5).apply {
			gravity = Gravity.CENTER
			setPadding(0, Theme.dp(10), 0, 0)
		})
		val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
		val again = pill(this, "Try again", R.drawable.ic_refresh) {
			// (No [info]: this video never loaded; the player's place is the one before's.)
			load(videoId, if (info == null) 0L else player?.currentPosition ?: 0L)
		}
		row.addView(again, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		if (upNext.isNotEmpty()) row.addView(pill(this, "Next video", R.drawable.ic_next) { playNext() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		row.addView(pill(this, "Back", 0) { finish() })
		box.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(22) })
		root.addView(box, FrameLayout.LayoutParams(Theme.dp(640), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
		errorBox = box
		again.requestFocus()
	}

	private fun hideError() {
		val box = errorBox ?: return
		errorBox = null
		root.removeView(box)
		if (overlay.visibility == View.VISIBLE) playButton.requestFocus() else root.requestFocus()
	}

	// ── The YouTube app on a phone (Casting) ─────────────────────────────────────
	/** Where this video was asked to start, until it is there. */
	private var loadFrom = 0L

	override fun castNow(): CastNow? {
		if (isFinishing || videoId.isEmpty()) return null
		val si = info
		val p = player
		val on = captionIndex
		val next = upNext.firstOrNull()?.id
		if (si == null || p == null) return CastNow(videoId, loadFrom, 0L, if (errorBox == null) CastNow.LOADING else CastNow.IDLE, false, next, null)
		val state = when {
			errorBox != null -> CastNow.IDLE
			p.playWhenReady && (switching || p.playbackState == Player.STATE_BUFFERING) -> CastNow.LOADING
			p.playWhenReady && p.playbackState == Player.STATE_READY -> CastNow.PLAYING
			else -> CastNow.PAUSED
		}
		return CastNow(videoId, p.currentPosition, p.duration.takeIf { it > 0 } ?: si.durationMs, state, si.isLive, next, si.captions.getOrNull(on)?.lang)
	}

	override fun castPlay(id: String, startMs: Long) {
		hideRelated()
		hideControls()
		titleView.text = ""
		channelView.text = ""
		metaView.text = ""
		playlistId = null
		upNext = emptyList()
		relatedStrip.removeAllViews()
		startPercent = 0
		Streams.lookedAt(id)
		load(id, startMs)
	}

	override fun castPause(on: Boolean) {
		val p = player ?: return
		pausedForScrub = false
		main.post(hideScrub)
		if (on) p.pause() else if (p.playbackState == Player.STATE_ENDED) {
			p.seekTo(0)
			p.play()
		} else p.play()
	}

	override fun castSeek(ms: Long) {
		val p = player ?: return
		if (info == null) return
		main.removeCallbacks(seekRunnable)
		pendingSeek = -1
		hideCountdown()
		p.seekTo(if (p.duration > 0) ms.coerceIn(0L, p.duration) else ms)
	}

	override fun castNext() = playNext()

	override fun castStop() = finish()

	override fun castCaptions(lang: String?) {
		val si = info ?: return
		val all = si.captions.withIndex()
		captionIndex = if (lang == null) -1 else (all.firstOrNull { it.value.lang == lang && !it.value.auto } ?: all.firstOrNull { it.value.lang == lang }
			?: all.firstOrNull { langOf(it.value) == lang.substringBefore('-') })?.index ?: -1
		applyCaptionSelection()
	}

	override fun castNote(text: String) = toast(text)

	private fun toast(text: String) {
		notice.text = text
		notice.visibility = View.VISIBLE
		main.removeCallbacks(hideNotice)
		main.postDelayed(hideNotice, 3000)
	}

	private val hideNotice = Runnable { notice.visibility = View.GONE }

	// ── Every quarter second: the timeline, SponsorBlock, history ──────────────────
	private val ticker = object : Runnable {
		override fun run() {
			val p = player
			if (p != null) {
				val dur = p.duration.takeIf { it > 0 } ?: 0L
				val pos = p.currentPosition
				if (pendingSeek < 0) {
					timeBar.update(pos, p.bufferedPosition, dur)
					posView.text = time(pos)
				}
				durView.text = if (info?.isLive == true) "LIVE" else time(dur)
				if (p.isPlaying) {
					checkSegments(pos)
					if (System.currentTimeMillis() - lastWatchPing > 30_000) reportWatching(force = false)
					if (System.currentTimeMillis() - lastKept > 5_000) keepPlace()
				}
			}
			main.postDelayed(this, 250)
		}
	}

	private fun checkSegments(pos: Long) {
		if (segments.isEmpty()) return
		for (s in segments) {
			if (pos >= s.startMs && pos < s.endMs - 300 && prefs.sbMode(s.category) == "skip" && s.uuid !in skipped) {
				skipped.add(s.uuid)
				player?.seekTo(s.endMs)
				if (prefs.sbToast) toast("Skipped: ${SponsorBlock.CATEGORIES[s.category] ?: s.category}")
				val uuid = s.uuid
				scope.launch(Dispatchers.IO) { SponsorBlock.viewed(uuid) }
				return
			}
		}
	}

	private var lastKept = 0L

	private var lastForHome = 0L

	/** Keeps where you are in this video ([Places]); also every few seconds, in case the TV is switched off. [last]: you leave it. */
	private fun keepPlace(last: Boolean = false) {
		val p = player ?: return
		val si = info ?: return
		if (!startedLogged || si.isLive) return
		lastKept = System.currentTimeMillis()
		val length = p.duration.takeIf { it > 0 } ?: si.durationMs
		Places.keep(videoId, p.currentPosition, length)
		if (!last && lastKept - lastForHome < 30_000) return
		lastForHome = lastKept
		ForHome.watched(this, videoId, si.title.ifEmpty { titleView.text.toString() }, si.author, p.currentPosition, length)
	}

	private fun reportWatching(force: Boolean) {
		val w = watching ?: return
		val p = player ?: return
		if (!force && !p.isPlaying) return
		lastWatchPing = System.currentTimeMillis()
		val pos = p.currentPosition / 1000.0
		val len = (p.duration.takeIf { it > 0 } ?: 0L) / 1000.0
		// (Leaving ends [scope], and with it whatever had not been sent yet: YouTube then never heard how far you came.)
		if (force) Thread { w.progress(pos, len) }.start() else scope.launch(Dispatchers.IO) { w.progress(pos, len) }
	}

	private fun time(ms: Long): String {
		val s = (ms / 1000).coerceAtLeast(0)
		val h = s / 3600
		val m = (s % 3600) / 60
		val sec = s % 60
		return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, sec) else String.format(Locale.US, "%d:%02d", m, sec)
	}

	@Suppress("DEPRECATION")
	private fun goFullScreen() {
		try {
			val decor = window.decorView
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
				decor.windowInsetsController?.let {
					it.hide(WindowInsets.Type.systemBars())
					it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
				}
			} else {
				decor.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
					View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
					View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
			}
		} catch (e: Exception) {
			// full screen is nice to have
		}
	}

	companion object {
		const val EXTRA_VIDEO = "video"
		const val EXTRA_TITLE = "title"
		const val EXTRA_PLAYLIST = "playlist"
		const val EXTRA_PROGRESS = "progress"
		const val EXTRA_START_MS = "startMs"
		/** When OK was pressed (elapsedRealtime). */
		const val EXTRA_PRESSED = "pressed"
		/** YouTube stops the fast streams after about 50 seconds of video. */
		private const val FAST_MS = 40_000L
		private val openings = ArrayList<Long>()
		const val RESULT_CHANNEL = "channel"
		/** The friend who is live and you want to watch ([Live.key]). */
		const val RESULT_LIVE = "live"
		const val RESULT_CHANNEL_NAME = "channelName"
		private const val CONTROLS_MS = 5000L
		private const val STALL_MS = 25_000L
		private const val THUMB_W = 192f
		private const val THUMB_H = 108f
	}
}
