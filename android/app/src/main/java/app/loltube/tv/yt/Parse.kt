package app.loltube.tv.yt

import org.json.JSONArray
import org.json.JSONObject

/**
 * Reads YouTube's answers into rows of cards. YouTube's TV answers use tileRenderer, search uses
 * lockupViewModel, older answers videoRenderer & co; the walker takes every one of them wherever it sits,
 * so a new wrapper around the rows doesn't make a page come out empty.
 */
object Parse {
	private val SKIP = setOf(
		"responseContext", "frameworkUpdates", "trackingParams", "clickTrackingParams", "menu", "onLongPressCommand",
		"engagementPanels", "loggingDirectives", "accessibility", "accessibilityData", "topbar", "playerOverlays",
		"onFocusCommand", "serviceEndpoint", "unifiedSharePanel", "searchBarRenderer", "feedNudgeRenderer",
	)

	private val CLASSIC = setOf(
		"videoRenderer", "compactVideoRenderer", "gridVideoRenderer", "playlistVideoRenderer", "playlistPanelVideoRenderer",
		"reelItemRenderer", "channelRenderer", "gridChannelRenderer", "playlistRenderer", "gridPlaylistRenderer",
		"compactPlaylistRenderer", "compactRadioRenderer", "radioRenderer", "pivotVideoRenderer",
	)

	private val SHELVES = setOf(
		"shelfRenderer", "richShelfRenderer", "reelShelfRenderer", "horizontalListContinuation", "gridContinuation",
		"playlistVideoListRenderer", "playlistVideoListContinuation", "horizontalCardListRenderer",
	)

	private val LISTS = setOf("gridRenderer", "horizontalListRenderer", "verticalListRenderer", "expandedShelfContentsRenderer")

	private val TIME = Regex("^\\d{1,2}(:\\d{2}){1,2}$")

	fun feed(json: JSONObject): Feed {
		val w = Walker()
		w.walk(json.opt("contents"), null, 0)
		w.walk(json.opt("continuationContents"), null, 0)
		w.walk(json.opt("onResponseReceivedActions"), null, 0)
		w.walk(json.opt("onResponseReceivedCommands"), null, 0)
		w.walk(json.opt("header"), null, 0)
		val shelves = w.shelves.filter { it.items.isNotEmpty() }
		return Feed(shelves, w.continuation, w.tabs, w.header, signedIn(json), w.shapes.joinToString(", "))
	}

	/** "yes" / "no" when YouTube says whether it answered for a signed-in viewer. */
	fun signedIn(json: JSONObject): String? {
		val params = json.optJSONObject("responseContext")?.optJSONArray("serviceTrackingParams") ?: return null
		for (i in 0 until params.length()) {
			val list = params.optJSONObject(i)?.optJSONArray("params") ?: continue
			for (j in 0 until list.length()) {
				val p = list.optJSONObject(j) ?: continue
				if (p.optString("key") == "logged_in") return if (p.optString("value") == "1") "yes" else "no"
			}
		}
		return null
	}

	private class Walker {
		val shelves = ArrayList<Shelf>()
		var continuation: String? = null
		val tabs = ArrayList<Tab>()
		var header: ChannelHeader? = null
		val shapes = LinkedHashSet<String>()
		private var loose: Shelf? = null

		fun add(shelf: Shelf?, item: Item?) {
			if (item == null || item.id.isBlank()) return
			val s = shelf ?: loose ?: Shelf("").also {
				loose = it
				shelves.add(it)
			}
			s.items.add(item)
		}

		fun setContinuation(shelf: Shelf?, token: String?) {
			if (token.isNullOrBlank()) return
			if (shelf != null) {
				if (shelf.continuation == null) shelf.continuation = token
			} else if (continuation == null) {
				continuation = token
			}
		}

