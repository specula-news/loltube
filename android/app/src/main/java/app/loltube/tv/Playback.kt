package app.loltube.tv

import android.content.Context
import android.net.Uri
import android.os.Build
import android.view.WindowManager
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.dash.manifest.DashManifestParser
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.MediaSource
import app.loltube.tv.yt.Client
import app.loltube.tv.yt.Format
import app.loltube.tv.yt.Relay
import app.loltube.tv.yt.StreamInfo
import app.loltube.tv.yt.Streams
import java.io.ByteArrayInputStream

/** Shared by the player and the previews: which streams to play and how to fetch them. */
object Playback {
	/** One of a video's first pieces: when it was asked for, when its first and last bytes came. */
	private class Piece(val file: String, val asked: Long) {
		@Volatile var first = 0L
		@Volatile var last = 0L
		@Volatile var bytes = 0
	}

	private val pieces: MutableList<Piece> = java.util.Collections.synchronizedList(ArrayList<Piece>())
	@Volatile private var piecesFrom = 0L

	/** A video starts: its first pieces are timed from now on, for [firstPieces]. */
	fun timePieces() {
		pieces.clear()
		piecesFrom = System.nanoTime()
	}

	/** What a video's start waited for, for the report: "248 at 0.1 s: first byte 2.4 s, 310 kB in 0.2 s". */
	fun firstPieces(): String {
		fun s(ns: Long): String = String.format(java.util.Locale.US, "%.1f s", ns / 1e9)
		return synchronized(pieces) { pieces.toList() }.joinToString("; ") {
			"${it.file} at ${s(it.asked - piecesFrom)}: " +
				if (it.first == 0L) "nothing yet" else "first byte ${s(it.first - it.asked)}, ${it.bytes / 1000} kB in ${s(it.last - it.first)}"
		}
	}

	/** Times the first pieces that go through [plain]. */
	private class TimedSource(private val plain: DataSource) : DataSource {
		private var piece: Piece? = null

		override fun open(dataSpec: DataSpec): Long {
			val p = Piece(Relay.param(dataSpec.uri.toString(), "itag") ?: "text", System.nanoTime())
			piece = p.takeIf { pieces.size < 8 && pieces.add(it) }
			return plain.open(dataSpec)
		}

		override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
			val n = plain.read(buffer, offset, length)
			val p = piece
			if (p != null && n > 0) {
				val now = System.nanoTime()
				if (p.first == 0L) p.first = now
				p.last = now
				p.bytes += n
			}
			return n
		}

		override fun addTransferListener(transferListener: TransferListener) = plain.addTransferListener(transferListener)

		override fun getUri(): Uri? = plain.uri

		override fun getResponseHeaders(): Map<String, List<String>> = plain.responseHeaders

