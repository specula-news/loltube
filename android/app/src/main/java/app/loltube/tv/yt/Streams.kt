package app.loltube.tv.yt

import android.net.Uri
import org.json.JSONObject
import java.io.IOException

/** One stream file YouTube offers (picture or sound). */
class Format(
	val itag: Int,
	val url: String,
	/** "video/webm", "audio/mp4"… */
	val mime: String,
	/** "vp9", "av01.0.12M.08", "avc1.640028", "opus"… */
	val codecs: String,
	val width: Int,
	val height: Int,
	val fps: Int,
	val bitrate: Int,
	val initStart: Long,
	val initEnd: Long,
	val indexStart: Long,
	val indexEnd: Long,
	val durationMs: Long,
	val audioTrackId: String?,
	val audioTrackName: String?,
	val audioDefault: Boolean,
	val hdr: Boolean,
	val label: String,
	val sampleRate: Int,
	val channels: Int,
	/** A signature to solve ("s") and where it goes ("sp"), for streams YouTube hands out locked. */
	val sigS: String? = null,
	val sigSp: String? = null,
) {
	val isVideo: Boolean get() = mime.startsWith("video/")

	fun withUrl(u: String): Format = Format(
		itag, u, mime, codecs, width, height, fps, bitrate, initStart, initEnd, indexStart, indexEnd, durationMs,
		audioTrackId, audioTrackName, audioDefault, hdr, label, sampleRate, channels,
	)

	/** av01, vp09, avc1, hev1, opus, mp4a */
	val family: String
		get() = when {
			codecs.startsWith("av01") -> "av01"
			codecs.startsWith("vp9") || codecs.startsWith("vp09") -> "vp09"
			codecs.startsWith("avc1") -> "avc1"
			codecs.startsWith("hev1") || codecs.startsWith("hvc1") -> "hev1"
			codecs.startsWith("opus") -> "opus"
			codecs.startsWith("mp4a") -> "mp4a"
			else -> codecs
		}
}

class Caption(val url: String, val lang: String, val name: String, val auto: Boolean, val translatable: Boolean = false)

/** Which YouTube app the streams were asked as (the files are fetched the same way). */
class Client(val name: String, val version: String, val id: String, val userAgent: String, val extra: Map<String, Any>)

/** Everything needed to play a video. */
class StreamInfo(
	val videoId: String,
	val title: String,
	val author: String,
	val channelId: String,
	val description: String,
	val lengthSec: Long,
	val viewCount: Long,
	val isLive: Boolean,
	val hlsUrl: String?,
	val videos: List<Format>,
	val audios: List<Format>,
	val captions: List<Caption>,
	val storyboard: String?,
	val client: Client,
) {
	val durationMs: Long get() = audios.firstOrNull { it.durationMs > 0 }?.durationMs ?: (lengthSec * 1000)

	fun withFormats(v: List<Format>, a: List<Format>): StreamInfo =
		StreamInfo(videoId, title, author, channelId, description, lengthSec, viewCount, isLive, hlsUrl, v, a, captions, storyboard, client)

	fun withCaptions(c: List<Caption>): StreamInfo =
		StreamInfo(videoId, title, author, channelId, description, lengthSec, viewCount, isLive, hlsUrl, videos, audios, c, storyboard, client)
}

/**
 * Gets the stream files from YouTube's phone apps (Android first, then iPhone), which hand them out as plain
 * addresses up to 4K and 8K. They play in Loltube's own player with the TV's video chip, not in a web page.
 */
object Streams {
	/** YouTube's simple TV app: needs the player challenges answered (see [Ejs]), then streams whole videos. */
	val TV_SIMPLY = Client("TVHTML5_SIMPLY", "1.0", "75", InnerTube.TV_UA, emptyMap())

	/** The phone apps: no challenges, but YouTube now stops their streams after about a minute. */
	val ANDROID = Client(
		"ANDROID", "20.10.38", "3", "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip",
		mapOf("androidSdkVersion" to 30, "osName" to "Android", "osVersion" to "11"),
	)
	val IOS = Client(
		"IOS", "20.10.4", "5", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
		mapOf("deviceMake" to "Apple", "deviceModel" to "iPhone16,2", "osName" to "iPhone", "osVersion" to "18.3.2.22D82"),
	)
	val ANDROID_VR = Client(
		"ANDROID_VR", "1.65.10", "28",
		"com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
		mapOf("deviceMake" to "Oculus", "deviceModel" to "Quest 3", "androidSdkVersion" to 32, "osName" to "Android", "osVersion" to "12L"),
	)