		fun walk(node: Any?, shelf: Shelf?, depth: Int) {
			if (node == null || depth > 60) return
			if (node is JSONArray) {
				for (i in 0 until node.length()) walk(node.opt(i), shelf, depth + 1)
				return
			}
			if (node !is JSONObject) return
			val keys = node.keys()
			while (keys.hasNext()) {
				val key = keys.next()
				if (key in SKIP) continue
				val v = node.opt(key)
				if ((key.endsWith("Renderer") || key.endsWith("ViewModel")) && shapes.size < 16) shapes.add(key)
				val obj = v as? JSONObject
				when {
					key == "tileRenderer" -> add(shelf, obj?.let { tile(it) })
					key == "lockupViewModel" -> add(shelf, obj?.let { lockup(it) })
					key in CLASSIC -> add(shelf, obj?.let { classic(key, it) })
					key in SHELVES && obj != null -> {
						val s = Shelf(shelfTitle(obj))
						val see = command(obj.optJSONObject("endpoint"))
						if (see?.browseId != null) {
							s.browseId = see.browseId
							s.params = see.params
						}
						shelves.add(s)
						walk(obj, s, depth + 1)
					}
					key in LISTS && obj != null && shelf == null -> {
						val s = Shelf(shelfTitle(obj))
						shelves.add(s)
						walk(obj, s, depth + 1)
					}
					key == "tvSecondaryNavRenderer" && obj != null -> secondaryNav(obj, shelf, depth)
					key == "channelHeaderRenderer" && obj != null -> header = channelHeader(obj)
					key == "continuations" && v is JSONArray -> {
						for (i in 0 until v.length()) {
							val c = v.optJSONObject(i) ?: continue
							val next = c.optJSONObject("nextContinuationData") ?: c.optJSONObject("nextRadioContinuationData")
							setContinuation(shelf, next?.optString("continuation"))
						}
					}
					key == "continuationItemRenderer" && obj != null -> {
						val token = obj.optJSONObject("continuationEndpoint")?.optJSONObject("continuationCommand")?.optString("token")
						setContinuation(shelf, token)
					}
					else -> if (v is JSONObject || v is JSONArray) walk(v, shelf, depth + 1)
				}
			}
		}

		/** The TV's tabs (Subscriptions: All + every channel); only the chosen tab has rows. */
		private fun secondaryNav(nav: JSONObject, shelf: Shelf?, depth: Int) {
			val sections = nav.optJSONArray("sections") ?: return
			for (i in 0 until sections.length()) {
				val list = sections.optJSONObject(i)?.optJSONObject("tvSecondaryNavSectionRenderer")?.optJSONArray("tabs") ?: continue
				for (j in 0 until list.length()) {
					val tab = list.optJSONObject(j)?.optJSONObject("tabRenderer") ?: continue
					val be = tab.optJSONObject("endpoint")?.optJSONObject("browseEndpoint")
					val id = be?.optString("browseId").orEmpty()
					if (id.isNotEmpty()) {
						tabs.add(
							Tab(
								text(tab.opt("title")),
								id,
								be?.optString("params")?.takeIf { it.isNotEmpty() },
								bestThumb(tab.optJSONObject("thumbnail")),
								tab.optBoolean("selected"),
							)
						)
					}
					tab.opt("content")?.let { walk(it, shelf, depth + 1) }
				}
			}
		}
	}

	// ── Text, pictures, commands ──────────────────────────────────────────────────
	fun text(v: Any?): String = when (v) {
		null -> ""
		is String -> v
		is JSONObject -> when {
			v.has("simpleText") -> v.optString("simpleText")
			v.has("runs") -> {
				val runs = v.optJSONArray("runs")
				val sb = StringBuilder()
				if (runs != null) for (i in 0 until runs.length()) sb.append(runs.optJSONObject(i)?.optString("text").orEmpty())
				sb.toString()
			}
			v.has("content") -> v.optString("content")
			else -> ""
		}
		else -> ""
	}

	fun fixUrl(url: String?): String? = when {
		url.isNullOrBlank() -> null
		url.startsWith("//") -> "https:$url"
		else -> url
	}

