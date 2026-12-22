package app.loltube.tv.ui

import android.graphics.Outline
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.R
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.Feed
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Shelf
import app.loltube.tv.yt.Tab
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Your library like Subscriptions: the sections on the left (History, Watch later, Liked videos, Playlists, then
 * each of your playlists by name), the chosen section's videos on the right. RIGHT goes into the grid, LEFT from
 * its first column back to the list.
 *
 * YouTube's TV app keeps your playlists as tabs of the library page (FEmy_youtube), not as rows, and only the
 * chosen tab has cards; so the tabs are read, and the playlist pages (FEplaylist_aggregation, FElibrary) are asked
 * too, and every playlist found is listed.
 */
class LibraryPage(main: MainActivity) : GridPage(main, "library", leftOffsetDp = MENU_DP) {
	override val navId = "library"

	private class Section(
		val key: String,
		val title: String,
		val icon: Int,
		val browseId: String?,
		val params: String? = null,
		val thumb: String? = null,
		/** A playlist: its videos play in order from the one you choose. */
		val playlistId: String? = null,
	)

	/**
	 * What the library pages hold besides History, Watch later and Liked videos. [specials]: Liked videos and Watch
	 * later as playlist cards (picture and count), shown first under Playlists like on YouTube.
	 */
	private class Found(val playlists: List<Item>, val others: List<Section>, val specials: List<Item> = emptyList())

