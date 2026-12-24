package app.loltube.tv.yt

import org.json.JSONObject
import java.io.IOException
import java.util.Locale

/**
 * YouTube's own API ("InnerTube"), asked as YouTube's TV app with your sign-in, the way SmartTube does it.
 * Everything here blocks: call it from a background thread.
 */
object InnerTube {
	const val TV_NAME = "TVHTML5"
	const val TV_VERSION = "7.20250923.13.00"
	const val TV_UA = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown (Unknown, Unknown)"
	private const val API = "https://www.youtube.com/youtubei/v1/"

	@Volatile var visitorData: String? = null

	fun hl(): String = Locale.getDefault().language.ifEmpty { "en" }

	fun gl(): String = Locale.getDefault().country.ifEmpty { "US" }

	private fun tvContext(clientExtra: JSONObject? = null): JSONObject {
		val client = JSONObject()
			.put("clientName", TV_NAME)
			.put("clientVersion", TV_VERSION)
			.put("hl", hl())
			.put("gl", gl())
		visitorData?.let { client.put("visitorData", it) }
		clientExtra?.let { extra -> extra.keys().forEach { k -> client.put(k, extra.get(k)) } }
		return JSONObject().put("client", client)
	}

	/** What YouTube's TV app says about itself when it asks for its Home (SmartTube sends the same). */
	private fun tvAppInfo(): JSONObject = JSONObject()
		.put("tvAppInfo", JSONObject().put("appQuality", "TV_APP_QUALITY_FULL_ANIMATION").put("zylonLeftNav", true))
		.put("webpSupport", false)
		.put("animatedWebpSupport", true)

	/** Sends [body] to [endpoint] ("browse", "search", "next"…) as the TV app; signed in when [auth] and possible. */
	fun post(endpoint: String, body: JSONObject, auth: Boolean = true, clientExtra: JSONObject? = null): JSONObject {
		body.put("context", tvContext(clientExtra))
		var token = if (auth) Auth.token() else null
		for (attempt in 0..1) {
			val headers = HashMap<String, String>()
			headers["User-Agent"] = TV_UA
			headers["X-Youtube-Client-Name"] = "7"
			headers["X-Youtube-Client-Version"] = TV_VERSION
			headers["Origin"] = "https://www.youtube.com"
			headers["Referer"] = "https://www.youtube.com/tv"
			if (token != null) headers["Authorization"] = "Bearer $token"
			val answer = Http.postJson("$API$endpoint?prettyPrint=false", body, headers)
			if (answer.code == 401 && token != null && attempt == 0) {
				Auth.renew(token)
				token = Auth.token()
				continue
			}
			if (!answer.ok) throw IOException("YouTube answered HTTP ${answer.code}")
			val json = answer.json()
			json.optJSONObject("responseContext")?.optString("visitorData")?.takeIf { it.isNotEmpty() }?.let { visitorData = it }
			return json
		}
		throw IOException("YouTube didn't accept the sign-in")
	}

	/** A visitor id for the stream requests (YouTube asks "are you a bot?" without one). */
	fun ensureVisitor() {
		if (visitorData != null) return
		val body = JSONObject().put("browseId", "FEwhat_to_watch")
		post("browse", body, auth = false)
	}

	private val guestLock = Any()
	private var guest: String? = null
	private var guestAt = 0L

	/**
	 * The visitor id of the apps that ask for streams without your sign-in: got once and kept, as every app does.
	 * ([visitorData] is the signed-in TV app's and changes with its every answer. Shown by an app that isn't signed in,
	 * YouTube refused about every other video.) Null when there is none; then it's asked for again next time.
	 */
	fun guestVisitor(): String? = synchronized(guestLock) {
		val now = System.nanoTime()
		guest?.takeIf { now - guestAt < GUEST_NS }?.let { return it }
		val c = Streams.VISIONOS
		val client = JSONObject().put("clientName", c.name).put("clientVersion", c.version).put("hl", hl()).put("gl", gl())
		for ((k, v) in c.extra) client.put(k, v)
		val headers = mapOf(
			"User-Agent" to c.userAgent,
			"X-Youtube-Client-Name" to c.id,
			"X-Youtube-Client-Version" to c.version,
			"Origin" to "https://www.youtube.com",
		)
		try {
			val answer = Http.postJson("${API}visitor_id?prettyPrint=false", JSONObject().put("context", JSONObject().put("client", client)), headers, 5_000)
			val id = if (answer.ok) answer.json().optJSONObject("responseContext")?.optString("visitorData").orEmpty() else ""
			if (id.isEmpty()) throw IOException("YouTube answered HTTP ${answer.code}")
			guest = id
			guestAt = now
		} catch (e: Exception) {
			app.loltube.tv.Diag.log("no visitor id: ${e.message}")
		}
		guest
	}

	private const val GUEST_NS = 12 * 3600 * 1_000_000_000L

	fun browse(browseId: String, params: String? = null): JSONObject {
		val body = JSONObject().put("browseId", browseId)
		if (!params.isNullOrEmpty()) body.put("params", params)
		return post("browse", body)
	}

	fun more(token: String): JSONObject = post("browse", JSONObject().put("continuation", token))

	/** Home exactly as YouTube's TV app asks for it (as SmartTube and youtube.com/tv do): its rows, as YouTube sends them. */
	fun home(): JSONObject = post("browse", JSONObject().put("browseId", "default"), clientExtra = tvAppInfo())

	/** More of [home]: the next rows, or more videos of one row. */
	fun homeMore(token: String): JSONObject = post("browse", JSONObject().put("continuation", token), clientExtra = tvAppInfo())

	fun search(query: String): JSONObject = post("search", JSONObject().put("query", query))

	fun searchMore(token: String): JSONObject = post("search", JSONObject().put("continuation", token))

	fun next(videoId: String, playlistId: String? = null): JSONObject {
		val body = JSONObject().put("videoId", videoId)
		if (!playlistId.isNullOrEmpty()) body.put("playlistId", playlistId)
		return post("next", body)
	}

	/** Search suggestions while typing. */
	fun suggestions(query: String): List<String> {
		if (query.isBlank()) return emptyList()
		val url = "https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&hl=${hl()}&gl=${gl()}&q=" +
			java.net.URLEncoder.encode(query, "UTF-8")
		val body = Http.get(url, mapOf("User-Agent" to TV_UA), 8_000).body
		val start = body.indexOf('[')
		val end = body.lastIndexOf(']')
		if (start < 0 || end <= start) return emptyList()
		val arr = org.json.JSONArray(body.substring(start, end + 1))
		val list = arr.optJSONArray(1) ?: return emptyList()
		val out = ArrayList<String>()
		for (i in 0 until list.length()) {
			val e = list.opt(i)
			val s = when (e) {
				is org.json.JSONArray -> e.optString(0)
				is String -> e
				else -> ""
			}
			if (s.isNotBlank()) out.add(s)
		}
		return out
	}
}
