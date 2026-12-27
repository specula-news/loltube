package app.loltube.tv.ui

import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import app.loltube.tv.Diag
import app.loltube.tv.MainActivity
import app.loltube.tv.Places
import app.loltube.tv.R
import app.loltube.tv.yt.Ages
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.ChannelFacts
import app.loltube.tv.yt.Details
import app.loltube.tv.yt.Discover
import app.loltube.tv.yt.Feed
import app.loltube.tv.yt.Hidden
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Shelf
import org.json.JSONObject
import java.util.concurrent.Callable
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/**
 * A page of rows like Lolflix's Home: an optional header (Home's banner, a channel's name), then titled rows of
 * cards; the selected card's picture shows faded behind the page and a preview plays in it after a moment.
 */
open class RowsPage(main: MainActivity, private val pageName: String) : Page(main), Refreshable {
	protected val frame = FrameLayout(main)
	final override val view: View get() = frame
	protected val scroll = TvScrollView(main)
	protected val column = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		clipChildren = false
		clipToPadding = false
		setPadding(Theme.dp(36), Theme.dp(main.pageTopDp(26)), Theme.dp(10), Theme.dp(120))
	}
	protected val header = FrameLayout(main).apply {
		clipChildren = false
		clipToPadding = false
	}
	protected val rows = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		clipChildren = false
		clipToPadding = false
	}
	protected val state = StateBox(main)
	protected var feedContinuation: String? = null
	private var loadingMore = false
	protected var loaded = false

	private class RowInfo(val shelf: Shelf, val strip: LinearLayout, val view: View) {
		var loading = false
		/** The last card, "Refresh". */
		var refresh: View? = null
		/** Near enough to the selected row to be drawn, and the card you were on last (the row stands there). */
		var near = true
		var at = 0
	}

	private val rowInfos = ArrayList<RowInfo>()

	/** Every row ends with a "Refresh" card. */
	protected open val refreshable: Boolean get() = true
	protected var refreshing = false
		private set
	/** Holds the selection for the moment the rows are swapped (else it could land on the menu, which switches page). */
	private val holder = View(main)
	/** The row you are in: the ones far from it aren't drawn and have no pictures ([tidy]). */
	private var cur = 0
	/** The row a preview plays under: it stays at the top meanwhile. */
	private var raised: View? = null
	private var lastWork: (() -> Feed)? = null
	private var lastOrder = false
	private var loadGen = 0

	init {
		column.addView(header, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		column.addView(rows, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		frame.addView(holder, FrameLayout.LayoutParams(1, 1))
		scroll.place = { v -> rowOf(v)?.let { placeFor(it, v) } }
		scroll.addView(column, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		scroll.clipChildren = false
		frame.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		frame.addView(state.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(headerSpaceDp() - 26 + main.pageTopDp(26)) })
	}

	/** Room the state messages leave for the header. */
	protected open fun headerSpaceDp(): Int = 90

	/** A page title like Lolflix's, in the display font. */
	protected fun titleHeader(title: String, subtitle: String = ""): View {
		val box = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(Theme.dp(8), 0, 0, Theme.dp(4))
		}
		box.addView(Theme.text(main, title, 30f, Theme.TEXT, Theme.display, lines = 2))
		if (subtitle.isNotEmpty()) box.addView(Theme.text(main, subtitle, 14f, Theme.TEXT2, lines = 2).apply { setPadding(0, Theme.dp(6), 0, 0) })
		return box
	}

	protected fun setHeader(v: View?) {
		header.removeAllViews()
		if (v != null) header.addView(v, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		column.setPadding(column.paddingLeft, topPad(), column.paddingRight, column.paddingBottom)
	}

	/** Space over the page: without a header the rows start right under the menu, so a preview has more room below. */
	private fun topPad(): Int = Theme.dp(main.pageTopDp(if (header.childCount == 0) 8 else 26))

	private fun rowOf(v: View): RowInfo? {
		val strip = v.parent as? LinearLayout ?: return null
		return rowInfos.firstOrNull { it.strip === strip }
	}

	/** Where the page stands with [v] in [row] selected: the row at the top, or the whole page when a header fits too. */
	private fun placeFor(row: RowInfo, v: View): Int {
		val fits = scroll.topOf(v) + v.height <= scroll.height - scroll.paddingTop - scroll.paddingBottom
		if (header.childCount > 0 && fits && row.view !== raised) return 0
		return topPlace(row.view)
	}

	private fun topPlace(row: View): Int = (scroll.topOf(row) + row.paddingTop - Theme.dp(main.pageTopDp(8) + FIRST_ROW_DP)).coerceIn(0, scroll.maxScroll())

	override fun raise(card: View): Int {
		val row = rowOf(card) ?: return 0
		raised = row.view
		val to = topPlace(row.view)
		val by = to - scroll.scrollY
		if (by != 0) scroll.smoothScrollTo(0, to)
		return by
	}

	override fun sizeNote(): String = "${rowInfos.size} rows, ${rowInfos.sumOf { it.strip.childCount }} cards, in row ${cur + 1}"

	override fun lower() {
		raised = null
	}

	/** The first thing to select in the header (Home's Play button), if any. */
	protected open fun headerFocus(): View? = null

	override fun focusFirst(): Boolean {
		state.button?.let { if (it.isShown && it.requestFocus()) return true }
		headerFocus()?.let { if (it.isShown && it.requestFocus()) return true }
		rowInfos.firstOrNull()?.let { reach(it) }
		for (r in rowInfos) if (r.strip.childCount > 0 && r.strip.getChildAt(0).requestFocus()) return true
		return false
	}

	override fun onHide() {
		main.preview.leave()
	}

	/** LEFT / RIGHT at the start or end of a row stay in it (also while more cards are loading). */
	override fun onKey(event: KeyEvent): Boolean {
		val code = event.keyCode
		if (code != KeyEvent.KEYCODE_DPAD_LEFT && code != KeyEvent.KEYCODE_DPAD_RIGHT) return false
		val focus = main.currentFocus ?: return false
		val strip = focus.parent as? LinearLayout ?: return false
		val info = rowInfos.firstOrNull { it.strip === strip } ?: return false
		val i = strip.indexOfChild(focus)
		val next = if (code == KeyEvent.KEYCODE_DPAD_RIGHT) i + 1 else i - 1
		if (next < 0 || next >= strip.childCount) {
			if (code == KeyEvent.KEYCODE_DPAD_RIGHT) moreInRow(info)
			return true
		}
		return false
	}

	override fun atLeftEdge(focus: View): Boolean {
		val strip = focus.parent as? LinearLayout
		if (strip != null && rowInfos.any { it.strip === strip }) return strip.indexOfChild(focus) == 0
		return super.atLeftEdge(focus)
	}

	/** Builds the rows from [feed]. */
	protected fun show(feed: Feed, order: Boolean) {
		rows.removeAllViews()
		rowInfos.clear()
		cur = 0
		feedContinuation = feed.continuation
		var shelves = filter(feed.shelves)
		if (order) shelves = ordered(shelves)
		onShelves(shelves)
		for (s in shelves) addRow(s)
		if (rowInfos.isNotEmpty()) state.hide()
	}

	/** Called with the rows before they are shown (Home picks its banner from them). */
	protected open fun onShelves(shelves: List<Shelf>) {}

	private fun filter(list: List<Shelf>): List<Shelf> {
		val ok = shown()
		val out = ArrayList<Shelf>()
		for (s in list) {
			val kept = s.items.filter(ok)
			if (kept.size != s.items.size) {
				s.items.clear()
				s.items.addAll(kept)
			}
			if (s.items.isNotEmpty()) out.add(s)
		}
		return out
	}

	/** Which videos are shown here: no Shorts when you chose so (Home: also not the channels you hid). */
	protected open fun shown(): (Item) -> Boolean {
		val hideShorts = main.prefs.hideShorts
		return { !hideShorts || it.kind != Kind.SHORT }
	}

	protected open fun ordered(list: List<Shelf>): List<Shelf> = list

	protected open fun rowExtras(shelf: Shelf): List<MenuItem> = emptyList()

	private fun addRow(shelf: Shelf, at: Int = rowInfos.size) {
		val (row, strip) = main.cards.row(shelf.title)
		val info = RowInfo(shelf, strip, row)
		rowInfos.add(at, info)
		info.near = isNear(at)
		row.visibility = if (info.near) View.VISIBLE else View.INVISIBLE
		if (rowInfos.size == 1 && header.childCount == 0) row.setPadding(0, Theme.dp(FIRST_ROW_DP), 0, 0)
		rows.addView(row, at, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		for (item in shelf.items) addCard(info, item)
		if (refreshable) addRefresh(info)
	}

	/**
	 * A row that came later than the page, put in as number [at]. Only below the row you are in, so that nothing moves
	 * under you; false when that isn't so (then it is there the next time).
	 */
	protected fun insertRow(shelf: Shelf, at: Int): Boolean {
		if (refreshing || at < 1 || at > rowInfos.size || at <= cur || rowInfos.any { it.shelf.title == shelf.title }) return false
		addRow(shelf, at)
		return true
	}

	/** New cards for a row that is there already; false while you are in it (then they are there the next time). */
	protected fun updateRow(shelf: Shelf): Boolean {
		val info = rowInfos.firstOrNull { it.shelf.title == shelf.title } ?: return false
		if (refreshing || info.strip.hasFocus()) return false
		if (info.shelf.items.map { it.id } == shelf.items.map { it.id }) return true
		info.strip.removeAllViews()
		info.refresh = null
		info.at = 0
		info.shelf.items.clear()
		info.shelf.items.addAll(shelf.items)
		(info.strip.parent as? android.widget.HorizontalScrollView)?.scrollTo(0, 0)
		for (item in shelf.items) addCard(info, item)
		if (refreshable) addRefresh(info)
		return true
	}

	/** The videos in the rows whose name passes [which]. */
	protected fun idsIn(which: (String) -> Boolean): Set<String> = rowInfos.filter { which(it.shelf.title) }.flatMapTo(HashSet()) { r -> r.shelf.items.map { it.id } }

	/**
	 * Takes cards off the page ([gone]). The selection goes to the next card of its row, else the one before, and when
	 * the row is empty to the row below or above: never to the menu.
	 */
	protected fun drop(gone: (Item) -> Boolean) {
		val focus = main.currentFocus
		val mine = focus?.let { rowOf(it) }
		val from = mine?.strip?.indexOfChild(focus) ?: -1
		fun goes(v: View) = main.cards.itemOf(v)?.let(gone) == true
		if (mine != null && focus != null && goes(focus)) {
			main.preview.leave()
			val row = mine.strip
			val cards = (from + 1 until row.childCount) + (from - 1 downTo 0)
			val next = cards.map { row.getChildAt(it) }.firstOrNull { main.cards.itemOf(it) != null && !goes(it) }
			if (next == null || !next.requestFocus()) {
				val i = rowInfos.indexOf(mine)
				val other = ((i + 1 until rowInfos.size) + (i - 1 downTo 0)).map { rowInfos[it] }
				for (r in other) {
					val card = (0 until r.strip.childCount).map { r.strip.getChildAt(it) }.firstOrNull { main.cards.itemOf(it) != null && !goes(it) } ?: continue
					reach(r)
					if (card.requestFocus()) break
				}
			}
		}
		for (r in rowInfos.toList()) {
			for (c in r.strip.childCount - 1 downTo 0) {
				val v = r.strip.getChildAt(c)
				if (goes(v) && !v.isFocused) r.strip.removeViewAt(c)
			}
			r.shelf.items.removeAll { gone(it) }
			val left = (0 until r.strip.childCount).any { main.cards.itemOf(r.strip.getChildAt(it)) != null }
			if (!left && !r.strip.hasFocus() && rowInfos.size > 1) {
				rows.removeView(r.view)
				rowInfos.remove(r)
			}
		}
		if (header.childCount == 0) rowInfos.firstOrNull()?.view?.let { it.setPadding(0, Theme.dp(FIRST_ROW_DP), 0, 0) }
		val now = main.currentFocus?.let { rowOf(it) } ?: return
		now.at = now.strip.indexOfChild(main.currentFocus)
		tidy(now)
	}

	/** The last card of a row: loads the page again and goes to the row's first card. */
	private fun addRefresh(info: RowInfo) {
		val side = main.cards.cardWidth * 9 / 16
		val card = refreshCard(main, main.cards.zoom)
		card.setOnClickListener { refresh(info) }
		info.strip.addView(card, LinearLayout.LayoutParams(side, side))
		info.refresh = card
		if (refreshing) label(info, true)
	}

	private fun label(info: RowInfo, busy: Boolean) {
		info.refresh?.findViewWithTag<TextView>("footer")?.text = if (busy) "Refreshing…" else "Refresh"
	}

	private fun isNear(row: Int): Boolean = Math.abs(row - cur) <= NEAR_ROWS

	/**
	 * Keeps Home light however far down you go: only the rows around [now] are drawn, and only the cards around the one
	 * you were on last keep their pictures. (The rows keep their place, so nothing moves.)
	 */
	private fun tidy(now: RowInfo) {
		val i = rowInfos.indexOf(now)
		if (i < 0) return
		cur = i
		for ((k, r) in rowInfos.withIndex()) {
			val near = isNear(k)
			if (!near && !r.near) continue
			if (near != r.near) {
				r.near = near
				r.view.visibility = if (near) View.VISIBLE else View.INVISIBLE
			}
			for (c in 0 until r.strip.childCount) main.cards.wake(r.strip.getChildAt(c), near && Math.abs(c - r.at) <= NEAR_CARDS)
		}
	}

	/** A row that isn't drawn can't be selected: it is again, and [tidy] does the rest when it is. */
	private fun reach(r: RowInfo) {
		r.near = true
		r.view.visibility = View.VISIBLE
	}

	private fun addCard(info: RowInfo, item: Item) {
		val menu = { rowExtras(info.shelf) + if (refreshable) listOf(MenuItem("Refresh", "Also at the end of the row", icon = R.drawable.ic_refresh) { refresh(info) }) else emptyList() }
		val at = info.refresh?.let { info.strip.indexOfChild(it) } ?: -1
		main.cards.addTo(strip = info.strip, item = item, onClick = { main.open(it) }, onLong = { main.itemMenu(it, menu()) }, at = at,
			awake = info.near && Math.abs((if (at < 0) info.strip.childCount else at) - info.at) <= NEAR_CARDS) { focused, card ->
			main.setBackdrop(focused)
			main.preview.cardFocused(focused, card, info)
			val index = info.strip.indexOfChild(card)
			info.at = index
			tidy(info)
			if (index >= info.strip.childCount - 5) moreInRow(info)
			val rowIndex = rowInfos.indexOf(info)
			if (rowIndex >= rowInfos.size - 2) moreRows()
		}
	}

	private fun moreInRow(info: RowInfo) {
		if (info.loading) return
		val token = info.shelf.continuation ?: return
		info.shelf.continuation = null
		info.loading = true
		main.background({ Parse.feed(moreJson(token)) }, fail = { info.loading = false }) { feed ->
			info.loading = false
			val known = HashSet(info.shelf.items.map { it.id })
			val ok = shown()
			val items = feed.items().filter { known.add(it.id) && ok(it) }
			info.shelf.items.addAll(items)
			for (i in items) addCard(info, i)
			info.shelf.continuation = feed.anyContinuation()
			// On "Refresh" already: it moved further right with the new cards, and stays in view.
			info.refresh?.let { r -> if (r.isFocused) r.post { r.requestRectangleOnScreen(Rect(0, 0, r.width, r.height)) } }
		}
	}

	private fun moreRows() {
		val token = feedContinuation ?: return
		if (loadingMore) return
		loadingMore = true
		main.background({ Parse.feed(moreJson(token)) }, fail = { loadingMore = false }) { feed ->
			loadingMore = false
			feedContinuation = feed.continuation
			for (s in later(filter(feed.shelves))) addRow(s)
		}
	}

	/** The rows that came further down. */
	protected open fun later(list: List<Shelf>): List<Shelf> = list

	protected fun rowTitles(): List<String> = rowInfos.map { it.shelf.title }.filter { it.isNotBlank() }

	/** More rows, or more videos of one row (Home asks the way it asked for itself). */
	protected open fun moreJson(token: String): JSONObject = InnerTube.more(token)

	/** Loads [work] into rows; [empty] says what to show when there are none. */
	protected fun load(work: () -> Feed, order: Boolean, empty: () -> Unit) {
		lastWork = work
		lastOrder = order
		val gen = ++loadGen
		state.loading()
		rows.removeAllViews()
		rowInfos.clear()
		refreshing = false
		main.background(work, fail = { e ->
			if (gen != loadGen) return@background
			Diag.log("$pageName failed: ${e.message}")
			state.show("Couldn't load this", e.message ?: "", "Try again", { onShow2() }, "Send a report" to { main.sendReport("$pageName failed") })
			if (main.page === this) focusFirst()
		}) { feed ->
			if (gen != loadGen) return@background
			loaded = true
			Places.cardsAt = System.currentTimeMillis()
			Diag.page(pageName, JSONObject().put("signedIn", feed.signedIn).put("rows", feed.shelves.size).put("cards", feed.items().size).put("shapes", feed.shapes))
			onFeed(feed)
			show(feed, order)
			if (rowInfos.isEmpty()) {
				empty()
				Diag.problem(main, "$pageName empty", "signedIn=${feed.signedIn} shapes=${feed.shapes}")
			}
			if (main.page === this && !isFocusInside() && !main.barHasFocus()) focusFirst()
		}
	}

	/** The whole answer, before the rows are built (a channel's header). */
	protected open fun onFeed(feed: Feed) {}

	/** Just before a refresh swaps the rows (Home stops its banner's timer). */
	protected open fun beforeRefresh() {}

	override fun refresh(fromEnd: Boolean) = refresh(main.currentFocus?.let { rowOf(it) })

	/**
	 * Loads the rows again from YouTube while the old ones stay on screen, then swaps them and goes to the start of the
	 * row it was asked from ([from]; the top of the page when that row is gone, or from anywhere else). A note says how
	 * many of that row's videos are new.
	 */
	private fun refresh(from: RowInfo?) {
		if (!refreshable || refreshing) return
		val work = lastWork
		if (work == null || !loaded || rowInfos.isEmpty()) {
			onShow2()
			return
		}
		refreshing = true
		rowInfos.forEach { label(it, true) }
		val title = from?.shelf?.title
		// (Two rows can have the same name, like Shorts.)
		val nth = rowInfos.filter { it.shelf.title == title }.indexOf(from)
		fun again(): RowInfo? = rowInfos.filter { it.shelf.title == title }.let { it.getOrNull(nth) ?: it.firstOrNull() }
		val before = (from ?: rowInfos.first()).shelf.items.mapTo(HashSet()) { it.id }
		val order = lastOrder
		val gen = ++loadGen
		fun done(note: String) {
			refreshing = false
			rowInfos.forEach { label(it, false) }
			main.toast(note)
		}
		main.background(work, fail = { e ->
			if (gen != loadGen) return@background
			Diag.log("$pageName refresh failed: ${e.message}")
			done("Couldn't refresh")
		}) { feed ->
			if (gen != loadGen) return@background
			if (feed.items().isEmpty()) {
				done("Nothing new")
				return@background
			}
			val inside = isFocusInside()
			if (inside) {
				holder.isFocusable = true // (only now: nobody should ever stop on it)
				holder.requestFocus()
			}
			beforeRefresh()
			Places.cardsAt = System.currentTimeMillis()
			onFeed(feed)
			show(feed, order)
			val row = if (from == null) null else again()
			val fresh = (row ?: rowInfos.firstOrNull())?.shelf?.items?.count { it.id !in before } ?: 0
			done(RefreshChip.result(fresh))
			Diag.log("$pageName refreshed: $fresh new in ${row?.shelf?.title ?: "the first row"}, ${rowInfos.size} rows")
			if (inside && main.page === this) toStart(row, 25)
		}
	}

	/**
	 * Selects the first card of [row] (the page's first when null), once the new rows are laid out: before that the page
	 * doesn't know where the row is, and would stay at the top.
	 */
	private fun toStart(row: RowInfo?, tries: Int) {
		rows.postDelayed({
			val mine = main.page === this && main.currentFocus === holder
			if (mine && tries > 0 && rows.isLayoutRequested) return@postDelayed toStart(row, tries - 1)
			row?.let { reach(it) }
			val done = !mine || row?.strip?.getChildAt(0)?.requestFocus() == true || focusFirst()
			if (!done && tries > 0) return@postDelayed toStart(row, tries - 1)
			if (!done) main.focusNav()
			holder.isFocusable = false
		}, 20)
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

	private companion object {
		/** Space over the first row's name when it is the first thing on the page. */
		const val FIRST_ROW_DP = 4
		/** Rows up and down, and cards to each side, that are kept ready: about a screen more than is seen. */
		const val NEAR_ROWS = 3
		const val NEAR_CARDS = 6
	}
}

/** YouTube's recommendations for you: Lolflix's banner on top, then the rows. */
class HomePage(main: MainActivity) : RowsPage(main, "home") {
	override val navId = "home"
	private var featured: List<Item> = emptyList()
	private var index = 0
	private var banner: Banner? = null

	private class Banner(
		val card: FrameLayout,
		val art: ImageView,
		val kind: TextView,
		val title: TextView,
		val facts: TextView,
		val play: View,
		val channel: View,
		val dots: LinearLayout,
	)

	override fun onShow() {
		if (!loaded) onShow2() else scheduleTurn()
	}

	override fun onHide() {
		super.onHide()
		banner?.card?.removeCallbacks(turn)
	}

	override fun onAccountChanged() {
		loaded = false
		if (main.page === this) onShow2()
	}

	override fun headerFocus(): View? = banner?.play

	override fun beforeRefresh() {
		banner?.card?.removeCallbacks(turn)
	}

	override fun onShow2() {
		if (!Auth.signedIn) {
			setHeader(titleHeader("Welcome to Loltube", "Sign in to see your recommendations and subscriptions"))
			state.show(
				"Sign in to YouTube",
				"Enter a code on your phone or computer, the same way YouTube's own TV app signs in.",
				"Sign in", { main.signIn() },
			)
			return
		}
		setHeader(null)
		banner = null
		load({ homeFeed() }, order = true) {
			state.show("Nothing on Home yet", "YouTube sent no rows. Try again, or send a report so it can be fixed.", "Try again", { onShow2() }, "Send a report" to { main.sendReport("home empty") })
		}
	}

	private fun banner(shelves: List<Shelf>) {
		featured = if (main.prefs.hero) shelves.flatMap { s -> s.items.filter { it.kind == Kind.VIDEO } }.distinctBy { it.id }.take(8) else emptyList()
		index = 0
		if (featured.isEmpty()) {
			setHeader(null)
			banner = null
			return
		}
		buildBanner()
		showFeatured(0)
		scheduleTurn()
	}

	/** Lolflix's banner: the picture, the channel in amber, the title in the display font, Play and Channel. */
	private fun buildBanner() {
		val metrics = main.resources.displayMetrics
		val screenDp = metrics.heightPixels / metrics.density
		val factor = when (main.prefs.bannerSize) {
			0 -> 0.45f
			2 -> 0.75f
			else -> 0.6f
		}
		val height = Theme.dp((screenDp * factor).toInt().coerceIn(200, 600))
		val card = FrameLayout(main).apply {
			background = Theme.rect(Theme.SURFACE2, 22)
			outlineProvider = object : ViewOutlineProvider() {
				override fun getOutline(view: View, outline: Outline) {
					outline.setRoundRect(0, 0, view.width, view.height, Theme.dpf(22f))
				}
			}
			clipToOutline = true
			foreground = Theme.states(Theme.rect(0, 22, Theme.HAIRLINE, 1), Theme.rect(0, 22, Theme.ACCENT, 3))
		}
		val art = ImageView(main).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
		card.addView(art, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val shade = LayerDrawable(
			arrayOf(
				GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(0xE6000000.toInt(), 0x73000000, 0x00000000)),
				GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xB3000000.toInt(), 0x1A000000, 0x00000000)),
			)
		)
		card.addView(View(main).apply { background = shade }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val text = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.BOTTOM
		}
		val kind = Theme.text(main, "", 12f, Theme.ACCENT, Theme.bold).apply { letterSpacing = 0.2f }
		text.addView(kind)
		val title = Theme.text(main, "", 40f, 0xFFFFFFFF.toInt(), Theme.display, lines = 2).apply {
			setLineSpacing(0f, 0.95f)
			setPadding(0, Theme.dp(6), 0, 0)
		}
		text.addView(title, LinearLayout.LayoutParams(Theme.dp(600), ViewGroup.LayoutParams.WRAP_CONTENT))
		val facts = Theme.text(main, "", 14f, 0xF2FFFFFF.toInt(), Theme.bold).apply { setPadding(0, Theme.dp(10), 0, 0) }
		text.addView(facts)
		card.addView(text, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply {
			setMargins(Theme.dp(40), Theme.dp(18), Theme.dp(24), Theme.dp(46 + 26 + 18))
		})
		val actions = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			clipChildren = false
			clipToPadding = false
		}
		val play = primaryPill(main, "Play", R.drawable.ic_play) { featured.getOrNull(index)?.let { main.open(it) } }
		val channel = pill(main, "Channel", R.drawable.ic_tv) { featured.getOrNull(index)?.let { main.openChannelOf(it) } }
		val later = pill(main, "Watch later", R.drawable.ic_watch_later) {
			featured.getOrNull(index)?.let { item ->
				main.background({ Details.watchLater(item.id, true) }) { main.toast("Saved to Watch later") }
			}
		}
		actions.addView(play, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, Theme.dp(46)).apply { rightMargin = Theme.dp(14) })
		actions.addView(channel, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, Theme.dp(46)).apply { rightMargin = Theme.dp(14) })
		actions.addView(later, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, Theme.dp(46)))
		card.addView(actions, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.START).apply {
			setMargins(Theme.dp(40), 0, 0, Theme.dp(26))
		})
		val dots = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER
		}
		repeat(featured.size) {
			dots.addView(View(main).apply { background = Theme.oval(0x66FFFFFF) }, LinearLayout.LayoutParams(Theme.dp(7), Theme.dp(7)).apply {
				setMargins(Theme.dp(4), 0, Theme.dp(4), 0)
			})
		}
		if (featured.size > 1) {
			card.addView(dots, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
				bottomMargin = Theme.dp(12)
			})
		}
		for (b in listOf(play, channel, later)) {
			Theme.zoomOnFocus(b, 1.06f) { has ->
				val item = featured.getOrNull(index)
				if (has && item != null) {
					main.setBackdrop(item)
					main.preview.cardFocused(item, b, "banner:$index", banner = card)
				}
				card.post { card.isSelected = card.hasFocus() }
			}
		}
		val holder = FrameLayout(main).apply {
			clipChildren = false
			clipToPadding = false
			setPadding(0, 0, Theme.dp(26), Theme.dp(4))
		}
		holder.addView(card, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height))
		setHeader(holder)
		banner = Banner(card, art, kind, title, facts, play, channel, dots)
	}

	private fun showFeatured(i: Int) {
		val b = banner ?: return
		val item = featured.getOrNull(i) ?: return
		index = i
		b.kind.text = item.channel.uppercase()
		b.title.text = item.title
		b.title.textSize = if (item.title.length > 46) 30f else 40f
		b.facts.text = listOf(item.meta, item.duration).filter { it.isNotBlank() }.joinToString("  •  ")
		val big = item.picture(big = true)
		b.art.alpha = 0.4f
		Images.load(b.art, big, fade = false) { bmp ->
			if (bmp == null && big != item.pictureFallback()) Images.load(b.art, item.pictureFallback(), fade = false)
			b.art.animate().alpha(1f).setDuration(320L).start()
		}
		for (d in 0 until b.dots.childCount) {
			b.dots.getChildAt(d).background = Theme.oval(if (d == i) 0xFFFFFFFF.toInt() else 0x66FFFFFF)
			b.dots.getChildAt(d).layoutParams = (b.dots.getChildAt(d).layoutParams as LinearLayout.LayoutParams).apply {
				width = Theme.dp(if (d == i) 16 else 7)
			}
		}
		val focused = main.currentFocus
		if (b.card.hasFocus() && focused != null) {
			main.setBackdrop(item)
			main.preview.cardFocused(item, focused, "banner:$i", banner = b.card)
		}
	}

	private val turn = Runnable {
		val b = banner
		if (b != null && featured.size > 1 && b.card.isShown && !b.card.hasFocus() && main.hasWindowFocus()) showFeatured((index + 1) % featured.size)
		scheduleTurn()
	}

	private fun scheduleTurn() {
		val b = banner ?: return
		b.card.removeCallbacks(turn)
		val seconds = main.prefs.bannerSeconds
		if (featured.size > 1 && seconds > 0) b.card.postDelayed(turn, seconds * 1000L)
	}

	/** LEFT on Play / RIGHT on the last button move between the featured videos. */
	override fun atLeftEdge(focus: View): Boolean {
		if (focus === banner?.play) return true
		return super.atLeftEdge(focus)
	}

	override fun onKey(event: KeyEvent): Boolean {
		val b = banner ?: return super.onKey(event)
		val count = featured.size
		if (count < 2) return super.onKey(event)
		val focused = main.currentFocus
		val buttons = (b.play.parent as? ViewGroup) ?: return super.onKey(event)
		val last = buttons.getChildAt(buttons.childCount - 1)
		return when {
			event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT && focused === last -> {
				showFeatured((index + 1) % count)
				true
			}
			event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT && focused === b.play -> {
				showFeatured((index - 1 + count) % count)
				true
			}
			else -> super.onKey(event)
		}
	}

	/**
	 * Recently uploaded always first, Recommended second, Discovery third, then the other rows (in your order, else
	 * YouTube's). YouTube sends its rows in a different order now and then; these three never move.
	 */
	override fun ordered(list: List<Shelf>): List<Shelf> {
		val order = main.prefs.rowOrder
		knownRows = list.map { it.title }.filter { it.isNotBlank() }.distinct()
		val hidden = hiddenIn(main.prefs)
		return list.withIndex()
			.filter { !hidden(it.value.title) }
			.sortedWith(compareBy<IndexedValue<Shelf>>({ pinRank(it.value.title) }, { (i, s) -> order.indexOf(s.title).let { idx -> if (idx >= 0) idx else order.size + i } }))
			.map { it.value }
	}

	@Volatile private var homeTv = true      // Home came as the TV app's ("default"): its more pages are asked the same way

	/** Tokens of a row that didn't come with the TV app's Home: more of it is asked the older way. */
	private val older: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet())

	override fun moreJson(token: String): JSONObject {
		if (token !in older) return if (homeTv) InnerTube.homeMore(token) else InnerTube.more(token)
		val more = InnerTube.more(token)
		Parse.feed(more).anyContinuation()?.let { older.add(it) }
		return more
	}

	/** Only one Recently uploaded, also when YouTube's comes further down after all; and not the rows you hid. */
	override fun later(list: List<Shelf>): List<Shelf> {
		knownRows = (knownRows + list.map { it.title }.filter { it.isNotBlank() }).distinct()
		val hidden = hiddenIn(main.prefs)
		val recent = rowTitles().any { pinRank(it) == 0 }
		return list.filter { !hidden(it.title) && !(recent && pinRank(it.title) == 0) }
	}

	override fun dropCards(gone: (Item) -> Boolean) = drop(gone)

	override fun shown(): (Item) -> Boolean {
		val base = super.shown()
		val hidden = Hidden(main.prefs.hiddenChannels)
		return { base(it) && !hidden.has(it) }
	}

	private var discoverLate = false

	override fun onShelves(shelves: List<Shelf>) {
		banner(shelves)
		if (discoverLate) discoverLater()
	}

	/**
	 * Home was ready before Discovery's newest videos were: they are put in when they have come, a new row or into the one
	 * from the last time. Nothing moves under you; if it would, they are there the next time.
	 */
	private fun discoverLater() {
		discoverLate = false
		val off = main.prefs.discoverOff.toSet()
		val hidden = Hidden(main.prefs.hiddenChannels)
		main.background({
			Discover.await(25_000)
			Discover.save()
		}, fail = {}) {
			val now = Hidden(main.prefs.hiddenChannels)
			val row = Discover.row(off, now, idsIn { pinRank(it) < DISCOVERY }) ?: return@background
			val there = rowTitles()
			val put = if (Discover.TITLE in there) updateRow(row) else insertRow(row, there.count { pinRank(it) < DISCOVERY })
			Diag.log("${Discover.note(off, hidden)}, ${if (put) "put in" else "kept for the next time"}")
		}
	}


	/**
	 * Home as YouTube's TV app gets it (as SmartTube and TizenTube show it): YouTube's own rows, Recently uploaded and
	 * Recommended among them, nothing made up by LolTube (owner, 18 Dec: "standard function on Recently uploaded").
	 * The older FEwhat_to_watch only if that fails.
	 */
	private fun homeFeed(): Feed {
		val prefs = main.prefs
		val hidden = Hidden(prefs.hiddenChannels)
		val off = prefs.discoverOff.toSet()
		val discover = off.size < Discover.TOPICS.size && !hiddenIn(prefs)(Discover.TITLE)
		val forced = refreshing
		val began = System.currentTimeMillis()
		val asked = if (discover) Discover.start(main, off, hidden, forced) else 0
		val feed = youtubeRows()
		if (!discover) return feed
		// Home doesn't wait long for it: the videos from the last time are there, and the new ones come after ([discoverLater]).
		val had = Discover.row(off, hidden) != null
		val whole = Discover.await(if (had && !forced) 300L else maxOf(700L, (if (forced) 8_000L else 2_500L) - (System.currentTimeMillis() - began)))
		val above = feed.shelves.filter { pinRank(it.title) < DISCOVERY }.flatMapTo(HashSet()) { s -> s.items.map { it.id } }
		// The first time it comes in one piece, a moment later, and not with the channels that happened to answer first.
		val row = if (whole || had) Discover.row(off, hidden, above) else null
		discoverLate = !whole || row == null && asked > 0
		if (whole && asked > 0) Discover.save()
		Diag.log("${Discover.note(off, hidden)}, ${row?.items?.size ?: 0} shown${if (whole) "" else ", the rest is on its way"}, ${System.currentTimeMillis() - began} ms")
		return if (row == null) feed else Feed(feed.shelves + row, feed.continuation, feed.tabs, feed.header, feed.signedIn, feed.shapes)
	}

	private fun youtubeRows(): Feed {
		val tv = try {
			Parse.feed(InnerTube.home()).takeIf { it.shelves.isNotEmpty() }
		} catch (e: Exception) {
			Diag.log("home (TV app's): ${e.message}")
			null
		}
		homeTv = tv != null
		var feed = tv ?: Parse.feed(InnerTube.browse("FEwhat_to_watch"))
		// YouTube's TV Home sends its rows a few at a time and Recently uploaded can come on a later page: look through a few
		// more pages now, so it can be put first (ordered(): Recently uploaded, then Recommended, then YouTube's order).
		// Some evenings YouTube leaves it out altogether (25 Dec: 20 rows without it): then it comes from [recent].
		var pages = 1
		fun has() = feed.shelves.any { pinRank(it.title) == 0 && it.items.isNotEmpty() }
		val other: FutureTask<Shelf?>? = if (has()) null else FutureTask<Shelf?>(Callable { recent() }).also { t -> Thread(t, "recently uploaded").start() }
		while (!has() && feed.continuation != null && pages < 3) {
			val more = try {
				Parse.feed(moreJson(feed.continuation!!))
			} catch (e: Exception) {
				Diag.log("home page ${pages + 1}: ${e.message}")
				break
			}
			pages++
			if (more.shelves.isEmpty() && more.continuation == feed.continuation) break
			feed = Feed(feed.shelves + more.shelves, more.continuation, feed.tabs, feed.header, feed.signedIn, feed.shapes)
		}
		if (other != null && !has()) {
			val shelf = try {
				other.get(6, TimeUnit.SECONDS)
			} catch (e: Exception) {
				Diag.log("recently uploaded: ${e.javaClass.simpleName}")
				null
			}
			if (shelf != null) feed = Feed(listOf(shelf) + feed.shelves, feed.continuation, feed.tabs, feed.header, feed.signedIn, feed.shapes)
		}
		val rows = "home rows${if (homeTv) "" else " (FEwhat_to_watch)"} ($pages page${if (pages == 1) "" else "s"}): ${feed.shelves.joinToString(" | ") { "${it.title.ifBlank { "(no title)" }} ${it.items.size}" }}"
		Diag.log(rows)
		main.quietReport("home-rows", rows)        // once per run: which rows YouTube sent (titles and counts only)
		return feed
	}

	/** YouTube's TV Home came without Recently uploaded: the one of its older Home, else the newest of your subscriptions, as YouTube lists them. */
	private fun recent(): Shelf? {
		try {
			val old = Parse.feed(InnerTube.browse("FEwhat_to_watch")).shelves.firstOrNull { pinRank(it.title) == 0 && it.items.isNotEmpty() }
			if (old != null) {
				old.continuation?.let { older.add(it) }
				Diag.log("recently uploaded: from YouTube's older Home, ${old.items.size}")
				return old
			}
		} catch (e: Exception) {
			Diag.log("recently uploaded, older Home: ${e.message}")
		}
		return try {
			val items = Ages.newestFirst(Parse.feed(InnerTube.browse("FEsubscriptions")).items().filter { it.isVideo }.distinctBy { it.id }).take(40)
			Diag.log("recently uploaded: YouTube's Home has none, from your subscriptions, ${items.size}")
			if (items.isEmpty()) null else Shelf(RECENT_TITLE, items.toMutableList())
		} catch (e: Exception) {
			Diag.log("recently uploaded, subscriptions: ${e.message}")
			null
		}
	}

	override fun rowExtras(shelf: Shelf): List<MenuItem> {
		if (shelf.title.isBlank()) return emptyList()
		val hide = MenuItem("Hide this row", "${shelf.title} · Settings › Home & previews › Home rows brings it back", icon = R.drawable.ic_swap) {
			setHidden(main.prefs, shelf.title, true)
			main.toast("Hidden: ${shelf.title}")
			onShow2()
		}
		if (pinRank(shelf.title) < OTHERS) return listOf(hide)
		return listOfNotNull(
			hide,
			if (main.prefs.hideNewRows) null else MenuItem("Hide this and all new rows", "YouTube makes up rows with new names all the time. Only the rows you have now stay", icon = R.drawable.ic_swap) {
				onlyKnown(main.prefs, rowTitles() - shelf.title)
				setHidden(main.prefs, shelf.title, true)
				main.toast("Only the rows you have now are shown from here on")
				onShow2()
			},
			MenuItem("Move this row up", shelf.title, icon = R.drawable.ic_sort) { move(shelf.title, -1) },
			MenuItem("Move this row down", shelf.title, icon = R.drawable.ic_sort) { move(shelf.title, 1) },
		)
	}

	private fun move(title: String, delta: Int) {
		val titles = rowTitles().filter { pinRank(it) == OTHERS }.toMutableList()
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

		const val RECENT_TITLE = "Recently uploaded"
		private val RECENT = listOf("recently uploaded", "recent uploads", "nyligen uppladdat", "nyligen uppladdade", "senast uppladdade", "senaste uppladdningar")
		private val RECOMMENDED = listOf("recommended", "rekommenderat", "rekommenderade", "rekommendationer")

		const val DISCOVERY = 2
		const val OTHERS = 3

		/** 0: Recently uploaded (always first), 1: Recommended (always second), 2: Discovery (always third), 3: the rest. */
		fun pinRank(title: String): Int {
			val t = title.trim().lowercase(java.util.Locale.ROOT)
			return when {
				t.isEmpty() -> OTHERS
				RECENT.any { t.contains(it) } -> 0
				title == Discover.TITLE -> DISCOVERY
				RECOMMENDED.any { t == it || t.startsWith("$it for ") || t.startsWith("$it för ") } -> 1
				else -> OTHERS
			}
		}

		/** A row that only advertises YouTube's own subscriptions ("Get even more LISA content with YouTube Premium"). */
		fun isAdvert(title: String): Boolean = title.lowercase(java.util.Locale.ROOT).let { t -> ADVERTS.any { t.contains(it) } }

		private val ADVERTS = listOf("youtube premium", "youtube music premium", "music premium", "youtube tv")

		private fun same(t: String) = t.trim().lowercase(java.util.Locale.ROOT)

		/** Whether a row is hidden: you hid it, or it is an advert or (when you chose so) new, and you didn't tick it. */
		fun hiddenIn(prefs: app.loltube.tv.Prefs): (String) -> Boolean {
			val hidden = prefs.hiddenRows.mapTo(HashSet()) { same(it) }
			val kept = prefs.keptRows.mapTo(HashSet()) { same(it) }
			val new = prefs.hideNewRows
			return { title ->
				val t = same(title)
				t in hidden || t !in kept && (isAdvert(title) || new && t.isNotEmpty() && pinRank(title) == OTHERS)
			}
		}

		fun setHidden(prefs: app.loltube.tv.Prefs, title: String, hide: Boolean) {
			val t = same(title)
			prefs.hiddenRows = prefs.hiddenRows.filter { same(it) != t } + if (hide) listOf(title) else emptyList()
			prefs.keptRows = prefs.keptRows.filter { same(it) != t }
			if (!hide && hiddenIn(prefs)(title)) prefs.keptRows = prefs.keptRows + title
		}

		/** From now on only [titles] and the three fixed rows. */
		fun onlyKnown(prefs: app.loltube.tv.Prefs, titles: List<String>) {
			prefs.keptRows = (prefs.keptRows + titles.filter { pinRank(it) == OTHERS && it.isNotBlank() }).distinctBy { same(it) }
			prefs.hideNewRows = true
		}
	}
}

