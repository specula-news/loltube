package app.loltube.tv.ui

import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.recyclerview.widget.GridLayoutManager
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.Places
import app.loltube.tv.R
import app.loltube.tv.yt.Ages
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.ChannelFacts
import app.loltube.tv.yt.Details
import app.loltube.tv.yt.Feed
import app.loltube.tv.yt.Hidden
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Shelf
import app.loltube.tv.yt.Streams
import app.loltube.tv.yt.Tab
import org.json.JSONObject
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** A page with a heading and a grid of cards that loads more as you go down. */
open class GridPage(main: MainActivity, protected val pageName: String, leftOffsetDp: Int = 0) : Page(main), Refreshable {
	protected val frame = FrameLayout(main)
	final override val view: View get() = frame
	protected val header = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(44 + leftOffsetDp), Theme.dp(main.pageTopDp(26)), Theme.dp(40), Theme.dp(6))
	}
	protected val titleView = Theme.text(main, "", 30f, Theme.TEXT, Theme.display)
	protected val subView = Theme.text(main, "", 14f, Theme.TEXT2, lines = 2)
	protected val grid = TvRecyclerView(main)
	protected val state = StateBox(main)
	private val leftDp = leftOffsetDp
	private var cardWidth = 0
	private var spanCount = 1
	protected val adapter: CardAdapter
	protected var continuation: String? = null
	private var loadingMore = false
	/** Counts loads: an answer for a page you already left (another section, another channel) is dropped. */
	private var loadGen = 0
	protected var loaded = false

	/** Previews of the selected card (off on Newest uploads, a long grid you scroll down through). */
	protected open val previews: Boolean get() = true

	/** The small ↻ at the top right and the "Refresh" card at the end (not on Search). */
	protected open val refreshable: Boolean get() = true
	protected val refreshChip = RefreshChip(main) { refresh(false) }
	/** What the page loaded last (to load it again in place). */
	private var lastWork: (() -> Feed)? = null

	/** How more cards are loaded from a token (browse by default). */
	protected open fun loadMore(token: String): Feed = Parse.feed(InnerTube.more(token))

	init {
		header.addView(titleView)
		header.addView(subView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(6) })
		frame.addView(header, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		val (span, width) = measure()
		spanCount = span
		cardWidth = width
		adapter = CardAdapter(main.cards, cardWidth, { main.open(it) }, { main.itemMenu(it, cardMenu()) }, { onCardFocus(it) }) { more() }
		adapter.onCardFocus = { item, card ->
			main.setBackdrop(item)
			val position = grid.getChildAdapterPosition(card)
			if (previews) main.preview.cardFocused(item, card, "grid:$pageName:${if (position >= 0) position / spanCount else -1}")
			else main.preview.leave()
		}
		grid.layoutManager = GridLayoutManager(main, span)
		grid.adapter = adapter
		grid.setPadding(Theme.dp(25 + leftOffsetDp), Theme.dp(4), Theme.dp(25), Theme.dp(120))
		val headerDp = headerHeightDp() - 26 + main.pageTopDp(26)
		frame.addView(grid, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(headerDp) })
		frame.addView(state.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(headerDp) })
		if (refreshable) {
			frame.addView(refreshChip.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
				topMargin = Theme.dp(main.pageTopDp(26))
				rightMargin = Theme.dp(40)
			})
			adapter.footer = "Refresh" to { refresh(true) }
		}
	}

	protected open fun headerHeightDp(): Int = 104

	/** How many cards fit in a row and how wide each is, with this page's card size. */
	private fun measure(): Pair<Int, Int> {
		val available = main.contentWidthPx() - Theme.dp(72 + leftDp)
		val gap = Theme.dp(18)
		val span = maxOf(2, available / (main.cards.widthForPage(pageName) + gap))
		return span to (available / span - gap)
	}

	/** Hold OK on a card: "Card size on this page" (not on Search). */
	protected open fun cardMenu(): List<MenuItem> {
		if (!refreshable) return emptyList()
		val own = main.prefs.pageCardSize(pageName)
		val now = if (own < 0) "${SIZE_NAMES[main.prefs.cardSize.coerceIn(0, 3)]}, as in Settings" else SIZE_NAMES[own]
		return listOf(MenuItem("Card size on this page", now, icon = R.drawable.ic_cat_stack) { sizeMenu() })
	}

	private fun sizeMenu() {
		val own = main.prefs.pageCardSize(pageName)
		val global = SIZE_NAMES[main.prefs.cardSize.coerceIn(0, 3)]
		val items = ArrayList<MenuItem>()
		items.add(MenuItem("Same as Settings ($global)", checked = own < 0) { setCardSize(-1) })
		SIZE_NAMES.forEachIndexed { i, name -> items.add(MenuItem(name, checked = own == i) { setCardSize(i) }) }
		val where = titleView.text?.toString().orEmpty().ifEmpty { "this page" }
		Menus.show(main, "Card size on $where", items, subtitle = "Only this page. Settings › Cards › Card size sets the others.")
	}

	/** A card size for this page only (-1: as in Settings); the grid is laid out again where you are. */
	fun setCardSize(size: Int) {
		main.prefs.setPageCardSize(pageName, size)
		relayout()
	}

	private fun relayout() {
		val (span, width) = measure()
		if (span == spanCount && width == cardWidth) return
		val lm = grid.layoutManager as? GridLayoutManager ?: return
		val pos = lm.findFirstVisibleItemPosition().coerceAtLeast(0)
		val focusPos = main.currentFocus?.let { f ->
			if (!grid.hasFocus()) null else grid.findContainingItemView(f)?.let { v -> grid.getChildAdapterPosition(v) }?.takeIf { it >= 0 }
		}
		// The cards are made again: the selection waits on the ↻ meanwhile (else it could land on the menu).
		val hadFocus = focusPos != null
		if (hadFocus && refreshable) refreshChip.view.requestFocus()
		spanCount = span
		cardWidth = width
		lm.spanCount = span
		adapter.width = width
		grid.adapter = null
		grid.recycledViewPool.clear()
		grid.adapter = adapter
		val target = focusPos ?: pos
		grid.scrollToPosition(target)
		if (hadFocus) grid.post {
			grid.post {
				if (lm.findViewByPosition(target)?.requestFocus() != true) focusFirst()
			}
		}
		Diag.log("$pageName card size: ${main.prefs.pageCardSize(pageName)} → $span per row")
	}

	override fun onHide() {
		main.preview.leave()
	}

	protected open fun onCardFocus(item: Item) {}

	override fun focusFirst(): Boolean {
		state.button?.let { if (it.isShown && it.requestFocus()) return true }
		val first = grid.layoutManager?.findViewByPosition(0) ?: grid.getChildAt(0)
		return first?.requestFocus() == true
	}

	/** How a page orders what it loaded (Newest uploads: newest first). */
	protected open fun arrange(items: List<Item>): List<Item> = items

	/** Which of the loaded cards are shown (Shorts hidden when you chose so; Subscriptions: the chosen section). */
	protected open fun keep(list: List<Item>): List<Item> =
		if (main.prefs.hideShorts) list.filter { it.kind != Kind.SHORT } else list

	/** Everything loaded, before [keep]: the first cards ([fresh]) or more of them. */
	protected open fun loadedRaw(list: List<Item>, fresh: Boolean) {}

	protected fun setItems(items: List<Item>, token: String?) {
		var list = arrange(items)
		loadedRaw(list, true)
		list = keep(list)
		continuation = token
		adapter.hasMore = token != null
		adapter.replace(list)
		grid.scrollToPosition(0)
		if (list.isEmpty()) return
		state.hide()
	}

	/** True when the page has loaded enough and should end with its footer instead of loading more. */
	protected open fun enough(): Boolean = false

	private fun more() {
		val token = continuation ?: return
		if (loadingMore) return
		if (enough()) {
			continuation = null
			adapter.ended()
			return
		}
		loadingMore = true
		val gen = loadGen
		main.background({ loadMore(token) }, fail = { loadingMore = false }) { feed ->
			loadingMore = false
			if (gen != loadGen) return@background
			continuation = feed.anyContinuation()
			var list = arrange(feed.items())
			loadedRaw(list, false)
			list = keep(list)
			adapter.append(list)
			if (continuation == null) adapter.ended() else adapter.hasMore = true
		}
	}

	/** Loads the first cards; [empty] when there are none. */
	protected fun load(work: () -> Feed, empty: () -> Unit) {
		lastWork = work
		state.loading()
		adapter.replace(emptyList())
		continuation = null
		val gen = ++loadGen
		main.background(work, fail = { e ->
			if (gen != loadGen) return@background
			state.show("Couldn't load this", e.message ?: "", "Try again", { reload() }, "Send a report" to { main.sendReport("$pageName failed") })
			if (main.page === this) focusFirst()
		}) { feed ->
			if (gen != loadGen) return@background
			loaded = true
			Places.cardsAt = System.currentTimeMillis()
			val items = feed.items()
			Diag.page(pageName, JSONObject().put("signedIn", feed.signedIn).put("rows", feed.shelves.size).put("cards", items.size).put("tabs", feed.tabs.size).put("shapes", feed.shapes))
			setItems(items, feed.anyContinuation())
			if (items.isEmpty()) {
				empty()
				Diag.problem(main, "$pageName empty", "signedIn=${feed.signedIn} shapes=${feed.shapes}")
			}
			onLoaded(feed)
			if (main.page === this && !focusInside()) grid.post { focusFirst() }
		}
	}

	protected open fun onLoaded(feed: Feed) {}

	protected open fun reload() {}

	/**
	 * Loads the page again from YouTube while the old cards stay on screen, then swaps them. The selection waits on
	 * the ↻ at the top meanwhile (a card that goes away could hand it to the menu, which would switch page); from the
	 * end, or when it was on a card, it goes back to the first card afterwards.
	 */
	override fun refresh(fromEnd: Boolean) {
		if (!refreshable || refreshChip.isBusy) return
		val work = lastWork
		if (work == null || !loaded || adapter.items.isEmpty()) {
			reload()
			return
		}
		val wasOnCard = fromEnd || grid.hasFocus()
		if (wasOnCard) {
			refreshChip.view.requestFocus()
			grid.scrollToPosition(0)
		}
		refreshChip.busy()
		val before = adapter.items.mapTo(HashSet()) { it.kind.name + it.id }
		val gen = ++loadGen
		loadingMore = false
		main.background(work, fail = { e ->
			if (gen != loadGen) return@background
			refreshChip.done("Couldn't refresh")
			Diag.log("$pageName refresh failed: ${e.message}")
		}) { feed ->
			if (gen != loadGen) return@background
			val items = feed.items()
			if (items.isEmpty()) {
				refreshChip.done("Nothing new")
				return@background
			}
			if (grid.hasFocus()) refreshChip.view.requestFocus()
			setItems(items, feed.anyContinuation())
			onLoaded(feed)
			val fresh = adapter.items.count { (it.kind.name + it.id) !in before }
			refreshChip.done(RefreshChip.result(fresh))
			Diag.log("$pageName refreshed: $fresh new of ${adapter.items.size}")
			if (wasOnCard && main.page === this) grid.post { grid.post { if (!focusFirst()) grid.postDelayed({ focusFirst() }, 120) } }
		}
	}

	protected fun focusInside(): Boolean {
		var v: Any? = main.currentFocus
		while (v is View) {
			if (v === frame) return true
			v = v.parent
		}
		return false
	}

	companion object {
		val SIZE_NAMES = listOf("Small", "Medium", "Large", "Huge")
	}
}