	/** The last answers' problems, for reports. */
	@Volatile var lastProblems: String = ""

	private lateinit var appContext: android.content.Context

	fun init(context: android.content.Context) {
		appContext = context.applicationContext
	}

	private fun request(client: Client, videoId: String): JSONObject {
		val c = JSONObject()
			.put("clientName", client.name)
			.put("clientVersion", client.version)
			.put("hl", InnerTube.hl())
			.put("gl", InnerTube.gl())
		for ((k, v) in client.extra) c.put(k, v)
		InnerTube.visitorData?.let { c.put("visitorData", it) }
		val body = JSONObject()
			.put("context", JSONObject().put("client", c))
			.put("videoId", videoId)
			.put("contentCheckOk", true)
			.put("racyCheckOk", true)
		if (client === TV_SIMPLY) {
			body.put("playbackContext", JSONObject().put("contentPlaybackContext", JSONObject().put("signatureTimestamp", Ejs.sts).put("html5Preference", "HTML5_PREF_WANTS")))
		}
		val headers = mapOf(
			"User-Agent" to client.userAgent,
			"X-Youtube-Client-Name" to client.id,
			"X-Youtube-Client-Version" to client.version,
			"Origin" to "https://www.youtube.com",
		)
		val answer = Http.postJson("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", body, headers)
		if (!answer.ok) throw IOException("YouTube answered HTTP ${answer.code}")
		return answer.json()
	}

	/**
	 * Streams for [videoId], asked as YouTube's TV app first (challenges answered by [Ejs]), then as the phone apps.
	 * [exclude]: apps whose streams already failed for this video. Throws with YouTube's reason when none gets any.
	 * Background thread.
	 */
	fun load(videoId: String, exclude: Set<String> = emptySet()): StreamInfo {
		val problems = ArrayList<String>()
		var firstReason: String? = null
		try {
			InnerTube.ensureVisitor()
		} catch (e: Exception) {
			problems.add("visitor: ${e.message}")
		}
		for (client in listOf(TV_SIMPLY, ANDROID, IOS, ANDROID_VR)) {
			if (client.name in exclude) continue
			// The solver failed a moment ago (it's tried again after two minutes): don't wait for it again.
			if (client === TV_SIMPLY && System.currentTimeMillis() - Ejs.failedAt < 120_000L) {
				problems.add("${client.name}: solver failed lately")
				continue
			}
			try {
				if (client === TV_SIMPLY) Ejs.ensurePlayer(appContext)
				val j = request(client, videoId)
				val ps = j.optJSONObject("playabilityStatus")
				val status = ps?.optString("status").orEmpty()
				if (status != "OK") {
					val reason = ps?.optString("reason").orEmpty().ifEmpty { status }
					if (firstReason == null) firstReason = reason
					problems.add("${client.name}: $reason")
					continue
				}
				var info = parse(j, videoId, client)
				if (client === TV_SIMPLY) {
					// Live streams play fine from the phone clients, as before.
					if (info.isLive) {
						problems.add("${client.name}: live, the next client plays it")
						continue
					}
					info = unlock(info)
					problems.add("${client.name}: OK, solver ${"%.1f".format(Ejs.lastSeconds)} s")
				}
				if (info.isLive && info.hlsUrl == null) {
					problems.add("${client.name}: live without HLS")
					continue
				}
				if (!info.isLive && (info.videos.isEmpty() || info.audios.isEmpty())) {
					problems.add("${client.name}: no streams")
					continue
				}
				lastProblems = problems.joinToString("; ")
				return info
			} catch (e: Exception) {
				problems.add("${client.name}: ${e.message}")
			}
		}
		lastProblems = problems.joinToString("; ")
		throw IOException(firstReason ?: ("YouTube's streams didn't work: " + problems.joinToString("; ").take(300)))
	}

	private val N_PARAM = Regex("([?&])n=([^&]*)")

