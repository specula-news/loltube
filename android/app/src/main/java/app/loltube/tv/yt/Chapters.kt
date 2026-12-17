package app.loltube.tv.yt

import org.json.JSONArray
import org.json.JSONObject

/** A chapter of a video: where it starts and its name. */
class Chapter(val startMs: Long, val title: String)

/**
 * A video's chapters: from YouTube's "next" answer (the timeline's chapter marks, or the chapters panel), else from
 * the time stamps in the description ("0:00 Intro" lines). No chapters: an empty list.
 */
object Chapters {
	private val STAMP = Regex("""(?:^|\s|\()((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\)|\s|$)""")

	fun fromNext(json: JSONObject?, durationMs: Long): List<Chapter> {
		if (json == null) return emptyList()
		// 1. The timeline's marks: multiMarkersPlayerBarRenderer.markersMap[].value.chapters[].chapterRenderer
		for (bar in all(json, "multiMarkersPlayerBarRenderer")) {
			val map = bar.optJSONArray("markersMap") ?: continue
			// Chapters written by the uploader before YouTube's automatic ones.
			val entries = (0 until map.length()).mapNotNull { map.optJSONObject(it) }
				.sortedBy { if (it.optString("key").contains("AUTO", ignoreCase = true)) 1 else 0 }
			for (entry in entries) {
				val list = entry.optJSONObject("value")?.optJSONArray("chapters") ?: continue
				val out = ArrayList<Chapter>()
				for (i in 0 until list.length()) {
					val c = list.optJSONObject(i)?.optJSONObject("chapterRenderer") ?: continue
					val start = c.optLong("timeRangeStartMillis", -1)
					if (start >= 0) out.add(Chapter(start, Parse.text(c.opt("title")).trim()))
				}
				clean(out, durationMs).takeIf { it.isNotEmpty() }?.let { return it }
			}
		}
		// 2. The chapters panel: macroMarkersListRenderer.contents[].macroMarkersListItemRenderer
		for (panel in all(json, "macroMarkersListRenderer")) {
			val list = panel.optJSONArray("contents") ?: continue
			val out = ArrayList<Chapter>()
			for (i in 0 until list.length()) {
				val m = list.optJSONObject(i)?.optJSONObject("macroMarkersListItemRenderer") ?: continue
				val seconds = m.optJSONObject("onTap")?.optJSONObject("watchEndpoint")?.optLong("startTimeSeconds", -1) ?: -1
				val start = if (seconds >= 0) seconds * 1000 else parseTime(Parse.text(m.opt("timeDescription")).trim())
				if (start >= 0) out.add(Chapter(start, Parse.text(m.opt("title")).trim()))
			}
			clean(out, durationMs).takeIf { it.isNotEmpty() }?.let { return it }
		}
		return emptyList()
	}

	/** "0:00 Intro" / "Intro - 0:00" lines: at least three, the first at 0:00, in order. */
	fun fromDescription(text: String?, durationMs: Long): List<Chapter> {
		if (text.isNullOrBlank()) return emptyList()
		val out = ArrayList<Chapter>()
		for (raw in text.lineSequence()) {
			val line = raw.trim()
			if (line.isEmpty() || line.length > 200) continue
			val m = STAMP.find(line) ?: continue
			val start = parseTime(m.groupValues[1])
			if (start < 0) continue
			val title = (line.substring(0, m.range.first) + " " + line.substring(m.range.last + 1))
				.trim().trim('-', '–', '—', ':', '|', '•', '(', ')', '[', ']').trim()
			out.add(Chapter(start, title))
		}
		if (out.size < 3 || out[0].startMs != 0L) return emptyList()
		for (i in 1 until out.size) if (out[i].startMs <= out[i - 1].startMs) return emptyList()
		return clean(out, durationMs)
	}

	/** In order, no repeats, inside the video; fewer than two is no chapters. */
	private fun clean(list: List<Chapter>, durationMs: Long): List<Chapter> {
		val sorted = list.filter { durationMs <= 0 || it.startMs < durationMs }.sortedBy { it.startMs }
		val out = ArrayList<Chapter>()
		for (c in sorted) if (out.isEmpty() || c.startMs > out.last().startMs) out.add(c)
		return if (out.size >= 2) out else emptyList()
	}

	/** "1:02:03" / "2:03" → milliseconds, or -1. */
	fun parseTime(s: String): Long {
		val parts = s.split(':')
		if (parts.size !in 2..3) return -1
		var total = 0L
		for (p in parts) {
			val n = p.toLongOrNull() ?: return -1
			total = total * 60 + n
		}
		return total * 1000
	}

	/** Every object under [key] anywhere in [node] (also in parts the card walker skips). */
	private fun all(node: Any?, key: String): List<JSONObject> {
		val out = ArrayList<JSONObject>()
		fun walk(n: Any?, depth: Int) {
			if (n == null || depth > 40 || out.size > 8) return
			when (n) {
				is JSONArray -> for (i in 0 until n.length()) walk(n.opt(i), depth + 1)
				is JSONObject -> {
					n.optJSONObject(key)?.let { out.add(it) }
					val keys = n.keys()
					while (keys.hasNext()) {
						val k = keys.next()
						if (k == key || k == "responseContext" || k == "frameworkUpdates") continue
						walk(n.opt(k), depth + 1)
					}
				}
			}
		}
		walk(node, 0)
		return out
	}
}