/**
 * The newest videos of every channel you subscribe to, newest first. YouTube's TV answer comes in rows (each with
 * more behind it) that aren't in date order, so everything up to about a month back is loaded first and then sorted
 * as one list. At the end: "Refresh", which loads it again and goes back to the top.
 */
class NewestPage(main: MainActivity) : GridPage(main, "newest") {
	override val navId = "newest"
	override val previews: Boolean get() = false

	init {
		adapter.footer = "Refresh: back to the top with the newest uploads" to { refresh(true) }
	}

	override fun arrange(items: List<Item>): List<Item> = Ages.newestFirst(items.filter { it.isVideo })

	/** Not the channels you hid (they stay on Subscriptions). */
	override fun keep(list: List<Item>): List<Item> {
		val hidden = Hidden(main.prefs.hiddenChannels)
		return super.keep(list).filter { !hidden.has(it) }
	}

	override fun dropCards(gone: (Item) -> Boolean) {
		val card: View? = main.currentFocus?.let { grid.findContainingItemView(it) }
		val at: Int = if (card == null) -1 else grid.getChildAdapterPosition(card)
		val items: List<Item> = adapter.items
		if (at < 0 || at >= items.size || !gone(items[at])) {
			adapter.drop(gone)
			return
		}
		// The selection waits on the ↻ while its card goes, then moves to the next one that stays.
		val next: Item? = items.drop(at + 1).firstOrNull { !gone(it) } ?: items.take(at).lastOrNull { !gone(it) }
		refreshChip.view.requestFocus()
		adapter.drop(gone)
		val to: Int = if (next == null) -1 else items.indexOf(next)
		if (to < 0) return
		grid.scrollToPosition(to)
		grid.post { if (refreshChip.view.isFocused) grid.layoutManager?.findViewByPosition(to)?.requestFocus() }
	}