/** A channel: its picture, name and Subscribe button, then its rows (videos, shorts, playlists…). */
class ChannelPage(main: MainActivity, private val channelId: String, private val name: String, private val params: String?) : RowsPage(main, "channel") {
	private var subscribed: Boolean? = null
	private var subscribeButton: View? = null
	private var subtitleView: TextView? = null
	private var facts: ChannelFacts? = null

	override fun onShow() {
		if (!loaded) onShow2()
	}

	override fun headerSpaceDp(): Int = 150

	override fun headerFocus(): View? = subscribeButton

	override fun onShow2() {
		buildHeader(name.ifEmpty { "Channel" }, "", null)
		load({
			val json = InnerTube.browse(channelId, params)
			subscribed = Details.subscribedIn(json, channelId)
			Parse.feed(json)
		}, order = false) {
			state.show("This channel has nothing to show", "", "Back", { main.pop() })
		}
	}

	override fun onFeed(feed: Feed) {
		val h = feed.header
		val subtitle = h?.subtitle.orEmpty()
		buildHeader(h?.title?.ifEmpty { null } ?: name.ifEmpty { "Channel" }, subtitle, h?.avatar)
		if (facts != null) return
		// (Only the line changes when they come: the selection may be on Subscribe by then.)
		main.background({ Details.channelFacts(channelId) }, fail = { Diag.log("channel facts: ${it.message}") }) { f ->
			facts = f
			subtitleView?.let { setFacts(it, subtitle) }
		}
	}

