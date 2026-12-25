package app.loltube.tv

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** A GitHub release asset (an APK). */
data class Asset(val name: String, val url: String, val size: Long)

/** The newest GitHub release of a repository. */
data class Release(val tag: String, val version: String, val notes: String, val assets: List<Asset>, val from: String = "GitHub")

/**
 * Network requests made for the page (YouTube's security policy blocks them inside it) and
 * GitHub release lookups. Only the hosts Loltube needs are allowed.
 */
object Net {
	private const val USER_AGENT = "Loltube"
	private val ALLOWED_HOSTS = setOf(
		"sponsor.ajay.app",
		"dearrow-thumb.ajay.app",
		"api.github.com",
		"github.com",
		"objects.githubusercontent.com",
		"release-assets.githubusercontent.com",
		"raw.githubusercontent.com",
	)

	/** Release files and release info: the hosts above, or the Li'Server that updates come from. */
	fun isUpdateAllowed(url: String): Boolean = isAllowed(url) || UpdateServer.isServerUrl(url)

	fun isAllowed(url: String): Boolean {
		return try {
			val u = URL(url)
			u.protocol == "https" && ALLOWED_HOSTS.contains(u.host.lowercase())
		} catch (e: Exception) {
			false
		}
	}

	/** A report (Settings › Send a report) to the Li'Server updates come from: its answer as text. */
	fun postReport(json: String): String {
		val base = UpdateServer.base ?: throw IOException("No Li'Server known: set it in Lolflix, or Settings › Update server")
		val c = URL("$base/api/reports").openConnection() as HttpURLConnection
		c.connectTimeout = 10_000
		c.readTimeout = 30_000
		c.requestMethod = "POST"
		c.doOutput = true
		c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
		c.setRequestProperty("User-Agent", USER_AGENT)
		try {
			c.outputStream.use { it.write(json.toByteArray(Charsets.UTF_8)) }
			val code = c.responseCode
			val body = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
			if (code !in 200..299) throw IOException("Li'Server answered HTTP $code ${body.take(200)}")
			return body
		} finally {
			c.disconnect()
		}
	}

	/** GET as text: returns (status, body). Bodies are capped at 4 MB. [update]: release info, Li'Server allowed too. */
	fun get(url: String, accept: String? = null, update: Boolean = false): Pair<Int, String> {
		if (!(if (update) isUpdateAllowed(url) else isAllowed(url))) throw IOException("Address not allowed: $url")
		val c = URL(url).openConnection() as HttpURLConnection
		c.connectTimeout = 10_000
		c.readTimeout = 15_000
		c.instanceFollowRedirects = true
		c.setRequestProperty("User-Agent", USER_AGENT)
		if (accept != null) c.setRequestProperty("Accept", accept)
		try {
			val code = c.responseCode
			val stream = if (code in 200..299) c.inputStream else c.errorStream
			val body = stream?.use { input ->
				val out = ByteArrayOutputStream()
				val buf = ByteArray(16 * 1024)
				var total = 0
				while (true) {
					val n = input.read(buf)
					if (n < 0) break
					total += n
					if (total > 4 * 1024 * 1024) break
					out.write(buf, 0, n)
				}
				out.toString("UTF-8")
			} ?: ""
			return Pair(code, body)
		} finally {
			c.disconnect()
		}
	}

	/**
	 * The newest release of [repo] ("owner/name"), or null when there is none yet: from Li'Server first
	 * ([UpdateServer]), from GitHub (its backup) when Li'Server has none or can't be reached. "liserver/<project>" is
	 * only on Li'Server.
	 */
	fun latestRelease(repo: String): Release? {
		if (repo.startsWith("liserver/")) {
			val server = UpdateServer.base ?: throw IOException("Only your Li'Server has it, and no Li'Server is known here")
			val (code, body) = get("$server/releases/${repo.substringAfter('/')}/latest.json", update = true)
			return if (code in 200..299) parseRelease(body, "Li'Server") else null
		}
		UpdateServer.base?.let { server ->
			try {
				val (code, body) = get("$server/gh/repos/$repo/releases/latest", "application/vnd.github+json", update = true)
				if (code in 200..299) parseRelease(body, "Li'Server").takeIf { it.assets.isNotEmpty() }?.let { return it }
			} catch (e: Exception) {
				// Li'Server not reachable from here: GitHub has the same releases
			}
		}
		val (code, body) = get("https://api.github.com/repos/$repo/releases/latest", "application/vnd.github+json")
		if (code == 404) return null
		if (code !in 200..299) throw IOException("GitHub answered HTTP $code")
		return parseRelease(body, "GitHub")
	}

	private fun parseRelease(body: String, from: String): Release {
		val json = JSONObject(body)
		val tag = json.optString("tag_name")
		val list = ArrayList<Asset>()
		val assets = json.optJSONArray("assets")
		if (assets != null) {
			for (i in 0 until assets.length()) {
				val a = assets.optJSONObject(i) ?: continue
				list.add(Asset(a.optString("name"), a.optString("browser_download_url"), a.optLong("size", -1L)))
			}
		}
		val notes = json.optString("body").takeIf { it != "null" }.orEmpty()
		return Release(tag, tag.trimStart('v', 'V'), cleanNotes(notes), list, from)
	}

	/** Release notes without commit trailer lines. */
	private fun cleanNotes(body: String): String = body.lines()
		.filterNot { Regex("(?i)^\\s*co-authored-by:").containsMatchIn(it) }
		.joinToString("\n")
		.trim()

	/** True when [candidate] ("v1.0.12") is newer than [current] ("1.0.11"). */
	fun isNewer(candidate: String, current: String): Boolean {
		val a = parts(candidate)
		val b = parts(current)
		for (i in 0 until maxOf(a.size, b.size)) {
			val x = a.getOrElse(i) { 0 }
			val y = b.getOrElse(i) { 0 }
			if (x != y) return x > y
		}
		return false
	}

	private fun parts(v: String): List<Int> =
		v.trim().trimStart('v', 'V').split('.', '-', '+').mapNotNull { p -> p.takeWhile { it.isDigit() }.toIntOrNull() }
}
