package app.loltube.tv.ui

import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.ViewGroup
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
import org.json.JSONObject

/**
 * A page of rows with the selected video's details and picture at the top: Home, and (through [load])
 * Library and channel pages.
 */
open class RowsPage(main: MainActivity, private val pageName: String) : Page(main) {
	protected val frame = FrameLayout(main)
	final override val view: View get() = frame
	private val backdrop = ImageView(main).apply {
		scaleType = ImageView.ScaleType.CENTER_CROP
		alpha = 0.55f
	}
	protected val titleView = Theme.text(main, "", 30f, Theme.TEXT, Theme.display, lines = 2)
	protected val subView = Theme.text(main, "", 15f, Theme.TEXT2, Theme.medium, lines = 1)
	protected val metaView = Theme.text(main, "", 14f, Theme.TEXT3, lines = 1)
	protected val scroll = TvScrollView(main)
	protected val rows = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		clipChildren = false
		clipToPadding = false
		setPadding(Theme.dp(36), 0, 0, Theme.dp(120))
	}
	protected val state = StateBox(main)
	protected var feedContinuation: String? = null
	private var loadingMore = false
	private var detailJob: Runnable? = null
	protected var loaded = false

	private class RowInfo(val shelf: Shelf, val strip: LinearLayout, val view: View)

	private val rowInfos = ArrayList<RowInfo>()

	init {
		frame.addView(backdrop, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply {
			leftMargin = Theme.dp(260)
			bottomMargin = Theme.dp(260)
		})
		val scrimLeft = View(main).apply {
			background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(Theme.BG, 0xCC131110.toInt(), 0x00131110))
		}
		frame.addView(scrimLeft, FrameLayout.LayoutParams(Theme.dp(560), ViewGroup.LayoutParams.MATCH_PARENT).apply { leftMargin = Theme.dp(260) - 1 })
		val scrimBottom = View(main).apply {
			background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(Theme.BG, Theme.BG, 0x00131110))
		}
		frame.addView(scrimBottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(170) })
		val leftFill = View(main).apply { setBackgroundColor(Theme.BG) }
		frame.addView(leftFill, FrameLayout.LayoutParams(Theme.dp(260), ViewGroup.LayoutParams.MATCH_PARENT))

		val info = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(Theme.dp(40), Theme.dp(34), Theme.dp(40), 0)
		}
		info.addView(titleView, LinearLayout.LayoutParams(Theme.dp(620), ViewGroup.LayoutParams.WRAP_CONTENT))
		info.addView(subView, LinearLayout.LayoutParams(Theme.dp(620), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(10) })
		info.addView(metaView, LinearLayout.LayoutParams(Theme.dp(620), ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(4) })
		frame.addView(info, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

		scroll.addView(rows, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		scroll.clipChildren = false
		frame.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(TOP) })
		frame.addView(state.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(TOP) })
	}

	override fun focusFirst(): Boolean {
		state.button?.let { if (it.isShown && it.requestFocus()) return true }
		for (r in rowInfos) if (r.strip.childCount > 0 && r.strip.getChildAt(0).requestFocus()) return true
		return false
	}

	/** Shows the selected card's details at the top. */
	protected fun details(item: Item) {
		detailJob?.let { frame.removeCallbacks(it) }
		val job = Runnable {
			titleView.text = item.title
			subView.text = item.channel
			metaView.text = listOf(item.meta, item.duration).filter { it.isNotBlank() }.joinToString(" • ")
			val big = item.picture(big = true)
			Images.load(backdrop, big) { bmp -> if (bmp == null && big != item.pictureFallback()) Images.load(backdrop, item.pictureFallback()) }
		}
		detailJob = job
		frame.postDelayed(job, 140)
	}

	/** Builds the rows from [feed]. */
	protected fun show(feed: Feed, order: Boolean) {
		rows.removeAllViews()
		rowInfos.clear()
		feedContinuation = feed.continuation
		var shelves = filter(feed.shelves)
		if (order) shelves = ordered(shelves)
		for (s in shelves) addRow(s)
		if (rowInfos.isEmpty()) return
		state.hide()
		rowInfos.firstOrNull()?.shelf?.items?.firstOrNull()?.let { details(it) }
	}

	private fun filter(list: List<Shelf>): List<Shelf> {
		val hideShorts = main.prefs.hideShorts
		val out = ArrayList<Shelf>()
		for (s in list) {
			if (hideShorts) {
				val kept = s.items.filter { it.kind != Kind.SHORT }
				if (kept.isEmpty()) continue
				if (kept.size != s.items.size) {
					s.items.clear()
					s.items.addAll(kept)
				}
			}
			if (s.items.isNotEmpty()) out.add(s)
		}
		return out
	}

	protected open fun ordered(list: List<Shelf>): List<Shelf> = list

	protected open fun rowExtras(shelf: Shelf): List<MenuItem> = emptyList()

	private fun addRow(shelf: Shelf) {
		val (row, strip) = main.cards.row(shelf.title)
		val info = RowInfo(shelf, strip, row)
		rowInfos.add(info)
		rows.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		for (item in shelf.items) addCard(info, item)
	}

	private fun addCard(info: RowInfo, item: Item) {
		main.cards.addTo(strip = info.strip, item = item, onClick = { main.open(it) }, onLong = { main.itemMenu(it, rowExtras(info.shelf)) }) { focused, card ->
			details(focused)
			val index = info.strip.indexOfChild(card)
			if (index >= info.strip.childCount - 4) moreInRow(info)
			val rowIndex = rowInfos.indexOf(info)
			if (rowIndex >= rowInfos.size - 2) moreRows()
		}
	}

	private fun moreInRow(info: RowInfo) {
		val token = info.shelf.continuation ?: return
		info.shelf.continuation = null
		main.background({ Parse.feed(InnerTube.more(token)) }, fail = {}) { feed ->
			val known = HashSet(info.shelf.items.map { it.id })
			var items = feed.items().filter { known.add(it.id) }
			if (main.prefs.hideShorts) items = items.filter { it.kind != Kind.SHORT }
			info.shelf.items.addAll(items)
			for (i in items) addCard(info, i)
			info.shelf.continuation = feed.anyContinuation()
		}
	}

	private fun moreRows() {
		val token = feedContinuation ?: return
		if (loadingMore) return
		loadingMore = true
		main.background({ Parse.feed(InnerTube.more(token)) }, fail = { loadingMore = false }) { feed ->
			loadingMore = false
			feedContinuation = feed.continuation
			for (s in filter(feed.shelves)) addRow(s)
		}
	}

	protected fun rowTitles(): List<String> = rowInfos.map { it.shelf.title }.filter { it.isNotBlank() }

	/** Loads [work] into rows; [empty] says what to show when there are none. */
	protected fun load(work: () -> Feed, order: Boolean, empty: () -> Unit) {
		state.loading()
		rows.removeAllViews()
		rowInfos.clear()
		main.background(work, fail = { e ->
			Diag.log("$pageName failed: ${e.message}")
			state.show("Couldn't load this", e.message ?: "", "Try again", { onShow2() }, "Send a report" to { main.sendReport("$pageName failed") })
			if (main.page === this) focusFirst()
		}) { feed ->
			loaded = true
			Diag.page(pageName, JSONObject().put("signedIn", feed.signedIn).put("rows", feed.shelves.size).put("cards", feed.items().size).put("shapes", feed.shapes))
			show(feed, order)
			if (rowInfos.isEmpty()) {
				empty()
				Diag.problem(main, "$pageName empty", "signedIn=${feed.signedIn} shapes=${feed.shapes}")
			}
			if (main.page === this && (main.currentFocus == null || !isFocusInside())) focusFirst()
		}
	}

	private fun isFocusInside(): Boolean {
		var v: Any? = main.currentFocus
		while (v is View) {
			if (v === frame) return true
			v = v.parent
		}
		return false
	}

	/** Loads again (the "Try again" button). */
	protected open fun onShow2() {}

	companion object {
		const val TOP = 190
	}
}

