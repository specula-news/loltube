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
class Client(val name: String, val version: String, val id: String, val userAgent: String, val extra: Map<String, Any>, val auth: Boolean = false)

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
	/** How long YouTube's own app would have shown ads first. YouTube holds the video back for most of that time. */
	val adsMs: Long = 0L,
	/** When YouTube gave the addresses (nanoTime): the wait for the ads counts from here. */
	val at: Long = System.nanoTime(),
) {
	/**
	 * True while a refusal (HTTP 403) may only mean "not yet": YouTube lets the TV app's addresses go some seconds after
	 * its answer, when most of the ads would have been over.
	 */
	fun early(): Boolean = System.nanoTime() - at < (adsMs + 2_000L).coerceIn(6_000L, 17_000L) * 1_000_000L

	val durationMs: Long get() = audios.firstOrNull { it.durationMs > 0 }?.durationMs ?: (lengthSec * 1000)

	fun withFormats(v: List<Format>, a: List<Format>): StreamInfo =
		StreamInfo(videoId, title, author, channelId, description, lengthSec, viewCount, isLive, hlsUrl, v, a, captions, storyboard, client, adsMs, at)

	fun withCaptions(c: List<Caption>): StreamInfo =
		StreamInfo(videoId, title, author, channelId, description, lengthSec, viewCount, isLive, hlsUrl, videos, audios, c, storyboard, client, adsMs, at)
}

/**
 * Gets the stream files from YouTube's phone apps (Android first, then iPhone), which hand them out as plain
 * addresses up to 4K and 8K. They play in Loltube's own player with the TV's video chip, not in a web page.
 */
object Streams {
	/**
	 * YouTube's visionOS app (Apple Vision Pro): plain stream addresses up to 4K, no challenge to answer and, like
	 * yt-dlp's default clients, no "PO token" needed, so the streams play to the end and can be skipped through.
	 */
	val VISIONOS = Client(
		"VISIONOS", "1.02", "101",
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
		mapOf("deviceMake" to "Apple", "deviceModel" to "RealityDevice17,1", "osName" to "visionOS", "osVersion" to "26.5.23O471"),
	)

	/** YouTube's TV app as on a Samsung TV (yt-dlp's other default): needs the player challenge answered ([Ejs]). */
	val TV_SAMSUNG = Client(
		"TVHTML5", "5.20260707", "7",
		"Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1",
		mapOf("deviceMake" to "Samsung", "deviceModel" to "UKS9800", "osName" to "Tizen", "osVersion" to "2.4.0"),
	)

	/** The same TV app signed in with your account, the way YouTube's own TV app asks (tried first). */
	val TV_SAMSUNG_AUTH = Client(TV_SAMSUNG.name, TV_SAMSUNG.version, TV_SAMSUNG.id, TV_SAMSUNG.userAgent, TV_SAMSUNG.extra, auth = true)

	/** The simple TV app: streams need a "PO token", so they stop after about a minute. */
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

	/**
	 * Clients whose stream addresses YouTube refused (HTTP 403) while playing, and when. YouTube now and then starts
	 * wanting a "PO token" from a client: its streams then stop after about a minute. Such a client is asked last for
	 * the next 3 days, so the next videos start with one that plays the whole way (no reload after a minute). When it
	 * happens again after that: 6 days, 12, and so on up to a month (each new try costs a video that stops once).
	 */
	private fun cutOffs(): android.content.SharedPreferences? =
		if (::appContext.isInitialized) appContext.getSharedPreferences("streams", android.content.Context.MODE_PRIVATE) else null

	fun cutOff(key: String) {
		val sp = cutOffs() ?: return
		if (recentlyCutOff(key)) {
			sp.edit().putLong("cut:$key", System.currentTimeMillis()).apply() // still the same time around
			return
		}
		sp.edit().putLong("cut:$key", System.currentTimeMillis()).putInt("cuts:$key", (sp.getInt("cuts:$key", 0) + 1).coerceAtMost(10)).apply()
	}

	/** True while YouTube stops visionOS's streams after a minute, as far as we know. */
	fun fastIsCutShort(): Boolean = recentlyCutOff(key(VISIONOS))

	/**
	 * Goes on through the TV app where YouTube stops the fast one. Null for streams that need no such thing (another app
	 * gave them, or the video is live).
	 */
	fun relay(si: StreamInfo, without: Set<String> = emptySet()): Relay? {
		if (si.client !== VISIONOS || si.isLive) return null
		return Relay(si, { app.loltube.tv.Diag.log("${si.videoId}: $it") }) { load(si.videoId, without + key(VISIONOS)) }
			.apply { onCutOff = { cutOff(key(VISIONOS)) } }
	}

