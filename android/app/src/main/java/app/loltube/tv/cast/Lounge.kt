package app.loltube.tv.cast

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.Reader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.Executors

/**
 * YouTube's own line between a phone and a TV, the TV's end of it: what the Cast button of the YouTube app (and of YouTube
 * Music, [theme] "m") talks to. The phone finds this TV with a code; from then on YouTube passes on what it says ("play this",
 * "pause") and this TV answers how it goes. YouTube wants every screen to have an id with a secret, which is kept on this TV.
 *
 * Everything here waits for the net on threads of its own. What comes in goes to [on], on the listening thread.
 */
class Lounge(
	val theme: String,
	private val name: () -> String,
	private val model: String,
	private val keep: Keep,
	private val on: Listener,
	private val base: String = Lounge.base,
) {
	/** Where the id of this screen is kept. */
	interface Keep {
		fun get(key: String): String?
		fun put(key: String, value: String?)
	}

	interface Listener {
		fun message(from: Lounge, name: String, args: JSONObject)
		/** YouTube can be reached and phones can see this TV (or no longer). */
		fun line(from: Lounge, open: Boolean)
		fun log(text: String)
	}

	/** YouTube said no. */
	class Refused(val code: Int, text: String) : IOException("HTTP $code $text")

	/** One opening of the line: who this TV said it is, YouTube's names for it, and the counts it goes by. */
	private class Line(val me: Map<String, Any?>, val sid: String, val session: String, var rid: Int, @Volatile var last: Int) {
		var sent = 0
		@Volatile var poll: HttpURLConnection? = null
	}

	@Volatile private var alive = false
	@Volatile private var thread: Thread? = null
	@Volatile private var line: Line? = null
	@Volatile var open = false
		private set
	private val sender = Executors.newSingleThreadExecutor { r -> Thread(r, "cast-$theme-out").apply { isDaemon = true } }

	private var token: String? = null
	private var tokenAt = 0L

	// ── The screen: its id, the secret that goes with it ─────────────────────────
	private val device: String get() = keep.get("device") ?: UUID.randomUUID().toString().also { keep.put("device", it) }
	private val screen: String? get() = keep.get("screen.$theme")
	private val secret: String? get() = keep.get("secret.$theme")

	/** Every phone that was linked has to be linked again. */
	fun forget() {
		keep.put("screen.$theme", null)
		keep.put("secret.$theme", null)
		token = null
	}

	/** Has the screen's id and a token for it, new ones when there are none. */
	@Synchronized
	private fun ready(): String {
		token?.takeIf { System.currentTimeMillis() - tokenAt < TOKEN_MS }?.let { return it }
		for (attempt in 0..1) {
			if (screen == null || secret == null) {
				val o = JSONObject(ask("GET", "/api/lounge/pairing/generate_screen_id?enable_screen_id_secret_generation=true", null))
				val id = o.optString("screenId")
				val word = o.optString("screenIdSecret")
				if (id.isEmpty() || word.isEmpty()) throw IOException("YouTube gave no screen id")
				keep.put("screen.$theme", id)
				keep.put("secret.$theme", word)
			}
			val answer = JSONObject(ask("POST", "/api/lounge/pairing/get_lounge_token_batch", mapOf("screen_ids" to screen)))
			val t = answer.optJSONArray("screens")?.optJSONObject(0)?.optString("loungeToken").orEmpty()
			if (t.isNotEmpty()) {
				token = t
				tokenAt = System.currentTimeMillis()
				return t
			}
			forget() // YouTube doesn't know this id any more
		}
		throw IOException("YouTube gave no token")
	}

	private fun proof(): Map<String, Any?> = mapOf("screenIdSecret" to secret, "enforce_screen_id_secret_validation" to "true")

	/** A code to type in on the phone (YouTube app: Settings, Watch on TV, Enter TV code). Waits for the net. */
	fun tvCode(): String {
		val t = ready()
		return ask("POST", "/api/lounge/pairing/get_pairing_code?" + form(mapOf("ctx" to "pair") + proof()), mapOf("access_type" to "permanent", "app" to APP,
			"lounge_token" to t, "screen_id" to screen, "screen_name" to name(), "device_id" to device)).trim().also { if (!Regex("\\d{6,20}").matches(it)) throw IOException("YouTube gave no code") }
	}

	/** The code a phone on the same Wi-Fi came with ([Dial]): it finds this screen by it. Waits for the net. */
	fun register(code: String) {
		ready()
		ask("POST", "/api/lounge/pairing/register_pairing_code?" + form(proof()), mapOf("access_type" to "permanent", "app" to APP, "pairing_code" to code,
			"screen_id" to screen, "screen_name" to name(), "device_id" to device))
	}

	// ── The line ─────────────────────────────────────────────────────────────────
	@Synchronized
	fun start() {
		if (alive) return
		alive = true
		val t = Thread({ run() }, "cast-$theme").apply { isDaemon = true }
		thread = t
		sender.execute { if (thread === t) t.start() } // (after the goodbye of the line before)
	}

	/** Phones no longer see this TV. */
	@Synchronized
	fun stop() {
		if (!alive) return
		alive = false
		open = false
		val t = thread
		thread = null
		val l = line
		line = null
		sender.execute {
			if (l != null) bye(l)
			l?.poll?.disconnect()
			t?.interrupt()
		}
	}

	private fun bye(l: Line) {
		try {
			post(l, listOf("loungeScreenDisconnected" to emptyMap()))
			ask("POST", "/api/lounge/bc/bind?" + form(of(l) + mapOf("RID" to ++l.rid, "TYPE" to "terminate")), mapOf("TYPE" to "terminate"), 4_000)
		} catch (e: Exception) {
			// YouTube finds out by itself
		}
	}

	private fun params(): Map<String, Any?> = mapOf(
		"device" to "LOUNGE_SCREEN", "id" to device, "obfuscatedGaiaId" to "", "name" to name(), "app" to APP, "theme" to theme,
		"capabilities" to "dsp,dpa,ntb", "cst" to "m", "mdxVersion" to 2, "loungeIdToken" to ready(), "VER" to 8, "v" to 2, "t" to 1,
	) + proof() + mapOf("deviceInfo" to JSONObject().put("brand", "Lolish").put("model", model).put("year", 0).put("os", "Android").put("osVersion", "")
		.put("chipset", "").put("clientName", "TVHTML5").put("dialAdditionalDataSupportLevel", "unsupported").put("mdxDialServerType", "MDX_DIAL_SERVER_TYPE_UNKNOWN").toString())

	/** (Every address is a new one, so nothing on the way answers from memory.) */
	private fun new() = "zx" to UUID.randomUUID().toString().replace("-", "").take(12)

	private fun of(l: Line): Map<String, Any?> = l.me + mapOf(new(), "SID" to l.sid, "gsessionid" to l.session, "AID" to l.last)

	private fun mine(): Boolean = alive && thread === Thread.currentThread()

	private fun run() {
		var wait = 1_000L
		var refused = 0
		while (mine()) {
			val began = System.nanoTime()
			try {
				val (l, first) = bind()
				val stays = synchronized(this) {
					if (mine()) {
						line = l
						open = true
					}
					mine()
				}
				if (!stays) {
					bye(l) // stopped just while it opened
					break
				}
				refused = 0
				on.line(this, true)
				first.forEach(::give)
				listen(l)
			} catch (e: Refused) {
				if (!mine()) break
				on.log("cast: ${e.message}")
				// The token ran out; and when a new one doesn't help either, the id itself is not good any more.
				token = null
				if (e.code == 403 && ++refused == 2) forget()
			} catch (e: Exception) {
				if (!mine()) break
				on.log("cast: ${e.javaClass.simpleName} ${e.message}")
			}
			if (!mine()) break
			if ((System.nanoTime() - began) / 1_000_000 > 60_000) wait = 1_000L
			if (open && wait > 1_000L) {
				open = false
				on.line(this, false)
			}
			try {
				Thread.sleep(wait)
			} catch (e: InterruptedException) {
				continue
			}
			wait = (wait * 2).coerceAtMost(60_000)
		}
	}

	/** A new line, and what YouTube said with it. */
	private fun bind(): Pair<Line, List<JSONArray>> {
		val rid = (10_000..90_000).random()
		val me = params()
		val text = ask("POST", "/api/lounge/bc/bind?" + form(me + mapOf(new(), "RID" to rid, "CVER" to 1)), mapOf("count" to 0))
		var sid = ""
		var session = ""
		var last = 0
		val rest = ArrayList<JSONArray>()
		read(text.reader()) { m ->
			last = maxOf(last, m.optInt(0))
			val a = m.optJSONArray(1)
			when (a?.optString(0)) {
				null -> Unit
				"c" -> sid = a.optString(1)
				"S" -> session = a.optString(1)
				else -> rest.add(a)
			}
		}
		if (sid.isEmpty() || session.isEmpty()) throw IOException("YouTube opened no line")
		return Line(me, sid, session, rid, last) to rest
	}

	/** Listens until the line is lost. */
	private fun listen(l: Line) {
		var quick = 0
		while (mine()) {
			val began = System.nanoTime()
			val c = connect("GET", "/api/lounge/bc/bind?" + form(of(l) + mapOf("RID" to "rpc", "CI" to 0, "TYPE" to "xmlhttp")), QUIET_MS)
			l.poll = c
			try {
				if (!mine()) return
				if (c.responseCode == 400) return // it was cut off: a new line
				if (c.responseCode != 200) throw Refused(c.responseCode, title(text(c.errorStream).take(300)))
				read(InputStreamReader(c.inputStream, Charsets.UTF_8)) { m ->
					l.last = maxOf(l.last, m.optInt(0))
					m.optJSONArray(1)?.let(::give)
				}
			} finally {
				l.poll = null
				c.disconnect()
			}
			// YouTube ends each one after some minutes; many short ones in a row are something else.
			quick = if ((System.nanoTime() - began) / 1_000_000 < 2_000) quick + 1 else 0
			if (quick >= 5) return
			if (quick > 0) Thread.sleep(300L * quick)
		}
	}

	private fun give(a: JSONArray) {
		val what = a.optString(0)
		if (what.isEmpty() || what == "noop") return
		try {
			on.message(this, what, a.optJSONObject(1) ?: JSONObject())
		} catch (e: Exception) {
			on.log("cast $what: ${e.javaClass.simpleName} ${e.message}")
		}
	}

	// ── What this TV says ────────────────────────────────────────────────────────
	private val waiting = LinkedHashMap<String, Map<String, Any?>>()

	/** Tells the phones. What is said about the same thing before it has left is replaced. */
	fun say(what: String, args: Map<String, Any?> = emptyMap()) {
		if (!alive) return
		synchronized(waiting) {
			waiting.remove(what)
			waiting[what] = args
			if (waiting.size > 1) return // (the first one takes them all along)
		}
		sender.execute {
			val all = synchronized(waiting) {
				val l = waiting.map { it.key to it.value }
				waiting.clear()
				l
			}
			val l = line
			if (!alive || l == null || all.isEmpty()) return@execute
			try {
				post(l, all)
			} catch (e: Refused) {
				on.log("cast, saying ${all.first().first}: ${e.message}")
				if (e.code == 400 || e.code == 404 || e.code == 410) l.poll?.disconnect() // the line is gone: it opens a new one
			} catch (e: Exception) {
				on.log("cast, saying ${all.first().first}: ${e.javaClass.simpleName}")
			}
		}
	}

	private fun post(l: Line, all: List<Pair<String, Map<String, Any?>>>) {
		val body = LinkedHashMap<String, Any?>()
		body["count"] = all.size
		body["ofs"] = l.sent
		l.sent += all.size
		all.forEachIndexed { i, (what, args) ->
			body["req${i}__sc"] = what
			for ((k, v) in args) if (v != null) body["req${i}_$k"] = v
		}
		ask("POST", "/api/lounge/bc/bind?" + form(of(l) + mapOf("RID" to ++l.rid)), body, 10_000)
	}

	// ── The net ──────────────────────────────────────────────────────────────────
	private fun form(of: Map<String, Any?>): String = of.entries.filter { it.value != null }
		.joinToString("&") { "${URLEncoder.encode(it.key, "UTF-8")}=${URLEncoder.encode(it.value.toString(), "UTF-8")}" }

	private fun connect(method: String, path: String, timeoutMs: Int): HttpURLConnection {
		val c = URL(base + path).openConnection() as HttpURLConnection
		c.requestMethod = method
		c.connectTimeout = 15_000
		c.readTimeout = timeoutMs
		c.useCaches = false
		c.setRequestProperty("Accept-Encoding", "identity") // (packed, the messages would wait for more to come)
		return c
	}

	private fun ask(method: String, path: String, body: Map<String, Any?>?, timeoutMs: Int = 15_000): String {
		val c = connect(method, path, timeoutMs)
		try {
			if (body != null) {
				c.doOutput = true
				c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
				c.outputStream.use { it.write(form(body).toByteArray()) }
			}
			val code = c.responseCode
			if (code !in 200..299) throw Refused(code, title(text(c.errorStream).take(300)))
			return text(c.inputStream)
		} finally {
			c.disconnect()
		}
	}

	private fun text(from: InputStream?): String = from?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()

	/** The words of one of YouTube's error pages. */
	private fun title(html: String): String = Regex("<title>(.*?)</title>", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1) ?: ""

	companion object {
		internal var base = "https://www.youtube.com"
		private const val APP = "loltube"
		/** YouTube says something at least every half minute. */
		private const val QUIET_MS = 75_000
		/** Tokens are good for two weeks. */
		private const val TOKEN_MS = 10 * 86_400_000L

		/** YouTube's pieces: how long the next one is, a new line, and then that many characters: [[number,["what",{…}]],…]. */
		fun read(from: Reader, each: (JSONArray) -> Unit) {
			while (true) {
				var n = 0
				var any = false
				while (true) {
					val c = from.read()
					if (c < 0) return
					if (c == '\n'.code) {
						if (any) break else continue
					}
					val d = c - '0'.code
					if (d !in 0..9 || n > 20_000_000) throw IOException("Not what YouTube says")
					n = n * 10 + d
					any = true
				}
				val piece = CharArray(n)
				var at = 0
				while (at < n) {
					val got = from.read(piece, at, n - at)
					if (got < 0) return
					at += got
				}
				val a = JSONArray(String(piece))
				for (i in 0 until a.length()) a.optJSONArray(i)?.let(each)
			}
		}
	}
}