	override fun onShow() {
		if (!loaded) reload()
	}

	override fun onReturn() {}

	override fun onAccountChanged() {
		loaded = false
		if (main.page === this) reload()
	}

	override fun reload() {
		titleView.text = "Newest uploads"
		subView.text = "From the channels you subscribe to, newest first"
		if (!Auth.signedIn) {
			state.show("Sign in to see your subscriptions", "", "Sign in", { main.signIn() })
			return
		}
		load({ collect() }) {
			state.show("No new videos", "Your subscriptions have nothing new, or YouTube sent nothing. A report was sent to your Li'Server.", "Try again", { reload() })
		}
	}

	override fun onLoaded(feed: Feed) {
		val n = adapter.items.size
		subView.text = "$n videos from the channels you subscribe to, newest first · ↻ refreshes (top right, and at the end)"
	}

	/** Every row of the Subscriptions answer, with the cards behind each row's end, up to about a month back. */
	private fun collect(): Feed {
		val first = Parse.feed(InnerTube.browse("FEsubscriptions"))
		val all = LinkedHashMap<String, Item>()
		fun add(list: List<Item>) {
			for (i in list) if (i.isVideo) all.putIfAbsent(i.id, i)
		}
		add(first.items())
		val pool = Executors.newFixedThreadPool(4)
		var pages = 1
		try {
			var pageToken = first.continuation
			var rowTokens = first.shelves.mapNotNull { it.continuation }
			while (true) {
				// The rest of each row, a few rows at a time.
				var round = 0
				while (rowTokens.isNotEmpty() && round < 3 && all.size < MAX) {
					val jobs = rowTokens.map { t -> pool.submit(Callable { Parse.feed(InnerTube.more(t)) }) }
					val next = ArrayList<String>()
					for (j in jobs) {
						try {
							val f = j.get(25, TimeUnit.SECONDS)
							add(f.items())
							f.anyContinuation()?.let { next.add(it) }
						} catch (e: Exception) {
							Diag.log("newest row: ${e.message}")
						}
					}
					rowTokens = next
					round++
				}
				if (all.size >= MAX || pages >= MAX_PAGES || monthReached(all.values)) break
				val token = pageToken ?: break
				val f = Parse.feed(InnerTube.more(token))
				pages++
				add(f.items())
				pageToken = f.continuation
				rowTokens = f.shelves.mapNotNull { it.continuation }
			}
		} finally {
			pool.shutdown()
		}
		val sorted = Ages.newestFirst(all.values.toList())
		Diag.page("newest-list", JSONObject()
			.put("pages", pages)
			.put("rows", first.shelves.joinToString(" | ") { "${it.title} (${it.items.size})" })
			.put("cards", sorted.size)
			.put("first", sorted.take(6).joinToString(" | ") { it.meta })
			.put("undated", sorted.count { Ages.secondsAgo(it.meta) == null }))
		return Feed(listOf(Shelf("", sorted.toMutableList())), null, emptyList(), null, first.signedIn, first.shapes)
	}