	/** The widest picture of {thumbnails: […]} or {sources: […]}. */
	fun bestThumb(v: JSONObject?): String? {
		val arr = v?.optJSONArray("thumbnails") ?: v?.optJSONArray("sources") ?: return null
		var best: String? = null
		var bestWidth = -1
		for (i in 0 until arr.length()) {
			val o = arr.optJSONObject(i) ?: continue
			val url = o.optString("url")
			val w = o.optInt("width", 0)
			if (url.isNotEmpty() && w >= bestWidth) {
				best = url
				bestWidth = w
			}
		}
		return fixUrl(best)
	}

	/** The first value under [key] anywhere below [node]. */
	fun find(node: Any?, key: String, depth: Int = 0): Any? {
		if (node == null || depth > 40) return null
		if (node is JSONArray) {
			for (i in 0 until node.length()) find(node.opt(i), key, depth + 1)?.let { return it }
			return null
		}
		if (node !is JSONObject) return null
		if (node.has(key)) return node.opt(key)
		val keys = node.keys()
		while (keys.hasNext()) {
			val k = keys.next()
			if (k in SKIP) continue
			find(node.opt(k), key, depth + 1)?.let { return it }
		}
		return null
	}

	class Cmd(val videoId: String?, val playlistId: String?, val browseId: String?, val params: String?, val reel: Boolean)

	fun command(o: JSONObject?): Cmd? {
		if (o == null) return null
		o.optJSONObject("watchEndpoint")?.let {
			return Cmd(it.optString("videoId").ifEmpty { null }, it.optString("playlistId").ifEmpty { null }, null, null, false)
		}
		o.optJSONObject("reelWatchEndpoint")?.let { return Cmd(it.optString("videoId").ifEmpty { null }, null, null, null, true) }
		o.optJSONObject("watchPlaylistEndpoint")?.let { return Cmd(null, it.optString("playlistId").ifEmpty { null }, null, null, false) }
		o.optJSONObject("browseEndpoint")?.let {
			return Cmd(null, null, it.optString("browseId").ifEmpty { null }, it.optString("params").ifEmpty { null }, false)
		}
		o.optJSONObject("innertubeCommand")?.let { return command(it) }
		o.optJSONObject("onTap")?.let { return command(it) }
		o.optJSONObject("navigationEndpoint")?.let { return command(it) }
		return null
	}

	private fun shelfTitle(o: JSONObject): String {
		text(o.opt("title")).takeIf { it.isNotBlank() }?.let { return it }
		val header = o.optJSONObject("headerRenderer") ?: o.optJSONObject("header") ?: return ""
		return text(find(header, "title")).trim()
	}

	// ── The card kinds ────────────────────────────────────────────────────────────
	private fun kindOf(cmd: Cmd?, type: String, id: String): Kind? {
		val t = type.uppercase()
		return when {
			t.contains("SHORT") || cmd?.reel == true -> Kind.SHORT
			t.contains("CHANNEL") || (cmd?.browseId?.startsWith("UC") == true && cmd?.videoId == null) -> Kind.CHANNEL
			t.contains("PLAYLIST") || t.contains("PODCAST") || t.contains("SHOW") || t.contains("ALBUM") || t.contains("MIX") ||
				(cmd?.videoId == null && cmd?.browseId?.startsWith("VL") == true) -> Kind.PLAYLIST
			cmd?.videoId != null || t.contains("VIDEO") -> Kind.VIDEO
			id.startsWith("UC") -> Kind.CHANNEL
			else -> null
		}
	}

