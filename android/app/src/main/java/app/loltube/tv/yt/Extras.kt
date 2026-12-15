package app.loltube.tv.yt

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

/** A part of a video SponsorBlock knows about. */
class Segment(val startMs: Long, val endMs: Long, val category: String, val action: String, val uuid: String)

/** SponsorBlock (sponsor.ajay.app): sponsor reads, intros, "like and subscribe"… marked by viewers. */
object SponsorBlock {
	val CATEGORIES = linkedMapOf(
		"sponsor" to "Sponsor",
		"selfpromo" to "Self promotion",
		"interaction" to "Like / subscribe reminder",
		"intro" to "Intro",
		"outro" to "Endcards / credits",
		"preview" to "Preview / recap",
		"music_offtopic" to "Non-music part (music videos)",
		"filler" to "Filler / tangent",
	)

	/** Background thread. Empty when there are none (or SponsorBlock can't be reached). */
	fun segments(videoId: String, categories: Collection<String>): List<Segment> {
		if (categories.isEmpty()) return emptyList()
		return try {
			val cats = JSONArray(categories.toList()).toString()
			val url = "https://sponsor.ajay.app/api/skipSegments?videoID=" + URLEncoder.encode(videoId, "UTF-8") +
				"&categories=" + URLEncoder.encode(cats, "UTF-8")
			val a = Http.get(url, mapOf("User-Agent" to "Loltube"), 8_000)
			if (!a.ok) return emptyList()
			val arr = a.jsonArray()
			val out = ArrayList<Segment>()
			for (i in 0 until arr.length()) {
				val o = arr.optJSONObject(i) ?: continue
				val seg = o.optJSONArray("segment") ?: continue
				val s = (seg.optDouble(0, -1.0) * 1000).toLong()
				val e = (seg.optDouble(1, -1.0) * 1000).toLong()
				if (s < 0 || e <= s) continue
				out.add(Segment(s, e, o.optString("category"), o.optString("actionType", "skip"), o.optString("UUID")))
			}
			out.sortedBy { it.startMs }
		} catch (e: Exception) {
			emptyList()
		}
	}

	/** Tells SponsorBlock a segment was skipped (its counter of time saved). */
	fun viewed(uuid: String) {
		try {
			Http.request("POST", "https://sponsor.ajay.app/api/viewedVideoSponsorTime?UUID=" + URLEncoder.encode(uuid, "UTF-8"), "", mapOf("User-Agent" to "Loltube"), 8_000)
		} catch (e: Exception) {
			// only a counter
		}
	}
}

/** DeArrow (dearrow.ajay.app): honest titles chosen by viewers instead of clickbait. */
object DeArrow {
	private val cache = ConcurrentHashMap<String, String>()
	private const val NONE = "\u0000"

	/** The cached title, or null when unknown yet or there is none. */
	fun cached(videoId: String): String? = cache[videoId]?.takeIf { it != NONE }

	fun known(videoId: String): Boolean = cache.containsKey(videoId)

	/** Background thread. */
	fun title(videoId: String): String? {
		cache[videoId]?.let { return it.takeIf { t -> t != NONE } }
		val title = try {
			val a = Http.get("https://sponsor.ajay.app/api/branding?videoID=" + URLEncoder.encode(videoId, "UTF-8"), mapOf("User-Agent" to "Loltube"), 8_000)
			if (!a.ok) null else {
				val titles = a.json().optJSONArray("titles")
				var best: String? = null
				if (titles != null) for (i in 0 until titles.length()) {
					val t = titles.optJSONObject(i) ?: continue
					if (t.optBoolean("original")) continue
					if (t.optInt("votes", 0) < 0 && !t.optBoolean("locked")) continue
					best = t.optString("title").replace(Regex("^>\\s*"), "").trim().ifEmpty { null }
					if (best != null) break
				}
				best
			}
		} catch (e: Exception) {
			null
		}
		cache[videoId] = title ?: NONE
		return title
	}
}

/**
 * Tells YouTube what you watched, so History, "continue watching" and recommendations follow what you play in
 * Loltube (the same reports YouTube's TV app sends). Best effort: playback never waits for it.
 */
class Watching private constructor(private val playbackUrl: String, private val watchtimeUrl: String?) {
	private val cpn: String = buildString {
		val chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
		val r = java.util.Random()
		repeat(16) { append(chars[r.nextInt(chars.length)]) }
	}
	private var lastSec = 0.0
	private var started = false

	private fun ping(base: String, extra: String) {
		try {
			val token = Auth.token() ?: return
			val url = base + (if (base.contains('?')) "&" else "?") + "ver=2&c=TVHTML5&cver=${InnerTube.TV_VERSION}&cpn=$cpn$extra"
			Http.get(url, mapOf("User-Agent" to InnerTube.TV_UA, "Authorization" to "Bearer $token"), 8_000)
		} catch (e: Exception) {
			// history is nice to have
		}
	}

	/** Background thread: once when playing starts. */
	fun started(positionSec: Double) {
		if (started) return
		started = true
		lastSec = positionSec
		ping(playbackUrl, "&cmt=${fmt(positionSec)}")
	}

	/** Background thread: every half minute or so while playing, and when leaving. */
	fun progress(positionSec: Double, lengthSec: Double) {
		val url = watchtimeUrl ?: return
		val st = lastSec
		lastSec = positionSec
		ping(url, "&st=${fmt(st)}&et=${fmt(positionSec)}&cmt=${fmt(positionSec)}&len=${fmt(lengthSec)}&state=playing")
	}

	private fun fmt(v: Double): String = String.format(java.util.Locale.US, "%.3f", v)

	companion object {
		/** Background thread. Null when signed out or YouTube gives no report addresses. */
		fun start(videoId: String): Watching? {
			if (!Auth.signedIn) return null
			return try {
				val j = InnerTube.post("player", JSONObject().put("videoId", videoId).put("contentCheckOk", true).put("racyCheckOk", true))
				val pt = j.optJSONObject("playbackTracking") ?: return null
				val playback = pt.optJSONObject("videostatsPlaybackUrl")?.optString("baseUrl")?.ifEmpty { null } ?: return null
				val watchtime = pt.optJSONObject("videostatsWatchtimeUrl")?.optString("baseUrl")?.ifEmpty { null }
				Watching(playback, watchtime)
			} catch (e: Exception) {
				null
			}
		}
	}
}
