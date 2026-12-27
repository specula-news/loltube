package app.loltube.tv.yt

import android.content.Context
import app.loltube.tv.Diag
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit

/**
 * "Discovery" on Home, right under Recommended: the newest videos of popular channels about AI, tech, PC hardware and
 * games, whether you subscribe or not. Newest first, nothing older than [DAYS] days, no Shorts, at most [EACH] of the
 * same channel (the news channels upload fifteen a day). From each channel's public feed, which says exactly when a
 * video came. What was found is kept on the TV, so the row is there at once the next time.
 */
object Discover {
	const val TITLE = "Discovery"
	const val DAYS = 7L
	private const val EACH = 3
	private const val MAX = 60
	/** Asked again when it is older than this (and always by "Refresh", but not twice in a minute). */
	private const val FRESH_MS = 20 * 60_000L
	private const val FORCED_MS = 60_000L

	/** A subject and its channels ("id name"). Looked up on YouTube on 27 Dec 2026: the right channel, popular, active. */
	class Topic(val key: String, val name: String, val about: String, channels: String) {
		val channels: List<Pair<String, String>> = channels.trim().lines().map { it.trim() }.filter { it.isNotEmpty() }.map { it.substringBefore(' ') to it.substringAfter(' ') }
	}

	val TOPICS = listOf(
		Topic("ai", "AI", "Matt Wolfe, Two Minute Papers, OpenAI, Fireship…", """
			UChpleBmo18P08aKCIgti38g Matt Wolfe
			UCqcbQf6yw5KzRoDDcZ_wBSw Wes Roth
			UCbY9xX3_jW5c2fjlZVBI4cg TheAIGRID
			UCXZCJLdBC09xxGZ6gcdrc6A OpenAI
			UCrDwWp7EBBv4NwvScIpBDOA Anthropic
			UCP7jMXSY2xbc3KCAE0MHQ-A Google DeepMind
			UCNJ1Ymd5yFuUPtn21xtRbbw AI Explained
			UCbfYPyITQ-7l4upoX8nvctg Two Minute Papers
			UCawZsQWqfGSbCI5yjkdVkTA Matthew Berman
			UCsBjURrPoezykLs9EqgamOA Fireship
			UCIgnGlGkVRhd4qNFcEwLL4A AI Search
			UC5l7RouTQ60oUjLjt1Nh-UQ AI Revolution
			UCHhYXsLBEVVnbvsq57n1MTQ The AI Advantage
			UCKelCK4ZaO6HeEI1KQjqzWA The AI Daily Brief
			UC0C-17n9iuUQPylguM1d-lQ Nate B Jones
			UCXl4i9dYBrFOabk0xGmbkRA Dwarkesh Patel
			UCwSozl89jl2zUDzQ4jGJD3g Skill Leap AI
			UCfQNB91qRP_5ILeu_S_bSkg Alex Finn
			UCgfe2ooZD3VJPB6aJAnuQng bycloud
			UCED3hlYdD0SlCff7jJ8tF3Q AI Samson
			UCZHmQk67mSJgfCCTn7xBfew Yannic Kilcher
		"""),
		Topic("tech", "Tech", "Linus Tech Tips, MKBHD, Mrwhosetheboss, The Verge…", """
			UCXuqSBlHAE6Xw-yeJA0Tunw Linus Tech Tips
			UCBJycsmduvYEL83R_U4JriQ Marques Brownlee
			UCMiJRAwDNSNzuYeN2uWa0pA Mrwhosetheboss
			UCdBK94H6oZT2Q7l0-b0xmMg ShortCircuit
			UCeeFfhMcJa1kjtfZAGskOCA TechLinked
			UC0vBXGSyV14uvJ4hECDOl0Q Techquickie
			UCXGgrKt94gR6lmN4aN3mYTg Austin Evans
			UCVYamHliCI9rw1tHR1xbkfw Dave2D
			UCddiUEpeqJcYeBxX1IVBKvQ The Verge
			UCOmcA3f_RrH6b9NmcNa4tdg CNET
			UCWFKCr40YwOZQx8FHU_ZqqQ JerryRigEverything
			UCsTcErHg8oDvUnTzoqsYeNw Unbox Therapy
			UC4QZ_LsYcvcq7qOsOhpAX4A ColdFusion
			UCO2x-p9gg9TLKneXlibGR7w Snazzy Labs
			UCR-DXc1voovS8nhAvccRZhg Jeff Geerling
			UCQSpnDG3YsFNf5-qHocF-WQ ThioJoe
			UC9x0AN7BWHpCDHSm9NiJFJQ NetworkChuck
			UC-6OW5aJYBFM33zXQlBKPNA Engadget
			UCtZO3K2p8mqFwiKWb9k7fXA TechAltar
			UC9fSZHEh6XsRpX-xJc6lT3A UrAvgConsumer
			UCIrrRLyFMVmmL9NDAU2obJA SuperSaf
			UCzlXf-yUIaOpOjEjPrOO9TA The Tech Chap
		"""),
		Topic("pc", "PC hardware", "Graphics cards, processors and monitors: Gamers Nexus, Hardware Unboxed, JayzTwoCents…", """
			UChIs72whgZI9w6d6FhwGGHA Gamers Nexus
			UCI8iQa1hv7oV_Z8D35vVuSg Hardware Unboxed
			UCDKLZBNM9XZ7pHPZF9D8xDQ Monitors Unboxed
			UCkWQ0gDrqOCarmUKmppD7GQ JayzTwoCents
			UCGsaijjOJshS2_ZmMNZgS-g der8auer EN
			UCTzLRZUgelatKZ4nyIKcAbg Hardware Canucks
			UCvWWf-LYjaujE50iYai8WgQ Paul's Hardware
			UCRYOj4DmyxhBVrdvbsUwmAA optimum
			UC9Tn-atYOt8qZP-oqui7bhw Tech YES City
			UCUzjKyS5r72bfvPkA6GxpRg RandomGaminginHD
			UC9PBzalIcEQCsiIkq36PyUA Digital Foundry
			UC4w1YQAJMWOz4qtxinq55LQ Level1Techs
			UC4mTBH5mPuoFYGOUffwoWdw RTINGS Computer
			UC_ozUuauyPf1CgXztIWTOGA Daniel Owen
			UClxgKTFDjv90AQ_MYWiB1PA Ancient Gameplays
			UCRPdsCVuH53rcbTcEkuY4uQ Moore's Law Is Dead
			UChARsyetL4dMfsmxjCBmYSQ TFTCentral
			UCHQDjDDW8w2RieO-IuqYlyg AMD
			UCk7SjrXVXAj8m8BLgzh6dGA Intel
			UCL-g3eGJi1omSDSz48AML-g NVIDIA GeForce
			UCHuiy8bXnmK5nisYHUd1J5g NVIDIA
			UChRFo9vcnuwvcz0DWTEaBNw Vex
			UCmbkRUS_4Efdt5UIhwNqtcw Greg Salazar
			UCkK4Tzb9ieuAhcyWUZnLBBQ Gamer Meld
			UCDC1Pas1aocEA5HBl7jp0ew PCWorld
			UCftcLVz-jtPXoH3cWUUDwYw Bitwit
			UCOFH59uoSs8SUF0L_p3W0sg BadSeed Tech
			UC_0CVCfC_3iuHqmyClu59Uw ETA PRIME
			UChIZGfcnjHI0DG4nweWEduw TechSource
		"""),
		Topic("games", "Games", "IGN, GameSpot, gameranx, PlayStation, XBOX, Nintendo…", """
			UCKy1dAqELo0zrOtPkf0eTMw IGN
			UCbu2SsF-Or3Rsn3NxqODImw GameSpot
			UCNvzD7Z-g64bPXxGzaQaa4g gameranx
			UC-2Y8dQb0S6DtpxNgAKoJKA PlayStation
			UCjBp_7RuDBUYbd1LegWEJ8g XBOX
			UCGIY_O-8vW4rfX98KlMkvRg Nintendo of America
			UCZ7AeeVbyslLM_8-nVy2B8Q Skill Up
			UCK9_x1DImhU-eolIay5rb2Q ACG
			UCXa_bzvv7Oo1glaW9FldDhQ GamingBolt
			UCgaPRP68bbyHnfkPhWWBrNw PC Gamer
			UCmXH6CX_juGwNFTj3PESdoA MrMattyPlays
			UCT6iAerLNE-0J1S_E97UAuQ YongYea
			UCw7FkXsC00lH2v2yB5LQoYA jackfrags
			UCk2ipH2l8RvLG0dr-rsBiZw GamesRadar
			UCGhs9S33RAeT5DEuKTO4Oew Force Gaming
			UCZrxXp1reP8E353rZsB3jaA Easy Allies
			UC6VcWc1rAoWdBCM0JxrRQ3A Rockstar Games
			UChmZ6QbxgHlmX3ISIHxIpQQ Steam
			UC0KU8F9jJqSLS11LRXvFWmg Ubisoft
			UCvZHe-SP3xC7DdOk4Ri8QBw Bethesda Softworks
			UCqDS7KWjAPKv-7ZSlro9OiQ The Game Awards
		"""),
	)