	/** YouTube's TV card. */
	fun tile(t: JSONObject): Item? {
		val meta = t.optJSONObject("metadata")?.optJSONObject("tileMetadataRenderer")
		val title = text(meta?.opt("title")).trim()
		val lines = ArrayList<String>()
		val lineParts = ArrayList<List<String>>()
		val badges = ArrayList<String>()
		val lineArr = meta?.optJSONArray("lines")
		if (lineArr != null) {
			for (i in 0 until lineArr.length()) {
				val items = lineArr.optJSONObject(i)?.optJSONObject("lineRenderer")?.optJSONArray("items") ?: continue
				val parts = ArrayList<String>()
				for (j in 0 until items.length()) {
					val li = items.optJSONObject(j)?.optJSONObject("lineItemRenderer") ?: continue
					val s = text(li.opt("text")).trim()
					if (s.isNotEmpty() && s != "•") parts.add(s)
					li.optJSONObject("badge")?.optJSONObject("metadataBadgeRenderer")?.optString("label")?.takeIf { it.isNotBlank() }?.let { badges.add(it) }
				}
				if (parts.isNotEmpty()) {
					lines.add(parts.joinToString(" • "))
					lineParts.add(parts)
				}
			}
		}
		// One line with everything ("Channel • 2K views • 3 hours ago"): the channel first, the rest below it.
		if (lineParts.size == 1 && lineParts[0].size > 1) {
			lines.clear()
			lines.add(lineParts[0][0])
			lines.add(lineParts[0].drop(1).joinToString(" • "))
		}
		val header = t.optJSONObject("header")?.optJSONObject("tileHeaderRenderer")
		val thumb = bestThumb(header?.optJSONObject("thumbnail"))
		var duration = ""
		var live = false
		var progress = 0
		val overlays = header?.optJSONArray("thumbnailOverlays")
		if (overlays != null) {
			for (i in 0 until overlays.length()) {
				val o = overlays.optJSONObject(i) ?: continue
				o.optJSONObject("thumbnailOverlayTimeStatusRenderer")?.let {
					val s = text(it.opt("text")).trim()
					if (it.optString("style") == "LIVE" || s.equals("LIVE", true)) live = true else if (s.isNotEmpty()) duration = s
				}
				o.optJSONObject("thumbnailOverlayResumePlaybackRenderer")?.let { progress = it.optInt("percentDurationWatched", 0) }
			}
		}
		if (badges.any { it.equals("LIVE", true) }) live = true
		val cmd = command(t.optJSONObject("onSelectCommand"))
		val contentId = t.optString("contentId")
		var kind = kindOf(cmd, t.optString("contentType"), contentId) ?: return null
		if (kind == Kind.VIDEO && live) kind = Kind.LIVE
		return when (kind) {
			Kind.CHANNEL -> Item(
				Kind.CHANNEL, cmd?.browseId ?: contentId, title, lines.joinToString(" • "), "", thumb,
				browseId = cmd?.browseId ?: contentId, params = cmd?.params,
			)
			Kind.PLAYLIST -> {
				val pid = cmd?.playlistId ?: cmd?.browseId?.removePrefix("VL") ?: contentId
				Item(
					Kind.PLAYLIST, pid, title, lines.firstOrNull().orEmpty(), lines.drop(1).joinToString(" • "), thumb,
					duration = duration, browseId = cmd?.browseId ?: "VL$pid", params = cmd?.params, playlistId = pid,
				)
			}
			else -> {
				val vid = cmd?.videoId ?: contentId
				Item(
					kind, vid, title, lines.firstOrNull().orEmpty(), lines.drop(1).joinToString(" • "), thumb, duration, progress,
					channelId = channelIn(t), playlistId = cmd?.playlistId, badges = badges,
				)
			}
		}
	}

	private val CHANNEL_ID = Regex("^UC[0-9A-Za-z_-]{22}$")

	/**
	 * The channel a video card belongs to: the first channel page (browseId UC…) its menu ("Go to channel") or byline
	 * points to. Null when the card doesn't say.
	 */
	fun channelIn(node: Any?, depth: Int = 0): String? {
		if (node == null || depth > 14) return null
		if (node is JSONArray) {
			for (i in 0 until node.length()) channelIn(node.opt(i), depth + 1)?.let { return it }
			return null
		}
		if (node !is JSONObject) return null
		node.optJSONObject("browseEndpoint")?.optString("browseId")?.let { if (CHANNEL_ID.matches(it)) return it }
		val keys = node.keys()
		while (keys.hasNext()) {
			val k = keys.next()
			if (k == "thumbnail" || k == "thumbnails" || k == "image" || k == "trackingParams" || k == "accessibility") continue
			val v = node.opt(k)
			if (v is JSONObject || v is JSONArray) channelIn(v, depth + 1)?.let { return it }
		}
		return null
	}