	private fun recentlyCutOff(key: String): Boolean {
		val sp = cutOffs() ?: return false
		val at = sp.getLong("cut:$key", 0L)
		val days = (3 shl (sp.getInt("cuts:$key", 1) - 1).coerceIn(0, 4)).coerceAtMost(30)
		return at > 0 && System.currentTimeMillis() - at < days * 86_400_000L
	}

	/** A client that played a whole video again: no longer asked last. */
	fun playedThrough(key: String) {
		if (recentlyCutOff(key)) cutOffs()?.edit()?.remove("cut:$key")?.apply()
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
		if (needsSolver(client)) {
			body.put("playbackContext", JSONObject().put("contentPlaybackContext", JSONObject().put("signatureTimestamp", Ejs.sts).put("html5Preference", "HTML5_PREF_WANTS")))
		}
		val headers = HashMap<String, String>()
		headers["User-Agent"] = client.userAgent
		headers["X-Youtube-Client-Name"] = client.id
		headers["X-Youtube-Client-Version"] = client.version
		headers["Origin"] = "https://www.youtube.com"
		InnerTube.visitorData?.let { headers["X-Goog-Visitor-Id"] = it }
		var token: String? = null
		if (client.auth) {
			token = Auth.token() ?: throw IOException("not signed in")
			headers["Referer"] = "https://www.youtube.com/tv"
		}
		for (attempt in 0..1) {
			if (token != null) headers["Authorization"] = "Bearer $token"
			val answer = Http.postJson("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", body, headers)
			if (answer.code == 401 && token != null && attempt == 0) {
				Auth.renew(token)
				token = Auth.token() ?: throw IOException("sign-in expired")
				continue
			}
			if (!answer.ok) throw IOException("YouTube answered HTTP ${answer.code}")
			return answer.json()
		}
		throw IOException("YouTube didn't accept the sign-in")
	}

	/**
	 * Streams for [videoId], asked as YouTube's TV app first (challenges answered by [Ejs]), then as the phone apps.
	 * [exclude]: apps whose streams already failed for this video. Throws with YouTube's reason when none gets any.
	 * Background thread.
	 */
	fun load(videoId: String, exclude: Set<String> = emptySet(), quick: Boolean = false): StreamInfo {
		val problems = ArrayList<String>()
		var firstReason: String? = null
		try {
			InnerTube.ensureVisitor()
		} catch (e: Exception) {
			problems.add("visitor: ${e.message}")
		}
		// yt-dlp's default clients first (no PO token needed), then the ones whose streams stop after a minute.
		// [quick]: the fastest first, whatever happened lately (previews last seconds; the player goes on with [relay]).
		// Otherwise clients cut off after a minute lately go last.
		val clients = listOf(VISIONOS, TV_SAMSUNG_AUTH, TV_SAMSUNG, ANDROID, IOS).filter { !it.auth || Auth.signedIn }
			.let { all -> if (quick) all else all.sortedBy { if (recentlyCutOff(key(it))) 1 else 0 } }
		for (client in clients) {
			if (key(client) in exclude) continue
			val solver = needsSolver(client)
			// The solver timed out a moment ago (it's tried again after two minutes): don't wait for it again.
			if (solver && System.currentTimeMillis() - Ejs.failedAt < 120_000L) {
				problems.add("${key(client)}: solver slow lately")
				continue
			}
			try {
				if (client === TV_SAMSUNG_AUTH) {
					val early = Ahead.take(cardKey(videoId)) // asked for while you were looking at its card
					if (early != null) {
						val info = unlock(early)
						problems.add("${key(client)}: OK, asked ${(System.nanoTime() - early.at) / 1_000_000_000} s before, solver ${"%.1f".format(Ejs.lastSeconds)} s, ads ${early.adsMs / 1000} s")
						lastProblems = problems.joinToString("; ")
						return info
					}
				}
				if (solver) Ejs.ensurePlayer(appContext)
				var j = request(client, videoId)
				var ps = j.optJSONObject("playabilityStatus")
				var status = ps?.optString("status").orEmpty()
				if (solver && status != "OK" && Ejs.outdated()) { // "The page needs to be reloaded": with today's player, then
					Ejs.ensurePlayer(appContext)
					j = request(client, videoId)
					ps = j.optJSONObject("playabilityStatus")
					status = ps?.optString("status").orEmpty()
				}
				if (status != "OK") {
					val reason = ps?.optString("reason").orEmpty().ifEmpty { status }
					if (firstReason == null) firstReason = reason
					problems.add("${key(client)}: $reason")
					continue
				}
				var info = parse(j, videoId, client)
				if (solver) {
					// Live streams play from the phone clients' HLS, as before.
					if (info.isLive) {
						problems.add("${key(client)}: live, the next client plays it")
						continue
					}
					info = unlock(info)
					problems.add("${key(client)}: OK, solver ${"%.1f".format(Ejs.lastSeconds)} s, ads ${info.adsMs / 1000} s")
				} else {
					problems.add("${key(client)}: OK")
				}
				if (info.isLive && info.hlsUrl == null) {
					problems.add("${key(client)}: live without HLS")
					continue
				}
				if (!info.isLive && (info.videos.isEmpty() || info.audios.isEmpty())) {
					problems.add("${key(client)}: no streams")
					continue
				}
				lastProblems = problems.joinToString("; ")
				return info
			} catch (e: Exception) {
				problems.add("${key(client)}: ${e.message}")
			}
		}
		lastProblems = problems.joinToString("; ")
		throw IOException(firstReason ?: ("YouTube's streams didn't work: " + problems.joinToString("; ").take(300)))
	}