	/** True when at least a third of what's loaded is older than a month: enough is loaded. */
	private fun monthReached(items: Collection<Item>): Boolean {
		val ages = items.mapNotNull { Ages.secondsAgo(it.meta) }
		if (ages.isEmpty()) return false
		return ages.count { it > 31L * 86_400L } * 3 >= ages.size
	}

	private companion object {
		const val MAX = 300
		const val MAX_PAGES = 10
	}
}

/** A playlist (Watch later, Liked, your own or a channel's). */
class PlaylistPage(main: MainActivity, private val playlistId: String, private val name: String) : GridPage(main, "playlist") {
	private var first: Item? = null
	private val playAll = pill(main, "Play all", R.drawable.ic_play) { first?.let { main.play(it.id, it.title, playlistId) } }

	init {
		header.addView(playAll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(12) })
	}

	override fun headerHeightDp(): Int = 170

	/** Each video carries the playlist, so the player goes on with the next one in the list. */
	override fun arrange(items: List<Item>): List<Item> = items.map { if (it.isVideo && it.playlistId == null) it.copy(playlistId = playlistId) else it }

	override fun onShow() {
		if (!loaded) reload()
	}

	override fun reload() {
		titleView.text = name.ifEmpty { "Playlist" }
		subView.text = ""
		load({ Parse.feed(InnerTube.browse("VL$playlistId")) }) {
			state.show("This playlist is empty", "", "Back", { main.pop() })
		}
	}

	override fun onLoaded(feed: Feed) {
		first = feed.items().firstOrNull { it.isVideo }
		subView.text = "${adapter.items.size}${if (continuation != null) "+" else ""} videos"
	}

	override fun focusFirst(): Boolean {
		if (first != null && playAll.requestFocus()) return true
		return super.focusFirst()
	}
}