	/** Answers the "n" (and signature) challenges of every stream address. */
	private fun unlock(info: StreamInfo): StreamInfo {
		val all = info.videos + info.audios
		val ns = all.mapNotNull { f -> N_PARAM.find(f.url)?.groupValues?.get(2)?.let { Uri.decode(it) } }
		val sigs = all.mapNotNull { it.sigS }
		val (nMap, sMap) = Ejs.solve(appContext, ns, sigs)
		fun fix(f: Format): Format? {
			var u = f.url
			val m = N_PARAM.find(u)
			if (m != null) {
				val solved = nMap[Uri.decode(m.groupValues[2])] ?: return null
				u = u.replaceRange(m.range, m.groupValues[1] + "n=" + Uri.encode(solved))
			}
			val s = f.sigS
			if (s != null) {
				val solvedSig = sMap[s] ?: return null
				u += "&" + (f.sigSp ?: "signature") + "=" + Uri.encode(solvedSig)
			}
			return f.withUrl(u)
		}
		val v = info.videos.mapNotNull { fix(it) }
		val a = info.audios.mapNotNull { fix(it) }
		if (v.isEmpty() || a.isEmpty()) throw IOException("The player challenges weren't answered")
		return info.withFormats(v, a)
	}

	private fun range(o: JSONObject?): Pair<Long, Long>? {
		if (o == null) return null
		val s = o.optString("start").toLongOrNull() ?: return null
		val e = o.optString("end").toLongOrNull() ?: return null
		return s to e
	}

	fun parse(j: JSONObject, videoId: String, client: Client): StreamInfo {
		val vd = j.optJSONObject("videoDetails")
		val sd = j.optJSONObject("streamingData")
		val videos = ArrayList<Format>()
		val audios = ArrayList<Format>()
		val af = sd?.optJSONArray("adaptiveFormats")
		if (af != null) for (i in 0 until af.length()) {
			val f = af.optJSONObject(i) ?: continue
			var url = f.optString("url")
			var sigS: String? = null
			var sigSp: String? = null
			if (url.isEmpty()) {
				val cipher = f.optString("signatureCipher").ifEmpty { f.optString("cipher") }
				if (cipher.isEmpty()) continue
				val q = Uri.parse("https://x/?$cipher")
				url = q.getQueryParameter("url").orEmpty()
				sigS = q.getQueryParameter("s")
				sigSp = q.getQueryParameter("sp")
				if (url.isEmpty() || sigS == null) continue
			}
			if (f.optBoolean("isDrc")) continue
			val init = range(f.optJSONObject("initRange")) ?: continue
			val index = range(f.optJSONObject("indexRange")) ?: continue
			val mimeFull = f.optString("mimeType")
			val mime = mimeFull.substringBefore(';').trim()
			val codecs = Regex("codecs=\"([^\"]+)\"").find(mimeFull)?.groupValues?.get(1).orEmpty()
			val track = f.optJSONObject("audioTrack")
			val color = f.optJSONObject("colorInfo")
			val transfer = color?.optString("transferCharacteristics").orEmpty()
			val format = Format(
				f.optInt("itag"), url, mime, codecs,
				f.optInt("width"), f.optInt("height"), f.optInt("fps"),
				f.optInt("bitrate"), init.first, init.second, index.first, index.second,
				f.optString("approxDurationMs").toLongOrNull() ?: 0L,
				track?.optString("id")?.ifEmpty { null }, track?.optString("displayName")?.ifEmpty { null }, track?.optBoolean("audioIsDefault") ?: true,
				transfer.contains("SMPTEST2084") || transfer.contains("ARIB_STD_B67"),
				f.optString("qualityLabel"),
				f.optString("audioSampleRate").toIntOrNull() ?: 0, f.optInt("audioChannels", 2),
				sigS, sigSp,
			)
			if (format.isVideo) videos.add(format) else if (mime.startsWith("audio/")) audios.add(format)
		}
		val captions = ArrayList<Caption>()
		val tracks = j.optJSONObject("captions")?.optJSONObject("playerCaptionsTracklistRenderer")?.optJSONArray("captionTracks")
		if (tracks != null) for (i in 0 until tracks.length()) {
			val t = tracks.optJSONObject(i) ?: continue
			val base = t.optString("baseUrl")
			if (base.isEmpty()) continue
			val uri = Uri.parse(base)
			val b = uri.buildUpon().clearQuery()
			for (name in uri.queryParameterNames) if (name != "fmt") b.appendQueryParameter(name, uri.getQueryParameter(name))
			b.appendQueryParameter("fmt", "vtt")
			captions.add(Caption(b.build().toString(), t.optString("languageCode"), Parse.text(t.opt("name")), t.optString("kind") == "asr", t.optBoolean("isTranslatable", true)))
		}
		val storyboard = j.optJSONObject("storyboards")?.optJSONObject("playerStoryboardSpecRenderer")?.optString("spec")?.ifEmpty { null }
		return StreamInfo(
			videoId,
			vd?.optString("title").orEmpty(),
			vd?.optString("author").orEmpty(),
			vd?.optString("channelId").orEmpty(),
			vd?.optString("shortDescription").orEmpty(),
			vd?.optString("lengthSeconds")?.toLongOrNull() ?: 0L,
			vd?.optString("viewCount")?.toLongOrNull() ?: 0L,
			vd?.optBoolean("isLive") == true,
			sd?.optString("hlsManifestUrl")?.ifEmpty { null },
			videos,
			audios,
			captions,
			storyboard,
			client,
		)
	}