	/** One upload: [at] = when it came (ms), [views] when they were asked. */
	class Up(val id: String, val title: String, val channel: String, val channelId: String, val at: Long, val views: Long)

	private class Kept(val asked: Long, val ups: List<Up>)

	private val kept = ConcurrentHashMap<String, Kept>()                   // channel id -> its uploads of the last days
	@Volatile private var loadedFile = false
	private var file: File? = null
	private val pool = Executors.newFixedThreadPool(6, ThreadFactory { r -> Thread(r, "discovery").apply { isDaemon = true; priority = Thread.NORM_PRIORITY - 1 } })
	private val running = ConcurrentHashMap<String, Future<*>>()

	private fun channels(off: Set<String>, hidden: Hidden): List<Pair<String, String>> =
		TOPICS.filter { it.key !in off }.flatMap { it.channels }.filter { !hidden.hasChannel(it.first, kept[it.first]?.ups?.firstOrNull()?.channel ?: it.second) }

	/** Starts asking for what is missing or old, in the background. Returns how many channels are asked. */
	fun start(context: Context, off: Set<String>, hidden: Hidden, forced: Boolean): Int {
		load(context)
		val now = System.currentTimeMillis()
		var n = 0
		for ((id, name) in channels(off, hidden)) {
			val k = kept[id]
			if (k != null && now - k.asked in 0 until (if (forced) FORCED_MS else FRESH_MS)) continue
			if (running[id]?.isDone == false) continue
			n++
			running[id] = pool.submit {
				try {
					val ups = feed(id, name)
					if (ups != null) kept[id] = Kept(System.currentTimeMillis(), ups)
				} catch (e: Exception) {
					Diag.log("discovery, $name: ${e.javaClass.simpleName} ${e.message.orEmpty().take(60)}")
				}
			}
		}
		return n
	}

