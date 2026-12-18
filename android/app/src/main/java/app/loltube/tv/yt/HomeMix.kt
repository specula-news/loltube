package app.loltube.tv.yt

import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit

/**
 * Home's two top rows from what you watch:
 * - Recently uploaded: new videos from your subscriptions and from the channels you watch (watch history: 2+ videos,
 *   or one watched mostly through), newest first. Not channels you were only recommended. Hidden channels never.
 * - Channels you hid (hold OK on a card) stay out of both rows.
 * - Recommended: YouTube's picks for you, filled up with videos related to what you watched last.
 * Everything blocks (call it from a background thread); the pieces are kept for a while, [clear] forgets them
 * (the refresh button). Small and few: one page of history, the newest uploads of at most [MAX_CHANNELS] channels.
 */
object HomeMix {
	private const val TTL_MS = 10 * 60_000L
	private const val MAX_CHANNELS = 16
	private const val MAX_RECENT = 60
	private const val MAX_RECOMMENDED = 40
	private const val RECENT_DAYS = 14L
	private const val RELATED_FROM = 4

	private val pool = Executors.newFixedThreadPool(6, ThreadFactory { r -> Thread(r, "lt-homemix").apply { isDaemon = true } })

	private class Kept<T>(val at: Long, val value: T) {
		val fresh: Boolean get() = System.currentTimeMillis() - at < TTL_MS
	}

	private val uploads = ConcurrentHashMap<String, Kept<List<Item>>>()      // channel id -> its newest uploads
	private val channelOfName = ConcurrentHashMap<String, String>()           // channel name -> id (when cards don't say)
	private val related = ConcurrentHashMap<String, Kept<List<Item>>>()       // video id -> related videos
	@Volatile private var history: Kept<List<Item>>? = null
	private val pending: MutableSet<Future<*>> = java.util.Collections.newSetFromMap(ConcurrentHashMap<Future<*>, Boolean>())

	/** The refresh button: everything is asked again. */
	fun clear() {
		uploads.clear()
		related.clear()
		relatedJobs.clear()
		history = null
		historyJob = null
	}

	/** Some sources hadn't answered in time: [awaitPending] waits for them (the rows are then filled in). */
	val hasPending: Boolean get() = pending.any { !it.isDone }

	fun awaitPending(maxMs: Long) {
		val end = System.currentTimeMillis() + maxMs
		for (f in pending.toList()) {
			val left = end - System.currentTimeMillis()
			if (left <= 0) break
			try {
				f.get(left, TimeUnit.MILLISECONDS)
			} catch (e: Exception) {
			}
		}
		pending.removeAll { it.isDone }
	}

	@Volatile private var historyJob: Future<List<Item>>? = null

	/** Starts reading your watch history (while Home asks for the other pages). */
	@Synchronized
	fun warmUp() {
		if (history?.fresh == true) return
		val running = historyJob
		if (running != null && !running.isDone) return
		historyJob = pool.submit(Callable {
			val items = try {
				Parse.feed(InnerTube.browse("FEhistory")).items().filter { it.isVideo }
			} catch (e: Exception) {
				emptyList()
			}
			history = Kept(System.currentTimeMillis(), items)
			items
		})
	}

	/** Your watch history, newest first (one page). */
	fun historyItems(): List<Item> {
		history?.takeIf { it.fresh }?.let { return it.value }
		warmUp()
		return try {
			historyJob?.get(8, TimeUnit.SECONDS) ?: emptyList()
		} catch (e: Exception) {
			emptyList()
		}
	}

	class Result(val items: List<Item>, val diag: String)

	/** Channels you hid from Home's two rows (hold OK on a card): by id, and by name for cards that don't say their id. */
	class Hidden(val ids: Set<String>, val names: Set<String>) {
		fun has(i: Item): Boolean {
			val id = i.channelId ?: channelOfName[i.channel]
			return (id != null && id in ids) || (i.channel.isNotBlank() && i.channel in names)
		}
	}

