package app.loltube.tv.yt

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Answers YouTube's player challenges ("n" in every stream address, and the signature when there is one) the way
 * yt-dlp does: with yt-dlp's own solver (assets/ejs, public domain) run on YouTube's current player script, here in
 * a hidden WebView. Without this, YouTube's TV streams don't play; with it they play like in YouTube's own app.
 */
object Ejs {
	private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

	@Volatile private var playerId: String? = null
	@Volatile private var playerCheckedAt = 0L
	@Volatile var sts: Int = 0
		private set
	@Volatile private var preprocessed: String? = null
	private val cache = HashMap<String, String>()
	private val lock = Any()

	@SuppressLint("StaticFieldLeak")
	private var webView: WebView? = null
	private val main = Handler(Looper.getMainLooper())

	/** The current player's id and signature timestamp; downloads the player when it changed. Background thread. */
	fun ensurePlayer(context: Context) {
		synchronized(lock) {
			val now = System.currentTimeMillis()
			if (playerId != null && sts > 0 && now - playerCheckedAt < 6 * 3600 * 1000L) return
			val id = findPlayerId() ?: playerId ?: throw IOException("Couldn't find YouTube's player")
			playerCheckedAt = now
			if (id == playerId && sts > 0) return
			val dir = File(context.cacheDir, "ejs").apply { mkdirs() }
			val js = File(dir, "tvplayer-$id.js")
			val text = if (js.exists() && js.length() > 100_000) js.readText() else {
				// The TV variant of the player, as yt-dlp uses for the TV apps' challenges.
				val a = Http.get("https://www.youtube.com/s/player/$id/tv-player-ias.vflset/tv-player-ias.js", mapOf("User-Agent" to UA), 30_000)
				if (!a.ok || a.body.length < 100_000) throw IOException("Couldn't download YouTube's player (HTTP ${a.code})")
				dir.listFiles()?.forEach { it.delete() }
				keep(js, a.body)
				a.body
			}
			val stamp = Regex("(?:signatureTimestamp|sts)\\s*[=:]\\s*(\\d{5})").find(text)?.groupValues?.get(1)?.toIntOrNull()
				?: throw IOException("YouTube's player has no signature timestamp")
			val pre = File(dir, "tvpre-$id.js")
			preprocessed = if (pre.exists()) pre.readText() else null
			cache.clear()
			playerId = id
			sts = stamp
		}
	}

	/** Written whole or not at all: a file cut short (storage full, the TV switched off) would be used at every start. */
	private fun keep(file: File, text: String) {
		val part = File(file.path + ".part")
		part.writeText(text)
		if (!part.renameTo(file)) throw IOException("Couldn't keep ${file.name}")
	}

	private fun findPlayerId(): String? {
		// The player YouTube's TV page uses (what the Samsung TV app's streams are made for).
		try {
			val tv = Http.get("https://www.youtube.com/tv", mapOf("User-Agent" to Streams.TV_SAMSUNG.userAgent), 8_000).body
			Regex("/s/player/([0-9a-fA-F]{8})/").find(tv)?.groupValues?.get(1)?.let { return it }
		} catch (e: Exception) {
			// iframe_api below
		}
		try {
			val api = Http.get("https://www.youtube.com/iframe_api", mapOf("User-Agent" to UA), 12_000).body
			Regex("player\\\\?/([0-9a-fA-F]{8})\\\\?/").find(api)?.groupValues?.get(1)?.let { return it }
		} catch (e: Exception) {
			// the embed page below
		}
		return try {
			val html = Http.get("https://www.youtube.com/embed/dQw4w9WgXcQ", mapOf("User-Agent" to UA), 12_000).body
			Regex("/s/player/([0-9a-fA-F]{8})/").find(html)?.groupValues?.get(1)
		} catch (e: Exception) {
			null
		}
	}

	/**
	 * Solves [n] and [sig] challenges with the current player. Returns (n answers, signature answers).
	 * Background thread; throws when the solver can't.
	 */
	fun solve(context: Context, n: Collection<String>, sig: Collection<String>): Pair<Map<String, String>, Map<String, String>> = synchronized(lock) {
		solveLocked(context, n, sig)
	}