		override fun close() = plain.close()
	}

	/** Fetches YouTube's stream files the way the app that asked for them would ("&range=" in the address). */
	fun dataSourceFactory(si: StreamInfo): DataSource.Factory {
		val http = DefaultHttpDataSource.Factory()
			.setUserAgent(si.client.userAgent)
			.setConnectTimeoutMs(12_000)
			.setReadTimeoutMs(20_000)
			.setAllowCrossProtocolRedirects(true)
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
		val plain = ResolvingDataSource.Factory(http, resolver)
		return if (si.isLive) plain else DataSource.Factory { EarlySource(plain.createDataSource(), si) }
	}

	/**
	 * A video's first pieces may be refused for some seconds ([StreamInfo.early]). Asked again every third of a second, the
	 * picture comes as soon as YouTube lets it go. (The player itself waits 0, 1 and 2 seconds between its tries, and then
	 * gives up.)
	 */
	private class EarlySource(private val plain: DataSource, private val si: StreamInfo) : DataSource {
		override fun open(dataSpec: DataSpec): Long {
			var refused = 0
			while (true) {
				try {
					val length = plain.open(dataSpec)
					if (refused > 0) {
						val s = String.format(java.util.Locale.US, "%.1f", (System.nanoTime() - si.at) / 1e9)
						Diag.log("${si.videoId}: ${Relay.param(dataSpec.uri.toString(), "itag")} let go $s s after YouTube's answer (asked ${refused + 1} times, ads ${si.adsMs / 1000} s)")
					}
					return length
				} catch (e: HttpDataSource.InvalidResponseCodeException) {
					if (e.responseCode != 403 || !si.early()) throw e
					plain.close()
					refused++
					Relay.soon()
				}
			}
		}

		override fun addTransferListener(transferListener: TransferListener) = plain.addTransferListener(transferListener)

		override fun read(buffer: ByteArray, offset: Int, length: Int): Int = plain.read(buffer, offset, length)

		override fun getUri(): Uri? = plain.uri

		override fun getResponseHeaders(): Map<String, List<String>> = plain.responseHeaders

		override fun close() = plain.close()
	}

	/**
	 * The same for a video that starts through one of YouTube's apps and goes on through another ([Relay]): a piece that
	 * the first refuses is fetched from the second at once, so the player never hears of it.
	 */
	private class RelaySource(private val relay: Relay) : DataSource {
		private val listeners = ArrayList<TransferListener>()
		private var current: DataSource? = null

		override fun addTransferListener(transferListener: TransferListener) {
			listeners.add(transferListener)
		}

		override fun open(dataSpec: DataSpec): Long {
			val url = dataSpec.uri.toString()
			if (dataSpec.uri.host?.contains("googlevideo.com") != true) return fetch(dataSpec, relay.first.client)
			var way = relay.way(url)
			while (true) {
				try {
					return fetch(piece(dataSpec, way.url), way.client)
				} catch (e: HttpDataSource.InvalidResponseCodeException) {
					if (e.responseCode != 403) throw e
					close()
					way = relay.other(url, way) ?: throw e
				}
			}
		}

		private fun fetch(spec: DataSpec, client: Client): Long {
			val http = DefaultHttpDataSource.Factory()
				.setUserAgent(client.userAgent)
				.setConnectTimeoutMs(12_000)
				.setReadTimeoutMs(20_000)
				.setAllowCrossProtocolRedirects(true)
				.createDataSource()
			for (l in listeners) http.addTransferListener(l)
			current = http
			return http.open(spec)
		}

		/** The piece asked for, "&range=" in the address (see [dataSourceFactory]). */
		private fun piece(spec: DataSpec, url: String): DataSpec {
			val unset = C.LENGTH_UNSET.toLong()
			val end = if (spec.length != unset) spec.position + spec.length - 1 else {
				val size = Relay.param(url, "clen")?.toLongOrNull() ?: return spec.buildUpon().setUri(Uri.parse(url)).build()
				size - 1
			}
			return spec.buildUpon().setUri(Uri.parse("$url&range=${spec.position}-$end")).setPosition(0).setLength(unset).build()
		}

		override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
			(current ?: throw IllegalStateException("not open")).read(buffer, offset, length)

		override fun getUri(): Uri? = current?.uri

		override fun getResponseHeaders(): Map<String, List<String>> = current?.responseHeaders ?: emptyMap()

		override fun close() {
			val c = current
			current = null
			c?.close()
		}
	}

	/**
	 * How much video is loaded ahead: up to [maxMs], but no new piece once a third of the app's memory is full (the
	 * piece on its way still comes in: 10 to 30 MB of 4K). It can't stall on this: at the limit it plays what it has.
	 * (ExoPlayer's own limit is 137 MB; on a TV where an app gets 192 MB, a 4K video left too little for anything else,
	 * and opening the comments ended the app.)
	 */
	fun loadControl(minMs: Int, maxMs: Int, startMs: Int, againMs: Int, mostMb: Int): DefaultLoadControl {
		val third = Runtime.getRuntime().maxMemory() / 3
		val bytes = third.coerceIn(16L * 1024 * 1024, mostMb.toLong() * 1024 * 1024).toInt()
		return DefaultLoadControl.Builder()
			.setBufferDurationsMs(minMs, maxMs, startMs, againMs)
			.setTargetBufferBytes(bytes)
			.setPrioritizeTimeOverSizeThresholds(false)
			.build()
	}

	/** True when the stream's address has run out (YouTube's last about 6 hours): a pause overnight, say. */
	fun expired(f: Format?): Boolean {
		val until = f?.let { Uri.parse(it.url).getQueryParameter("expire")?.toLongOrNull() } ?: return false
		return System.currentTimeMillis() / 1000 >= until - 5
	}

	fun displaySupportsHdr(context: Context): Boolean = try {
		@Suppress("DEPRECATION")
		val d = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
		@Suppress("DEPRECATION")
		Build.VERSION.SDK_INT >= 24 && (d.hdrCapabilities?.supportedHdrTypes?.isNotEmpty() == true)
	} catch (e: Exception) {
		false
	}

	/** The picture streams to offer: one format family the TV's chip plays, no taller than [maxHeight] (0 = any). */
	/**
	 * Video codecs whose decoder failed on this TV during this app run (the TV's VP9 decoder sometimes gives up in the
	 * middle of a video): the next pick uses another codec.
	 */
	val failedFamilies: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet())

	fun pickVideos(context: Context, prefs: Prefs, si: StreamInfo, maxHeight: Int, allowHdr: Boolean = true): List<Format> {
		val caps = VideoCaps.get(context).optJSONObject("hw")
		val hdrOk = allowHdr && prefs.hdr && displaySupportsHdr(context)
		val usable = si.videos.filter { it.family !in failedFamilies }.ifEmpty { si.videos }
		val base = usable.filter { hdrOk || !it.hdr }.ifEmpty { usable }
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
		list.groupBy { "${it.height}x${it.fps}" }.values.mapNotNull { same -> same.maxByOrNull { (if (it.hdr) 1_000_000_000 else 0) + it.bitrate } }

	fun pickAudio(si: StreamInfo, trackId: String?): Format? {
		val pool = if (trackId != null) si.audios.filter { it.audioTrackId == trackId } else si.audios.filter { it.audioDefault }.ifEmpty { si.audios }
		val list = pool.ifEmpty { si.audios }
		return list.filter { it.family == "opus" }.maxByOrNull { it.bitrate } ?: list.maxByOrNull { it.bitrate }
	}

	/** DASH for videos (with [extraSets] added to the period, e.g. subtitles), HLS for live videos. */
	fun source(si: StreamInfo, videos: List<Format>, audio: Format?, extraSets: String = "", relay: Relay? = null): MediaSource {
		val plain: DataSource.Factory = if (relay != null && !si.isLive) DataSource.Factory { RelaySource(relay) } else dataSourceFactory(si)
		val factory = DataSource.Factory { TimedSource(plain.createDataSource()) }
		val hls = si.hlsUrl
		if (si.isLive && hls != null) return HlsMediaSource.Factory(factory).createMediaSource(MediaItem.fromUri(hls))
		val sound = audio ?: throw IllegalStateException("This video has no sound stream")
		if (videos.isEmpty()) throw IllegalStateException("YouTube offered no picture this TV's video chip plays")
		var xml = Streams.manifest(si, videos, sound)
		if (extraSets.isNotEmpty()) xml = xml.replace("</Period>", "$extraSets</Period>")
		val manifest = DashManifestParser().parse(Uri.parse("https://www.youtube.com/"), ByteArrayInputStream(xml.toByteArray(Charsets.UTF_8)))
		val item = MediaItem.Builder().setUri(Uri.parse("https://www.youtube.com/watch?v=${si.videoId}")).setMimeType(MimeTypes.APPLICATION_MPD).build()
		return DashMediaSource.Factory(factory).createMediaSource(manifest, item)
	}
}