	/** The newer card (search, some rows). */
	fun lockup(l: JSONObject): Item? {
		val id = l.optString("contentId")
		val md = l.optJSONObject("metadata")?.optJSONObject("lockupMetadataViewModel")
		val title = text(md?.opt("title")).trim()
		val rows = ArrayList<String>()
		val badges = ArrayList<String>()
		val rowArr = md?.optJSONObject("metadata")?.optJSONObject("contentMetadataViewModel")?.optJSONArray("metadataRows")
		if (rowArr != null) {
			for (i in 0 until rowArr.length()) {
				val row = rowArr.optJSONObject(i) ?: continue
				val parts = row.optJSONArray("metadataParts")
				val texts = ArrayList<String>()
				if (parts != null) for (j in 0 until parts.length()) {
					val s = text(parts.optJSONObject(j)?.opt("text")).trim()
					if (s.isNotEmpty()) texts.add(s)
				}
				val b = row.optJSONArray("badges")
				if (b != null) for (j in 0 until b.length()) {
					b.optJSONObject(j)?.optJSONObject("badgeViewModel")?.optString("badgeText")?.takeIf { it.isNotBlank() }?.let { badges.add(it) }
				}
				if (texts.isNotEmpty()) rows.add(texts.joinToString(" • "))
			}
		}
		val image = l.optJSONObject("contentImage")
		val tv = image?.optJSONObject("thumbnailViewModel")
			?: image?.optJSONObject("collectionThumbnailViewModel")?.optJSONObject("primaryThumbnail")?.optJSONObject("thumbnailViewModel")
		val thumb = bestThumb(tv?.optJSONObject("image"))
		var duration = ""
		var live = false
		collectBadgeTexts(tv?.opt("overlays")).forEach { s ->
			when {
				TIME.matches(s) -> duration = s
				s.equals("LIVE", true) -> live = true
			}
		}
		val progress = (find(tv?.opt("overlays"), "thumbnailOverlayProgressBarViewModel") as? JSONObject)?.optInt("startPercent", 0) ?: 0
		val cmd = command(l.optJSONObject("rendererContext")?.optJSONObject("commandContext")?.optJSONObject("onTap"))
		var kind = kindOf(cmd, l.optString("contentType"), id) ?: return null
		if (kind == Kind.VIDEO && live) kind = Kind.LIVE
		return when (kind) {
			Kind.CHANNEL -> Item(Kind.CHANNEL, cmd?.browseId ?: id, title, rows.joinToString(" • "), "", thumb, browseId = cmd?.browseId ?: id, params = cmd?.params)
			Kind.PLAYLIST -> {
				val pid = cmd?.playlistId ?: cmd?.browseId?.removePrefix("VL") ?: id
				val count = collectBadgeTexts(tv?.opt("overlays")).firstOrNull { !TIME.matches(it) }.orEmpty()
				Item(
					Kind.PLAYLIST, pid, title, rows.firstOrNull().orEmpty(), listOf(count).plus(rows.drop(1)).filter { it.isNotBlank() }.joinToString(" • "),
					thumb, browseId = cmd?.browseId ?: "VL$pid", params = cmd?.params, playlistId = pid,
				)
			}
			else -> Item(
				kind, cmd?.videoId ?: id, title, rows.firstOrNull().orEmpty(), rows.drop(1).joinToString(" • "), thumb, duration, progress,
				channelId = channelIn(md) ?: channelIn(l.optJSONObject("rendererContext")), playlistId = cmd?.playlistId, badges = badges,
			)
		}
	}