	/** [entries]: Prefs.hiddenChannels, "channelId|name" (the id may be empty). */
	fun hidden(entries: List<String>): Hidden {
		val ids = HashSet<String>()
		val names = HashSet<String>()
		for (e in entries) {
			val id = e.substringBefore('|')
			val name = e.substringAfter('|', "")
			if (id.isNotEmpty()) ids.add(id)
			if (name.isNotEmpty()) names.add(name)
		}
		return Hidden(ids, names)
	}

	/** A card's channel id when it is known (the card's own, or found earlier for that channel name). */
	fun channelIdOf(i: Item): String? = i.channelId ?: channelOfName[i.channel]

	/**
	 * Recently uploaded: only channels you follow or watch (owner, 18 Dec: "lots of Forbes which I never watch").
	 * [subsPage]: the Subscriptions page's videos; [subChannels]: your subscribed channels; [ytRow]: YouTube's own
	 * Recently uploaded row - its videos stay only when their channel is subscribed or one you watch. The channels you
	 * watch come from your history: 2 or more videos of it, or one watched mostly through. Waits at most [budgetMs] for
	 * their new uploads.
	 */
	fun recent(ytRow: List<Item>, subsPage: List<Item>, subChannels: Set<String>, hidden: Hidden, budgetMs: Long): Result {
		val end = System.currentTimeMillis() + budgetMs
		val hist = historyItems()
		startRelated(hist.take(RELATED_FROM).map { it.id })          // Recommended's part, meanwhile
		val histCh = channelsOf(hist, subChannels + hidden.ids, MAX_CHANNELS, byCount = true, minCount = 2, orWatched = 70)
			.filter { it.second !in hidden.names }
		val watchedIds = histCh.mapTo(HashSet()) { it.first }
		val watchedNames = histCh.mapTo(HashSet()) { it.second }
		val subNames = subsPage.mapNotNullTo(HashSet()) { it.channel.takeIf { n -> n.isNotBlank() } }
		val relevant = { i: Item ->
			val id = i.channelId ?: channelOfName[i.channel]
			(id != null && (id in subChannels || id in watchedIds)) || i.channel in subNames || i.channel in watchedNames
		}
		val rowKept = ytRow.filter { it.isVideo && relevant(it) }
		val rowDropped = ytRow.count { it.isVideo } - rowKept.size
		val up = fetchUploads(histCh, maxOf(0L, end - System.currentTimeMillis()))
		val seen = HashSet<String>()
		val counts = IntArray(3)
		val all = ArrayList<Pair<Item, Int>>()
		for (i in subsPage) if (seen.add(i.id)) all.add(i to 0)
		for (i in rowKept) if (seen.add(i.id)) all.add(i to 1)
		for (i in up) if (seen.add(i.id)) all.add(i to 2)
		val maxAge = RECENT_DAYS * 86_400
		val kept = all.filter { (i, _) ->
			i.kind != Kind.SHORT && !upcoming(i) && i.kind != Kind.CHANNEL && i.kind != Kind.PLAYLIST && !hidden.has(i) &&
				(Ages.secondsAgo(i.meta)?.let { it <= maxAge } ?: true)
		}
		val sorted = kept.withIndex()
			.sortedWith(compareBy({ Ages.secondsAgo(it.value.first.meta) ?: Long.MAX_VALUE }, { it.index }))
			.map { it.value }
			.take(MAX_RECENT)
		for ((_, src) in sorted) counts[src]++
		return Result(sorted.map { it.first }, "recent: subs ${counts[0]}, history ${counts[2]} (${histCh.size} channels), youtube row ${counts[1]} kept/dropped $rowDropped")
	}

