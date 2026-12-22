package app.loltube.tv.yt

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.util.UUID

/**
 * Signing in to YouTube the way YouTube's own TV app does: a code you enter on your phone. The tokens stay
 * on this TV. The sign-in from the old Loltube (inside the web page) is taken over, so nobody has to sign in again.
 */
object Auth {
	private const val SCOPE = "http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content"
	private const val FALLBACK_ID = "861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com"
	private const val FALLBACK_SECRET = "SboVhoG9s0rNafixCSGGKXAT"
	private const val BASE = "https://www.youtube.com"

	private lateinit var sp: SharedPreferences

	@Volatile var access: String? = null
		private set
	@Volatile private var refresh: String? = null
	@Volatile private var expires: Long = 0
	@Volatile private var clientId: String? = null
	@Volatile private var clientSecret: String? = null

	@Volatile var name: String = ""
		private set
	@Volatile var handle: String = ""
		private set
	@Volatile var photo: String? = null
		private set

	/** Called whenever someone signs in or out. */
	val listeners = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()

	val signedIn: Boolean get() = !refresh.isNullOrEmpty()

	private val lock = Any()

	fun init(context: Context) {
		sp = context.getSharedPreferences("loltube_auth", Context.MODE_PRIVATE)
		refresh = sp.getString("refresh", null)
		access = sp.getString("access", null)
		expires = sp.getLong("expires", 0)
		clientId = sp.getString("clientId", null)
		clientSecret = sp.getString("clientSecret", null)
		name = sp.getString("name", "") ?: ""
		handle = sp.getString("handle", "") ?: ""
		photo = sp.getString("photo", null)
		if (refresh == null) migrate(context)
	}

	/** The old Loltube kept its sign-in in "loltube_kept" / "loltube-auth": {access, refresh, expires, account}. */
	private fun migrate(context: Context) {
		try {
			val raw = context.getSharedPreferences("loltube_kept", Context.MODE_PRIVATE).getString("loltube-auth", null) ?: return
			val o = JSONObject(raw)
			val r = o.optString("refresh")
			if (r.isEmpty()) return
			refresh = r
			access = o.optString("access").ifEmpty { null }
			expires = o.optLong("expires", 0)
			o.optJSONObject("account")?.let {
				name = it.optString("name")
				handle = it.optString("handle")
				photo = it.optString("photo").ifEmpty { null }
			}
			save()
		} catch (e: Exception) {
			// nothing to take over
		}
	}

	private fun save() {
		sp.edit()
			.putString("refresh", refresh)
			.putString("access", access)
			.putLong("expires", expires)
			.putString("clientId", clientId)
			.putString("clientSecret", clientSecret)
			.putString("name", name)
			.putString("handle", handle)
			.putString("photo", photo)
			.commit()
	}

	private fun changed() {
		// (Called from background threads while a screen adds or removes its own.)
		for (l in listeners) try {
			l()
		} catch (e: Exception) {
			// one listener failing doesn't matter
		}
	}

	// ── The client YouTube's TV app uses (read from its script, the fallback when that fails) ──
	private fun discoveredClient(): Pair<String, String>? {
		val cached = sp.getString("tvClient", null)
		val at = sp.getLong("tvClientAt", 0)
		if (cached != null && System.currentTimeMillis() - at < 7L * 24 * 3600 * 1000) {
			val parts = cached.split('\n')
			if (parts.size == 2) return parts[0] to parts[1]
		}
		return try {
			val html = Http.get("$BASE/tv", mapOf("User-Agent" to InnerTube.TV_UA)).body
			val src = Regex("<script[^>]+src=\"([^\"]*(?:kabuki|base)[^\"]*\\.js)\"").find(html)?.groupValues?.get(1) ?: return null
			val url = when {
				src.startsWith("http") -> src
				src.startsWith("//") -> "https:$src"
				else -> BASE + src
			}
			val js = Http.get(url, mapOf("User-Agent" to InnerTube.TV_UA), 30_000).body
			val m = Regex("clientId:\"([^\"]+)\",[^\"]*?:\"([^\"]+)\"").find(js) ?: return null
			val pair = m.groupValues[1] to m.groupValues[2]
			sp.edit().putString("tvClient", pair.first + "\n" + pair.second).putLong("tvClientAt", System.currentTimeMillis()).apply()
			pair
		} catch (e: Exception) {
			null
		}
	}

	/** One at a time: YouTube's script (megabytes) is only read when the client that worked last doesn't any more. */
	private fun clients(): Sequence<Pair<String, String>> = sequence {
		val tried = HashSet<Pair<String, String>>()
		val known = clientId
		val knownSecret = clientSecret
		if (known != null && knownSecret != null && tried.add(known to knownSecret)) yield(known to knownSecret)
		discoveredClient()?.let { if (tried.add(it)) yield(it) }
		val fallback = FALLBACK_ID to FALLBACK_SECRET
		if (tried.add(fallback)) yield(fallback)
	}

	private fun deviceId(): String {
		var id = sp.getString("deviceId", null)
		if (id == null) {
			id = UUID.randomUUID().toString()
			sp.edit().putString("deviceId", id).apply()
		}
		return id
	}

	/** A token to send now, renewed first when it is (nearly) out of date; null when signed out. Background thread. */
	fun token(): String? {
		if (!signedIn) return null
		val a = access
		if (a != null && System.currentTimeMillis() < expires - 60_000) return a
		renew()
		return access?.takeIf { System.currentTimeMillis() < expires }
	}