	private fun esc(s: String): String = s.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;")

	/**
	 * A DASH manifest (what YouTube's own players read) for the chosen pictures and one sound, so the player
	 * fetches exactly the parts it needs and can switch picture sizes as it goes.
	 */
	fun manifest(info: StreamInfo, videos: List<Format>, audio: Format): String {
		val seconds = info.durationMs / 1000.0
		val sb = StringBuilder()
		sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
		sb.append("<MPD xmlns=\"urn:mpeg:dash:schema:mpd:2011\" profiles=\"urn:mpeg:dash:profile:isoff-on-demand:2011\" type=\"static\" ")
		sb.append("minBufferTime=\"PT1.5S\" mediaPresentationDuration=\"PT").append(String.format(java.util.Locale.US, "%.3f", seconds)).append("S\">\n")
		sb.append("<Period>\n")
		val byMime = videos.groupBy { it.mime }
		var setId = 0
		for ((mime, list) in byMime) {
			sb.append("<AdaptationSet id=\"").append(setId++).append("\" contentType=\"video\" mimeType=\"").append(mime).append("\" subsegmentAlignment=\"true\">\n")
			for (f in list.sortedBy { it.height }) representation(sb, f, true)
			sb.append("</AdaptationSet>\n")
		}
		sb.append("<AdaptationSet id=\"").append(setId).append("\" contentType=\"audio\" mimeType=\"").append(audio.mime).append("\" subsegmentAlignment=\"true\"")
		audio.audioTrackId?.substringBefore('.')?.let { sb.append(" lang=\"").append(esc(it)).append("\"") }
		sb.append(">\n")
		representation(sb, audio, false)
		sb.append("</AdaptationSet>\n</Period>\n</MPD>\n")
		return sb.toString()
	}

	private fun representation(sb: StringBuilder, f: Format, video: Boolean) {
		sb.append("<Representation id=\"").append(f.itag).append("\" codecs=\"").append(esc(f.codecs)).append("\" bandwidth=\"").append(maxOf(1, f.bitrate)).append("\"")
		if (video) {
			sb.append(" width=\"").append(f.width).append("\" height=\"").append(f.height).append("\"")
			if (f.fps > 0) sb.append(" frameRate=\"").append(f.fps).append("\"")
		} else if (f.sampleRate > 0) {
			sb.append(" audioSamplingRate=\"").append(f.sampleRate).append("\"")
		}
		sb.append(">\n")
		if (!video) {
			sb.append("<AudioChannelConfiguration schemeIdUri=\"urn:mpeg:dash:23003:3:audio_channel_configuration:2011\" value=\"").append(f.channels).append("\"/>\n")
		}
		sb.append("<BaseURL>").append(esc(f.url)).append("</BaseURL>\n")
		sb.append("<SegmentBase indexRange=\"").append(f.indexStart).append('-').append(f.indexEnd).append("\">")
		sb.append("<Initialization range=\"").append(f.initStart).append('-').append(f.initEnd).append("\"/></SegmentBase>\n")
		sb.append("</Representation>\n")
	}
}