/** YouTube's recommendations for you, row by row. */
class HomePage(main: MainActivity) : RowsPage(main, "home") {
	override val navId = "home"

	override fun onShow() {
		if (!loaded) onShow2()
	}

	override fun onAccountChanged() {
		loaded = false
		if (main.page === this) onShow2()
	}

	override fun onShow2() {
		if (!Auth.signedIn) {
			titleView.text = "Welcome to Loltube"
			subView.text = "Sign in to see your recommendations and subscriptions"
			metaView.text = ""
			state.show(
				"Sign in to YouTube",
				"Enter a code on your phone or computer, the same way YouTube's own TV app signs in.",
				"Sign in", { main.signIn() },
			)
			return
		}
		titleView.text = "Home"
		subView.text = ""
		metaView.text = ""
		load({ Parse.feed(InnerTube.browse("FEwhat_to_watch")) }, order = true) {
			state.show("Nothing on Home yet", "YouTube sent no rows. Try again, or send a report so it can be fixed.", "Try again", { onShow2() }, "Send a report" to { main.sendReport("home empty") })
		}
	}

	override fun ordered(list: List<Shelf>): List<Shelf> {
		val order = main.prefs.rowOrder
		val hidden = main.prefs.hiddenRows.toSet()
		knownRows = list.map { it.title }.filter { it.isNotBlank() }.distinct()
		return list.withIndex()
			.filter { it.value.title !in hidden }
			.sortedBy { (i, s) -> order.indexOf(s.title).let { idx -> if (idx >= 0) idx else order.size + i } }
			.map { it.value }
	}

