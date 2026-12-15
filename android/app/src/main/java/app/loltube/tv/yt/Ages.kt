package app.loltube.tv.yt

/** How long ago something was uploaded, read from YouTube's text ("3 hours ago", "för 3 timmar sedan"). */
object Ages {
	private val UNIT = Regex(
		"(\\d+)\\s*(seconds?|secs?|sekund\\w*|minutes?|mins?|minut\\w*|hours?|hrs?|timm\\w*|tim\\b|days?|dag\\w*|weeks?|veck\\w*|months?|månad\\w*|years?|år)",
		RegexOption.IGNORE_CASE,
	)

	/** Seconds ago, or null when the text doesn't say. */
	fun secondsAgo(text: String): Long? {
		val t = text.lowercase()
		if (t.contains("just now") || t.contains("nyss")) return 0
		if (t.contains("yesterday") || t.contains("igår") || t.contains("i går")) return 86_400
		val m = UNIT.find(t) ?: return null
		val n = m.groupValues[1].toLongOrNull() ?: return null
		val unit = m.groupValues[2]
		val seconds = when {
			unit.startsWith("sec") || unit.startsWith("sek") -> 1L
			unit.startsWith("min") -> 60L
			unit.startsWith("h") || unit.startsWith("tim") -> 3_600L
			unit.startsWith("da") -> 86_400L
			unit.startsWith("w") || unit.startsWith("veck") -> 604_800L
			unit.startsWith("mon") || unit.startsWith("mån") -> 2_592_000L
			unit.startsWith("y") || unit.startsWith("år") -> 31_536_000L
			else -> return null
		}
		return n * seconds
	}

	/** Newest first; cards that don't say when keep their place after the dated ones. */
	fun newestFirst(items: List<Item>): List<Item> =
		items.withIndex().sortedWith(compareBy({ secondsAgo(it.value.meta) ?: Long.MAX_VALUE }, { it.index })).map { it.value }
}