	/** "@name  ·  390K subscribers  ·  273,534,969 views  ·  3,800 videos" (YouTube's own line has the first two). */
	private fun setFacts(v: TextView, subtitle: String) {
		val f = facts
		val own = if (f == null) subtitle else subtitle.split(" • ").filter { it.startsWith("@") }.joinToString("  ·  ")
		v.text = listOf(own, f?.line().orEmpty()).filter { it.isNotBlank() }.joinToString("  ·  ")
		v.visibility = if (v.text.isEmpty()) View.GONE else View.VISIBLE
	}

	private fun buildHeader(title: String, subtitle: String, avatar: String?) {
		val line = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			setPadding(Theme.dp(8), 0, 0, Theme.dp(6))
		}
		if (avatar != null) {
			val img = ImageView(main).apply {
				scaleType = ImageView.ScaleType.CENTER_CROP
				background = Theme.oval(Theme.SURFACE2)
				outlineProvider = object : ViewOutlineProvider() {
					override fun getOutline(view: View, outline: Outline) {
						outline.setOval(0, 0, view.width, view.height)
					}
				}
				clipToOutline = true
			}
			Images.load(img, avatar)
			line.addView(img, LinearLayout.LayoutParams(Theme.dp(84), Theme.dp(84)).apply { rightMargin = Theme.dp(22) })
		}
		val texts = LinearLayout(main).apply { orientation = LinearLayout.VERTICAL }
		texts.addView(Theme.text(main, title, 32f, Theme.TEXT, Theme.display, lines = 1))
		val second = Theme.text(main, "", 15f, Theme.TEXT2, lines = 1).apply { setPadding(0, Theme.dp(6), 0, 0) }
		setFacts(second, subtitle)
		subtitleView = second
		texts.addView(second)
		val buttons = LinearLayout(main).apply { orientation = LinearLayout.HORIZONTAL }
		val sub = subscribed
		if (Auth.signedIn && sub != null) {
			val b = pill(main, if (sub) "Subscribed" else "Subscribe", if (sub) R.drawable.ic_check else R.drawable.ic_person_add) { toggleSubscribe() }
			subscribeButton = b
			buttons.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, Theme.dp(44)))
		} else {
			subscribeButton = null
		}
		if (buttons.childCount > 0) texts.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(12) })
		line.addView(texts)
		setHeader(line)
	}

	private fun toggleSubscribe() {
		val now = subscribed ?: return
		val want = !now
		main.background({ Details.subscribe(channelId, want) }) {
			subscribed = want
			subscribeButton?.let { setPillLabel(it, if (want) "Subscribed" else "Subscribe") }
			main.toast(if (want) "Subscribed" else "Unsubscribed")
		}
	}
}
