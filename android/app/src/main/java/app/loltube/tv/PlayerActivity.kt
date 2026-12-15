package app.loltube.tv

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
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.dash.manifest.DashManifestParser
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import app.loltube.tv.ui.Cards
import app.loltube.tv.ui.Images
import app.loltube.tv.ui.MenuItem
import app.loltube.tv.ui.Menus
import app.loltube.tv.ui.Theme
import app.loltube.tv.ui.TimeBar
import app.loltube.tv.ui.pill
import app.loltube.tv.yt.Format
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Segment
import app.loltube.tv.yt.SponsorBlock
import app.loltube.tv.yt.StreamInfo
import app.loltube.tv.yt.Streams
import app.loltube.tv.yt.Watching
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.util.Locale

/**
 * Loltube's own player: the stream files straight from YouTube, played by the TV's video chip (ExoPlayer),
 * up to 4K. No ads (there are none in these files), SponsorBlock skips, and the next video when one ends.
 */
class PlayerActivity : ComponentActivity() {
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
	private var chosenVideos: List<Format> = emptyList()
	private var chosenAudio: Format? = null
	private var maxHeightNow = 0
	private var captionIndex = -1
	private var segments: List<Segment> = emptyList()
	private val skipped = HashSet<String>()
	private var upNext: List<Item> = emptyList()
	private var watching: Watching? = null
	private var loadJob: Job? = null
	private var retried = false
	private var pendingSeek: Long = -1
	private var lastWatchPing = 0L

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		prefs = Prefs(this)
		Theme.init(this)
		Images.init(this)
		cards = Cards(this, prefs)
		window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		buildLayout()
		goFullScreen()
		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = onBack()
		})
		videoId = intent.getStringExtra(EXTRA_VIDEO).orEmpty()
		playlistId = intent.getStringExtra(EXTRA_PLAYLIST)
		startPercent = intent.getIntExtra(EXTRA_PROGRESS, 0)
		titleView.text = intent.getStringExtra(EXTRA_TITLE).orEmpty()
		if (videoId.isEmpty()) {
			finish()
			return
		}
		load(videoId, 0L)
		main.post(ticker)
	}

	override fun onResume() {
		super.onResume()
		goFullScreen()
	}

	override fun onStop() {
		super.onStop()
		reportWatching(force = true)
		player?.pause()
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
		playerView.subtitleView?.let { sv ->
			sv.setStyle(CaptionStyleCompat(Color.WHITE, 0x99000000.toInt(), Color.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_NONE, Color.BLACK, Theme.medium))
			sv.setFractionalTextSize(0.0533f * prefs.captionSize / 100f)
		}
		spinner = ProgressBar(this).apply {
			isIndeterminate = true
			indeterminateTintList = android.content.res.ColorStateList.valueOf(Theme.ACCENT)
		}
		root.addView(spinner, FrameLayout.LayoutParams(Theme.dp(64), Theme.dp(64), Gravity.CENTER))

		overlay = FrameLayout(this)
		val topShade = View(this).apply { background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xDD000000.toInt(), 0x00000000)) }
		overlay.addView(topShade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(200), Gravity.TOP))
		val bottomShade = View(this).apply { background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xEE000000.toInt(), 0x00000000)) }
		overlay.addView(bottomShade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(260), Gravity.BOTTOM))
		val top = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(Theme.dp(48), Theme.dp(34), Theme.dp(48), 0)
		}
		titleView = Theme.text(this, "", 26f, Theme.TEXT, Theme.display, lines = 2)
		channelView = Theme.text(this, "", 15f, Theme.TEXT2, Theme.medium)
		top.addView(titleView)
		top.addView(channelView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(8) })
		overlay.addView(top, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))

		val bottom = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(Theme.dp(40), 0, Theme.dp(40), Theme.dp(30))
		}
		val timeRow = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
		}
		posView = Theme.text(this, "0:00", 15f, Theme.TEXT, Theme.bold)
		durView = Theme.text(this, "0:00", 15f, Theme.TEXT2, Theme.bold)
		timeBar = TimeBar(this)
		timeRow.addView(posView, LinearLayout.LayoutParams(Theme.dp(78), ViewGroup.LayoutParams.WRAP_CONTENT))
		timeRow.addView(timeBar, LinearLayout.LayoutParams(0, Theme.dp(30), 1f))
		timeRow.addView(durView, LinearLayout.LayoutParams(Theme.dp(78), ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = Theme.dp(8) })
		durView.gravity = Gravity.END
		bottom.addView(timeRow)
		buttons = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
		}
		playButton = addButton("Pause", R.drawable.ic_pause) { togglePlay() }
		addButton("Next", R.drawable.ic_next) { playNext() }
		addButton("Quality", R.drawable.ic_tune) { qualityMenu() }
		addButton("Speed", R.drawable.ic_forward) { speedMenu() }
		addButton("Subtitles", R.drawable.ic_subtitles) { captionMenu() }
		addButton("Sound", R.drawable.ic_audio) { audioMenu() }
		addButton("More videos", R.drawable.ic_library) { showRelated() }
		addButton("Channel", R.drawable.ic_tv) { openChannel() }
		infoView = Theme.text(this, "", 13f, Theme.TEXT3)
		buttons.addView(infoView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = Theme.dp(10) })
		infoView.gravity = Gravity.END
		bottom.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(14) })
		overlay.addView(bottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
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

	private fun addButton(label: String, icon: Int, onClick: () -> Unit): View {
		val b = pill(this, label, icon, onClick)
		buttons.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		return b
	}

	private fun setPlayLabel(playing: Boolean) {
		val box = playButton as? LinearLayout ?: return
		(box.getChildAt(0) as? android.widget.ImageView)?.setImageResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
		(box.getChildAt(1) as? TextView)?.text = if (playing) "Pause" else "Play"
	}

	// ── Loading a video ──────────────────────────────────────────────────────────
	private fun load(id: String, startMs: Long) {
		loadJob?.cancel()
		videoId = id
		info = null
		segments = emptyList()
		skipped.clear()
		timeBar.marks = emptyList()
		watching = null
		retried = false
		hideError()
		hideCountdown()
		spinner.visibility = View.VISIBLE
		loadJob = scope.launch {
			val loaded = try {
				withContext(Dispatchers.IO) { Streams.load(id) }
			} catch (e: CancellationException) {
				throw e
			} catch (e: Exception) {
				spinner.visibility = View.GONE
				Diag.problem(this@PlayerActivity, "playback load", "$id: ${e.message} | ${Streams.lastProblems}")
				showError("This video can't be played", e.message ?: "YouTube gave no streams")
				return@launch
			}
			info = loaded
			titleView.text = loaded.title
			channelView.text = listOf(loaded.author, if (loaded.viewCount > 0) String.format(Locale.getDefault(), "%,d views", loaded.viewCount) else "").filter { it.isNotBlank() }.joinToString(" • ")
			chosenAudio = pickAudio(loaded, null)
			captionIndex = defaultCaption(loaded)
			maxHeightNow = prefs.maxHeight
			val start = if (startMs > 0) startMs else if (startPercent in 3..94 && !loaded.isLive) loaded.durationMs * startPercent / 100 else 0L
			startPercent = 0
			prepare(start)
			launch {
				if (prefs.sponsorBlock && !loaded.isLive) {
					val cats = SponsorBlock.CATEGORIES.keys.filter { prefs.sbMode(it) != "off" }
					segments = withContext(Dispatchers.IO) { SponsorBlock.segments(id, cats) }
					timeBar.marks = segments.map { Triple(it.startMs, it.endMs, if (prefs.sbMode(it.category) == "skip") 0xFF46A758.toInt() else 0xFFE5C33A.toInt()) }
				}
			}
			launch {
				watching = withContext(Dispatchers.IO) { Watching.start(id) }
			}
			launch { loadUpNext(id) }
		}
	}

	/** The picture streams to offer: one format family the TV's chip plays, no taller than allowed. */
	private fun pickVideos(si: StreamInfo, maxHeight: Int): List<Format> {
		val caps = VideoCaps.get(this).optJSONObject("hw")
		val hdrOk = prefs.hdr && displaySupportsHdr()
		val base = si.videos.filter { hdrOk || !it.hdr }.ifEmpty { si.videos }
		fun limit(family: String, fps: Int): Int {
			val c = caps?.optJSONObject(family) ?: return 4320
			val h = if (fps > 30) c.optInt("h60", 0) else c.optInt("h30", 0)
			return if (h == 0 && family == "avc1") 1080 else h
		}
		fun playable(family: String): List<Format> = base.filter {
			it.family == family && it.height <= limit(family, it.fps) && (maxHeight == 0 || it.height <= maxHeight)
		}
		val order = when (prefs.codec) {
			"av01" -> listOf("av01", "vp09", "avc1")
			"avc1" -> listOf("avc1", "vp09", "av01")
			"vp09" -> listOf("vp09", "av01", "avc1")
			else -> listOf("vp09", "av01", "avc1")
		}
		if (prefs.codec != "auto") {
			val wanted = playable(order[0])
			if (wanted.isNotEmpty()) return dedupe(wanted)
		}
		var best: List<Format> = emptyList()
		var bestTop = -1
		for (family in order) {
			val list = playable(family)
			val top = list.maxOfOrNull { it.height } ?: continue
			if (top > bestTop) {
				best = list
				bestTop = top
			}
		}
		if (best.isEmpty()) best = base.filter { it.family == "avc1" && it.height <= 1080 }.ifEmpty { base }
		return dedupe(best)
	}

	/** One stream per size and frame rate (HDR preferred when allowed, otherwise the plain one). */
	private fun dedupe(list: List<Format>): List<Format> =
		list.groupBy { "${it.height}x${it.fps}" }.values.map { same -> same.maxByOrNull { (if (it.hdr) 1_000_000_000 else 0) + it.bitrate }!! }

	private fun displaySupportsHdr(): Boolean = try {
		@Suppress("DEPRECATION")
		val d = windowManager.defaultDisplay
		Build.VERSION.SDK_INT >= 24 && (d.hdrCapabilities?.supportedHdrTypes?.isNotEmpty() == true)
	} catch (e: Exception) {
		false
	}

	private fun pickAudio(si: StreamInfo, trackId: String?): Format? {
		val pool = if (trackId != null) si.audios.filter { it.audioTrackId == trackId } else si.audios.filter { it.audioDefault }.ifEmpty { si.audios }
		val list = pool.ifEmpty { si.audios }
		return list.filter { it.family == "opus" }.maxByOrNull { it.bitrate } ?: list.maxByOrNull { it.bitrate }
	}

	private fun defaultCaption(si: StreamInfo): Int {
		if (!prefs.captions || si.captions.isEmpty()) return -1
		val lang = prefs.captionLang
		val manual = si.captions.withIndex().filter { !it.value.auto }
		if (lang.isNotEmpty()) {
			manual.firstOrNull { it.value.lang.startsWith(lang) }?.let { return it.index }
			si.captions.withIndex().firstOrNull { it.value.lang.startsWith(lang) }?.let { return it.index }
		}
		return manual.firstOrNull()?.index ?: 0
	}

	private fun dataSourceFactory(si: StreamInfo): ResolvingDataSource.Factory {
		val http = DefaultHttpDataSource.Factory()
			.setUserAgent(si.client.userAgent)
			.setConnectTimeoutMs(12_000)
			.setReadTimeoutMs(20_000)
			.setAllowCrossProtocolRedirects(true)
		// YouTube's file servers take the part to send as "&range=" in the address, like YouTube's own players ask.
		val resolver = object : ResolvingDataSource.Resolver {
			override fun resolveDataSpec(dataSpec: DataSpec): DataSpec {
				val uri = dataSpec.uri
				if (uri.host?.contains("googlevideo.com") != true) return dataSpec
				val unset = C.LENGTH_UNSET.toLong()
				val end = if (dataSpec.length != unset) {
					dataSpec.position + dataSpec.length - 1
				} else {
					val clen = uri.getQueryParameter("clen")?.toLongOrNull() ?: return dataSpec
					clen - 1
				}
				return dataSpec.buildUpon()
					.setUri(uri.buildUpon().appendQueryParameter("range", "${dataSpec.position}-$end").build())
					.setPosition(0)
					.setLength(unset)
					.build()
			}
		}
		return ResolvingDataSource.Factory(http, resolver)
	}

	private fun prepare(startMs: Long) {
		val si = info ?: return
		val factory = dataSourceFactory(si)
		val source: MediaSource = if (si.isLive && si.hlsUrl != null) {
			HlsMediaSource.Factory(factory).createMediaSource(MediaItem.fromUri(si.hlsUrl))
		} else {
			val audio = chosenAudio ?: run {
				showError("This video has no sound stream", "")
				return
			}
			chosenVideos = pickVideos(si, maxHeightNow)
			if (chosenVideos.isEmpty()) {
				showError("No picture this TV can play", "YouTube offered no format the TV's video chip plays.")
				return
			}
			val xml = manifestWithCaptions(si, chosenVideos, audio)
			val manifest = DashManifestParser().parse(Uri.parse("https://www.youtube.com/"), ByteArrayInputStream(xml.toByteArray(Charsets.UTF_8)))
			val item = MediaItem.Builder().setUri(Uri.parse("https://www.youtube.com/watch?v=${si.videoId}")).setMimeType(MimeTypes.APPLICATION_MPD).build()
			DashMediaSource.Factory(factory).createMediaSource(manifest, item)
		}
		val p = player ?: createPlayer()
		applyTrackParameters()
		p.setMediaSource(source, startMs)
		p.prepare()
		p.playWhenReady = true
		p.setPlaybackSpeed(prefs.speed / 100f)
		val top = chosenVideos.maxOfOrNull { it.height } ?: 0
		infoView.text = if (si.isLive) "LIVE" else "${chosenVideos.firstOrNull()?.family?.uppercase().orEmpty()} up to ${top}p"
	}

	/** The DASH manifest plus every subtitle track as its own text set (switching needs no reload). */
	private fun manifestWithCaptions(si: StreamInfo, videos: List<Format>, audio: Format): String {
		val xml = Streams.manifest(si, videos, audio)
		if (si.captions.isEmpty()) return xml
		val sb = StringBuilder()
		for ((i, c) in si.captions.withIndex()) {
			val label = c.name.ifEmpty { c.lang } + if (c.auto) " (auto)" else ""
			sb.append("<AdaptationSet contentType=\"text\" mimeType=\"text/vtt\" lang=\"").append(esc(c.lang)).append("\">")
			sb.append("<Label>").append(esc(label)).append("</Label>")
			sb.append("<Representation id=\"cap").append(i).append("\" bandwidth=\"256\"><BaseURL>").append(esc(c.url)).append("</BaseURL></Representation>")
			sb.append("</AdaptationSet>\n")
		}
		return xml.replace("</Period>", sb.toString() + "</Period>")
	}

	private fun esc(s: String): String = s.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;")

	private fun createPlayer(): ExoPlayer {
		val selector = DefaultTrackSelector(this)
		trackSelector = selector
		val renderers = DefaultRenderersFactory(this).setEnableDecoderFallback(true)
		val load = DefaultLoadControl.Builder().setBufferDurationsMs(20_000, 60_000, 1_500, 3_000).build()
		val p = ExoPlayer.Builder(this, renderers).setTrackSelector(selector).setLoadControl(load).build()
		p.addListener(object : Player.Listener {
			override fun onPlaybackStateChanged(state: Int) {
				spinner.visibility = if (state == Player.STATE_BUFFERING) View.VISIBLE else View.GONE
				if (state == Player.STATE_READY) {
					applyCaptionSelection()
					watching?.let { w ->
						val pos = p.currentPosition / 1000.0
						scope.launch(Dispatchers.IO) { w.started(pos) }
					}
				}
				if (state == Player.STATE_ENDED) ended()
			}

			override fun onIsPlayingChanged(isPlaying: Boolean) {
				setPlayLabel(isPlaying)
			}

			override fun onPlayerError(error: PlaybackException) {
				val http = findHttpCode(error)
				Diag.problem(this@PlayerActivity, "playback error", "$videoId: ${error.errorCodeName} http=$http ${error.message}")
				val si = info
				if (!retried && si != null) {
					// Addresses run out after some hours, or a server said no: ask YouTube again once.
					retried = true
					val pos = p.currentPosition
					scope.launch {
						try {
							val fresh = withContext(Dispatchers.IO) { Streams.load(si.videoId) }
							info = fresh
							chosenAudio = pickAudio(fresh, chosenAudio?.audioTrackId)
							prepare(pos)
						} catch (e: Exception) {
							showError("Playback stopped", e.message ?: error.errorCodeName)
						}
					}
					return
				}
				showError("Playback stopped", "${error.errorCodeName}${if (http != null) " (HTTP $http)" else ""}")
			}
		})
		playerView.player = p
		player = p
		return p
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

	// ── Up next, the end of a video ──────────────────────────────────────────────
	private suspend fun loadUpNext(id: String) {
		val list = try {
			withContext(Dispatchers.IO) {
				val feed = Parse.feed(InnerTube.next(id, playlistId))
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
		} catch (e: Exception) {
			Diag.log("up next: ${e.message}")
			emptyList<Item>()
		}
		if (id != videoId) return
		upNext = if (prefs.hideShorts) list.filter { it.kind != app.loltube.tv.yt.Kind.SHORT } else list
		relatedStrip.removeAllViews()
		for (item in upNext.take(30)) {
			cards.addTo(relatedStrip, item, { playItem(it) }, { playItem(it) })
		}
	}

	private fun playItem(item: Item) {
		hideRelated()
		hideControls()
		titleView.text = item.title
		channelView.text = item.channel
		load(item.id, 0L)
	}

	private fun playNext() {
		val next = upNext.firstOrNull()
		if (next == null) {
			toast("Nothing up next yet")
			return
		}
		playItem(next)
	}

	private fun ended() {
		reportWatching(force = true)
		val next = upNext.firstOrNull()
		if (!prefs.autoplay || next == null) {
			showControls(playButton)
			return
		}
		val seconds = prefs.autoplaySeconds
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
		if (p.playbackState == Player.STATE_ENDED) {
			p.seekTo(0)
			p.play()
		} else if (p.isPlaying) p.pause() else p.play()
	}

	private fun seekBy(deltaMs: Long) {
		val p = player ?: return
		val dur = p.duration.takeIf { it > 0 } ?: return
		val from = if (pendingSeek >= 0) pendingSeek else p.currentPosition
		pendingSeek = (from + deltaMs).coerceIn(0, dur - 1000)
		timeBar.update(pendingSeek, p.bufferedPosition, dur)
		posView.text = time(pendingSeek)
		main.removeCallbacks(seekRunnable)
		main.postDelayed(seekRunnable, 450)
	}

	private val seekRunnable = Runnable {
		val p = player
		if (p != null && pendingSeek >= 0) p.seekTo(pendingSeek)
		pendingSeek = -1
	}

	private fun onBack() {
		when {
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
		if (event.action != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(event)
		val code = event.keyCode
		when (code) {
			KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
				togglePlay()
				return true
			}
			KeyEvent.KEYCODE_MEDIA_PLAY -> {
				player?.play()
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
		val all = pickVideos(si, 0)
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
				chosenAudio = pickAudio(si, id)
				prepare(player?.currentPosition ?: 0L)
			}
		})
	}

	private fun openChannel() {
		val si = info ?: return
		if (si.channelId.isEmpty()) return
		setResult(RESULT_OK, android.content.Intent().putExtra(RESULT_CHANNEL, si.channelId).putExtra(RESULT_CHANNEL_NAME, si.author))
		finish()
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
		val again = pill(this, "Try again", R.drawable.ic_refresh) { load(videoId, player?.currentPosition ?: 0L) }
		row.addView(again, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		if (upNext.isNotEmpty()) row.addView(pill(this, "Next video", R.drawable.ic_next) { playNext() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		row.addView(pill(this, "Back", 0) { finish() })
		box.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(22) })
		root.addView(box, FrameLayout.LayoutParams(Theme.dp(640), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
		errorBox = box
		again.requestFocus()
	}

	private fun hideError() {
		errorBox?.let { root.removeView(it) }
		errorBox = null
	}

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

	private fun reportWatching(force: Boolean) {
		val w = watching ?: return
		val p = player ?: return
		if (!force && !p.isPlaying) return
		lastWatchPing = System.currentTimeMillis()
		val pos = p.currentPosition / 1000.0
		val len = (p.duration.takeIf { it > 0 } ?: 0L) / 1000.0
		scope.launch(Dispatchers.IO) { w.progress(pos, len) }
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
		const val RESULT_CHANNEL = "channel"
		const val RESULT_CHANNEL_NAME = "channelName"
		private const val CONTROLS_MS = 5000L
	}
}