	/**
	 * Renews the access token with the refresh token. [refused]: the token YouTube just said no to (HTTP 401), which is
	 * replaced even when it should still be good. Background thread.
	 */
	fun renew(refused: String? = null): Boolean {
		synchronized(lock) {
			return renewLocked(refused)
		}
	}

	private fun renewLocked(refused: String?): Boolean {
		val r = refresh ?: return false
		if (access != null && access != refused && System.currentTimeMillis() < expires - 60_000) return true
		var definitelyGone = false
		for ((id, secret) in clients()) {
			val t = try {
				Http.postJson(
					"$BASE/o/oauth2/token",
					JSONObject().put("client_id", id).put("client_secret", secret).put("refresh_token", r).put("grant_type", "refresh_token"),
					mapOf("User-Agent" to InnerTube.TV_UA),
				).json()
			} catch (e: Exception) {
				return false // no network: try again later, stay signed in
			}
			if (refresh != r) return false // signed out, or in as someone else, meanwhile: this answer is the old account's
			val token = t.optString("access_token")
			if (token.isNotEmpty()) {
				access = token
				expires = System.currentTimeMillis() + t.optLong("expires_in", 3600) * 1000
				clientId = id
				clientSecret = secret
				save()
				return true
			}
			// invalid_client / unauthorized_client: the token belongs to another client, try the next one.
			if (t.optString("error") == "invalid_grant") definitelyGone = true
		}
		if (definitelyGone) {
			refresh = null
			access = null
			save()
			changed()
		}
		return false
	}

	/** A sign-in in progress: the code to enter and where. */
	class Code(
		val userCode: String,
		val url: String,
		val deviceCode: String,
		val intervalMs: Long,
		val expiresAt: Long,
		val clientId: String,
		val clientSecret: String,
	)

	enum class Poll { WAIT, SLOWER, DONE, DENIED, EXPIRED }

	/** Asks YouTube for a sign-in code. Background thread. */
	fun startSignIn(): Code {
		val (id, secret) = discoveredClient() ?: (FALLBACK_ID to FALLBACK_SECRET)
		val d = Http.postJson(
			"$BASE/o/oauth2/device/code",
			JSONObject().put("client_id", id).put("scope", SCOPE).put("device_id", deviceId()).put("device_model", "ytlr::"),
			mapOf("User-Agent" to InnerTube.TV_UA),
		).json()
		val code = d.optString("user_code")
		if (code.isEmpty()) throw IllegalStateException(d.optString("error_description").ifEmpty { d.optString("error").ifEmpty { "YouTube gave no code" } })
		return Code(
			code,
			d.optString("verification_url").ifEmpty { "https://www.google.com/device" },
			d.optString("device_code"),
			maxOf(2L, d.optLong("interval", 5)) * 1000,
			System.currentTimeMillis() + d.optLong("expires_in", 1800) * 1000,
			id,
			secret,
		)
	}

	/** One check whether the code was entered. Background thread. */
	fun poll(code: Code): Poll {
		if (System.currentTimeMillis() > code.expiresAt) return Poll.EXPIRED
		val t = try {
			Http.postJson(
				"$BASE/o/oauth2/token",
				JSONObject().put("client_id", code.clientId).put("client_secret", code.clientSecret).put("code", code.deviceCode)
					.put("grant_type", "http://oauth.net/grant_type/device/1.0"),
				mapOf("User-Agent" to InnerTube.TV_UA),
			).json()
		} catch (e: Exception) {
			return Poll.WAIT
		}
		val token = t.optString("access_token")
		if (token.isNotEmpty()) {
			access = token
			refresh = t.optString("refresh_token").ifEmpty { refresh }
			expires = System.currentTimeMillis() + t.optLong("expires_in", 3600) * 1000
			clientId = code.clientId
			clientSecret = code.clientSecret
			name = ""
			handle = ""
			photo = null
			save()
			changed()
			return Poll.DONE
		}
		return when (t.optString("error")) {
			"slow_down" -> Poll.SLOWER
			"access_denied" -> Poll.DENIED
			"expired_token" -> Poll.EXPIRED
			else -> Poll.WAIT
		}
	}

	/** Name, handle and picture of the signed-in account. Background thread. */
	fun loadAccount() {
		if (!signedIn) return
		try {
			val j = InnerTube.post("account/accounts_list", JSONObject(), auth = true)
			var found: JSONObject? = null
			fun walk(n: Any?, depth: Int) {
				if (found != null || n == null || depth > 20) return
				if (n is org.json.JSONArray) {
					for (i in 0 until n.length()) walk(n.opt(i), depth + 1)
					return
				}
				if (n !is JSONObject) return
				if (n.has("accountName")) {
					found = n
					return
				}
				val keys = n.keys()
				while (keys.hasNext()) walk(n.opt(keys.next()), depth + 1)
			}
			walk(j, 0)
			val f = found ?: return
			name = Parse.text(f.opt("accountName"))
			handle = Parse.text(f.opt("channelHandle")).ifEmpty { Parse.text(f.opt("accountByline")) }
			photo = Parse.bestThumb(f.optJSONObject("accountPhoto"))
			save()
			changed()
		} catch (e: Exception) {
			// the name is nice to have
		}
	}

	fun signOut() {
		val old = refresh
		refresh = null
		access = null
		expires = 0
		name = ""
		handle = ""
		photo = null
		save()
		changed()
		if (old != null) {
			Thread {
				try {
					Http.request("POST", "$BASE/o/oauth2/revoke?token=" + java.net.URLEncoder.encode(old, "UTF-8"), "", emptyMap(), 10_000)
				} catch (e: Exception) {
					// signed out here either way
				}
			}.start()
		}
	}
}