	private fun solveLocked(context: Context, n: Collection<String>, sig: Collection<String>): Pair<Map<String, String>, Map<String, String>> {
		ensurePlayer(context)
		val nOut = HashMap<String, String>()
		val sigOut = HashMap<String, String>()
		val nTodo = ArrayList<String>()
		val sigTodo = ArrayList<String>()
		for (c in n.distinct()) {
			val known = cache["n:$c"]
			if (known != null) nOut[c] = known else nTodo.add(c)
		}
		for (c in sig.distinct()) {
			val known = cache["s:$c"]
			if (known != null) sigOut[c] = known else sigTodo.add(c)
		}
		if (nTodo.isEmpty() && sigTodo.isEmpty()) return nOut to sigOut

		val requests = JSONArray()
		if (nTodo.isNotEmpty()) requests.put(JSONObject().put("type", "n").put("challenges", JSONArray(nTodo)))
		if (sigTodo.isNotEmpty()) requests.put(JSONObject().put("type", "sig").put("challenges", JSONArray(sigTodo)))
		val id = playerId ?: throw IOException("No player")
		val pre = preprocessed
		val input = if (pre != null) {
			JSONObject().put("type", "preprocessed").put("preprocessed_player", pre).put("requests", requests)
		} else {
			val js = File(File(context.cacheDir, "ejs"), "tvplayer-$id.js").readText()
			JSONObject().put("type", "player").put("player", js).put("requests", requests).put("output_preprocessed", true)
		}
		val output = try {
			run(context, input.toString())
		} finally {
			Bridge.call = null // it holds the whole player script and the answer: megabytes the TV needs for the video
		}
		if (output.optString("type") != "result") throw IOException("Solver: ${output.optString("error").take(200)}")
		output.optString("preprocessed_player").takeIf { it.isNotEmpty() }?.let { p ->
			preprocessed = p
			try {
				keep(File(File(context.cacheDir, "ejs"), "tvpre-$id.js"), p)
			} catch (e: Exception) {
				// it's only kept to be quicker next time
			}
		}
		val responses = output.optJSONArray("responses") ?: JSONArray()
		var index = 0
		for ((type, todo) in listOf("n" to nTodo, "sig" to sigTodo)) {
			if (todo.isEmpty()) continue
			val r = responses.optJSONObject(index++) ?: continue
			if (r.optString("type") != "result") throw IOException("Solver ($type): ${r.optString("error").take(200)}")
			val data = r.optJSONObject("data") ?: continue
			for (c in todo) {
				val v = data.optString(c)
				if (v.isEmpty()) continue
				if (type == "n") nOut[c] = v else sigOut[c] = v
				cache[(if (type == "n") "n:" else "s:") + c] = v
			}
		}
		return nOut to sigOut
	}

	/** One solver run: its input, and the answer when it comes. */
	private class Call(val id: Int, val input: String) {
		@Volatile var result: String? = null
		@Volatile var error: String? = null
		val done = CountDownLatch(1)

		fun fail(message: String) {
			if (error == null && result == null) error = message
			done.countDown()
		}
	}

	private val callIds = AtomicInteger()

	/** When the solver last failed; for a while after that the phone clients are used straight away. */
	@Volatile var failedAt = 0L
		private set

	/** What the solver page calls. Answers carry the run's id, so a late answer from an old run is ignored. */
	private object Bridge {
		@Volatile var call: Call? = null

		@JavascriptInterface
		fun input(id: Int): String = call?.takeIf { it.id == id }?.input ?: ""

		/** yt-dlp's scripts as one worker script (set once from the assets). */
		@Volatile var source: String = ""

		@JavascriptInterface
		fun workerSource(): String = source

		@JavascriptInterface
		fun done(id: Int, json: String) {
			call?.takeIf { it.id == id }?.let {
				it.result = json
				it.done.countDown()
			}
		}

		@JavascriptInterface
		fun fail(id: Int, message: String) {
			call?.takeIf { it.id == id }?.fail(message)
		}
	}

	/** The WebView's version, for reports ("124.0.6367.179"). */
	fun webViewVersion(): String = try {
		if (Build.VERSION.SDK_INT >= 26) WebView.getCurrentWebViewPackage()?.versionName ?: "?" else "?"
	} catch (e: Exception) {
		"?"
	}

	/**
	 * yt-dlp's scripts as a worker: like Deno or Node (where yt-dlp runs them), a worker has no page, so YouTube's
	 * player code run by the solver can't change the page (it switched on "Trusted Types" there, which then refused
	 * every later run). Each call gets a new worker.
	 */
	private fun workerSource(lib: String, core: String): String =
		"if (typeof structuredClone === 'undefined') { self.structuredClone = function (v) { return JSON.parse(JSON.stringify(v)); }; }\n" +
			lib + "\n" +
			"self.require = function (n) { var r = (lib.lib || lib)[n]; if (!r) { throw 'Missing library: ' + n; } return r; };\n" +
			core + "\n" +
			"self.onmessage = function (ev) {\n" +
			"  function bad(e) { postMessage({ ok: false, error: String((e && e.stack) || e) }); }\n" +
			"  try {\n" +
			"    var f = jsc.default || jsc;\n" +
			"    Promise.resolve(f(JSON.parse(ev.data))).then(function (out) { postMessage({ ok: true, out: JSON.stringify(out) }); }, bad);\n" +
			"  } catch (e) { bad(e); }\n" +
			"};\n"

