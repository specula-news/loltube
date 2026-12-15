package app.loltube.tv

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

/** Loltube's settings. */
class Prefs(context: Context) {
	private val sp: SharedPreferences = context.getSharedPreferences("loltube_native", Context.MODE_PRIVATE)

	private fun str(key: String, def: String): String = sp.getString(key, null) ?: def
	private fun putStr(key: String, v: String) = sp.edit().putString(key, v).apply()
	private fun bool(key: String, def: Boolean): Boolean = sp.getBoolean(key, def)
	private fun putBool(key: String, v: Boolean) = sp.edit().putBoolean(key, v).apply()
	private fun int(key: String, def: Int): Int = sp.getInt(key, def)
	private fun putInt(key: String, v: Int) = sp.edit().putInt(key, v).apply()

	// ── Start ──
	/** "home", "subscriptions" or "newest". */
	var startPage: String
		get() = str("startPage", "home")
		set(v) = putStr("startPage", v)

	// ── Playback ──
	/** Tallest picture to play; 0 = the best this TV plays. */
	var maxHeight: Int
		get() = int("maxHeight", 0)
		set(v) = putInt("maxHeight", v)

	/** "auto" (the best the TV's chip plays), "av01", "vp09" or "avc1". */
	var codec: String
		get() = str("codec", "auto")
		set(v) = putStr("codec", v)

	/** Keep the chosen size instead of letting the player go lower when the network is slow. */
	var keepQuality: Boolean
		get() = bool("keepQuality", true)
		set(v) = putBool("keepQuality", v)

	/** HDR videos in HDR when the TV supports it. */
	var hdr: Boolean
		get() = bool("hdr", true)
		set(v) = putBool("hdr", v)

	/** Speed in percent (100 = normal). */
	var speed: Int
		get() = int("speed", 100)
		set(v) = putInt("speed", v)

	var captions: Boolean
		get() = bool("captions", false)
		set(v) = putBool("captions", v)

	/** Preferred subtitle language ("" = the video's own). */
	var captionLang: String
		get() = str("captionLang", "")
		set(v) = putStr("captionLang", v)

	/** Subtitle size in percent. */
	var captionSize: Int
		get() = int("captionSize", 100)
		set(v) = putInt("captionSize", v)

	var autoplay: Boolean
		get() = bool("autoplay", true)
		set(v) = putBool("autoplay", v)

	var autoplaySeconds: Int
		get() = int("autoplaySeconds", 8)
		set(v) = putInt("autoplaySeconds", v)

	var seekSeconds: Int
		get() = int("seekSeconds", 10)
		set(v) = putInt("seekSeconds", v)

	// ── SponsorBlock / DeArrow ──
	var sponsorBlock: Boolean
		get() = bool("sponsorBlock", true)
		set(v) = putBool("sponsorBlock", v)

	/** "skip", "show" (mark on the timeline only) or "off". */
	fun sbMode(category: String): String = str("sb_$category", SB_DEFAULTS[category] ?: "off")

	fun setSbMode(category: String, mode: String) = putStr("sb_$category", mode)

	var sbToast: Boolean
		get() = bool("sbToast", true)
		set(v) = putBool("sbToast", v)

	var deArrow: Boolean
		get() = bool("deArrow", true)
		set(v) = putBool("deArrow", v)

	// ── Look ──
	/** Card size: 0 small … 3 huge. */
	var cardSize: Int
		get() = int("cardSize", 1)
		set(v) = putInt("cardSize", v)

	/** How much the selected card grows, in percent. */
	var focusZoom: Int
		get() = int("focusZoom", 110)
		set(v) = putInt("focusZoom", v)

	var showClock: Boolean
		get() = bool("showClock", true)
		set(v) = putBool("showClock", v)

	/** A preview with sound of the selected video after a few seconds (Home banner and cards). */
	var previews: Boolean
		get() = bool("previews", true)
		set(v) = putBool("previews", v)

	var previewDelay: Int
		get() = int("previewDelay", 5)
		set(v) = putInt("previewDelay", v)

	var previewSound: Boolean
		get() = bool("previewSound", true)
		set(v) = putBool("previewSound", v)

	/** The big banner at the top of Home. */
	var hero: Boolean
		get() = bool("hero", true)
		set(v) = putBool("hero", v)

	var hideShorts: Boolean
		get() = bool("hideShorts", false)
		set(v) = putBool("hideShorts", v)

	/** Home rows you moved, by title (first = top). */
	var rowOrder: List<String>
		get() = list("rowOrder")
		set(v) = putList("rowOrder", v)

	/** Home rows you hid, by title. */
	var hiddenRows: List<String>
		get() = list("hiddenRows")
		set(v) = putList("hiddenRows", v)

	private fun list(key: String): List<String> = try {
		val a = JSONArray(str(key, "[]"))
		(0 until a.length()).map { a.optString(it) }.filter { it.isNotEmpty() }
	} catch (e: Exception) {
		emptyList()
	}

	private fun putList(key: String, v: List<String>) = putStr(key, JSONArray(v).toString())

	// ── Updates ──
	var autoUpdate: Boolean
		get() = bool("autoUpdate", true)
		set(v) = putBool("autoUpdate", v)

	/** Your Li'Server's address for updates ("" = the one Lolflix uses, see [UpdateServer]). */
	var updateServer: String
		get() = str("updateServer", "")
		set(v) = putStr("updateServer", v.trim())

	var lastUpdateCheck: Long
		get() = sp.getLong("lastUpdateCheck", 0)
		set(v) = sp.edit().putLong("lastUpdateCheck", v).apply()

	var searchHistory: List<String>
		get() = list("searchHistory")
		set(v) = putList("searchHistory", v.take(20))

	/** Settings › one section › "Reset": puts its keys back to how they were at the start. */
	fun reset(keys: Collection<String>) {
		val e = sp.edit()
		for (k in keys) e.remove(k)
		e.apply()
	}

	companion object {
		val SB_DEFAULTS = mapOf(
			"sponsor" to "skip",
			"selfpromo" to "show",
			"interaction" to "skip",
			"intro" to "show",
			"outro" to "show",
			"preview" to "show",
			"music_offtopic" to "skip",
			"filler" to "off",
		)
		val PLAYBACK_KEYS = listOf("maxHeight", "codec", "keepQuality", "hdr", "speed", "captions", "captionLang", "captionSize", "autoplay", "autoplaySeconds", "seekSeconds")
		val SB_KEYS = listOf("sponsorBlock", "sbToast", "deArrow") + SB_DEFAULTS.keys.map { "sb_$it" }
		val LOOK_KEYS = listOf("cardSize", "focusZoom", "showClock", "hideShorts", "rowOrder", "hiddenRows", "startPage", "previews", "previewDelay", "previewSound", "hero")
	}
}