	/**
	 * Recommended: YouTube's own picks ([yt]: its Recommended row, [homeOther]: its other rows), mixed with videos
	 * related to what you watched last; without Shorts, ones you watched to the end and what Recently uploaded shows.
	 */
	fun recommended(yt: List<Item>, homeOther: List<Item>, skip: Set<String>, hidden: Hidden, budgetMs: Long): Result {
		val hist = historyItems()
		val rel = relatedTo(hist.take(RELATED_FROM).map { it.id }, budgetMs)
		val ok = { i: Item -> i.isVideo && i.kind != Kind.SHORT && i.progress < 90 && !upcoming(i) && i.id !in skip && !hidden.has(i) }
		val sources = listOf(yt.filter(ok), rel.filter(ok), homeOther.filter(ok))
		val seen = HashSet<String>()
		val counts = IntArray(3)
		val out = ArrayList<Item>()
		val idx = IntArray(3)
		// YouTube's own picks lead (two of them for each related one and each from the other rows)
		val pattern = intArrayOf(0, 0, 1, 0, 2, 1)
		var p = 0
		var idle = 0
		while (out.size < MAX_RECOMMENDED && idle < pattern.size * 2) {
			val s = pattern[p % pattern.size]
			p++
			val list = sources[s]
			var added = false
			while (idx[s] < list.size) {
				val i = list[idx[s]++]
				if (seen.add(i.id)) {
					out.add(i)
					counts[s]++
					added = true
					break
				}
			}
			idle = if (added) 0 else idle + 1
		}
		return Result(out, "recommended: youtube ${counts[0]}, related ${counts[1]} (to ${minOf(RELATED_FROM, hist.size)} watched), other rows ${counts[2]}")
	}

	private fun upcoming(i: Item): Boolean {
		val m = i.meta.lowercase(Locale.ROOT)
		return UPCOMING.any { m.contains(it) }
	}

	private val UPCOMING = listOf("premieres", "scheduled", "upcoming", "waiting", "premiär", "schemalagd", "kommande", "väntar")

	/**
	 * (channel id, name) of the cards' channels, in order or by how often they come up; not the ones in [except].
	 * [minCount]: only channels with at least this many different videos, or one watched at least [orWatched] %.
	 */
	private fun channelsOf(items: List<Item>, except: Set<String>, max: Int, byCount: Boolean = false,
	                       minCount: Int = 1, orWatched: Int = 101): List<Pair<String, String>> {
		if (max <= 0) return emptyList()
		val names = LinkedHashMap<String, Pair<String?, Int>>()        // key (id or name) -> (id, count)
		val videos = HashMap<String, HashSet<String>>()                 // key -> its different videos
		val best = HashMap<String, Int>()                               // key -> the most of one of its videos watched
		for (i in items) {
			if (!i.isVideo) continue
			val id = i.channelId ?: channelOfName[i.channel]
			val key = id ?: i.channel.takeIf { it.isNotBlank() } ?: continue
			val old = names[key]
			names[key] = (id ?: old?.first) to ((old?.second ?: 0) + 1)
			videos.getOrPut(key) { HashSet() }.add(i.id)
			best[key] = maxOf(best[key] ?: 0, i.progress)
		}
		var list = names.entries.filter { e -> (videos[e.key]?.size ?: 0) >= minCount || (best[e.key] ?: 0) >= orWatched }
		if (byCount) list = list.withIndex().sortedWith(compareBy({ -(videos[it.value.key]?.size ?: 0) }, { it.index })).map { it.value }
		val out = ArrayList<Pair<String, String>>()
		val unresolved = ArrayList<String>()
		for (e in list) {
			if (out.size + unresolved.size >= max) break
			val id = e.value.first
			if (id != null) {
				if (id !in except && out.none { it.first == id }) out.add(id to e.key)
			} else unresolved.add(e.key)
		}
		// cards that don't say their channel: one look at a video of that channel tells (kept for next time)
		if (unresolved.isNotEmpty()) {
			val jobs = unresolved.mapNotNull { name ->
				val video = items.firstOrNull { it.channel == name && it.isVideo } ?: return@mapNotNull null
				name to pool.submit(Callable {
					try {
						Details.parse(InnerTube.next(video.id)).channelId
					} catch (e: Exception) {
						null
					}
				})
			}
			val until = System.currentTimeMillis() + 2_500
			for ((name, f) in jobs) {
				val id = try {
					f.get(maxOf(1L, until - System.currentTimeMillis()), TimeUnit.MILLISECONDS)
				} catch (e: Exception) {
					null
				} ?: continue
				channelOfName[name] = id
				if (id !in except && out.none { it.first == id }) out.add(id to name)
			}
		}
		return out.take(max)
	}

