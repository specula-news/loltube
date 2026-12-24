package app.loltube.tv.yt

import java.io.InterruptedIOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * One video, fetched through two of YouTube's apps, one after the other. The first ([first], visionOS) answers at once,
 * so the picture is there right away, but YouTube stops its streams after about a minute. The second (the TV app) plays
 * the whole way, but its answer takes seconds: YouTube's player has to be fetched and its challenge solved ([Ejs]).
 * Both hand out the very same files (same number, date and size, which is checked for every file), so the player can go
 * on in the middle of one from the other address: nothing on screen shows it.
 *
 * No Android in here, so that it can be tried without a TV.
 */
class Relay(val first: StreamInfo, private val said: (String) -> Unit = {}, private val find: () -> StreamInfo) {
	/** An address to fetch from, and as which app. */
	class Way(val url: String, val client: Client, val second: Boolean)

	@Volatile private var second: StreamInfo? = null
	@Volatile private var addresses: Map<String, String> = emptyMap()
	@Volatile private var firstOver = false
	@Volatile private var secondOver = false
	private val started = AtomicBoolean(false)
	private val answered = CountDownLatch(1)

	/** Called once, when YouTube stops the first app's streams while its addresses are still good. */
	@Volatile var onCutOff: () -> Unit = {}

	/** True once anything came through the second app. */
	@Volatile var handedOver = false
		private set

	/** Asks the second app, in the background. Again: nothing. */
	fun begin() {
		if (!started.compareAndSet(false, true)) return
		val t = System.nanoTime()
		Thread({
			try {
				val s = find()
				addresses = (s.videos + s.audios).mapNotNull { f -> key(f.url)?.let { it to f.url } }.toMap()
				second = s
				said("second way ready after ${"%.1f".format(java.util.Locale.US, (System.nanoTime() - t) / 1e9)} s: ${Streams.key(s.client)}, ${addresses.size} files")
			} catch (e: Throwable) {
				said("no second way: ${e.message}")
			} finally {
				answered.countDown()
			}
		}, "relay").start()
	}

	/** Where to fetch a piece of the file at [url] (an address of the first app). May wait for the second app. */
	fun way(url: String): Way {
		if (firstOver && !secondOver) await()
		return viaSecond(url) ?: Way(url, first.client, false)
	}

	/** YouTube refused [tried]: the other way, or null when there is none. */
	fun other(url: String, tried: Way): Way? {
		if (tried.second) {
			// Just got, and YouTube lets it go in a moment: the first way meanwhile, else a short wait.
			if (!secondOver && second?.early() == true) {
				if (!firstOver) return Way(url, first.client, false)
				soon()
				return viaSecond(url)
			}
			if (!secondOver) {
				secondOver = true
				said("the second way was refused too")
			}
			return if (firstOver) null else Way(url, first.client, false)
		}
		if (!firstOver) {
			firstOver = true
			val good = !ranOut(url)
			said("the first way was refused" + if (good) "" else " (its address had run out)")
			if (good) onCutOff()
		}
		await()
		return viaSecond(url)
	}

	private fun viaSecond(url: String): Way? {
		if (secondOver) return null
		val s = second ?: return null
		val same = addresses[key(url) ?: return null] ?: return null
		handedOver = true
		return Way(same, s.client, true)
	}

	private fun await() {
		begin()
		try {
			answered.await(WAIT_S, TimeUnit.SECONDS)
		} catch (e: InterruptedException) {
			Thread.currentThread().interrupt() // you left, or went on to another video
			throw InterruptedIOException("stopped")
		}
	}

	companion object {
		private const val SOON_MS = 300L

		/** A moment before an address that YouTube doesn't let go yet is tried again ([StreamInfo.early]). */
		fun soon() {
			try {
				Thread.sleep(SOON_MS)
			} catch (e: InterruptedException) {
				Thread.currentThread().interrupt()
				throw InterruptedIOException("stopped")
			}
		}

		/** (Below the player's own patience, 25 s, after which it asks for new streams.) */
		private const val WAIT_S = 20L

		fun param(url: String, name: String): String? {
			val q = url.indexOf('?')
			if (q < 0) return null
			for (p in url.substring(q + 1).split('&')) {
				val eq = p.indexOf('=')
				if (eq > 0 && p.regionMatches(0, name, 0, eq) && eq == name.length) return p.substring(eq + 1)
			}
			return null
		}

		/** What makes two addresses the same file: its number, its sound track, when it was made and its size. */
		fun key(url: String): String? {
			val itag = param(url, "itag") ?: return null
			val made = param(url, "lmt") ?: return null
			val size = param(url, "clen") ?: return null
			return "$itag|${param(url, "xtags").orEmpty().replace("%3D", "=", true).replace("%3A", ":", true)}|$made|$size"
		}

		private fun ranOut(url: String): Boolean {
			val until = param(url, "expire")?.toLongOrNull() ?: return false
			return System.currentTimeMillis() / 1000 >= until - 5
		}
	}
}

/**
 * The streams of the video you are about to watch, asked for as soon as you press OK: the player's window takes a
 * moment to come up, and by then the answer is often there. Also keeps what a preview just asked for, and what
 * [Streams.lookedAt] got for the cards you rested on.
 */
object Ahead {
	private class Entry(val task: FutureTask<StreamInfo>, val at: Long)

	private const val KEEP_NS = 5 * 60 * 1_000_000_000L
	private val entries = LinkedHashMap<String, Entry>()

	private fun fresh(id: String): Entry? = entries[id]?.takeIf { System.nanoTime() - it.at < KEEP_NS }

	private fun keep(id: String, task: FutureTask<StreamInfo>) {
		entries.remove(id)
		entries[id] = Entry(task, System.nanoTime())
		while (entries.size > 5) entries.remove(entries.keys.first())
	}

	/** [calm]: only in case it's wanted, so it leaves the TV to whatever is on screen. */
	fun start(id: String, calm: Boolean = false, ask: () -> StreamInfo) {
		val task = FutureTask { ask() }
		synchronized(this) {
			if (id.isEmpty() || fresh(id) != null) return
			keep(id, task)
		}
		Thread(task, "ahead").apply { if (calm) priority = 3 }.start()
	}

	fun put(id: String, info: StreamInfo) = synchronized(this) {
		keep(id, FutureTask { info }.apply { run() })
	}

	/** The streams of [id] when they were asked for (waits for the answer), once; else null. Background thread. */
	fun take(id: String): StreamInfo? {
		val e = synchronized(this) { fresh(id).also { entries.remove(id) } } ?: return null
		return try {
			e.task.get()
		} catch (x: Exception) {
			null // asked again, and then the reason shows
		}
	}
}
