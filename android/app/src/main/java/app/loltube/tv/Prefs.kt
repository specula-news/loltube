package app.loltube.tv

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

/** Loltube's settings. */
class Prefs(context: Context) {
	private val sp: SharedPreferences = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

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
		get() = str("captionLang", "en")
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

	// ── The YouTube app on a phone (this TV only) ──
	/** Its Cast button shows this TV. */
	var cast: Boolean
		get() = bool("cast", true)
		set(v) = putBool("cast", v)

	/** What the phone calls this TV. */
	var castName: String
		get() = str("castName", "").ifBlank { "LolTube" }
		set(v) = putStr("castName", v.filter { !it.isISOControl() }.trim().take(30))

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

	/** The card size on one grid page (Newest uploads, Subscriptions…): -1 = the same as [cardSize]. */
	fun pageCardSize(page: String): Int = int("cardSize_$page", -1).coerceIn(-1, 3)

	fun setPageCardSize(page: String, v: Int) = putInt("cardSize_$page", v.coerceIn(-1, 3))

	/** The selected card is animated (off: it only grows). */
	var shine: Boolean
		get() = bool("shine", true)
		set(v) = putBool("shine", v)

	/** Which animation ([app.loltube.tv.ui.Shine.STYLES]) and how fast ([app.loltube.tv.ui.Shine.SPEEDS], 2 = normal). */
	var shineStyle: Int
		get() = int("shineStyle", 0)
		set(v) = putInt("shineStyle", v)

	var shineSpeed: Int
		get() = int("shineSpeed", 2)
		set(v) = putInt("shineSpeed", v)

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

	/** A small window when a friend goes live on your Li'Server's streaming page. */
	var liveFriends: Boolean
		get() = bool("liveFriends", true)
		set(v) = putBool("liveFriends", v)

	/** The same for the YouTube channels you subscribe to. */
	var liveChannels: Boolean
		get() = bool("liveChannels", true)
		set(v) = putBool("liveChannels", v)

	/** The big banner at the top of Home. */
	var hero: Boolean
		get() = bool("hero", true)
		set(v) = putBool("hero", v)

	var hideShorts: Boolean
		get() = bool("hideShorts", false)
		set(v) = putBool("hideShorts", v)

	// ── Look: colours, sizes, where things are ──
	/** Accent colour: index into [ACCENTS]. */
	var accent: Int
		get() = int("accent", 0)
		set(v) = putInt("accent", v)

	/** Text size in percent. */
	var textScale: Int
		get() = int("textScale", 100)
		set(v) = putInt("textScale", v)

	/** Card corner rounding in dp. */
	var cardRadius: Int
		get() = int("cardRadius", 12)
		set(v) = putInt("cardRadius", v)

	/** The ring around the selected card, in dp. */
	var ringWidth: Int
		get() = int("ringWidth", 4)
		set(v) = putInt("ringWidth", v)

	/** "on": the title written on the picture (Lolflix); "under": below the picture. */
	var cardText: String
		get() = str("cardText", "on")
		set(v) = putStr("cardText", v)

	var cardChannel: Boolean
		get() = bool("cardChannel", true)
		set(v) = putBool("cardChannel", v)

	/** Views and when it was uploaded. */
	var cardInfo: Boolean
		get() = bool("cardInfo", true)
		set(v) = putBool("cardInfo", v)

	var cardDuration: Boolean
		get() = bool("cardDuration", true)
		set(v) = putBool("cardDuration", v)

	/** Space between rows: 0 compact, 1 normal, 2 roomy. */
	var rowSpacing: Int
		get() = int("rowSpacing", 1)
		set(v) = putInt("rowSpacing", v)

	/** Home banner height: 0 small, 1 medium, 2 large. */
	var bannerSize: Int
		get() = int("bannerSize", 1)
		set(v) = putInt("bannerSize", v)

	/** Seconds before the banner shows the next video (0 = it doesn't turn by itself). */
	var bannerSeconds: Int
		get() = int("bannerSeconds", 10)
		set(v) = putInt("bannerSeconds", v)

	/** The selected video's picture faded behind the pages. */
	var backdrop: Boolean
		get() = bool("backdrop", true)
		set(v) = putBool("backdrop", v)

	/** How strongly, in percent. */
	var backdropStrength: Int
		get() = int("backdropStrength", 42)
		set(v) = putInt("backdropStrength", v)

	/** "top" (Lolflix's buttons on top) or "left" (a sidebar). */
	var navPosition: String
		get() = str("navPosition", "top")
		set(v) = putStr("navPosition", v)

