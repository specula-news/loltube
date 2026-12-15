package app.loltube.tv.yt

/**
 * YouTube's seek previews ("storyboards"): sheets of small pictures taken every few seconds. The spec comes with the
 * streams: "https://i.ytimg.com/sb/ID/storyboard3_L$L/$N.jpg?sqp=…|48#27#100#10#10#0#default#rs$…|160#90#…".
 * Each level after the first "|" is width#height#count#columns#rows#interval-ms#name#signature; the last is the sharpest.
 */
class Storyboard private constructor(
	private val base: String,
	private val level: Int,
	private val count: Int,
	private val cols: Int,
	private val rows: Int,
	private val intervalMs: Long,
	private val name: String,
	private val sigh: String,
	private val durationMs: Long,
) {
	/** One preview: the sheet's address and where the picture sits on it. */
	class Frame(val url: String, val col: Int, val row: Int, val cols: Int, val rows: Int)

	fun frame(posMs: Long): Frame? {
		if (count <= 0 || cols <= 0 || rows <= 0) return null
		val index = (if (intervalMs > 0) posMs / intervalMs else if (durationMs > 0) posMs * count / durationMs else 0L)
			.toInt().coerceIn(0, count - 1)
		val perSheet = cols * rows
		val sheet = index / perSheet
		val k = index % perSheet
		val file = name.replace("\$M", sheet.toString())
		var url = base.replace("\$L", level.toString()).replace("\$N", file)
		if (sigh.isNotEmpty()) url += (if (url.contains('?')) "&" else "?") + "sigh=" + sigh
		return Frame(url, k % cols, k / cols, cols, rows)
	}

	companion object {
		fun parse(spec: String?, durationMs: Long): Storyboard? {
			if (spec.isNullOrBlank()) return null
			val parts = spec.split('|')
			if (parts.size < 2 || !parts[0].startsWith("http")) return null
			val levels = parts.drop(1).map { it.split('#') }
			// The sharpest level that has sheets ("M$M" names), not the single "default" picture.
			val i = levels.indices.lastOrNull { levels[it].size >= 8 && levels[it][6] != "default" } ?: return null
			val l = levels[i]
			return Storyboard(
				base = parts[0],
				level = i,
				count = l[2].toIntOrNull() ?: return null,
				cols = l[3].toIntOrNull() ?: return null,
				rows = l[4].toIntOrNull() ?: return null,
				intervalMs = l[5].toLongOrNull() ?: 0L,
				name = l[6],
				sigh = l[7],
				durationMs = durationMs,
			)
		}
	}
}