	override fun rowExtras(shelf: Shelf): List<MenuItem> {
		if (shelf.title.isBlank()) return emptyList()
		return listOf(
			MenuItem("Move this row up", shelf.title, icon = R.drawable.ic_sort) { move(shelf.title, -1) },
			MenuItem("Move this row down", shelf.title, icon = R.drawable.ic_sort) { move(shelf.title, 1) },
			MenuItem("Hide this row", "Settings › Home rows brings it back", icon = R.drawable.ic_swap) {
				main.prefs.hiddenRows = main.prefs.hiddenRows + shelf.title
				main.toast("Hidden: ${shelf.title}")
				onShow2()
			},
		)
	}

	private fun move(title: String, delta: Int) {
		val titles = rowTitles().toMutableList()
		val i = titles.indexOf(title)
		val j = i + delta
		if (i < 0 || j < 0 || j >= titles.size) return
		titles[i] = titles[j]
		titles[j] = title
		main.prefs.rowOrder = titles
		onShow2()
	}

	companion object {
		/** The row titles Home showed last (Settings › Home rows). */
		var knownRows: List<String> = emptyList()
	}
}

/** History, Watch later, playlists. */
class LibraryPage(main: MainActivity) : RowsPage(main, "library") {
	override val navId = "library"

	override fun onShow() {
		if (!loaded) onShow2()
	}

	override fun onReturn() {
		onShow2()
	}

	override fun onAccountChanged() {
		loaded = false
		if (main.page === this) onShow2()
	}

	override fun onShow2() {
		titleView.text = "Library"
		subView.text = "History, Watch later and your playlists"
		metaView.text = ""
		if (!Auth.signedIn) {
			state.show("Sign in to see your library", "", "Sign in", { main.signIn() })
			return
		}
		load({
			val shelves = ArrayList<Shelf>()
			fun add(title: String, browseId: String) {
				try {
					val f = Parse.feed(InnerTube.browse(browseId))
					val items = f.items()
					if (items.isNotEmpty()) shelves.add(Shelf(title, items.toMutableList(), f.anyContinuation()))
				} catch (e: Exception) {
					Diag.log("library $browseId: ${e.message}")
				}
			}
			add("History", "FEhistory")
			add("Watch later", "VLWL")
			add("Liked videos", "VLLL")
			try {
				val lib = Parse.feed(InnerTube.browse("FEmy_youtube"))
				val have = shelves.map { it.title.lowercase() }.toSet()
				for (s in lib.shelves) if (s.title.lowercase() !in have) shelves.add(s)
			} catch (e: Exception) {
				Diag.log("library FEmy_youtube: ${e.message}")
			}
			Feed(shelves, null, emptyList(), null, null, "library")
		}, order = false) {
			state.show("Your library is empty", "Videos you watch and save show up here.", "Try again", { onShow2() })
		}
	}
}

/** A channel: its rows (videos, shorts, playlists…). */
class ChannelPage(main: MainActivity, private val channelId: String, private val name: String, private val params: String?) : RowsPage(main, "channel") {
	override fun onShow() {
		if (!loaded) onShow2()
	}

	override fun onShow2() {
		titleView.text = name.ifEmpty { "Channel" }
		subView.text = ""
		metaView.text = ""
		load({
			val feed = Parse.feed(InnerTube.browse(channelId, params))
			feed.header?.let { h ->
				main.runOnUiThread {
					titleView.text = h.title.ifEmpty { name }
					subView.text = h.subtitle
				}
			}
			feed
		}, order = false) {
			state.show("This channel has nothing to show", "", "Back", { main.pop() })
		}
	}
}
