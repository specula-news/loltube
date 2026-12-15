package app.loltube.tv.yt

/** How long ago something was uploaded, read from YouTube's text ("3 hours ago", "för 3 timmar sedan"). */
object Ages {
	/** A number and a time unit: "3 hours", "3h", "för 3 timmar", "2 wk", "1 yr". */
	private val UNIT = Regex(
		"(\\d+)\\s*(seconds?|secs?|s|sekund\\w*|sek|minutes?|mins?|minut\\w*|hours?|hrs?|hr|h|timm\\w*|tim|days?|d|dag\\w*|weeks?|wks?|w|veck\\w*|v|months?|mos?|månad\\w*|mån|years?|yrs?|y|år)(?![\\p{L}])",
		RegexOption.IGNORE_CASE,
	)
	private val NOT_AGE = listOf("view", "visning", "watching", "tittar", "video", "subscriber", "prenumerant", "%")
	private val DATED = Regex("ago|sedan|streamed|premiered|sändes|direktsänd|yesterday|igår|i går|just now|nyss", RegexOption.IGNORE_CASE)

	/** Seconds ago, or null when the text doesn't say. Looks at the part that says when ("3 hours ago"), not the views. */
	fun secondsAgo(text: String): Long? {
		if (text.isBlank()) return null
		val parts = text.split('•', '·', '|').map { it.trim() }.filter { it.isNotEmpty() }
		val part = (parts.firstOrNull { DATED.containsMatchIn(it) }
			?: parts.lastOrNull { p -> NOT_AGE.none { p.contains(it, ignoreCase = true) } }
			?: return null).lowercase()
		if (part.contains("just now") || part.contains("nyss")) return 0
		if (part.contains("yesterday") || part.contains("igår") || part.contains("i går")) return 86_400
		val m = UNIT.find(part) ?: return null
		val n = m.groupValues[1].toLongOrNull() ?: return null
		val unit = m.groupValues[2]
		val seconds = when {
			unit.startsWith("mån") || unit.startsWith("mo") -> 2_592_000L
			unit.startsWith("min") -> 60L
			unit == "s" || unit.startsWith("sec") || unit.startsWith("sek") -> 1L
			unit.startsWith("h") || unit.startsWith("tim") -> 3_600L
			unit.startsWith("d") -> 86_400L
			unit.startsWith("w") || unit.startsWith("veck") || unit == "v" -> 604_800L
			unit.startsWith("y") || unit.startsWith("år") -> 31_536_000L
			else -> return null
		}
		return n * seconds
	}

	/** Newest first; cards that don't say when keep their order after the dated ones. */
	fun newestFirst(items: List<Item>): List<Item> =
		items.withIndex().sortedWith(compareBy({ secondsAgo(it.value.meta) ?: Long.MAX_VALUE }, { it.index })).map { it.value }
}