	/** The newest uploads of these channels (their public feed: up to 15, with exact upload times). */
	private fun fetchUploads(channels: List<Pair<String, String>>, budgetMs: Long): List<Item> {
		val now = System.currentTimeMillis()
		val out = ArrayList<Item>()
		val jobs = ArrayList<Future<List<Item>>>()
		for ((id, name) in channels) {
			val kept = uploads[id]
			if (kept != null && kept.fresh) {
				out.addAll(kept.value)
				continue
			}
			val f = pool.submit(Callable {
				val list = try {
					channelFeed(id, name)
				} catch (e: Exception) {
					emptyList()
				}
				uploads[id] = Kept(System.currentTimeMillis(), list)
				list
			})
			jobs.add(f)
			pending.add(f)
		}
		val end = now + budgetMs
		for (f in jobs) {
			val left = end - System.currentTimeMillis()
			try {
				out.addAll(f.get(maxOf(1L, left), TimeUnit.MILLISECONDS))
			} catch (e: Exception) {
			}
		}
		pending.removeAll { it.isDone }
		return out
	}

	private val relatedJobs = ConcurrentHashMap<String, Future<List<Item>>>()

	/** Asks for the videos related to these (in the background; [relatedTo] collects them). */
	private fun startRelated(videoIds: List<String>) {
		for (v in videoIds) {
			if (related[v]?.fresh == true) continue
			val running = relatedJobs[v]
			if (running != null && !running.isDone) continue
			val f = pool.submit(Callable {
				val list = try {
					Parse.feed(InnerTube.next(v)).items().filter { it.isVideo && it.id != v }.take(12)
				} catch (e: Exception) {
					emptyList()
				}
				related[v] = Kept(System.currentTimeMillis(), list)
				list
			})
			relatedJobs[v] = f
			pending.add(f)
		}
	}