	private val menuScroll = TvScrollView(main)
	private val menu = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(16), Theme.dp(8), Theme.dp(10), Theme.dp(120))
	}
	private var sections: List<Section> = builtIn()
	private var selected = "history"
	private var pickJob: Runnable? = null
	private var discovering = false

	@Volatile private var found: Found? = null
	private val discoverLock = Any()

	init {
		menuScroll.addView(menu, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		frame.addView(menuScroll, FrameLayout.LayoutParams(Theme.dp(MENU_DP + 20), ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(104 - 26 + main.pageTopDp(26)) })
	}

	private fun builtIn(): List<Section> = listOf(
		Section("history", "History", R.drawable.ic_replay, "FEhistory"),
		Section("later", "Watch later", R.drawable.ic_watch_later, "VLWL", playlistId = "WL"),
		Section("liked", "Liked videos", R.drawable.ic_thumb_up, "VLLL", playlistId = "LL"),
		Section("playlists", "Playlists", R.drawable.ic_library, null),
	)

	override fun onShow() {
		if (!loaded) reload()
	}

	override fun onAccountChanged() {
		loaded = false
		found = null
		sections = builtIn()
		selected = "history"
		if (main.page === this) reload()
	}

	override fun reload() {
		titleView.text = "Library"
		if (!Auth.signedIn) {
			menu.removeAllViews()
			subView.text = ""
			state.show("Sign in to see your library", "History, Watch later, liked videos and your playlists.", "Sign in", { main.signIn() })
			return
		}
		if (found == null) discoverInBackground()
		if (menu.childCount == 0) buildMenu()
		val s = sections.firstOrNull { it.key == selected } ?: sections.first().also { selected = it.key }
		subView.text = about(s)
		if (s.key == "playlists") {
			load({
				val f = discover()
				Feed(listOf(Shelf("", (f.specials + f.playlists).toMutableList())), null, emptyList(), null, null, "library-playlists")
			}) {
				state.show("No playlists yet", "Playlists you make or save on YouTube show up here.", "Look again", {
					found = null
					reload()
				})
			}
			return
		}
		load({ inOrder(Parse.feed(InnerTube.browse(s.browseId ?: "FEhistory", s.params)), s.playlistId) }) {
			state.show("Nothing here yet", if (s.key == "history") "Videos you watch show up here." else "Videos you save here show up in this list.", "Try again", { reload() })
		}
	}

	override fun loadMore(token: String): Feed {
		val s = sections.firstOrNull { it.key == selected }
		return inOrder(Parse.feed(InnerTube.more(token)), s?.playlistId)
	}

	override fun onLoaded(feed: Feed) {
		val s = sections.firstOrNull { it.key == selected } ?: return
		val n = adapter.items.size
		subView.text = when {
			s.key == "playlists" -> "$n playlists · OK opens one"
			s.playlistId != null -> "$n${if (continuation != null) "+" else ""} videos · OK plays from that video, in order"
			else -> about(s)
		}
	}

	private fun about(s: Section): String = when (s.key) {
		"history" -> "What you watched, newest first"
		"later" -> "Saved to watch later"
		"liked" -> "Videos you liked"
		"playlists" -> "Your playlists and the ones you saved"
		else -> s.title
	}

	/** A playlist's videos carry the playlist, so the player goes on with the next one in the list. */
	private fun inOrder(feed: Feed, playlistId: String?): Feed {
		if (playlistId == null) return feed
		for (shelf in feed.shelves) {
			for (i in shelf.items.indices) {
				val item = shelf.items[i]
				if (item.isVideo && item.playlistId == null) shelf.items[i] = item.copy(playlistId = playlistId)
			}
		}
		return feed
	}

	// ── Finding the playlists ─────────────────────────────────────────────────────
	private fun discoverInBackground() {
		if (discovering) return
		discovering = true
		main.background({ discover() }, fail = { discovering = false }) { f ->
			discovering = false
			// (Also when you are on another page by now: nothing else puts the playlists in the list afterwards.)
			val playlistSections = f.playlists.map { p ->
				val pid = p.playlistId ?: p.id
				Section("pl:$pid", p.title.ifBlank { "Playlist" }, R.drawable.ic_library, "VL$pid", thumb = p.thumb, playlistId = pid)
			}
			sections = builtIn() + f.others + playlistSections
			val hadFocus = menu.findFocus() != null
			val focusedKey = (menu.findFocus()?.tag as? String)
			buildMenu()
			if (hadFocus) menu.findViewWithTag<View>(focusedKey ?: selected)?.requestFocus()
			if (found != null && selected == "playlists" && adapter.items.isEmpty()) reload()
		}
	}

	/** Every playlist of the account (and other library tabs), asked once and kept until you sign in again. */
	private fun discover(): Found {
		found?.let { return it }
		synchronized(discoverLock) {
			found?.let { return it }
			val lists = LinkedHashMap<String, Item>()
			val others = ArrayList<Section>()
			val seenTabs = HashSet<String>()
			fun addPlaylist(i: Item) {
				val pid = (i.playlistId ?: i.browseId?.removePrefix("VL") ?: i.id).trim()
				// Only real playlists (yours, saved ones, albums) with a name: never videos, mixes or other pages.
				if (pid == "WL" || pid == "LL" || !isPlaylistId(pid, saysPlaylist = i.kind == Kind.PLAYLIST) || i.title.isBlank()) return
				val known = lists[pid]
				// Keep the one with a picture and a name.
				if (known == null || (known.thumb == null && i.thumb != null) || (known.title.isBlank() && i.title.isNotBlank())) {
					lists[pid] = i.copy(kind = Kind.PLAYLIST, id = pid, playlistId = pid, browseId = "VL$pid")
				}
			}
			fun read(feed: Feed, depth: Int) {
				for (i in feed.items()) if (i.kind == Kind.PLAYLIST) addPlaylist(i)
				for (t in feed.tabs) {
					if (!seenTabs.add(t.browseId + "|" + t.params + "|" + t.title)) continue
					when (val kind = classify(t)) {
						"skip" -> {}
						"playlist" -> {
							val pid = t.browseId.removePrefix("VL")
							addPlaylist(Item(Kind.PLAYLIST, pid, t.title, "", "", t.thumb, browseId = t.browseId, playlistId = pid))
						}
						"playlists" -> if (depth < 2) {
							try {
								read(pages(t.browseId, t.params), depth + 1)
							} catch (e: Exception) {
								Diag.log("library tab ${t.browseId}: ${e.message}")
							}
						}
						else -> others.add(Section("tab:${t.browseId}:${t.params ?: ""}", t.title.ifBlank { kind }, R.drawable.ic_movie, t.browseId, t.params, t.thumb))
					}
				}
			}
			val pool = Executors.newFixedThreadPool(3)
			val specials = ArrayList<Item>()
			val shapes = ArrayList<String>()
			val samples = ArrayList<String>()
			var answered = 0
			try {
				val specialJobs = listOf(
					pool.submit(Callable { special("LL", "Liked videos") }),
					pool.submit(Callable { special("WL", "Watch later") }),
				)
				val jobs = LIBRARY_PAGES.map { id -> id to pool.submit(Callable { pagesRaw(id, null) }) }
				for ((id, job) in jobs) {
					try {
						val got = job.get(30, TimeUnit.SECONDS)
						answered++
						val f = got.feed
						shapes.add("$id: ${f.items().size} cards, ${f.tabs.size} tabs (${f.tabs.joinToString(", ") { it.title + "=" + it.browseId }.take(300)}) ${f.shapes.take(200)}")
						read(f, 0)
						// YouTube's TV app shows a playlist as a card that plays it (a "video" card with the playlist in
						// its command, or the playlist's id as the card's id): read the raw cards too. On the playlists
						// page every card is a playlist.
						val playlistPage = id == "FEplaylist_aggregation"
						for (raw in got.raw) for (p in rawPlaylists(raw, playlistPage, if (playlistPage) samples else null)) addPlaylist(p)
					} catch (e: Exception) {
						shapes.add("$id: ${e.message}")
						Diag.log("library $id: ${e.message}")
					}
				}
				for (j in specialJobs) {
					try {
						specials.add(j.get(30, TimeUnit.SECONDS))
					} catch (e: Exception) {
						Diag.log("library special: ${e.message}")
					}
				}
			} finally {
				pool.shutdown()
			}
			Diag.page("library-found", JSONObject().put("playlists", lists.size).put("others", others.size).put("pages", shapes.joinToString(" | "))
				.put("names", lists.values.joinToString(", ") { it.title.take(30) }.take(400))
				.put("specials", specials.joinToString(", ") { "${it.title}=${it.meta}${if (it.thumb == null) " (no picture)" else ""}" }).put("cards", samples.take(8).joinToString(" | ").take(1200)))
			val f = Found(lists.values.toList(), others.distinctBy { it.key }, specials)
			// No page answered (no network just then): not kept, so the playlists are asked for again.
			if (answered > 0) found = f
			return f
		}
	}

	/** A page (with up to a few more pages behind it) and YouTube's raw answers for it. */
	private class Pages(val feed: Feed, val raw: List<JSONObject>)

	/** A page and up to a few more pages behind it (many playlists). */
	private fun pages(browseId: String, params: String?): Feed = pagesRaw(browseId, params).feed

	private fun pagesRaw(browseId: String, params: String?): Pages {
		val firstJson = InnerTube.browse(browseId, params)
		val raw = arrayListOf(firstJson)
		val first = Parse.feed(firstJson)
		val shelves = ArrayList(first.shelves)
		var token = first.anyContinuation()
		var n = 0
		while (token != null && n < 4) {
			val json = InnerTube.more(token)
			raw.add(json)
			val more = Parse.feed(json)
			shelves.addAll(more.shelves)
			token = more.anyContinuation()
			n++
		}
		return Pages(Feed(shelves, null, first.tabs, first.header, first.signedIn, first.shapes), raw)
	}

	/**
	 * Playlist cards in a raw answer: a card whose id is a playlist's (longer than a video's 11 letters, not a
	 * channel's UC…), a card of the playlist kind, or on the playlists page any card whose command names a playlist.
	 * [samples] gets a short line per card of the playlists page, for reports.
	 */
	private fun rawPlaylists(json: JSONObject, playlistPage: Boolean, samples: MutableList<String>?): List<Item> {
		val out = ArrayList<Item>()
		fun card(t: JSONObject, lockup: Boolean) {
			val contentId = t.optString("contentId")
			val type = t.optString("contentType")
			val cmd = if (lockup) t.optJSONObject("rendererContext")?.optJSONObject("commandContext")?.optJSONObject("onTap") else t.optJSONObject("onSelectCommand")
			val fromCmd = deepString(cmd, "playlistId", 0) ?: deepString(cmd, "browseId", 0)?.takeIf { it.startsWith("VL") }
			val saysPlaylist = type.contains("PLAYLIST", ignoreCase = true)
			val pid = when {
				isPlaylistId(contentId, saysPlaylist) -> contentId
				saysPlaylist -> fromCmd ?: contentId
				playlistPage -> fromCmd
				else -> null
			}?.removePrefix("VL")?.takeIf { isPlaylistId(it, saysPlaylist) }
			val title: String
			val thumb: String?
			if (lockup) {
				val md = t.optJSONObject("metadata")?.optJSONObject("lockupMetadataViewModel")
				title = Parse.text(md?.opt("title")).trim()
				val image = t.optJSONObject("contentImage")
				val tv = image?.optJSONObject("thumbnailViewModel")
					?: image?.optJSONObject("collectionThumbnailViewModel")?.optJSONObject("primaryThumbnail")?.optJSONObject("thumbnailViewModel")
				thumb = Parse.bestThumb(tv?.optJSONObject("image"))
			} else {
				title = Parse.text(t.optJSONObject("metadata")?.optJSONObject("tileMetadataRenderer")?.opt("title")).trim()
				thumb = Parse.bestThumb(t.optJSONObject("header")?.optJSONObject("tileHeaderRenderer")?.optJSONObject("thumbnail"))
			}
			if (samples != null && samples.size < 12) {
				val keys = cmd?.keys()?.asSequence()?.filter { it != "clickTrackingParams" }?.toList()?.joinToString("+").orEmpty()
				samples.add("${title.take(24)} [type=${type.removePrefix("TILE_CONTENT_TYPE_")} id=${contentId.take(20)} cmd=$keys -> ${pid ?: "-"}]")
			}
			if (pid != null && title.isNotBlank()) out.add(Item(Kind.PLAYLIST, pid, title, "", "", thumb, browseId = "VL$pid", playlistId = pid))
		}
		fun walk(n: Any?, depth: Int) {
			if (n == null || depth > 50) return
			when (n) {
				is org.json.JSONArray -> for (i in 0 until n.length()) walk(n.opt(i), depth + 1)
				is JSONObject -> {
					val keys = n.keys()
					while (keys.hasNext()) {
						val k = keys.next()
						when (k) {
							"tileRenderer" -> n.optJSONObject(k)?.let { card(it, false) }
							"lockupViewModel" -> n.optJSONObject(k)?.let { card(it, true) }
							"responseContext", "frameworkUpdates", "trackingParams" -> {}
							else -> walk(n.opt(k), depth + 1)
						}
					}
				}
			}
		}
		walk(json, 0)
		return out
	}

	/**
	 * A real playlist id: yours and saved ones start with PL, albums with OLAK5uy_. A channel's uploads (UU…) or
	 * favourites (FL…) only when the card itself says it is a playlist. Never a video id, a mix (RD…), a channel or
	 * another page's id, never Watch later / Liked videos (they are listed on their own).
	 */
	private fun isPlaylistId(s: String?, saysPlaylist: Boolean = false): Boolean {
		val id = s?.removePrefix("VL") ?: return false
		if (id.isEmpty() || !id.all { it.isLetterOrDigit() || it == '-' || it == '_' }) return false
		return when {
			id.startsWith("PL") && id.length >= 18 -> true
			id.startsWith("OLAK5uy_") && id.length >= 20 -> true
			saysPlaylist && (id.startsWith("UU") || id.startsWith("FL")) && id.length >= 20 -> true
			else -> false
		}
	}

	/**
	 * Liked videos (LL) or Watch later (WL) as a playlist card: the first video's picture and the number of videos
	 * (from the list's header when YouTube gives it, else the videos on its first page).
	 */
	private fun special(pid: String, title: String): Item {
		val browse = "VL$pid"
		return try {
			val json = InnerTube.browse(browse, null)
			val feed = Parse.feed(json)
			val videos = feed.items().filter { it.isVideo }.toMutableList()
			var count = videoCount(json, 0)
			if (count == null) {
				// No count in the header: count the videos on up to three more pages.
				var token = feed.anyContinuation()
				var n = 0
				while (token != null && n < 3) {
					val more = Parse.feed(InnerTube.more(token))
					videos.addAll(more.items().filter { it.isVideo })
					token = more.anyContinuation()
					n++
				}
				val total = videos.distinctBy { it.id }.size
				count = if (total == 0) "No videos yet" else "$total${if (token != null) "+" else ""} video${if (total == 1) "" else "s"}"
			}
			Item(Kind.PLAYLIST, pid, title, "Private playlist", count, videos.firstOrNull()?.pictureFallback(), browseId = browse, playlistId = pid)
		} catch (e: Exception) {
			Diag.log("library $browse: ${e.message}")
			Item(Kind.PLAYLIST, pid, title, "Private playlist", "", null, browseId = browse, playlistId = pid)
		}
	}

	/** "125 videos" from a playlist page's texts (its header), if YouTube gives it. */
	private fun videoCount(node: Any?, depth: Int): String? {
		if (node == null || depth > 40) return null
		when (node) {
			is JSONObject -> {
				if (node.has("simpleText") || node.has("runs") || node.opt("content") is String) {
					val t = (if (node.opt("content") is String) node.optString("content") else Parse.text(node)).trim()
					if (t.length < 60) COUNT.find(t)?.let { m ->
						val n = m.groupValues[1].filter { it.isDigit() }
						if (n.isNotEmpty()) return "$n video${if (n == "1") "" else "s"}"
					}
				}
				val keys = node.keys()
				while (keys.hasNext()) {
					val k = keys.next()
					// Not inside the video cards: a video's title could start with "10 videos".
					if (k in SKIP_FOR_COUNT) continue
					videoCount(node.opt(k), depth + 1)?.let { return it }
				}
			}
			is org.json.JSONArray -> for (i in 0 until node.length()) videoCount(node.opt(i), depth + 1)?.let { return it }
		}
		return null
	}

	/** The first text under [key] anywhere below [node] (a few levels). */
	private fun deepString(node: Any?, key: String, depth: Int): String? {
		if (node == null || depth > 10) return null
		when (node) {
			is JSONObject -> {
				node.optString(key).takeIf { it.isNotEmpty() && node.opt(key) is String }?.let { return it }
				val keys = node.keys()
				while (keys.hasNext()) deepString(node.opt(keys.next()), key, depth + 1)?.let { return it }
			}
			is org.json.JSONArray -> for (i in 0 until node.length()) deepString(node.opt(i), key, depth + 1)?.let { return it }
		}
		return null
	}

	/** What a tab of the library page is: one of the built-in lists, a playlist, a page of playlists, or something else. */
	private fun classify(t: Tab): String {
		val id = t.browseId
		val title = t.title.lowercase(Locale.ROOT)
		return when {
			id == "FEhistory" || id == "VLWL" || id == "VLLL" -> "skip"
			HISTORY.any { title.contains(it) } || LATER.any { title.contains(it) } || LIKED.any { title.contains(it) } -> "skip"
			id.startsWith("VL") && id.length > 2 -> "playlist"
			id == "FEplaylist_aggregation" || id == "FElibrary" || PLAYLISTS.any { title == it } -> "playlists"
			id == "FEmy_youtube" && t.params == null -> "skip"
			id == "FEwhat_to_watch" || id == "FEsubscriptions" -> "skip"
			else -> t.title
		}
	}

	// ── The list on the left ──────────────────────────────────────────────────────
	private fun buildMenu() {
		menu.removeAllViews()
		var captioned = false
		for (s in sections) {
			if (s.key.startsWith("pl:") && !captioned) {
				captioned = true
				menu.addView(Theme.text(main, "YOUR PLAYLISTS", 11f, Theme.TEXT3, Theme.bold).apply {
					letterSpacing = 0.16f
					setPadding(Theme.dp(12), Theme.dp(16), 0, Theme.dp(6))
				})
			}
			menu.addView(menuRow(s), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = Theme.dp(2) })
		}
		if (found == null && discovering) {
			menu.addView(Theme.text(main, "Looking for your playlists…", 12.5f, Theme.TEXT3).apply { setPadding(Theme.dp(12), Theme.dp(14), 0, 0) })
		}
	}

	private fun menuRow(s: Section): View {
		val row = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.navBackground()
			setPadding(Theme.dp(10), Theme.dp(8), Theme.dp(10), Theme.dp(8))
			tag = s.key
			contentDescription = s.title
		}
		if (s.thumb != null) {
			val pic = ImageView(main).apply {
				scaleType = ImageView.ScaleType.CENTER_CROP
				background = Theme.rect(Theme.SURFACE2, 6)
				outlineProvider = object : ViewOutlineProvider() {
					override fun getOutline(view: View, outline: Outline) {
						outline.setRoundRect(0, 0, view.width, view.height, Theme.dpf(6f))
					}
				}
				clipToOutline = true
			}
			Images.load(pic, s.thumb)
			row.addView(pic, LinearLayout.LayoutParams(Theme.dp(48), Theme.dp(28)))
		} else {
			row.addView(ImageView(main).apply {
				setImageResource(s.icon)
				imageTintList = Theme.navColors()
				isDuplicateParentStateEnabled = true
			}, LinearLayout.LayoutParams(Theme.dp(20), Theme.dp(20)).apply {
				leftMargin = Theme.dp(4)
				rightMargin = Theme.dp(4)
			})
		}
		row.addView(Theme.text(main, s.title, 15f, Theme.TEXT2, Theme.bold, lines = 2).apply {
			setTextColor(Theme.navColors())
			isDuplicateParentStateEnabled = true
		}, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = Theme.dp(12) })
		row.isSelected = s.key == selected
		row.setOnClickListener { pick(s) }
		row.setOnFocusChangeListener { _, has ->
			if (has && s.key != selected) {
				pickJob?.let { row.removeCallbacks(it) }
				val job = Runnable { if (row.hasFocus()) pick(s) }
				pickJob = job
				row.postDelayed(job, 450)
			}
		}
		return row
	}

	private fun pick(s: Section) {
		if (s.key == selected && loaded) return
		selected = s.key
		for (i in 0 until menu.childCount) {
			val c = menu.getChildAt(i)
			c.isSelected = c.tag == selected
		}
		reload()
	}

	private fun inMenu(f: View?): Boolean {
		var v: Any? = f
		while (v is View) {
			if (v === menu) return true
			v = v.parent
		}
		return false
	}

	override fun onKey(event: KeyEvent): Boolean {
		if (!inMenu(main.currentFocus)) return false
		return when (event.keyCode) {
			// RIGHT from the list goes into the grid (to its first card), right away with the section on the row.
			KeyEvent.KEYCODE_DPAD_RIGHT -> {
				if (event.action == KeyEvent.ACTION_DOWN) {
					val key = main.currentFocus?.tag as? String
					val s = sections.firstOrNull { it.key == key }
					if (s != null && s.key != selected) {
						pickJob?.let { menu.removeCallbacks(it) }
						pick(s)
					}
					gridFirst()
				}
				true
			}
			KeyEvent.KEYCODE_DPAD_LEFT -> true
			else -> false
		}
	}

	override fun atLeftEdge(focus: View): Boolean {
		if (inMenu(focus)) return true
		return super.atLeftEdge(focus)
	}

	/** BACK in the grid goes to the list first. */
	override fun onBack(): Boolean {
		val f = main.currentFocus ?: return false
		if (inMenu(f)) return false
		var v: Any? = f
		while (v is View) {
			if (v === grid) return menu.findViewWithTag<View>(selected)?.requestFocus() == true
			v = v.parent
		}
		return false
	}

	private fun gridFirst(): Boolean = super.focusFirst()

	override fun focusFirst(): Boolean {
		if (super.focusFirst()) return true
		return menu.findViewWithTag<View>(selected)?.requestFocus() == true || menu.getChildAt(0)?.requestFocus() == true
	}

	companion object {
		const val MENU_DP = 250
		private val LIBRARY_PAGES = listOf("FEmy_youtube", "FEplaylist_aggregation", "FElibrary")
		private val SKIP_FOR_COUNT = setOf("responseContext", "frameworkUpdates", "tileRenderer", "videoRenderer", "playlistVideoRenderer",
			"gridVideoRenderer", "compactVideoRenderer", "lockupViewModel", "reelItemRenderer", "shortsLockupViewModel")
		private val COUNT = Regex("^([0-9][0-9 .,\u00a0]*)\\s*videos?\\b", RegexOption.IGNORE_CASE)
		private val HISTORY = listOf("history", "historik")
		private val LATER = listOf("watch later", "titta senare", "se senare")
		private val LIKED = listOf("liked", "gillade", "gillar")
		private val PLAYLISTS = listOf("playlists", "spellistor", "your playlists", "dina spellistor")
	}
}