	private fun cardKey(videoId: String): String = "card:$videoId"

	/**
	 * The selection rests on a video's card: your signed-in TV app's answer is got already. YouTube holds that app's videos
	 * back for some seconds from its answer on (for the ads it would have shown), so what passes now isn't waited for after
	 * OK. Only the answer: its challenges are solved when it's used ([load]), as the solver takes too much memory for this.
	 */
	fun lookedAt(videoId: String, calm: Boolean = false) {
		if (!Auth.signedIn || videoId.isEmpty() || System.currentTimeMillis() - Ejs.failedAt < 120_000L) return
		Ahead.start(cardKey(videoId), calm) {
			Ejs.ensurePlayer(appContext)
			val j = request(TV_SAMSUNG_AUTH, videoId)
			val status = j.optJSONObject("playabilityStatus")?.optString("status").orEmpty()
			if (status != "OK") throw IOException(status) // (asked again after OK, and then the reason counts)
			val info = parse(j, videoId, TV_SAMSUNG_AUTH)
			if (info.isLive || info.videos.isEmpty() || info.audios.isEmpty()) throw IOException("another app plays it")
			info
		}
	}

	/** The channel of a video ("" when YouTube doesn't say). Background thread. */
	fun channelOf(videoId: String): String {
		if (Auth.signedIn) try {
			Ejs.ensurePlayer(appContext)
			val id = request(TV_SAMSUNG_AUTH, videoId).optJSONObject("videoDetails")?.optString("channelId").orEmpty()
			if (id.isNotEmpty()) return id
		} catch (e: Exception) {
			// the way every video goes, then
		}
		return load(videoId, quick = true).channelId
	}

	/** The clients whose stream addresses carry YouTube's "n" challenge. */
	private fun needsSolver(client: Client): Boolean = client.name.startsWith("TVHTML5")

	/** How a client is named in [load]'s exclude set and in reports. */
	fun key(client: Client): String = client.name + " " + client.version + if (client.auth) " signed in" else ""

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
			adsMs(j),
		)
	}

	/** The ads YouTube's own app would show before the video: until each can be skipped, or its length. */
	private fun adsMs(j: JSONObject): Long {
		var sum = 0L
		fun add(content: JSONObject?) {
			val ad = content?.optJSONObject("instreamVideoAdRenderer") ?: return
			val skip = ad.optString("skipOffsetMilliseconds").toLongOrNull()
			val length = Regex("(?:^|&)length_seconds=(\\d+)").find(ad.optString("playerVars"))?.groupValues?.get(1)?.toLongOrNull()
			sum += skip ?: length?.times(1000) ?: 0L
		}
		fun content(layout: JSONObject?): JSONObject? = layout?.optJSONObject("playerBytesAdLayoutRenderer")?.optJSONObject("renderingContent")
		val places = j.optJSONArray("adPlacements")
		if (places != null) for (i in 0 until places.length()) {
			val p = places.optJSONObject(i)?.optJSONObject("adPlacementRenderer") ?: continue
			val kind = p.optJSONObject("config")?.optJSONObject("adPlacementConfig")?.optString("kind")
			if (kind == "AD_PLACEMENT_KIND_START") add(p.optJSONObject("renderer"))
		}
		val slots = j.optJSONArray("adSlots")
		if (slots != null) for (i in 0 until slots.length()) {
			val s = slots.optJSONObject(i)?.optJSONObject("adSlotRenderer") ?: continue
			if (s.optJSONObject("adSlotMetadata")?.optString("triggerEvent") != "SLOT_TRIGGER_EVENT_BEFORE_CONTENT") continue
			val c = content(s.optJSONObject("fulfillmentContent")?.optJSONObject("fulfilledLayout")) ?: continue
			add(c)
			val several = c.optJSONObject("playerBytesSequentialLayoutRenderer")?.optJSONArray("sequentialLayouts") ?: continue
			for (k in 0 until several.length()) add(content(several.optJSONObject(k)))
		}
		return sum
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