	/** The page side of one call: a new worker from yt-dlp's scripts, the input in, the answer out. */
	private fun script(id: Int): String =
		"(function () {\n" +
			"var id = $id;\n" +
			"function fail(e) { try { EjsBridge.fail(id, String((e && e.stack) || e)); } catch (x) {} }\n" +
			"try {\n" +
			"if (!window.__ejsUrl) { window.__ejsUrl = URL.createObjectURL(new Blob([EjsBridge.workerSource()], { type: 'text/javascript' })); }\n" +
			"var w = new Worker(window.__ejsUrl);\n" +
			"w.onmessage = function (ev) { w.terminate(); var d = ev.data || {}; if (d.ok) { EjsBridge.done(id, d.out); } else { fail(d.error || 'no answer'); } };\n" +
			"w.onerror = function (e) { w.terminate(); fail('worker: ' + ((e && e.message) || e)); };\n" +
			"w.postMessage(EjsBridge.input(id));\n" +
			"} catch (e) { fail(e); }\n" +
			"return 'started';\n" +
			"})();"

	/** Runs the solver on [input] in the hidden WebView. Background thread. */
	@SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
	private fun run(context: Context, input: String): JSONObject {
		val call = Call(callIds.incrementAndGet(), input)
		Bridge.call = call
		if (Bridge.source.isEmpty()) {
			val lib = context.assets.open("ejs/lib.min.js").bufferedReader().use { it.readText() }
			val core = context.assets.open("ejs/core.min.js").bufferedReader().use { it.readText() }
			Bridge.source = workerSource(lib, core)
		}
		val code = script(call.id)
		val started = System.currentTimeMillis()
		main.post {
			try {
				val go = { wv: WebView ->
					wv.evaluateJavascript(code) { value ->
						// A script the WebView can't even read (too old for it) gives no "started".
						if (value == null || !value.contains("started")) call.fail("The solver didn't start (WebView ${webViewVersion()})")
					}
				}
				val existing = webView
				if (existing != null) {
					go(existing)
				} else {
					val wv = WebView(context.applicationContext)
					webView = wv // from the start, so it is closed too when its page never finishes loading
					wv.settings.javaScriptEnabled = true
					wv.addJavascriptInterface(Bridge, "EjsBridge")
					var ready = false
					wv.webViewClient = object : WebViewClient() {
						override fun onPageFinished(view: WebView, url: String) {
							if (ready || url.startsWith("about:")) return
							ready = true
							go(view)
						}

						@SuppressLint("NewApi")
						override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
							if (webView === view) webView = null
							try {
								view.destroy()
							} catch (e: Exception) {
								// gone already
							}
							Bridge.call?.fail("The solver's page stopped (out of memory?)")
							return true
						}
					}
					// A page has to be loaded before the bridge object is visible to scripts.
					wv.loadDataWithBaseURL("https://localhost/", "<html><body></body></html>", "text/html", "utf-8", null)
				}
			} catch (e: Exception) {
				call.fail(e.toString())
			}
		}
		if (!call.done.await(60, TimeUnit.SECONDS)) {
			main.post {
				webView?.destroy()
				webView = null
			}
			failedAt = System.currentTimeMillis()
			throw IOException("The solver took too long (WebView ${webViewVersion()})")
		}
		call.error?.let {
			// A clean page for the next run.
			main.post {
				webView?.destroy()
				webView = null
			}
			throw IOException("Solver: ${it.take(300)} (WebView ${webViewVersion()})")
		}
		lastSeconds = (System.currentTimeMillis() - started) / 1000.0
		failedAt = 0L
		// Close the solver's page again: it holds a lot of memory, and the TV needs it more.
		main.post {
			webView?.destroy()
			webView = null
		}
		return JSONObject(call.result ?: throw IOException("Solver gave nothing"))
	}

	/** How long the last solver run took, for reports. */
	@Volatile var lastSeconds = 0.0
		private set

	/** Gets the player and the solver ready in the background, so the first video doesn't wait for it. */
	fun warmUp(context: Context) {
		Thread {
			try {
				ensurePlayer(context)
				val (n, _) = solve(context, listOf("aBcDeFgHiJkLmNoP"), emptyList())
				app.loltube.tv.Diag.log("solver ready: ${n.size} answer, ${"%.1f".format(lastSeconds)} s, WebView ${webViewVersion()}")
			} catch (e: Exception) {
				app.loltube.tv.Diag.log("solver warm-up: ${e.message}")
			}
		}.start()
	}
}
