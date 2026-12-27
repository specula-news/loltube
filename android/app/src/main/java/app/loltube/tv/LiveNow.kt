package app.loltube.tv

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.Hidden
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import org.json.JSONArray
import java.util.concurrent.Executors

/** Somebody who is live: a friend on your streaming page ([dev]: their device there), or a channel you subscribe to ([item]). */
class Live(val key: String, val name: String, val title: String, val since: Long, val dev: String = "", val item: Item? = null) {
	val friend: Boolean get() = item == null
}

/**
 * Who is live right now: your friends (Li'Server's streaming page, asked every 20 seconds) and the channels you subscribe
 * to (YouTube, every 5 minutes). Only while LolTube is on the screen. Somebody new is told to the screen in front, once.
 */
object LiveNow {
	interface Screen {
		fun liveChanged() {}

		/** Shows that [live] is live; false when that would be in the way right now (asked again in a second). */
		fun liveNews(live: Live): Boolean
	}

	private const val FRIENDS_MS = 20_000L
	private const val CHANNELS_MS = 5 * 60_000L
	private const val NO_PAGE_MS = 30 * 60_000L
	private const val WAIT_MS = 90_000L

	private val main = Handler(Looper.getMainLooper())
	private val worker = Executors.newSingleThreadExecutor()
	private val news = LiveNews()
	private var app: Context? = null
	private var sp: SharedPreferences? = null
	private var front: Screen? = null
	private var asked = -FRIENDS_MS
	private var pending: Pair<Live, Long>? = null

	// (the worker's own)
	private var friendsAt = 0L
	private var friendsGood = 0L
	private var channelsAt = 0L
	private var friends: List<Live> = emptyList()
	private var channels: List<Live> = emptyList()

	/** Friends first. */
	@Volatile var list: List<Live> = emptyList()
		private set

	private val tick = object : Runnable {
		override fun run() {
			val c = app ?: return
			asked = SystemClock.elapsedRealtime()
			worker.execute { look(c) }
			main.postDelayed(this, FRIENDS_MS)
		}
	}

	private val offer = object : Runnable {
		override fun run() {
			val (live, until) = pending ?: return
			val screen = front ?: return // (goes on when a screen is there again)
			if (SystemClock.elapsedRealtime() > until || list.none { it.key == live.key } || screen.liveNews(live)) pending = null
			else main.postDelayed(this, 1_000)
		}
	}

	/** [screen] is in front. */
	fun resumed(context: Context, screen: Screen) {
		if (app == null) {
			app = context.applicationContext
			sp = context.applicationContext.getSharedPreferences("live", Context.MODE_PRIVATE)
			asked = SystemClock.elapsedRealtime() - FRIENDS_MS + 5_000 // (Home first)
		}
		front = screen
		main.removeCallbacks(tick)
		main.postDelayed(tick, (asked + FRIENDS_MS - SystemClock.elapsedRealtime()).coerceIn(300, FRIENDS_MS))
		main.removeCallbacks(offer)
		main.postDelayed(offer, 1_000)
		screen.liveChanged()
	}

	fun paused(screen: Screen) {
		if (front !== screen) return
		front = null
		main.removeCallbacks(tick)
		main.removeCallbacks(offer)
	}

	/** Settings changed: looks again at once. */
	fun again() {
		worker.execute {
			friendsAt = 0L
			channelsAt = 0L
		}
		if (front == null) return
		main.removeCallbacks(tick)
		main.post(tick)
	}

	/** Channels that don't pop up (they still are in the LIVE list). */
	fun quiet(): Set<String> = sp?.getStringSet("quiet", null).orEmpty()

	fun setQuiet(channel: String, on: Boolean) {
		val all = quiet().toMutableSet()
		if (on) all.add(channel) else all.remove(channel)
		sp?.edit()?.putStringSet("quiet", all)?.apply()
	}

	private fun look(context: Context) {
		val prefs = Prefs(context)
		val now = SystemClock.elapsedRealtime()
		if (!prefs.liveFriends) friends = emptyList() else if (now >= friendsAt) try {
			val server = UpdateServer.base ?: UpdateServer.refresh(context, prefs.updateServer)
			val people = server?.let { LiveRoom.live(it) }
			if (people == null) friendsAt = now + NO_PAGE_MS // no Li'Server, or none with a streaming page
			friends = people.orEmpty().map { Live("f:" + it.dev, it.name, "On your streaming page", it.since, dev = it.dev) }
			friendsGood = now
		} catch (e: Exception) {
			if (now - friendsGood > 2 * 60_000) friends = emptyList()
		}
		if (!prefs.liveChannels || !Auth.signedIn) channels = emptyList() else if (now >= channelsAt) {
			channelsAt = now + CHANNELS_MS
			try {
				val hidden = Hidden(prefs.hiddenChannels)
				channels = Parse.feed(InnerTube.browse("FEsubscriptions")).items().filter { it.kind == Kind.LIVE && !hidden.has(it) }
					.map { Live("y:" + it.id, it.channel.ifEmpty { "A channel you follow" }, it.title, 0L, item = it) }
			} catch (e: Exception) {
				Diag.log("live channels: ${e.message}")
			}
		}
		val all = friends + channels
		main.post { found(all, now) }
	}

	private fun found(all: List<Live>, now: Long) {
		val changed = all.map { it.key + it.title } != list.map { it.key + it.title }
		list = all
		val before = told()
		val ids = all.filter { !it.friend }.map { it.key }
		if (!before.containsAll(ids)) keepTold((before + ids).distinct().takeLast(300))
		val off = quiet()
		val new = all.filter { if (it.friend) news.friend(it.key, it.since, now) else it.key !in before && it.name !in off }
		if (changed) front?.liveChanged()
		// One at a time, a friend before a channel. The others are in the LIVE list.
		new.firstOrNull()?.let {
			if (pending?.first?.friend == true && !it.friend) return
			pending = it to now + WAIT_MS
			main.removeCallbacks(offer)
			main.post(offer)
		}
	}

	private fun told(): List<String> = try {
		JSONArray(sp?.getString("told", "[]")).let { a -> (0 until a.length()).map { a.optString(it) } }
	} catch (e: Exception) {
		emptyList()
	}

	private fun keepTold(ids: List<String>) {
		sp?.edit()?.putString("told", JSONArray(ids).toString())?.apply()
	}
}

/** Whether a friend who is live just began: told once for each stream, also when it goes on with another screen. */
class LiveNews {
	private val seen = HashMap<String, Pair<Long, Long>>()

	/** [since]: when the stream began (another number when they change what they show); [now]: ms, of any clock. */
	fun friend(key: String, since: Long, now: Long): Boolean {
		val was = seen.put(key, since to now) ?: return true
		return since != was.first && now - was.second > AGAIN_MS
	}

	private companion object {
		/** Away for less than this and back: the same stream. */
		const val AGAIN_MS = 2 * 60_000L
	}
}
