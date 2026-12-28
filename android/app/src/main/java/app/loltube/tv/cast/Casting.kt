package app.loltube.tv.cast

import android.app.Activity
import android.app.Application
import android.content.Context
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.Prefs
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/** What plays now, for the phone. Times in ms. */
class CastNow(val id: String, val pos: Long, val length: Long, val state: Int, val live: Boolean, val next: String?, val captions: String?) {
	companion object {
		const val IDLE = -1
		const val PLAYING = 1
		const val PAUSED = 2
		const val LOADING = 3
	}
}

/** The player, as the phone uses it. */
interface CastPlayer {
	/** Null: nothing. */
	fun castNow(): CastNow?
	fun castPlay(id: String, startMs: Long)
	fun castPause(on: Boolean)
	fun castSeek(ms: Long)
	fun castNext()
	/** The phone said stop. */
	fun castStop()
	/** Subtitles in this language ("sv"), or none. */
	fun castCaptions(lang: String?)
	fun castNote(text: String)
}

/** The videos the phone has lined up, and which of them is on. Nothing of Android in it. */
class CastQueue {
	var ids: List<String> = emptyList()
		private set
	var list: String = ""
		private set
	private var index = -1
	private var ctt = ""
	private var params = ""

	/** "setPlaylist": the video to play, or null when it names none. */
	fun set(o: JSONObject): String? {
		ids = split(o)
		list = o.optString("listId")
		ctt = o.optString("ctt")
		params = o.optString("params")
		val said = o.optString("currentIndex").toIntOrNull() ?: -1
		val id = o.optString("videoId").ifEmpty { ids.getOrNull(said).orEmpty() }
		if (!ID.matches(id)) return null
		index = if (ids.getOrNull(said) == id) said else ids.indexOf(id)
		return id
	}

	/** "updatePlaylist": something was added, taken away or moved; [now] goes on playing. */
	fun update(o: JSONObject, now: String?) {
		ids = split(o)
		o.optString("listId").takeIf { it.isNotEmpty() }?.let { list = it }
		index = near(now)
	}

	private fun split(o: JSONObject) = o.optString("videoIds").split(',').filter { ID.matches(it) }

	/** Where [id] is in the queue (the one nearest to where it was: a video can be there twice). */
	private fun near(id: String?): Int = ids.indices.filter { ids[it] == id }.minByOrNull { kotlin.math.abs(it - index) } ?: -1

	/** [id] is on now, whoever chose it. */
	fun at(id: String) {
		if (ids.getOrNull(index) != id) index = near(id)
	}

	fun after(id: String): String? {
		at(id)
		return if (index < 0) null else ids.getOrNull(index + 1)
	}

	fun before(id: String): String? {
		at(id)
		return if (index < 1) null else ids.getOrNull(index - 1)
	}

	/** What goes with "now playing". */
	fun of(id: String): Map<String, Any?> {
		at(id)
		if (index < 0) return emptyMap()
		return mapOf("currentIndex" to index, "listId" to list.ifEmpty { null }, "ctt" to ctt.ifEmpty { null }, "params" to params.ifEmpty { null })
	}

	fun step(by: Int) {
		index += by
	}

	fun clear() {
		ids = emptyList()
		index = -1
	}

	companion object {
		val ID = Regex("[\\w-]{11}")
	}
}

/**
 * The Cast button of the YouTube app plays in LolTube: while LolTube is open, phones that were linked with a TV code see it
 * wherever they are, and phones on the same Wi-Fi without a code (through LolHome also when LolTube is closed). What the phone
 * says is done here, and it is told how it goes. Everything on the main thread but where it says so.
 */