/** Your channels on the left, the chosen channel's videos (or all of them) on the right. */
class SubscriptionsPage(main: MainActivity) : GridPage(main, "subscriptions", leftOffsetDp = CHANNELS_DP) {
	override val navId = "subscriptions"
	private val channelScroll = TvScrollView(main)
	private val channels = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(16), Theme.dp(8), Theme.dp(10), Theme.dp(120))
	}
	private var tabs: List<Tab> = emptyList()
	private var selected: String? = null
	private var pickJob: Runnable? = null

	/** The sections above the cards: Videos, Shorts, Live (only when there is something live). */
	private enum class Section(val label: String) { VIDEOS("Videos"), SHORTS("Shorts"), LIVE("Live") }
	private var section = Section.VIDEOS
	private val raw = ArrayList<Item>()
	private val sectionBar = LinearLayout(main).apply { orientation = LinearLayout.HORIZONTAL }
	private val sectionViews = LinkedHashMap<Section, View>()
	/** More Shorts: the token of the subscriptions' Shorts row, loaded when the Shorts section is open. */
	private var shortsToken: String? = null
	private var shortsPages = 0
	private var loadingShorts = false

	init {
		channelScroll.addView(channels, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		frame.addView(channelScroll, FrameLayout.LayoutParams(Theme.dp(CHANNELS_DP + 20), ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(headerHeightDp() - 26 + main.pageTopDp(26)) })
		for (s in Section.values()) {
			val chip = Theme.text(main, s.label, 15f, Theme.TEXT2, Theme.bold).apply {
				setTextColor(Theme.navColors())
				background = Theme.navBackground()
				isFocusable = true
				isClickable = true
				gravity = Gravity.CENTER
				setPadding(Theme.dp(18), Theme.dp(7), Theme.dp(18), Theme.dp(7))
				isSelected = s == section
				setOnClickListener { showSection(s) }
				setOnFocusChangeListener { v, has ->
					if (has && s != section) v.postDelayed({ if (v.hasFocus()) showSection(s) }, 350)
				}
			}
			sectionViews[s] = chip
			sectionBar.addView(chip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(8) })
		}
		sectionViews[Section.LIVE]?.visibility = View.GONE
		header.addView(sectionBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(10) })
	}

	override fun headerHeightDp(): Int = 150

	override fun keep(list: List<Item>): List<Item> = list.filter {
		when (section) {
			Section.VIDEOS -> it.kind == Kind.VIDEO
			Section.SHORTS -> it.kind == Kind.SHORT
			Section.LIVE -> it.kind == Kind.LIVE
		}
	}

	override fun loadedRaw(list: List<Item>, fresh: Boolean) {
		if (fresh) raw.clear()
		val seen = raw.mapTo(HashSet()) { it.kind.name + it.id }
		for (i in list) if (seen.add(i.kind.name + i.id)) raw.add(i)
		sectionViews[Section.LIVE]?.visibility = if (raw.any { it.kind == Kind.LIVE } || section == Section.LIVE) View.VISIBLE else View.GONE
	}

	/** Another section: the same loaded cards, other ones shown (Shorts: more are loaded when there are few). */
	private fun showSection(s: Section) {
		if (s == section) return
		section = s
		for ((k, v) in sectionViews) v.isSelected = k == s
		val list = keep(raw)
		adapter.replace(list)
		grid.scrollToPosition(0)
		if (list.isEmpty()) state.show(if (s == Section.SHORTS) "No Shorts yet" else "Nothing here", "", null, null) else state.hide()
		updateSub()
		if (s == Section.SHORTS) moreShorts()
	}

	private fun moreShorts() {
		val token = shortsToken ?: return
		if (loadingShorts || shortsPages >= 4 || raw.count { it.kind == Kind.SHORT } >= 60) return
		loadingShorts = true
		main.background({ Parse.feed(InnerTube.more(token)) }, fail = { loadingShorts = false }) { feed ->
			loadingShorts = false
			shortsPages++
			shortsToken = feed.anyContinuation()
			val before = raw.size
			loadedRaw(feed.items().filter { it.kind == Kind.SHORT }, false)
			if (raw.size > before && section == Section.SHORTS) {
				adapter.replace(keep(raw))
				state.hide()
				moreShorts()
			}
		}
	}

	private fun updateSub() {
		val current = tabs.firstOrNull { it.params == selected }
		if (current == null || current.params == null) subView.text = "Everything new · ${section.label}"
		else subView.text = listOf(current.title, facts[current.params]?.line().orEmpty()).filter { it.isNotBlank() }.joinToString("  ·  ")
	}

	/** Subscribers, views and videos of the channels you picked (by the tab's address). */
	private val facts = HashMap<String, ChannelFacts>()

	private fun loadFacts(feed: Feed) {
		val tab = tabs.firstOrNull { it.params == selected } ?: return
		val key = tab.params ?: return
		if (key in facts) return
		val first = feed.items().firstOrNull { it.isVideo }
		main.background({
			// (When the tab doesn't say which channel it is, its first video does.)
			val id = Details.channelIn(tab) ?: first?.let { it.channelId ?: Streams.channelOf(it.id) }.orEmpty()
			Details.channelFacts(id)
		}, fail = { Diag.log("channel facts: ${it.message}") }) { f ->
			if (f != null) {
				facts[key] = f
				updateSub()
			}
		}
	}

	override fun onShow() {
		if (!loaded) reload()
	}

	override fun onAccountChanged() {
		loaded = false
		tabs = emptyList()
		if (main.page === this) reload()
	}

	override fun reload() {
		titleView.text = "Subscriptions"
		subView.text = ""
		if (!Auth.signedIn) {
			channels.removeAllViews()
			state.show("Sign in to see your subscriptions", "", "Sign in", { main.signIn() })
			return
		}
		val tab = tabs.firstOrNull { it.params == selected }
		load({ Parse.feed(InnerTube.browse("FEsubscriptions", tab?.params)) }) {
			state.show("Nothing here", "This channel has no videos to show.", "Try again", { reload() })
		}
	}

	override fun onLoaded(feed: Feed) {
		if (feed.tabs.isNotEmpty() && tabs.isEmpty()) {
			tabs = feed.tabs
			buildChannels()
		}
		// The subscriptions' Shorts row (only Shorts in it) has more behind it.
		shortsToken = feed.shelves.firstOrNull { sh -> sh.items.isNotEmpty() && sh.items.all { it.kind == Kind.SHORT } }?.continuation
		shortsPages = 0
		updateSub()
		loadFacts(feed)
		if (keep(raw).isEmpty() && raw.isNotEmpty()) state.show(if (section == Section.SHORTS) "No Shorts yet" else "Nothing here", "", null, null)
		if (section == Section.SHORTS) moreShorts()
	}

	private fun buildChannels() {
		channels.removeAllViews()
		for (t in tabs) {
			val row = LinearLayout(main).apply {
				orientation = LinearLayout.HORIZONTAL
				gravity = Gravity.CENTER_VERTICAL
				isFocusable = true
				isClickable = true
				background = Theme.navBackground()
				setPadding(Theme.dp(10), Theme.dp(8), Theme.dp(10), Theme.dp(8))
			}
			val avatar = ImageView(main).apply {
				scaleType = ImageView.ScaleType.CENTER_CROP
				background = Theme.oval(Theme.SURFACE2)
				outlineProvider = object : android.view.ViewOutlineProvider() {
					override fun getOutline(view: View, outline: android.graphics.Outline) {
						outline.setOval(0, 0, view.width, view.height)
					}
				}
				clipToOutline = true
			}
			if (t.thumb != null) Images.load(avatar, t.thumb) else avatar.setImageResource(R.drawable.ic_tv)
			row.addView(avatar, LinearLayout.LayoutParams(Theme.dp(34), Theme.dp(34)))
			row.addView(Theme.text(main, if (t.params == null) "All" else t.title, 15f, Theme.TEXT2, Theme.bold).apply {
				setTextColor(Theme.navColors())
				isDuplicateParentStateEnabled = true
			}, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = Theme.dp(12) })
			row.isSelected = t.params == selected
			row.setOnClickListener { pick(t) }
			row.setOnFocusChangeListener { _, has ->
				if (has && t.params != selected) {
					pickJob?.let { row.removeCallbacks(it) }
					val job = Runnable { if (row.hasFocus()) pick(t) }
					pickJob = job
					row.postDelayed(job, 450)
				}
			}
			channels.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = Theme.dp(2) })
		}
	}

	private fun pick(t: Tab) {
		if (t.params == selected && loaded) return
		selected = t.params
		for (i in 0 until channels.childCount) channels.getChildAt(i).isSelected = tabs.getOrNull(i)?.params == selected
		reload()
	}

	override fun onKey(event: KeyEvent): Boolean {
		val f = main.currentFocus
		var inChannels = false
		var v: Any? = f
		while (v is View) {
			if (v === channels) inChannels = true
			v = v.parent
		}
		if (!inChannels) return false
		return when (event.keyCode) {
			// RIGHT from the channel list goes into the grid (to its first card).
			KeyEvent.KEYCODE_DPAD_RIGHT -> {
				super.focusFirst()
				true
			}
			KeyEvent.KEYCODE_DPAD_LEFT -> true
			else -> false
		}
	}

	override fun atLeftEdge(focus: View): Boolean {
		var v: Any? = focus
		while (v is View) {
			if (v === channels) return true
			v = v.parent
		}
		return super.atLeftEdge(focus)
	}

	override fun focusFirst(): Boolean {
		if (super.focusFirst()) return true
		return channels.getChildAt(0)?.requestFocus() == true
	}

	companion object {
		const val CHANNELS_DP = 250
	}
}

