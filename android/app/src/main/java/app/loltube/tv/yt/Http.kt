package app.loltube.tv.yt

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream

/** An answer from a server: status and body. */
class Answer(val code: Int, val body: String) {
	val ok: Boolean get() = code in 200..299

	fun json(): JSONObject = try {
		JSONObject(body)
	} catch (e: OutOfMemoryError) {
		throw Http.noMemory() // reading it as JSON takes several times what the text does
	} catch (e: Exception) {
		throw IOException("Unexpected answer (HTTP $code): ${body.take(160)}")
	}

	fun jsonArray(): JSONArray = try {
		JSONArray(body)
	} catch (e: Exception) {
		throw IOException("Unexpected answer (HTTP $code): ${body.take(160)}")
	}
}

/** Plain HTTP for YouTube, SponsorBlock and DeArrow. Call from a background thread. */
object Http {
	private const val MAX_BODY = 12 * 1024 * 1024

	fun get(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 15_000): Answer =
		request("GET", url, null, headers, timeoutMs)

	fun postJson(url: String, body: JSONObject, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 20_000): Answer =
		request("POST", url, body.toString(), headers + ("Content-Type" to "application/json"), timeoutMs)

	fun request(method: String, url: String, body: String?, headers: Map<String, String>, timeoutMs: Int): Answer {
		val c = URL(url).openConnection() as HttpURLConnection
		c.requestMethod = method
		c.connectTimeout = timeoutMs
		c.readTimeout = timeoutMs
		c.instanceFollowRedirects = true
		c.setRequestProperty("Accept-Encoding", "gzip")
		for ((k, v) in headers) c.setRequestProperty(k, v)
		try {
			if (body != null) {
				c.doOutput = true
				c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
			}
			val code = c.responseCode
			val raw: InputStream? = if (code in 200..399) c.inputStream else c.errorStream
			val stream = if (raw != null && "gzip".equals(c.contentEncoding, ignoreCase = true)) GZIPInputStream(raw) else raw
			val text = try {
				stream?.use { readAll(it) } ?: ""
			} catch (e: OutOfMemoryError) {
				throw noMemory()
			}
			return Answer(code, text)
		} finally {
			c.disconnect()
		}
	}

	/** An answer that doesn't fit is an error of this one request, not the end of the app. */
	internal fun noMemory(): IOException {
		app.loltube.tv.ui.Images.clearMemory()
		return IOException("Not enough memory on this TV right now")
	}

	private fun readAll(input: InputStream): String {
		val out = ByteArrayOutputStream()
		val buf = ByteArray(32 * 1024)
		var total = 0
		while (true) {
			val n = input.read(buf)
			if (n < 0) break
			total += n
			if (total > MAX_BODY) throw IOException("Answer too large")
			out.write(buf, 0, n)
		}
		return out.toString("UTF-8")
	}
}