object Casting : Application.ActivityLifecycleCallbacks, Lounge.Listener {
	private val main = Handler(Looper.getMainLooper())
	private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "cast-work").apply { isDaemon = true } }
	private lateinit var app: Application
	private val sp by lazy { app.getSharedPreferences("cast", Context.MODE_PRIVATE) }
	private val lounges = HashMap<String, Lounge>()
	private var dial: Dial? = null
	private val shown = ArrayList<Activity>()
	private var front: Activity? = null
	private var running = false
	private var holdUntil = 0L

	private class Phone(val id: String, val name: String, val theme: String)

	private var phones: List<Phone> = emptyList()
	private val greeted = HashSet<String>()
	val queue = CastQueue()

	/** Played as soon as LolTube is on the screen. */
	private var waiting: Triple<String, Long, Long>? = null

	/** A phone was linked or came along (the page with the code closes). */
	var onPhone: ((String) -> Unit)? = null

	val connected: Boolean get() = phones.isNotEmpty()

	/** LolHome answers the phones on the Wi-Fi, also when LolTube is closed. */
	var home = false
		private set

	/** This TV didn't let LolTube answer them: only a TV code works then. */
	var deaf = false
		private set

	/** Autoplay as the phone set it; null: LolTube's own setting. */
	var autoplay: Boolean? = null
		private set

	private val player: CastPlayer? get() = shown.lastOrNull { it is CastPlayer && !it.isFinishing } as CastPlayer?

	private val keep = object : Lounge.Keep {
		override fun get(key: String): String? = sp.getString(key, null)
		override fun put(key: String, value: String?) = sp.edit().putString(key, value).apply()
	}

	fun init(app: Application) {
		this.app = app
		app.registerActivityLifecycleCallbacks(this)
	}

	private fun prefs() = Prefs(app)

	private val model: String get() = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(60)

	// ── On while LolTube is on the screen ────────────────────────────────────────
	private val begin = Runnable { start() }
	private val end = object : Runnable {
		override fun run() {
			if (shown.isNotEmpty()) return
			val left = holdUntil - SystemClock.elapsedRealtime()
			if (left > 0) main.postDelayed(this, left + 100) else stop()
		}
	}

	override fun onActivityStarted(activity: Activity) {
		shown.remove(activity)
		shown.add(activity)
		main.removeCallbacks(end)
		holdUntil = 0
		if (activity is CastPlayer) changed()
		if (shown.size == 1 && !running) {
			main.removeCallbacks(begin)
			main.postDelayed(begin, FIRST) // (Home first)
		}
	}

	override fun onActivityStopped(activity: Activity) {
		shown.remove(activity)
		if (activity is CastPlayer) main.post { changed() }
		if (shown.isNotEmpty()) return
		main.removeCallbacks(begin)
		main.removeCallbacks(end)
		main.postDelayed(end, 3_000) // (from one screen to the next is not leaving)
	}

	override fun onActivityResumed(activity: Activity) {
		front = activity
		val (id, at, until) = waiting ?: return
		waiting = null
		if (SystemClock.elapsedRealtime() < until) main.post { play(id, at) }
	}

	override fun onActivityPaused(activity: Activity) {
		if (front === activity) front = null
	}

	override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
	override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
	override fun onActivityDestroyed(activity: Activity) {
		shown.remove(activity)
	}

	private fun lounge(theme: String): Lounge = lounges.getOrPut(theme) { Lounge(theme, { prefs().castName }, model, keep, this) }

	private fun start() {
		if (running || !prefs().cast) return
		running = true
		main.removeCallbacks(look)
		if (!sp.getBoolean("worked", false)) main.postDelayed(look, LOOK)
		if (sp.getBoolean("linked.cl", false)) lounge("cl").start()
		if (sp.getBoolean("linked.m", false)) lounge("m").start()
		worker.execute {
			val does = tellHome(true)
			main.post {
				if (!running) return@post
				home = does
				if (does) {
					dial?.stop()
					log("cast: LolHome answers the phones on the Wi-Fi")
				} else {
					val d = dial ?: Dial(id(), { prefs().castName }, model, ::log) { code, theme -> main.post { code(code, theme) } }.also { dial = it }
					worker.execute {
						val works = d.start(app)
						log("cast: LolTube ${if (works) "answers" else "can't answer"} the phones on the Wi-Fi itself")
						main.post { deaf = !works }
					}
				}
			}
		}
	}

	private fun id(): String = sp.getString("dial", null) ?: UUID.randomUUID().toString().also { sp.edit().putString("dial", it).apply() }

	/** LolHome, when it is on this TV and runs all the time, answers the phones on the Wi-Fi: then LolTube need not be open. Not on the main thread. */
	private fun tellHome(on: Boolean): Boolean = try {
		val home = app.packageManager.resolveContentProvider("app.lolhome.tv.next", 0)
		if (home?.packageName != "app.lolhome.tv") false
		else app.contentResolver.call(Uri.parse("content://app.lolhome.tv.next"), "cast", null, Bundle().apply {
			putBoolean("on", on)
			putBoolean("tells", true)
			putString("name", prefs().castName)
			putString("id", id())
		})?.getBoolean("runs") == true
	} catch (e: Exception) {
		false // (an older LolHome doesn't know the question)
	}

	private fun stop() {
		if (!running) return
		running = false
		main.removeCallbacks(look)
		main.removeCallbacks(nobody)
		main.removeCallbacks(nothing)
		phones = emptyList()
		greeted.clear()
		queue.clear()
		autoplay = null
		lounges.values.forEach { it.stop() }
		dial?.stop()
		main.removeCallbacks(tick)
	}

	/** The setting (or the name) was changed. */
	fun again() {
		stop()
		if (prefs().cast) start() else worker.execute { tellHome(false) }
	}

	// ── Does it work? ────────────────────────────────────────────────────────────
	class Check(val works: Boolean, val asked: Boolean, val details: String)

	/** Whether phones on the Wi-Fi can find this TV. Takes some seconds: not on the main thread. */
	fun check(): Check {
		val said = if (home) try {
			val b = app.contentResolver.call(Uri.parse("content://app.lolhome.tv.next"), "casttest", null, null)
			if (b == null) Check(true, false, "LolHome (an older one) answers") else Check(b.getBoolean("works"), b.getBoolean("asked"), "LolHome: ${b.getString("details")}")
		} catch (e: Exception) {
			Check(false, false, "LolHome: ${e.javaClass.simpleName} ${e.message}")
		} else {
			val d = dial
			val test = d?.test() ?: "off"
			Check(test.startsWith("hears"), d?.heard == true, "LolTube: ${d?.status() ?: "off"}; $test")
		}
		log("cast check, ${said.details}")
		return said
	}

	/** Until a phone has played something here once: a report about how the Wi-Fi is, so what is wrong can be seen. */
	private val look = Runnable {
		val n = sp.getInt("looked", 0)
		if (!running || n >= 8) return@Runnable
		sp.edit().putInt("looked", n + 1).apply()
		worker.execute { Diag.problem(app, "cast-check", check().details) }
	}

	private val nobody = Runnable { if (running && phones.isEmpty()) Diag.problem(app, "cast-nobody", "A phone chose this TV, and didn't come") }
	private val nothing = Runnable {
		val now = player?.castNow()
		if (running && phones.isNotEmpty() && now?.state != CastNow.PLAYING && now?.state != CastNow.PAUSED) Diag.problem(app, "cast-nothing", "Asked to play, and nothing plays: ${now?.id} ${now?.state}")
	}

	// ── Linking ──────────────────────────────────────────────────────────────────
	/** A code for the phone. Waits for the net: not on the main thread. */
	fun tvCode(): String {
		val l = lounge("cl")
		val code = l.tvCode()
		sp.edit().putBoolean("linked.cl", true).apply()
		main.post {
			if (!running) start()
			l.start()
		}
		return code
	}

	/** A phone on the Wi-Fi chose this TV and came with [code]. */
	fun code(code: String, theme: String) {
		if (!prefs().cast) return
		main.removeCallbacks(begin)
		if (shown.isEmpty()) {
			// LolTube is only on its way to the screen.
			holdUntil = SystemClock.elapsedRealtime() + 25_000
			main.removeCallbacks(end)
			main.postDelayed(end, 25_000)
		}
		if (!running) start()
		val l = lounge(theme)
		sp.edit().putBoolean("linked.$theme", true).apply()
		l.start()
		worker.execute {
			try {
				if (home || app.packageManager.resolveContentProvider("app.lolhome.tv.next", 0)?.packageName == "app.lolhome.tv") app.contentResolver.call(Uri.parse("content://app.lolhome.tv.next"), "castcame", null, null)
			} catch (e: Exception) {
				// an older LolHome doesn't ask
			}
			// The phone looks for this screen until it finds it: it should be there when it does. (But the phone doesn't wait for ever.)
			val until = System.currentTimeMillis() + 1_500
			while (!l.open && System.currentTimeMillis() < until) Thread.sleep(100)
			for (attempt in 1..3) {
				try {
					l.register(code)
					main.removeCallbacks(nobody)
					main.postDelayed(nobody, 30_000)
					return@execute log("cast: a phone is let in")
				} catch (e: Exception) {
					log("cast, the phone's code: ${e.message}")
					if (attempt == 3) Diag.problem(app, "cast-code", "YouTube didn't take the phone's code: ${e.message}")
					Thread.sleep(500L * attempt)
				}
			}
		}
	}

	/** Every phone has to be linked again. */
	fun forget() {
		stop()
		sp.edit().remove("linked.cl").remove("linked.m").apply()
		for (theme in listOf("cl", "m")) lounge(theme).forget()
		if (prefs().cast) start()
	}

	val linked: Boolean get() = sp.getBoolean("linked.cl", false) || sp.getBoolean("linked.m", false)

	// ── What the phone says ──────────────────────────────────────────────────────
	override fun log(text: String) = Diag.log(text)

	override fun line(from: Lounge, open: Boolean) {
		main.post {
			log("cast: ${if (open) "phones can see this TV" else "no line to YouTube"} (${from.theme})")
			if (!open) phones = phones.filter { it.theme != from.theme }
		}
	}

	override fun message(from: Lounge, name: String, args: JSONObject) {
		main.post { if (running) heard(from, name, args) }
	}

	private fun heard(from: Lounge, name: String, o: JSONObject) {
		when (name) {
			"loungeStatus" -> {
				val before = phones
				phones = phones.filter { it.theme != from.theme } + devices(o.optString("devices")).map { Phone(it.first, it.second, from.theme) }
				phones.firstOrNull { p -> before.none { it.id == p.id } }?.let { p ->
					log("cast: ${phones.size} phone(s)")
					// (not again when the line was gone for a moment)
					if (greeted.add(p.id)) note("${p.name} is connected")
					onPhone?.invoke(p.name)
				}
				if (phones.isNotEmpty()) main.removeCallbacks(nobody)
				if (phones.isEmpty()) {
					autoplay = null
					main.removeCallbacks(tick)
				} else {
					main.removeCallbacks(tick)
					main.postDelayed(tick, EVERY)
				}
				tellAll(from)
			}
			"getNowPlaying" -> sayNow(from)
			"setPlaylist" -> {
				val id = queue.set(o) ?: return
				log("cast: asked to play $id")
				if (!sp.getBoolean("worked", false)) sp.edit().putBoolean("worked", true).apply()
				main.removeCallbacks(look)
				main.removeCallbacks(nothing)
				main.postDelayed(nothing, 25_000)
				play(id, ((o.optString("currentTime").toDoubleOrNull() ?: 0.0) * 1000).toLong())
			}
			"updatePlaylist" -> {
				queue.update(o, player?.castNow()?.id)
				sayNow(from)
			}
			"play" -> player?.castPause(false)
			"pause" -> player?.castPause(true)
			"seekTo" -> (o.optString("newTime").toDoubleOrNull())?.let { player?.castSeek((it * 1000).toLong()) }
			"stopVideo" -> {
				main.removeCallbacks(nothing)
				player?.castStop()
			}
			"next" -> player?.castNext()
			"previous" -> {
				val p = player ?: return
				val now = p.castNow() ?: return
				val before = queue.before(now.id)
				if (before == null || now.pos > 10_000) p.castSeek(0) else {
					queue.step(-1)
					p.castPlay(before, 1)
				}
			}
			"getVolume" -> sayVolume(from)
			"setVolume" -> setVolume(o)
			"setAutoplayMode" -> {
				autoplay = o.optString("autoplayMode") == "ENABLED"
				sayAutoplay(from)
			}
			"getSubtitlesTrack" -> sayCaptions(from)
			"setSubtitlesTrack" -> {
				player?.castCaptions(o.optString("languageCode").ifEmpty { null })
				sayCaptions(from)
			}
			"dpadCommand" -> press(o.optString("key"))
		}
	}

	/** The phones in "devices": id and name. */
	private fun devices(text: String): List<Pair<String, String>> = try {
		val a = JSONArray(text)
		(0 until a.length()).mapNotNull { a.optJSONObject(it) }.filter { it.optString("type") == "REMOTE_CONTROL" }
			.map { it.optString("id") to it.optString("name").filter { c -> !c.isISOControl() }.trim().take(40).ifEmpty { "A phone" } }
	} catch (e: Exception) {
		emptyList()
	}

	private fun play(id: String, at: Long) {
		// (0 would be "where you were on this TV": the phone knows better)
		val start = at.coerceAtLeast(1)
		val p = player
		val on = front
		when {
			p != null -> {
				val now = p.castNow()
				if (now?.id == id && now.state != CastNow.IDLE) {
					p.castSeek(start)
					p.castPause(false)
				} else p.castPlay(id, start)
			}
			on is MainActivity && !on.isFinishing -> on.play(id, startMs = start)
			else -> waiting = Triple(id, at, SystemClock.elapsedRealtime() + 30_000)
		}
	}

	/** The arrows of the YouTube app's remote. */
	private fun press(key: String) {
		val on = front ?: return
		val code = when (key) {
			"UP" -> KeyEvent.KEYCODE_DPAD_UP
			"DOWN" -> KeyEvent.KEYCODE_DPAD_DOWN
			"LEFT" -> KeyEvent.KEYCODE_DPAD_LEFT
			"RIGHT" -> KeyEvent.KEYCODE_DPAD_RIGHT
			"ENTER" -> KeyEvent.KEYCODE_DPAD_CENTER
			"BACK" -> {
				(on as? androidx.activity.ComponentActivity)?.onBackPressedDispatcher?.onBackPressed()
				return
			}
			else -> return
		}
		val t = SystemClock.uptimeMillis()
		on.dispatchKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0))
		on.dispatchKeyEvent(KeyEvent(t, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0))
	}

	private fun note(text: String) {
		when (val on = front) {
			is CastPlayer -> on.castNote(text)
			is MainActivity -> on.toast(text)
		}
	}

	// ── What the phone hears ─────────────────────────────────────────────────────
	private var cpnOf = ""
	private var cpn = ""
	private var toldId: String? = null

	/** Something in the player changed: another video, paused, moved. */
	fun changed(all: Boolean = false) {
		if (phones.isEmpty()) return
		val now = player?.castNow()
		for (l in lounges.values) if (phones.any { it.theme == l.theme }) {
			if (all || now?.id != toldId) sayNow(l) else sayState(l, now)
		}
		toldId = now?.id
	}

	private val tick = object : Runnable {
		override fun run() {
			if (phones.isEmpty()) return
			if (player?.castNow() != null) changed()
			main.postDelayed(this, EVERY)
		}
	}

	private fun tellAll(l: Lounge) {
		sayNow(l)
		sayAutoplay(l)
		sayVolume(l)
	}

	private fun times(now: CastNow?): Map<String, Any?> {
		if (now == null) return mapOf("state" to CastNow.IDLE, "currentTime" to 0, "duration" to 0)
		if (cpnOf != now.id) {
			cpnOf = now.id
			cpn = UUID.randomUUID().toString().replace("-", "").take(16)
		}
		val length = if (now.live) 0.0 else now.length / 1000.0
		return mapOf("currentTime" to now.pos / 1000.0, "duration" to length, "loadedTime" to length, "seekableStartTime" to 0, "seekableEndTime" to length, "state" to now.state, "cpn" to cpn)
	}

	private fun sayNow(l: Lounge) {
		val now = player?.castNow()
		if (now == null) l.say("nowPlaying") else l.say("nowPlaying", mapOf("videoId" to now.id) + times(now) + queue.of(now.id))
		sayState(l, now)
		val next = now?.let { queue.after(it.id) }
		l.say("onHasPreviousNextChanged", mapOf("hasPrevious" to (now != null), "hasNext" to (next != null || now?.next != null)))
		if (now != null && next == null) l.say("autoplayUpNext", mapOf("videoId" to now.next.takeIf { autoplay ?: prefs().autoplay }))
	}

	private fun sayState(l: Lounge, now: CastNow?) = l.say("onStateChange", times(now))

	private fun sayAutoplay(l: Lounge) = l.say("onAutoplayModeChanged", mapOf("autoplayMode" to if (autoplay ?: prefs().autoplay) "ENABLED" else "DISABLED"))

	private fun sayCaptions(l: Lounge) {
		val now = player?.castNow() ?: return
		l.say("onSubtitlesTrackChanged", mapOf("videoId" to now.id, "languageCode" to now.captions))
	}

	private val audio: AudioManager? get() = app.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

	private fun sayVolume(l: Lounge) {
		val a = audio ?: return
		val top = a.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
		val now = a.getStreamVolume(AudioManager.STREAM_MUSIC)
		l.say("onVolumeChanged", mapOf("volume" to if (a.isVolumeFixed) 100 else (now * 100f / top).roundToInt(), "muted" to a.isStreamMute(AudioManager.STREAM_MUSIC)))
	}

	private fun setVolume(o: JSONObject) {
		val a = audio ?: return
		try {
			val want = o.optString("volume").toDoubleOrNull()
			if (want != null && !a.isVolumeFixed) {
				val top = a.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
				var to = (want.coerceIn(0.0, 100.0) / 100 * top).roundToInt()
				// (one press on the phone can be less than one step on the TV: it still does something)
				val now = a.getStreamVolume(AudioManager.STREAM_MUSIC)
				val by = o.optString("delta").toDoubleOrNull() ?: 0.0
				if (to == now && by > 0 && to < top) to++ else if (to == now && by < 0 && to > 0) to--
				if (to != now) a.setStreamVolume(AudioManager.STREAM_MUSIC, to, AudioManager.FLAG_SHOW_UI)
			}
			o.optString("muted").takeIf { it.isNotEmpty() }?.let {
				a.adjustStreamVolume(AudioManager.STREAM_MUSIC, if (it == "true") AudioManager.ADJUST_MUTE else AudioManager.ADJUST_UNMUTE, 0)
			}
		} catch (e: SecurityException) {
			log("cast volume: ${e.message}")
		}
		for (l in lounges.values) if (phones.any { it.theme == l.theme }) sayVolume(l)
	}

	private const val FIRST = 4_000L
	private const val LOOK = 60_000L
	private const val EVERY = 10_000L
}