	private fun relatedTo(videoIds: List<String>, budgetMs: Long): List<Item> {
		startRelated(videoIds)
		val groups = ArrayList<List<Item>>()
		val end = System.currentTimeMillis() + budgetMs
		for (v in videoIds) {
			val kept = related[v]
			if (kept != null && kept.fresh) {
				groups.add(kept.value)
				continue
			}
			val f = relatedJobs[v] ?: continue
			try {
				groups.add(f.get(maxOf(1L, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS))
			} catch (e: Exception) {
			}
		}
		pending.removeAll { it.isDone }
		// one from each watched video in turn, so the first ones aren't all about the same video
		val out = ArrayList<Item>()
		var i = 0
		while (groups.any { it.size > i }) {
			for (g in groups) if (i < g.size) out.add(g[i])
			i++
		}
		return out
	}

	private val ENTRY = Regex("<entry>(.*?)</entry>", RegexOption.DOT_MATCHES_ALL)
	private val VIDEO_ID = Regex("<yt:videoId>([^<]+)</yt:videoId>")
	private val TITLE = Regex("<title>([^<]*)</title>")
	private val LINK = Regex("<link rel=\"alternate\" href=\"([^\"]+)\"")
	private val PUBLISHED = Regex("<published>([^<]+)</published>")
	private val AUTHOR = Regex("<author>\\s*<name>([^<]*)</name>")
	private val VIEWS = Regex("<media:statistics views=\"(\\d+)\"")

	/** A channel's public feed of its newest uploads; Shorts and ones older than [RECENT_DAYS] days are left out. */
	private fun channelFeed(channelId: String, name: String): List<Item> {
		val a = Http.get("https://www.youtube.com/feeds/videos.xml?channel_id=$channelId", mapOf("User-Agent" to InnerTube.TV_UA), 6_000)
		if (!a.ok) return emptyList()
		val now = System.currentTimeMillis()
		val out = ArrayList<Item>()
		for (m in ENTRY.findAll(a.body)) {
			val e = m.groupValues[1]
			val id = VIDEO_ID.find(e)?.groupValues?.get(1) ?: continue
			val link = LINK.find(e)?.groupValues?.get(1).orEmpty()
			if (link.contains("/shorts/")) continue
			val published = PUBLISHED.find(e)?.groupValues?.get(1)?.let { parseTime(it) } ?: continue
			val ago = (now - published) / 1000
			if (ago > RECENT_DAYS * 86_400 || ago < -3600) continue
			val title = unescape(TITLE.find(e)?.groupValues?.get(1).orEmpty())
			val author = unescape(AUTHOR.find(e)?.groupValues?.get(1).orEmpty()).ifEmpty { name }
			val views = VIEWS.find(e)?.groupValues?.get(1)?.toLongOrNull()
			val meta = listOfNotNull(views?.let { viewsText(it) }, agoText(maxOf(0L, ago))).joinToString(" • ")
			out.add(Item(Kind.VIDEO, id, title, author, meta, channelId = channelId))
		}
		return out
	}

	/** "2026-12-18T07:30:01+00:00" (the feed's form). */
	private val TIME = Regex("(\\d{4})-(\\d\\d)-(\\d\\d)T(\\d\\d):(\\d\\d):(\\d\\d)(?:\\.\\d+)?(Z|([+-])(\\d\\d):(\\d\\d))?")

	private fun parseTime(s: String): Long? {
		val m = TIME.find(s) ?: return null
		val g = m.groupValues
		val c = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"))
		c.clear()
		c.set(g[1].toInt(), g[2].toInt() - 1, g[3].toInt(), g[4].toInt(), g[5].toInt(), g[6].toInt())
		var t = c.timeInMillis
		if (g[8].isNotEmpty()) {
			val off = (g[9].toInt() * 60 + g[10].toInt()) * 60_000L
			t -= if (g[8] == "+") off else -off
		}
		return t
	}

	private fun unescape(s: String): String = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
		.replace("&#39;", "'").replace("&apos;", "'").replace("&amp;", "&")

	private val swedish: Boolean get() = Locale.getDefault().language == "sv"

	private fun viewsText(n: Long): String {
		val short = when {
			n >= 1_000_000 -> String.format(Locale.getDefault(), "%.1f", n / 1_000_000.0).removeSuffix(".0").removeSuffix(",0") + (if (swedish) " mn" else "M")
			n >= 1_000 -> String.format(Locale.getDefault(), "%.1f", n / 1_000.0).removeSuffix(".0").removeSuffix(",0") + (if (swedish) " tn" else "K")
			else -> n.toString()
		}
		return if (swedish) "$short visningar" else "$short views"
	}

	/** "3 hours ago" / "för 3 timmar sedan": the words YouTube's own cards use, so [Ages] reads both the same. */
	private fun agoText(sec: Long): String {
		val (n, en, sv) = when {
			sec < 3600 -> Triple(maxOf(1L, sec / 60), "minute", "minut" to "minuter")
			sec < 86_400 -> Triple(sec / 3600, "hour", "timme" to "timmar")
			sec < 7 * 86_400 -> Triple(sec / 86_400, "day", "dag" to "dagar")
			else -> Triple(sec / (7 * 86_400), "week", "vecka" to "veckor")
		}
		return if (swedish) "för $n ${if (n == 1L) sv.first else sv.second} sedan" else "$n $en${if (n == 1L) "" else "s"} ago"
	}
}