/** Search with suggestions as you type, results in a grid. */
class SearchPage(main: MainActivity) : GridPage(main, "search") {
	override val navId = "search"
	override val refreshable: Boolean get() = false
	private val box = EditText(main).apply {
		hint = "Search YouTube"
		setSingleLine()
		inputType = InputType.TYPE_CLASS_TEXT
		imeOptions = EditorInfo.IME_ACTION_SEARCH
		setTextColor(Theme.TEXT)
		setHintTextColor(Theme.TEXT3)
		typeface = Theme.medium
		textSize = 19f
		background = Theme.states(Theme.rect(Theme.PILL_IDLE, 26, Theme.BORDER, 1), Theme.rect(Theme.ACCENT_DIM, 26, Theme.ACCENT, 2))
		setPadding(Theme.dp(22), Theme.dp(12), Theme.dp(22), Theme.dp(12))
	}
	private val chips = LinearLayout(main).apply { orientation = LinearLayout.HORIZONTAL }
	private var suggestJob: Runnable? = null
	private var lastQuery = ""

	override fun loadMore(token: String): Feed = Parse.feed(InnerTube.searchMore(token))

	init {
		header.removeAllViews()
		header.addView(box, LinearLayout.LayoutParams(Theme.dp(640), ViewGroup.LayoutParams.WRAP_CONTENT))
		val chipScroll = HorizontalScrollView(main).apply {
			isHorizontalScrollBarEnabled = false
			clipToPadding = false
		}
		chipScroll.addView(chips)
		header.addView(chipScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(14) })
		box.setOnEditorActionListener { _, actionId, event ->
			if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE || event?.keyCode == KeyEvent.KEYCODE_ENTER) {
				search(box.text.toString())
				true
			} else false
		}
		box.addTextChangedListener(object : TextWatcher {
			override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
			override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
			override fun afterTextChanged(s: Editable?) {
				val q = s?.toString().orEmpty()
				suggestJob?.let { box.removeCallbacks(it) }
				val job = Runnable { suggest(q) }
				suggestJob = job
				box.postDelayed(job, 280)
			}
		})
		state.show("Search YouTube", "Type with the remote's keyboard or your voice, then press search.")
		showChips(main.prefs.searchHistory)
	}

	override fun headerHeightDp(): Int = 150

	override fun onShow() {
		// The search box takes the selection only when Search was opened with OK (focusFirst), never by itself.
	}

	override fun focusFirst(): Boolean {
		if (adapter.items.isNotEmpty() && super.focusFirst()) return true
		return box.requestFocus()
	}

	private fun suggest(q: String) {
		if (q.isBlank()) {
			showChips(main.prefs.searchHistory)
			return
		}
		main.background({ InnerTube.suggestions(q) }, fail = {}) { list -> if (box.text.toString() == q) showChips(list.take(10)) }
	}

	private fun showChips(list: List<String>) {
		chips.removeAllViews()
		for (s in list) {
			chips.addView(pill(main, s, 0) {
				box.setText(s)
				search(s)
			}, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(10) })
		}
	}

	private fun search(raw: String) {
		val q = raw.trim()
		if (q.isEmpty()) return
		lastQuery = q
		(main.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(box.windowToken, 0)
		main.prefs.searchHistory = listOf(q) + main.prefs.searchHistory.filter { !it.equals(q, ignoreCase = true) }
		load({ Parse.feed(InnerTube.search(q)) }) {
			state.show("Nothing found", "Nothing found for \"$q\".", "Search again", { box.requestFocus() })
		}
	}

	override fun reload() {
		if (lastQuery.isNotEmpty()) search(lastQuery)
	}

	override fun onKey(event: KeyEvent): Boolean {
		if (event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN && main.currentFocus === box) {
			if (chips.childCount > 0 && chips.getChildAt(0).requestFocus()) return true
			return super.focusFirst()
		}
		return false
	}
}