	/** Waits until everything that was asked for has come, at most [ms]. True when it has. */
	fun await(ms: Long): Boolean {
		val end = System.currentTimeMillis() + ms
		for (f in running.values.toList()) {
			try {
				f.get(maxOf(1L, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS)
			} catch (e: Exception) {
				if (!f.isDone) return false
			}
		}
		return true
	}

	/** The row from what is there now; null when there is nothing. [skip]: what the rows above it show already. */
	fun row(off: Set<String>, hidden: Hidden, skip: Set<String> = emptySet()): Shelf? {
		val now = System.currentTimeMillis()
		val perChannel = HashMap<String, Int>()
		val items = channels(off, hidden).asSequence()
			.flatMap { (id, _) -> kept[id]?.ups.orEmpty().asSequence() }
			.filter { it.id !in skip && now - it.at <= DAYS * 86_400_000L }
			.distinctBy { it.id }
			.sortedByDescending { it.at }
			.filter { u -> (perChannel[u.channelId] ?: 0).let { n -> perChannel[u.channelId] = n + 1; n < EACH } }
			.take(MAX)
			.map { Item(Kind.VIDEO, it.id, it.title, it.channel, listOf(views(it.views), ago((now - it.at) / 1000)).filter { t -> t.isNotEmpty() }.joinToString(" • "), channelId = it.channelId) }
			.toMutableList()
		return if (items.isEmpty()) null else Shelf(TITLE, items)
	}

	fun note(off: Set<String>, hidden: Hidden): String {
		val all = channels(off, hidden)
		return "discovery: ${all.count { kept[it.first] != null }} of ${all.size} channels, ${all.sumOf { kept[it.first]?.ups?.size ?: 0 }} videos in $DAYS days"
	}

	// ── Kept on the TV ──
	private fun load(context: Context) {
		if (loadedFile) return
		synchronized(this) {
			if (loadedFile) return
			val f = File(context.filesDir, "discovery.json")
			file = f
			try {
				if (f.isFile && f.length() < 1_500_000) {
					val o = JSONObject(f.readText())
					for (id in o.keys()) {
						val c = o.getJSONObject(id)
						val a = c.getJSONArray("v")
						val ups = (0 until a.length()).map { a.getJSONArray(it) }.map { Up(it.getString(0), it.getString(1), it.getString(2), id, it.getLong(3), it.getLong(4)) }
						kept[id] = Kept(c.getLong("t"), ups)
					}
				}
			} catch (e: Exception) {
				Diag.log("discovery, kept: ${e.message}")
			}
			loadedFile = true
		}
	}

	/** Writes what is known (after [await]). */
	fun save() {
		val f = file ?: return
		synchronized(this) {
			try {
				val o = JSONObject()
				for ((id, k) in kept) {
					val a = JSONArray()
					for (u in k.ups) a.put(JSONArray().put(u.id).put(u.title).put(u.channel).put(u.at).put(u.views))
					o.put(id, JSONObject().put("t", k.asked).put("v", a))
				}
				val tmp = File(f.path + ".new")
				tmp.writeText(o.toString())
				if (!tmp.renameTo(f)) {
					f.delete()
					tmp.renameTo(f)
				}
			} catch (e: Exception) {
				Diag.log("discovery, not kept: ${e.message}")
			}
		}
	}

	// ── A channel's feed ──
	private val VIDEO_ID = Regex("<yt:videoId>([^<]+)</yt:videoId>")
	private val TITLE_TAG = Regex("<title>([^<]*)</title>")
	private val LINK = Regex("<link rel=\"alternate\" href=\"([^\"]+)\"")
	private val PUBLISHED = Regex("<published>([^<]+)</published>")
	private val VIEWS = Regex("<media:statistics views=\"(\\d+)\"")

	/** The uploads of the last [DAYS] days in a channel's public feed; null when YouTube didn't answer (then the ones from before stay). */
	private fun feed(id: String, name: String): List<Up>? {
		val a = Http.get("https://www.youtube.com/feeds/videos.xml?channel_id=$id", mapOf("User-Agent" to InnerTube.TV_UA), 8_000)
		if (!a.ok) {
			Diag.log("discovery, $name: HTTP ${a.code}")
			return null
		}
		return parse(a.body, id, name, System.currentTimeMillis())
	}

	fun parse(body: String, id: String, name: String, now: Long): List<Up> {
		val out = ArrayList<Up>()
		// The name as YouTube writes it, the same as on its other cards.
		val channel = TITLE_TAG.find(body.substringBefore("<entry>"))?.groupValues?.get(1)?.let { unescape(it).trim() }?.takeIf { it.isNotEmpty() } ?: name
		for (part in body.split("<entry>").drop(1)) {
			val e = part.substringBefore("</entry>")
			val video = VIDEO_ID.find(e)?.groupValues?.get(1) ?: continue
			if (LINK.find(e)?.groupValues?.get(1).orEmpty().contains("/shorts/")) continue
			val at = PUBLISHED.find(e)?.groupValues?.get(1)?.let { time(it) } ?: continue
			if (now - at > DAYS * 86_400_000L || at > now + 600_000L) continue
			val views = VIEWS.find(e)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
			// Nobody has seen it after an hour: a premiere or stream that hasn't begun.
			if (views == 0L && now - at > 3_600_000L) continue
			val title = unescape(TITLE_TAG.find(e)?.groupValues?.get(1).orEmpty())
			if (title.contains("#shorts", ignoreCase = true)) continue
			out.add(Up(video, title, channel, id, at, views))
		}
		return out
	}

	/** "2026-12-26T01:07:13+00:00" (the feed's form). */
	private val TIME = Regex("(\\d{4})-(\\d\\d)-(\\d\\d)T(\\d\\d):(\\d\\d):(\\d\\d)(?:\\.\\d+)?(Z|([+-])(\\d\\d):(\\d\\d))?")

	fun time(s: String): Long? {
		val g = (TIME.find(s) ?: return null).groupValues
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

	private fun views(n: Long): String {
		if (n <= 0) return ""
		fun one(d: Double) = String.format(Locale.getDefault(), if (d < 10) "%.1f" else "%.0f", d).removeSuffix(".0").removeSuffix(",0")
		val short = when {
			n >= 1_000_000 -> one(n / 1_000_000.0) + (if (swedish) " mn" else "M")
			n >= 1_000 -> one(n / 1_000.0) + (if (swedish) " tn" else "K")
			else -> n.toString()
		}
		return if (swedish) "$short visningar" else if (n == 1L) "1 view" else "$short views"
	}

	/** "3 hours ago" / "för 3 timmar sedan": the words YouTube's own cards use. */
	private fun ago(sec: Long): String {
		val (n, en, sv) = when {
			sec < 3600 -> Triple(maxOf(1L, sec / 60), "minute", "minut" to "minuter")
			sec < 86_400 -> Triple(sec / 3600, "hour", "timme" to "timmar")
			else -> Triple(sec / 86_400, "day", "dag" to "dagar")
		}
		return if (swedish) "för $n ${if (n == 1L) sv.first else sv.second} sedan" else "$n $en${if (n == 1L) "" else "s"} ago"
	}
}

/** Channels you don't want to see: by id, and by name for cards that don't say their id. Entries are "id|name", either may be empty. */
class Hidden(entries: List<String>) {
	private val ids = HashSet<String>()
	private val names = HashSet<String>()

	init {
		for (e in entries) {
			e.substringBefore('|').takeIf { it.isNotEmpty() }?.let { ids.add(it) }
			e.substringAfter('|', "").takeIf { it.isNotBlank() }?.let { names.add(it.trim().lowercase(Locale.ROOT)) }
		}
	}

	val any: Boolean get() = ids.isNotEmpty() || names.isNotEmpty()

	fun hasChannel(id: String?, name: String): Boolean = (id != null && id in ids) || (name.isNotBlank() && name.trim().lowercase(Locale.ROOT) in names)

	fun has(i: Item): Boolean = any && if (i.kind == Kind.CHANNEL) hasChannel(i.id, i.title) else hasChannel(i.channelId, i.channel)
}