	private fun collectBadgeTexts(node: Any?): List<String> {
		val out = ArrayList<String>()
		fun walk(n: Any?, depth: Int) {
			if (n == null || depth > 12) return
			if (n is JSONArray) {
				for (i in 0 until n.length()) walk(n.opt(i), depth + 1)
				return
			}
			if (n !is JSONObject) return
			n.optJSONObject("thumbnailBadgeViewModel")?.optString("text")?.takeIf { it.isNotBlank() }?.let { out.add(it.trim()) }
			val keys = n.keys()
			while (keys.hasNext()) {
				val k = keys.next()
				if (k == "thumbnailBadgeViewModel") continue
				walk(n.opt(k), depth + 1)
			}
		}
		walk(node, 0)
		return out
	}

	/** videoRenderer & co (older answers, playlists, mixes). */
	fun classic(key: String, o: JSONObject): Item? {
		val thumb = bestThumb(o.optJSONObject("thumbnail")) ?: bestThumb((o.optJSONArray("thumbnails")?.optJSONObject(0)))
		return when (key) {
			"channelRenderer", "gridChannelRenderer" -> {
				val id = o.optString("channelId").ifEmpty { return null }
				val sub = listOf(text(o.opt("subscriberCountText")), text(o.opt("videoCountText"))).filter { it.isNotBlank() }.joinToString(" • ")
				Item(Kind.CHANNEL, id, text(o.opt("title")), sub, "", thumb, browseId = id)
			}
			"playlistRenderer", "gridPlaylistRenderer", "compactPlaylistRenderer", "compactRadioRenderer", "radioRenderer" -> {
				val id = o.optString("playlistId").ifEmpty { return null }
				val count = text(o.opt("videoCountText")).ifEmpty { o.optString("videoCount").takeIf { it.isNotEmpty() }?.let { "$it videos" }.orEmpty() }
				val by = text(o.opt("shortBylineText")).ifEmpty { text(o.opt("longBylineText")) }
				Item(Kind.PLAYLIST, id, text(o.opt("title")), by, count, thumb, browseId = "VL$id", playlistId = id)
			}
			else -> {
				val id = o.optString("videoId").ifEmpty { return null }
				val title = text(o.opt("title")).ifEmpty { text(o.opt("headline")) }
				val channel = text(o.opt("shortBylineText")).ifEmpty { text(o.opt("longBylineText")) }.ifEmpty { text(o.opt("ownerText")) }
				val views = text(o.opt("shortViewCountText")).ifEmpty { text(o.opt("viewCountText")) }
				val meta = listOf(views, text(o.opt("publishedTimeText"))).filter { it.isNotBlank() }.joinToString(" • ")
				var duration = text(o.opt("lengthText"))
				var live = false
				val overlays = o.optJSONArray("thumbnailOverlays")
				if (overlays != null) for (i in 0 until overlays.length()) {
					overlays.optJSONObject(i)?.optJSONObject("thumbnailOverlayTimeStatusRenderer")?.let {
						val s = text(it.opt("text"))
						if (it.optString("style") == "LIVE") live = true else if (duration.isEmpty()) duration = s
					}
				}
				val channelId = command(o.optJSONObject("shortBylineText")?.optJSONArray("runs")?.optJSONObject(0)?.optJSONObject("navigationEndpoint"))?.browseId
				val kind = when {
					key == "reelItemRenderer" -> Kind.SHORT
					live -> Kind.LIVE
					else -> Kind.VIDEO
				}
				Item(kind, id, title, channel, meta, thumb, duration, channelId = channelId, playlistId = o.optString("playlistId").ifEmpty { null })
			}
		}
	}

	private fun channelHeader(o: JSONObject): ChannelHeader {
		val subtitle = ArrayList<String>()
		val items = o.optJSONObject("subtitle")?.optJSONObject("lineRenderer")?.optJSONArray("items")
		if (items != null) for (i in 0 until items.length()) {
			val s = text(items.optJSONObject(i)?.optJSONObject("lineItemRenderer")?.opt("text")).trim()
			if (s.isNotEmpty() && s != "•") subtitle.add(s)
		}
		return ChannelHeader(
			text(o.opt("title")),
			subtitle.joinToString(" • "),
			bestThumb(o.optJSONObject("avatar")),
			bestThumb(o.optJSONObject("backgroundImage")),
		)
	}
}