	/** Names next to the menu icons. */
	var navLabels: Boolean
		get() = bool("navLabels", true)
		set(v) = putBool("navLabels", v)

	/** The pages in the menu, in this order (Search and Settings are always there). */
	var navOrder: List<String>
		get() = list("navOrder").ifEmpty { listOf("home", "subscriptions", "newest", "library") }
		set(v) = putList("navOrder", v)

	var navHidden: List<String>
		get() = list("navHidden")
		set(v) = putList("navHidden", v)

	/** Menu size: 0 slim, 1 small, 2 medium, 3 large (the old size). */
	var navSize: Int
		get() = int("navSize", 1).coerceIn(0, 3)
		set(v) = putInt("navSize", v)

	/** Space between the menu and the page: 0 none, 1 small, 2 normal (the old space). */
	var pageGap: Int
		get() = int("pageGap", 1).coerceIn(0, 2)
		set(v) = putInt("pageGap", v)

	/** Where you locked the preview last, in thousandths of the way across and down the screen; -1 = under the row. */
	var previewX: Int
		get() = int("previewX", -1)
		set(v) = putInt("previewX", v)

	var previewY: Int
		get() = int("previewY", -1)
		set(v) = putInt("previewY", v)

	/** How wide you made the preview, in thousandths of the screen; -1 = as [previewSize] says. */
	var previewWidth: Int
		get() = int("previewWidth", -1)
		set(v) = putInt("previewWidth", v)

	/** Preview box size: 0 as the cards, 1 a tenth bigger, 2 as big as there is room for. (Your own: [previewWidth].) */
	var previewSize: Int
		get() = int("previewSize", 1)
		set(v) = putInt("previewSize", v)

	/** Home rows you moved, by title (first = top). */
	var rowOrder: List<String>
		get() = list("rowOrder")
		set(v) = putList("rowOrder", v)

	/** Home rows you hid, by title. */
	var hiddenRows: List<String>
		get() = list("hiddenRows")
		set(v) = putList("hiddenRows", v)

	/** Rows you chose to see although they would be hidden (YouTube's adverts, and new ones with [hideNewRows]), by title. */
	var keptRows: List<String>
		get() = list("keptRows")
		set(v) = putList("keptRows", v)

	/** YouTube makes up rows with new names all the time: hidden, unless you tick them. */
	var hideNewRows: Boolean
		get() = bool("hideNewRows", false)
		set(v) = putBool("hideNewRows", v)

	/** Subjects that are off in Discovery (the keys of [app.loltube.tv.yt.Discover.TOPICS]). */
	var discoverOff: List<String>
		get() = list("discoverOff")
		set(v) = putList("discoverOff", v)

	/** Channels you don't want to see: "id|name" (either may be empty). */
	var hiddenChannels: List<String>
		get() = list("hiddenChannels")
		set(v) = putList("hiddenChannels", v)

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
		/** The settings file (Li'Server can keep a copy of it, see [LiSync]). */
		const val FILE = "loltube_native"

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

		/** Accent colours: name to colour. */
		val ACCENTS = listOf(
			"Lolish amber" to 0xFFF0A63A.toInt(),
			"Orange" to 0xFFFF8A3D.toInt(),
			"Red" to 0xFFFF6B6B.toInt(),
			"Pink" to 0xFFFF7AB6.toInt(),
			"Purple" to 0xFFB794F6.toInt(),
			"Blue" to 0xFF6CB4FF.toInt(),
			"Teal" to 0xFF4FD1C5.toInt(),
			"Green" to 0xFF8ED3A2.toInt(),
			"White" to 0xFFF5EDDD.toInt(),
		)
		val STYLE_KEYS = listOf("accent", "textScale", "cardSize", "cardRadius", "ringWidth", "focusZoom", "shine", "shineStyle", "shineSpeed", "cardText", "cardChannel", "cardInfo", "cardDuration", "rowSpacing", "hideShorts")
		val LAYOUT_KEYS = listOf("navPosition", "navSize", "pageGap", "navLabels", "navOrder", "navHidden", "showClock", "backdrop", "backdropStrength", "startPage")
		val HOME_KEYS = listOf("hero", "bannerSize", "bannerSeconds", "previews", "previewDelay", "previewSound", "previewSize", "previewX", "previewY", "previewWidth", "liveFriends", "liveChannels", "rowOrder", "hiddenRows", "keptRows", "hideNewRows", "discoverOff")
	}
}
