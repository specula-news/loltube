package app.loltube.tv

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Your Li'Server's streaming page (<server>/streaming/), seen from here: who is live there right now. Everybody with the
 * page open keeps a note in the page's database, sealed (AES + HMAC) so that nothing but the page writes there.
 */
object LiveRoom {
	/** The website's name on Li'Server. */
	const val SITE = "streaming"

	/** The same word as in the page. No secret: the room is open for everybody who knows the server's address. */
	private const val OPEN = "open-room-of-this-page"

	/** A note is written again every 20 seconds: older than this, and its page is gone. */
	private const val HERE_SECONDS = 65.0

	class Person(val dev: String, val name: String, val since: Long)

	private fun hmac(key: ByteArray, vararg parts: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run {
		init(SecretKeySpec(key, "HmacSHA256"))
		parts.forEach { update(it) }
		doFinal()
	}

	private val aes = hmac(OPEN.toByteArray(), "encrypt".toByteArray())
	private val mac = hmac(OPEN.toByteArray(), "sign".toByteArray())
	private val room = hmac(OPEN.toByteArray(), "room".toByteArray()).take(12).joinToString("") { "%02x".format(it) }

	/** Who is live on [server] ("https://host"); null when it has no streaming page. Off the main thread. */
	fun live(server: String): List<Person>? {
		val c = URL("$server/$SITE/_db/s-$room?limit=200").openConnection() as HttpURLConnection
		c.connectTimeout = 8_000
		c.readTimeout = 8_000
		c.instanceFollowRedirects = false
		c.setRequestProperty("User-Agent", "Loltube")
		try {
			val code = c.responseCode
			if (code == 404 || code == 403 || code == 401) return null
			if (code != 200) throw IOException("HTTP $code")
			val body = c.inputStream.use { input ->
				val out = ByteArrayOutputStream()
				val buf = ByteArray(16 * 1024)
				while (true) {
					val n = input.read(buf)
					if (n < 0) break
					out.write(buf, 0, n)
					if (out.size() > 4 * 1024 * 1024) throw IOException("too much")
				}
				out.toString("UTF-8")
			}
			return read(JSONArray(body), c.date / 1000.0)
		} finally {
			c.disconnect()
		}
	}

	/** [now]: the server's clock in seconds (0: not known, then the newest note is now). */
	fun read(notes: JSONArray, now: Double): List<Person> {
		val docs = (0 until notes.length()).mapNotNull { notes.optJSONObject(it) }
		val clock = maxOf(now, docs.maxOfOrNull { it.optDouble("updated", 0.0) } ?: 0.0)
		val out = LinkedHashMap<String, Person>()
		for (d in docs) {
			if (clock - d.optDouble("updated", 0.0) > HERE_SECONDS) continue
			val v = open(d.optJSONObject("data")?.optString("x").orEmpty()) ?: continue
			val live = v.optJSONObject("live") ?: continue
			val dev = v.optString("dev")
			if (v.optInt("v") != 1 || !DEVICE.matches(dev)) continue
			val name = v.optString("name").filter { !it.isISOControl() }.trim().take(40)
			out[dev] = Person(dev, name.ifEmpty { "Somebody" }, live.optLong("t"))
		}
		return out.values.sortedBy { it.since }
	}

	private val DEVICE = Regex("[\\w-]{6,60}")

	private fun open(sealed: String): JSONObject? = try {
		val u = Base64.decode(sealed, Base64.DEFAULT)
		val iv = u.copyOfRange(0, 16)
		val text = u.copyOfRange(16, u.size - 32)
		val good = java.security.MessageDigest.isEqual(hmac(mac, "s|".toByteArray(), iv, text), u.copyOfRange(u.size - 32, u.size))
		if (!good) null else Cipher.getInstance("AES/CBC/PKCS5Padding").run {
			init(Cipher.DECRYPT_MODE, SecretKeySpec(aes, "AES"), IvParameterSpec(iv))
			JSONObject(String(doFinal(text), Charsets.UTF_8))
		}
	} catch (e: Exception) {
		null // not a note of the page
	}
}
