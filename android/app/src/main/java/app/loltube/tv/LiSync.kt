package app.loltube.tv

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Your Li'Server account in Loltube, and where Loltube's settings are kept: on this TV only, or on Li'Server under
 * your Li'Server user (then they follow you to every TV with Loltube). Only Loltube's own settings go there: never
 * the YouTube sign-in, tokens or anything secret. The Li'Server password is kept in this app's private storage
 * (left out of Android's backups) only to sign in again when the session ends; it is sent to nothing but your
 * Li'Server's sign-in.
 *
 * Li'Server: POST /api/auth/login (cookie li_session + csrf), GET / PUT /api/appsettings/loltube.
 * Calls that reach the network block: call them off the main thread.
 */
object LiSync {
	private const val FILE = "loltube_liserver"
	private const val APP = "loltube"
	private const val COOKIE = "li_session"
	private const val MAX_BYTES = 512 * 1024

	/** Settings that stay on each TV. */
	private val LOCAL_ONLY = setOf("lastUpdateCheck", "updateServer", "searchHistory")

	private lateinit var appContext: Context
	private lateinit var sp: SharedPreferences
	private lateinit var settings: SharedPreferences
	private val main = Handler(Looper.getMainLooper())
	private val io = Executors.newSingleThreadExecutor()
	@Volatile private var applying = false
	@Volatile private var startupDone = false

	/** Called on the main thread after settings came from Li'Server (the screens are built again). */
	var onApplied: (() -> Unit)? = null

	/** Shown once the screens are built again after settings came from Li'Server. */
	@Volatile var appliedNote: String? = null

	/** Something to tell you (on the main thread), e.g. that Li'Server wants you to sign in again. */
	var onMessage: ((String) -> Unit)? = null

	class Remote(val settings: JSONObject?, val saved: Long, val device: String)

	/** The broadcast "sync all my apps": LolTube, Lolflix and Loltab each sync their own settings when they get it. */
	const val ACTION_SYNC_ALL = "app.lolish.action.CLOUD_SYNC"
	private val OTHER_APPS = listOf("app.lumen.player", "app.loltab.browser")

	/** What Li'Server had the last time Settings asked (for the Cloud rows), and when it asked. */
	@Volatile var lastRemote: Remote? = null
	@Volatile var lastRemoteAt = 0L

	class NeedSignIn(message: String) : IOException(message)

	private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
		if (applying || key == null || key in LOCAL_ONLY) return@OnSharedPreferenceChangeListener
		sp.edit().putLong("localChanged", System.currentTimeMillis()).apply()
		if (onServer) scheduleUpload()
	}

	fun init(context: Context) {
		if (::appContext.isInitialized) return
		appContext = context.applicationContext
		sp = appContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
		settings = appContext.getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE)
		settings.registerOnSharedPreferenceChangeListener(listener)
	}

	// ── State ────────────────────────────────────────────────────────────────────
	/** The address typed in Settings ("" = the Li'Server updates come from). */
	val address: String get() = sp.getString("address", "").orEmpty()

	val user: String get() = sp.getString("user", "").orEmpty()

	val signedIn: Boolean get() = !sp.getString("cookie", null).isNullOrEmpty() && user.isNotEmpty()

	/** Settings are kept on Li'Server (and you are signed in). */
	val onServer: Boolean get() = signedIn && sp.getString("where", "local") == "server"

	/** "https://host[:port]" of your Li'Server, or null when none is known. */
	fun base(): String? = UpdateServer.httpsBase(address) ?: UpdateServer.base

	fun setAddress(typed: String) {
		val old = base()
		sp.edit().putString("address", typed.trim()).apply()
		if (base() != old) forget()
	}

	/** "17 Dec 2026, 04:20" (or "Never"). */
	fun format(ms: Long): String =
		if (ms <= 0) "Never" else SimpleDateFormat("d MMM yyyy, HH:mm", Locale.ENGLISH).format(Date(ms))

	/** When this TV last saved its settings to Li'Server, and last loaded them from there (0 = never). */
	val savedFromHereAt: Long get() = sp.getLong("savedAt", 0)
	val loadedHereAt: Long get() = sp.getLong("loadedAt", 0)

	/** How many settings travel (the ones changed from their defaults on this TV). */
	fun syncedCount(): Int = settings.all.keys.count { it !in LOCAL_ONLY }

	/** One line for Settings: when your settings were last saved or loaded. */
	fun statusLine(): String {
		val at = sp.getLong("syncedAt", 0)
		val from = sp.getString("syncedWhat", "").orEmpty()
		if (at <= 0) return "Not saved there yet"
		val time = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(at))
		val unsaved = if (sp.getLong("localChanged", 0) > at) " · changes since then not saved yet" else ""
		return "$from $time$unsaved"
	}

	fun deviceName(): String {
		val named = try {
			android.provider.Settings.Global.getString(appContext.contentResolver, "device_name")
		} catch (e: Exception) {
			null
		}
		return (named?.takeIf { it.isNotBlank() } ?: "${Build.MANUFACTURER} ${Build.MODEL}").trim().take(60)
	}

	// ── Hello: which version runs on this TV (Li'Server's Projects page shows it) ──
	@Volatile private var helloSent = false

	/**
	 * Tells your Li'Server, once per app run, that Loltube runs here and which version: app, version, a random id
	 * for this installation (made once, kept on this TV only), the TV's make and model and Android version. No sign-in
	 * and nothing personal. Every failure (no address, an older Li'Server, no network) is ignored. Off the main thread.
	 */
	fun hello() {
		if (helloSent) return
		helloSent = true
		try {
			val install = sp.getString("install", null)?.takeIf { it.isNotEmpty() }
				?: java.util.UUID.randomUUID().toString().also { sp.edit().putString("install", it).apply() }
			val body = JSONObject()
				.put("app", APP)
				.put("version", BuildConfig.VERSION_NAME)
				.put("install", install)
				.put("device", "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(60))
				.put("android", Build.VERSION.RELEASE)
			request("POST", "/api/apps/hello", body, withSession = false)
		} catch (e: Exception) {
			// an older Li'Server (404) or none reachable: nothing to do
		}
	}

	// ── Signing in ───────────────────────────────────────────────────────────────
	/** Signs in with your Li'Server user; returns the user name Li'Server knows you by. */
	fun signIn(userName: String, password: String): String {
		val body = JSONObject().put("username", userName).put("password", password).put("remember", true)
		val a = request("POST", "/api/auth/login", body, login = true, withSession = false)
		if (a.code != 200) throw IOException(errorText(a, "Li'Server didn't accept the sign-in"))
		val json = try {
			JSONObject(a.body)
		} catch (e: Exception) {
			throw IOException("Li'Server answered something unexpected")
		}
		val cookie = a.cookie ?: throw IOException("Li'Server gave no session")
		val name = json.optJSONObject("user")?.optString("username")?.takeIf { it.isNotBlank() } ?: userName
		sp.edit()
			.putString("cookie", cookie)
			.putString("csrf", json.optString("csrf"))
			.putString("user", name)
			.putString("pass", password)
			.putString("signedInAt", base())
			.apply()
		return name
	}

	/** Signs out (and ends the session on Li'Server when it can be reached). Settings stay on this TV. */
	fun signOut() {
		try {
			if (signedIn) request("POST", "/api/auth/logout", JSONObject())
		} catch (e: Exception) {
			// Offline: the session ends by itself on Li'Server.
		}
		forget()
	}

	private fun forget() {
		sp.edit().remove("cookie").remove("csrf").remove("user").remove("pass").remove("signedInAt")
			.putString("where", "local").remove("syncedAt").remove("serverSaved").remove("syncedWhat")
			.remove("savedAt").remove("loadedAt").apply()
		lastRemote = null
		lastRemoteAt = 0
	}

	// ── Where the settings are kept ─────────────────────────────────────────────
	fun keepLocal() {
		sp.edit().putString("where", "local").apply()
		main.removeCallbacks(uploadJob)
	}

	/** From now on settings are saved on Li'Server after each change. */
	fun keepOnServer() {
		sp.edit().putString("where", "server").apply()
	}

	/** What Li'Server has for you. */
	fun fetch(): Remote {
		val a = authed("GET", "/api/appsettings/$APP", null)
		val json = JSONObject(a.body)
		val s = json.opt("settings") as? JSONObject
		val r = Remote(s, json.optLong("saved", 0), json.optString("device"))
		lastRemote = r
		lastRemoteAt = System.currentTimeMillis()
		return r
	}

	/**
	 * Sync now: changed here since the last sync → saved to Li'Server; otherwise a newer copy on Li'Server → loaded;
	 * otherwise nothing. Returns what happened, in words. Blocks: off the main thread.
	 */
	fun smartSync(): String {
		if (!signedIn) return "Sign in first"
		val remote = fetch()
		val syncedAt = sp.getLong("syncedAt", 0)
		val localChanged = sp.getLong("localChanged", 0)
		val localNewer = localChanged > syncedAt
		val serverNewer = remote.settings != null && remote.saved > sp.getLong("serverSaved", 0)
		return when {
			remote.settings == null -> {
				upload()
				"Saved"
			}
			localNewer && (!serverNewer || localChanged > remote.saved * 1000) -> {
				upload()
				"Saved"
			}
			serverNewer -> {
				apply(remote)
				"Loaded the copy from ${format(remote.saved * 1000)}"
			}
			else -> "Already the same"
		}
	}

	/** Asks Lolflix and Loltab (when they are installed) to sync their own settings too. */
	fun askOtherApps(context: Context): Int {
		var asked = 0
		for (pkg in OTHER_APPS) {
			try {
				context.sendBroadcast(android.content.Intent(ACTION_SYNC_ALL).setPackage(pkg))
				asked++
			} catch (e: Exception) {
				Diag.log("cloud sync: couldn't ask $pkg: ${e.message}")
			}
		}
		return asked
	}

	/** Saves this TV's settings on Li'Server now. */
	fun upload() {
		val body = JSONObject().put("settings", export()).put("device", deviceName())
		if (body.toString().toByteArray(Charsets.UTF_8).size > MAX_BYTES) throw IOException("The settings are too big for Li'Server")
		val started = System.currentTimeMillis()
		val a = authed("PUT", "/api/appsettings/$APP", body)
		val saved = try {
			JSONObject(a.body).optLong("saved", 0)
		} catch (e: Exception) {
			0L
		}
		sp.edit().putLong("serverSaved", saved).putLong("syncedAt", started).putLong("savedAt", started)
			.putString("syncedWhat", "Saved on Li'Server").apply()
		lastRemote = null
	}

	/** Puts the settings from Li'Server on this TV (the screens are built again). */
	fun apply(remote: Remote) {
		val s = remote.settings ?: throw IOException("Li'Server has no settings saved for ${user.ifEmpty { "you" }}")
		val prefs = s.optJSONObject("prefs") ?: throw IOException("The settings on Li'Server can't be read")
		applying = true
		try {
			val e = settings.edit()
			for (k in settings.all.keys) if (k !in LOCAL_ONLY) e.remove(k)
			val keys = prefs.keys()
			while (keys.hasNext()) {
				val k = keys.next()
				if (k in LOCAL_ONLY) continue
				val v = prefs.optJSONObject(k) ?: continue
				when {
					v.has("b") -> e.putBoolean(k, v.optBoolean("b"))
					v.has("i") -> e.putInt(k, v.optInt("i"))
					v.has("l") -> e.putLong(k, v.optLong("l"))
					v.has("f") -> e.putFloat(k, v.optDouble("f").toFloat())
					v.has("s") -> e.putString(k, v.optString("s"))
					v.has("ss") -> {
						val arr = v.optJSONArray("ss") ?: JSONArray()
						e.putStringSet(k, (0 until arr.length()).map { arr.optString(it) }.toSet())
					}
				}
			}
			e.commit()
		} finally {
			// Android tells the listeners after the commit, on the main thread: they run before this.
			main.post { applying = false }
		}
		val now = System.currentTimeMillis()
		sp.edit().putLong("serverSaved", remote.saved).putLong("syncedAt", now).putLong("loadedAt", now)
			.putString("syncedWhat", "Loaded from Li'Server").apply()
		main.post { onApplied?.invoke() }
	}

	/**
	 * At start (once per run): with settings kept on Li'Server, takes the copy there when it is newer than this
	 * TV's (saved from another TV), or saves this TV's changes there.
	 */
	fun startupSync() {
		if (startupDone) return
		startupDone = true
		if (!onServer) return
		try {
			val remote = fetch()
			val syncedAt = sp.getLong("syncedAt", 0)
			val localChanged = sp.getLong("localChanged", 0)
			val serverNewer = remote.settings != null && remote.saved > sp.getLong("serverSaved", 0)
			val localNewer = localChanged > syncedAt
			when {
				serverNewer && (!localNewer || remote.saved * 1000 > localChanged) -> apply(remote)
				localNewer || remote.settings == null -> upload()
			}
		} catch (e: NeedSignIn) {
			tell(e.message ?: "Sign in to Li'Server again")
		} catch (e: Exception) {
			Diag.log("settings sync at start: ${e.message}")
		}
	}

	private val uploadJob = Runnable {
		io.execute {
			try {
				if (onServer) upload()
			} catch (e: NeedSignIn) {
				tell(e.message ?: "Sign in to Li'Server again")
			} catch (e: Exception) {
				Diag.log("settings upload: ${e.message}")
			}
		}
	}

	private fun scheduleUpload() {
		main.removeCallbacks(uploadJob)
		main.postDelayed(uploadJob, 4_000)
	}

	private fun tell(text: String) {
		main.post { onMessage?.invoke(text) }
	}

	// ── The settings as JSON ─────────────────────────────────────────────────────
	private fun export(): JSONObject {
		val o = JSONObject()
		for ((k, v) in settings.all) {
			if (k in LOCAL_ONLY) continue
			val e = when (v) {
				is Boolean -> JSONObject().put("b", v)
				is Int -> JSONObject().put("i", v)
				is Long -> JSONObject().put("l", v)
				is Float -> JSONObject().put("f", v.toDouble())
				is String -> JSONObject().put("s", v)
				is Set<*> -> JSONObject().put("ss", JSONArray(v.map { it.toString() }))
				else -> null
			} ?: continue
			o.put(k, e)
		}
		return JSONObject().put("v", 1).put("app", APP).put("prefs", o)
	}

	// ── Talking to Li'Server ────────────────────────────────────────────────────
	private class Answer(val code: Int, val body: String, val cookie: String?)

	/** A call with your session; signs in again once (with the kept password) when the session has ended. */
	private fun authed(method: String, path: String, body: JSONObject?): Answer {
		if (!signedIn) throw NeedSignIn("Sign in to Li'Server first (Settings › Cloud (Li'Server))")
		var a = request(method, path, body)
		if (a.code == 401 || (a.code == 403 && a.body.contains("CSRF"))) {
			val pass = sp.getString("pass", null)
			if (pass.isNullOrEmpty()) {
				sp.edit().remove("cookie").remove("csrf").apply()
				throw NeedSignIn("Your Li'Server session ended: sign in again in Settings › Cloud (Li'Server)")
			}
			try {
				signIn(user, pass)
			} catch (e: IOException) {
				sp.edit().remove("cookie").remove("csrf").apply()
				throw NeedSignIn("Li'Server didn't take your saved sign-in: sign in again in Settings › Cloud (Li'Server)")
			}
			a = request(method, path, body)
		}
		when {
			a.code == 404 || a.code == 405 -> throw IOException("This Li'Server can't keep settings yet: Li'Server needs its update (build it again and restart it)")
			a.code == 403 && a.body.contains("PasswordChange") -> throw IOException("Li'Server wants a new password for ${user}: change it on Li'Server's website first")
			a.code !in 200..299 -> throw IOException(errorText(a, "Li'Server answered HTTP ${a.code}"))
		}
		return a
	}

	private fun request(method: String, path: String, body: JSONObject?, login: Boolean = false, withSession: Boolean = true): Answer {
		val base = base() ?: throw IOException("No Li'Server address: set it in Settings › Cloud (Li'Server)")
		val c = URL(base + path).openConnection() as HttpURLConnection
		c.connectTimeout = 10_000
		c.readTimeout = 20_000
		c.instanceFollowRedirects = false
		c.useCaches = false
		c.requestMethod = method
		c.setRequestProperty("User-Agent", "Loltube")
		c.setRequestProperty("Accept", "application/json")
		if (login) c.setRequestProperty("X-Li-Client", "1")
		if (withSession) {
			sp.getString("cookie", null)?.takeIf { it.isNotEmpty() }?.let { c.setRequestProperty("Cookie", "$COOKIE=$it") }
			if (method != "GET") sp.getString("csrf", null)?.takeIf { it.isNotEmpty() }?.let { c.setRequestProperty("X-CSRF-Token", it) }
		}
		try {
			if (body != null) {
				c.doOutput = true
				c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
				c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
			}
			val code = c.responseCode
			val stream = if (code < 400) c.inputStream else c.errorStream
			val text = stream?.use { input ->
				val out = ByteArrayOutputStream()
				val buf = ByteArray(16 * 1024)
				var total = 0
				while (true) {
					val n = input.read(buf)
					if (n < 0) break
					total += n
					if (total > 2 * MAX_BYTES) throw IOException("Li'Server's answer is too big")
					out.write(buf, 0, n)
				}
				out.toString("UTF-8")
			}.orEmpty()
			var cookie: String? = null
			for ((name, values) in c.headerFields) {
				if (name == null || !name.equals("Set-Cookie", ignoreCase = true)) continue
				for (v in values) {
					val first = v.substringBefore(';').trim()
					if (first.startsWith("$COOKIE=")) cookie = first.removePrefix("$COOKIE=").takeIf { it.isNotEmpty() }
				}
			}
			return Answer(code, text, cookie)
		} finally {
			c.disconnect()
		}
	}

	private fun errorText(a: Answer, fallback: String): String {
		val msg = try {
			JSONObject(a.body).optString("error")
		} catch (e: Exception) {
			""
		}
		return when {
			msg.isBlank() -> fallback
			msg == "Auth" -> "Sign in to Li'Server again"
			msg == "Blocked" -> "Li'Server blocked this TV (Security › bans)"
			else -> msg
		}
	}
}
