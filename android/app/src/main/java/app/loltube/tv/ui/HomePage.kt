package app.loltube.tv.ui

import android.graphics.Outline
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
import app.loltube.tv.R
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.Details
import app.loltube.tv.yt.Feed
import app.loltube.tv.yt.HomeMix
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Shelf
import org.json.JSONObject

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
	}

	private val rowInfos = ArrayList<RowInfo>()

	/** The small ↻ at the top right (over the header, which pages rebuild; the ↻ stays) and "Refresh" after the rows. */
	protected open val refreshable: Boolean get() = true
	private val refreshChip = RefreshChip(main) { refresh(false) }
	private val headerWrap = FrameLayout(main).apply {
		clipChildren = false
		clipToPadding = false
	}
	private val endBox = LinearLayout(main).apply {
		orientation = LinearLayout.HORIZONTAL
		gravity = Gravity.CENTER_VERTICAL
		clipChildren = false
		clipToPadding = false
		setPadding(Theme.dp(8), Theme.dp(18), 0, 0)
		visibility = View.GONE
	}
	private var lastWork: (() -> Feed)? = null
	private var lastOrder = false
	private var loadGen = 0

	init {
		headerWrap.addView(header, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		if (refreshable) {
			headerWrap.addView(refreshChip.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
				topMargin = Theme.dp(10)
				rightMargin = Theme.dp(40)
			})
			endBox.addView(pill(main, "Refresh", R.drawable.ic_refresh) { refresh(true) })
		}
		column.addView(headerWrap, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		column.addView(rows, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		column.addView(endBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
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
	}

	/** The first thing to select in the header (Home's Play button), if any. */
	protected open fun headerFocus(): View? = null

	override fun focusFirst(): Boolean {
		state.button?.let { if (it.isShown && it.requestFocus()) return true }
		headerFocus()?.let { if (it.isShown && it.requestFocus()) return true }
		for (r in rowInfos) if (r.strip.childCount > 0 && r.strip.getChildAt(0).requestFocus()) return true
		return false
	}

	override fun onHide() {
		main.preview.stop()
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
		feedContinuation = feed.continuation
		var shelves = filter(feed.shelves)
		if (order) shelves = ordered(shelves)
		onShelves(shelves)
		for (s in shelves) addRow(s)
		if (rowInfos.isNotEmpty()) state.hide()
		endBox.visibility = if (refreshable && rowInfos.isNotEmpty()) View.VISIBLE else View.GONE
	}

	/** Called with the rows before they are shown (Home picks its banner from them). */
	protected open fun onShelves(shelves: List<Shelf>) {}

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

	/** Extra choices for one card when OK is held on it (Home: hide its channel from the top rows). */
	protected open fun cardExtras(item: Item, shelf: Shelf): List<MenuItem> = emptyList()

	/** Takes the cards [drop] picks out of the rows [match] picks; the selection goes to the card now in that place. */
	protected fun dropFromRows(match: (Shelf) -> Boolean, drop: (Item) -> Boolean) {
		for (info in rowInfos.filter { match(it.shelf) }) {
			val old = info.shelf.items.toList()
			val first = old.indexOfFirst(drop)
			if (first < 0) continue
			val keep = old.filterNot(drop)
			info.shelf.items.clear()
			info.shelf.items.addAll(keep)
			info.strip.removeAllViews()
			for (i in keep) addCard(info, i)
			if (keep.isNotEmpty()) {
				val strip = info.strip
				strip.postDelayed({ strip.getChildAt(minOf(first, strip.childCount - 1))?.requestFocus() }, 150)
			}
		}
	}

	private fun addRow(shelf: Shelf) {
		val (row, strip) = main.cards.row(shelf.title)
		val info = RowInfo(shelf, strip, row)
		rowInfos.add(info)
		rows.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		for (item in shelf.items) addCard(info, item)
	}

	private fun addCard(info: RowInfo, item: Item) {
		main.cards.addTo(strip = info.strip, item = item, onClick = { main.open(it) }, onLong = { main.itemMenu(it, cardExtras(it, info.shelf) + rowExtras(info.shelf)) }) { focused, card ->
			main.setBackdrop(focused)
			main.preview.cardFocused(focused, card, info)
			val index = info.strip.indexOfChild(card)
			if (index >= info.strip.childCount - 4) moreInRow(info)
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
			var items = feed.items().filter { known.add(it.id) }
			if (main.prefs.hideShorts) items = items.filter { it.kind != Kind.SHORT }
			items = items.filter { keepInRow(info.shelf, it) }
			info.shelf.items.addAll(items)
			for (i in items) addCard(info, i)
			info.shelf.continuation = feed.anyContinuation()
			onRowGrew(info.shelf, items.size)
		}
	}

	/** More of this page (next rows, or more videos of a row); Home asks the way the TV app does. */
	protected open fun moreJson(token: String): org.json.JSONObject = InnerTube.more(token)

	/** Whether a card that came with "more of this row" is shown (Home: not your hidden channels). */
	protected open fun keepInRow(shelf: Shelf, item: Item): Boolean = true

	/** A row got [added] more cards from YouTube. */
	protected open fun onRowGrew(shelf: Shelf, added: Int) {}

	private fun moreRows() {
		val token = feedContinuation ?: return
		if (loadingMore) return
		loadingMore = true
		main.background({ Parse.feed(moreJson(token)) }, fail = { loadingMore = false }) { feed ->
			loadingMore = false
			feedContinuation = feed.continuation
			for (s in filter(feed.shelves)) addRow(s)
		}
	}

	protected fun rowTitles(): List<String> = rowInfos.map { it.shelf.title }.filter { it.isNotBlank() }

	/**
	 * Puts [items] into the row [match] picks (Home fills in its top rows when the last sources answer). Not while the
	 * selection is in that row; false then, or when there is no such row.
	 */
	protected fun refillRow(match: (Shelf) -> Boolean, items: List<Item>): Boolean {
		val info = rowInfos.firstOrNull { match(it.shelf) } ?: return false
		if (main.currentFocus?.parent === info.strip) return false
		val list = if (main.prefs.hideShorts) items.filter { it.kind != Kind.SHORT } else items
		if (list.isEmpty()) return false
		info.shelf.items.clear()
		info.shelf.items.addAll(list)
		info.strip.removeAllViews()
		for (i in list) addCard(info, i)
		return true
	}

	/** Loads [work] into rows; [empty] says what to show when there are none. */
	protected fun load(work: () -> Feed, order: Boolean, empty: () -> Unit) {
		lastWork = work
		lastOrder = order
		val gen = ++loadGen
		state.loading()
		rows.removeAllViews()
		rowInfos.clear()
		endBox.visibility = View.GONE
		main.background(work, fail = { e ->
			if (gen != loadGen) return@background
			Diag.log("$pageName failed: ${e.message}")
			state.show("Couldn't load this", e.message ?: "", "Try again", { onShow2() }, "Send a report" to { main.sendReport("$pageName failed") })
			if (main.page === this) focusFirst()
		}) { feed ->
			if (gen != loadGen) return@background
			loaded = true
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

	/**
	 * Loads the rows again from YouTube while the old ones stay on screen, then swaps them. The selection waits on the
	 * ↻ at the top meanwhile (a card that goes away could hand it to the menu, which would switch page); from the end,
	 * or when it was on a card, it goes back to the top afterwards. "N new" counts the first row's new videos (Home:
	 * Recently uploaded).
	 */
	override fun refresh(fromEnd: Boolean) {
		if (!refreshable || refreshChip.isBusy) return
		val work = lastWork
		if (work == null || !loaded || rowInfos.isEmpty()) {
			onShow2()
			return
		}
		val wasInRows = fromEnd || (isFocusInside() && main.currentFocus !== refreshChip.view)
		if (wasInRows) {
			refreshChip.view.requestFocus()
			scroll.scrollTo(0, 0)
		}
		refreshChip.busy()
		val before = rowInfos.firstOrNull()?.shelf?.items?.mapTo(HashSet()) { it.id } ?: HashSet()
		val order = lastOrder
		val gen = ++loadGen
		main.background(work, fail = { e ->
			if (gen != loadGen) return@background
			refreshChip.done("Couldn't refresh")
			Diag.log("$pageName refresh failed: ${e.message}")
		}) { feed ->
			if (gen != loadGen) return@background
			if (feed.items().isEmpty()) {
				refreshChip.done("Nothing new")
				return@background
			}
			if (isFocusInside() && main.currentFocus !== refreshChip.view) refreshChip.view.requestFocus()
			beforeRefresh()
			onFeed(feed)
			show(feed, order)
			val fresh = rowInfos.firstOrNull()?.shelf?.items?.count { it.id !in before } ?: 0
			refreshChip.done(RefreshChip.result(fresh))
			Diag.log("$pageName refreshed: $fresh new in the first row, ${rowInfos.size} rows")
			if (wasInRows && main.page === this) scroll.post {
				scroll.scrollTo(0, 0)
				if (!focusFirst()) scroll.postDelayed({ focusFirst() }, 120)
			}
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
		mixGen++
		load({ mix(homeFeed()) }, order = true) {
			state.show("Nothing on Home yet", "YouTube sent no rows. Try again, or send a report so it can be fixed.", "Try again", { onShow2() }, "Send a report" to { main.sendReport("home empty") })
		}
	}

	override fun refresh(fromEnd: Boolean) {
		HomeMix.clear()             // asked again: history, the channels' new uploads, related videos
		mixGen++
		super.refresh(fromEnd)
	}

	override fun onShelves(shelves: List<Shelf>) {
		fillInLater()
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
	 * Recently uploaded always first, Recommended second, then the other rows (in your order, else YouTube's).
	 * YouTube sends its rows in a different order now and then; these two never move.
	 */
	override fun ordered(list: List<Shelf>): List<Shelf> {
		val order = main.prefs.rowOrder
		val hidden = main.prefs.hiddenRows.toSet()
		knownRows = list.map { it.title }.filter { it.isNotBlank() }.distinct()
		return list.withIndex()
			.filter { it.value.title !in hidden }
			.sortedWith(compareBy<IndexedValue<Shelf>>({ pinRank(it.value.title) }, { (i, s) -> order.indexOf(s.title).let { idx -> if (idx >= 0) idx else order.size + i } }))
			.map { it.value }
	}

	private var mixGen = 0
	@Volatile private var lastHome: Feed? = null
	@Volatile private var lastSubs: Feed? = null
	@Volatile private var homeTv = true                 // Home came as the TV app's ("default"); its "more" asks the same way
	@Volatile private var recentFromYouTube = true      // Recently uploaded is YouTube's own row (not the fallback list)
	private var recentPages = 1

	override fun moreJson(token: String): JSONObject = if (homeTv) InnerTube.homeMore(token) else InnerTube.more(token)

	/** Home as YouTube's TV app gets it (SmartTube, TizenTube); the older FEwhat_to_watch only if that fails. */
	private fun homeFeed(): Feed {
		val tv = try {
			Parse.feed(InnerTube.home()).takeIf { it.shelves.isNotEmpty() }
		} catch (e: Exception) {
			Diag.log("home (TV app's): ${e.message}")
			null
		}
		homeTv = tv != null
		if (tv != null) return tv
		Diag.log("home: the TV app's Home sent no rows, asking FEwhat_to_watch")
		return Parse.feed(InnerTube.browse("FEwhat_to_watch"))
	}

	/**
	 * Recently uploaded = YouTube's own "Recently uploaded" row, as the TV apps show it: its order, its length (more
	 * pages load as the selection nears the end of the row), only the channels you hid left out. If Home's first answer
	 * doesn't have that row, up to two more pages of Home are looked through; only when YouTube has none at all does the
	 * row come from your subscriptions and the channels you watch (HomeMix). Recommended: YouTube's picks mixed with
	 * videos related to what you watched last (HomeMix). Sources that answer late fill those in afterwards.
	 */
	private fun mix(first: Feed): Feed {
		HomeMix.warmUp()                 // watch history (Recommended's related videos), meanwhile
		val shelves = ArrayList(first.shelves)
		var cont = first.continuation
		var pages = 0
		var yt = shelves.firstOrNull { pinRank(it.title) == 0 && it.items.isNotEmpty() }
		while (yt == null && cont != null && pages < 2) {
			val more = try {
				Parse.feed(moreJson(cont))
			} catch (e: Exception) {
				Diag.log("home page ${pages + 2}: ${e.message}")
				break
			}
			pages++
			shelves.addAll(more.shelves)
			cont = more.continuation
			yt = more.shelves.firstOrNull { pinRank(it.title) == 0 && it.items.isNotEmpty() }
		}
		val feed = Feed(shelves, cont, first.tabs, first.header, first.signedIn, first.shapes)
		lastHome = feed
		recentFromYouTube = yt != null
		recentPages = 1
		val subs = if (yt == null) {
			Diag.log("no Recently uploaded shelf from YouTube: ${shelves.map { it.title.ifBlank { "(no title)" } }.joinToString(" | ")}")
			try {
				Parse.feed(InnerTube.browse("FEsubscriptions"))
			} catch (e: Exception) {
				Diag.log("home subscriptions: ${e.message}")
				null
			}
		} else null
		lastSubs = subs
		val (recent, rec) = rows(feed, subs, 3_500)
		val recentTitle = yt?.title ?: RECENT_TITLE
		val recTitle = shelves.firstOrNull { pinRank(it.title) == 1 }?.title ?: RECOMMENDED_TITLE
		val out = ArrayList<Shelf>()
		if (recent.isNotEmpty()) {
			// YouTube's row keeps its "more" token, so the rest of it loads as you go right
			out.add(Shelf(recentTitle, recent.toMutableList(), if (yt != null) yt.continuation else null).also {
				it.browseId = yt?.browseId
				it.params = yt?.params
			})
		}
		if (rec.isNotEmpty()) out.add(Shelf(recTitle, rec.toMutableList()))
		out.addAll(shelves.filter { pinRank(it.title) == 2 })
		if (yt != null) Diag.log("recently uploaded: YouTube shelf, ${recent.size} videos in 1 page" +
			(if (pages > 0) " (found on Home page ${pages + 1})" else "") + (if (yt.continuation != null) ", more pages to come" else ", no more pages") +
			(if (homeTv) "" else " (FEwhat_to_watch)"))
		return Feed(out, feed.continuation, feed.tabs, feed.header, feed.signedIn, feed.shapes)
	}

	/** The two rows: Recently uploaded = YouTube's row (or, without one, HomeMix's list), Recommended = HomeMix's mix. */
	private fun rows(feed: Feed, subs: Feed?, budgetMs: Long): Pair<List<Item>, List<Item>> {
		val ytRecent = feed.shelves.filter { pinRank(it.title) == 0 }.flatMap { it.items }
		val ytRec = feed.shelves.filter { pinRank(it.title) == 1 }.flatMap { it.items }
		val other = feed.shelves.filter { pinRank(it.title) == 2 }.flatMap { it.items }
		val hidden = HomeMix.hidden(main.prefs.hiddenChannels)
		val end = System.currentTimeMillis() + budgetMs
		val recent = if (recentFromYouTube) {
			val seen = HashSet<String>()
			ytRecent.filter { !hidden.has(it) && seen.add(it.kind.name + it.id) }
		} else {
			val subsPage = subs?.items()?.filter { it.isVideo } ?: emptyList()
			// subscribed = the Subscriptions page's channels (not the channels of YouTube's own row: it shows others too)
			val subChannels = HashSet<String>()
			subs?.tabs?.forEach { if (it.browseId.startsWith("UC")) subChannels.add(it.browseId) }
			subsPage.forEach { it.channelId?.let { id -> subChannels.add(id) } }
			val r = HomeMix.recent(emptyList(), subsPage, subChannels, hidden, budgetMs)
			Diag.log(r.diag + " (fallback: YouTube sent no Recently uploaded row)")
			r.items
		}
		val c = HomeMix.recommended(ytRec, other, recent.mapTo(HashSet()) { it.id }, hidden, maxOf(0L, end - System.currentTimeMillis()))
		Diag.log(c.diag)
		return recent to c.items
	}

	/** Sources that hadn't answered in time: when they have, the rows are filled in (not while you're in them). */
	private fun fillInLater() {
		if (!HomeMix.hasPending) return
		val gen = mixGen
		main.background({
			HomeMix.awaitPending(12_000)
			val feed = lastHome ?: return@background null
			rows(feed, lastSubs, 0)
		}, fail = {}) { got ->
			if (got == null || gen != mixGen || main.page !== this) return@background
			// YouTube's own Recently uploaded row is never replaced (it may have grown with its more pages)
			val a = !recentFromYouTube && refillRow({ pinRank(it.title) == 0 }, got.first)
			val b = refillRow({ pinRank(it.title) == 1 }, got.second)
			Diag.log("home filled in: recent ${if (a) got.first.size else "-"}, recommended ${if (b) got.second.size else "-"}")
		}
	}

	/** Your hidden channels stay out of the more pages of Recently uploaded and Recommended too. */
	override fun keepInRow(shelf: Shelf, item: Item): Boolean =
		pinRank(shelf.title) >= 2 || !HomeMix.hidden(main.prefs.hiddenChannels).has(item)

	override fun onRowGrew(shelf: Shelf, added: Int) {
		if (pinRank(shelf.title) != 0 || !recentFromYouTube) return
		recentPages++
		Diag.log("recently uploaded: YouTube shelf, ${shelf.items.size} videos in $recentPages pages" + (if (shelf.continuation == null) " (the end)" else ""))
	}

	/** Hold OK on a video card: keep its channel out of Recently uploaded and Recommended. */
	override fun cardExtras(item: Item, shelf: Shelf): List<MenuItem> {
		if (!item.isVideo || (item.channel.isBlank() && item.channelId == null)) return emptyList()
		return listOf(MenuItem("Don't show this channel in Recently uploaded / Recommended", item.channel, icon = R.drawable.ic_swap) { hideChannel(item) })
	}

	private fun hideChannel(item: Item) {
		val id = HomeMix.channelIdOf(item).orEmpty()
		val prefs = main.prefs
		val already = prefs.hiddenChannels.any { e ->
			(id.isNotEmpty() && e.substringBefore('|') == id) || (item.channel.isNotBlank() && e.substringAfter('|', "") == item.channel)
		}
		if (!already) prefs.hiddenChannels = prefs.hiddenChannels + "$id|${item.channel}"
		main.toast("${item.channel.ifBlank { "This channel" }} won't show in Recently uploaded or Recommended. Settings › Home › Hidden channels brings it back.")
		val hidden = HomeMix.hidden(prefs.hiddenChannels)
		dropFromRows({ pinRank(it.title) < 2 }) { hidden.has(it) }
	}

	override fun rowExtras(shelf: Shelf): List<MenuItem> {
		if (shelf.title.isBlank()) return emptyList()
		val hide = MenuItem("Hide this row", "Settings › Home rows brings it back", icon = R.drawable.ic_swap) {
			main.prefs.hiddenRows = main.prefs.hiddenRows + shelf.title
			main.toast("Hidden: ${shelf.title}")
			onShow2()
		}
		if (pinRank(shelf.title) < 2) return listOf(hide)
		return listOf(
			MenuItem("Move this row up", shelf.title, icon = R.drawable.ic_sort) { move(shelf.title, -1) },
			MenuItem("Move this row down", shelf.title, icon = R.drawable.ic_sort) { move(shelf.title, 1) },
			hide,
		)
	}

	private fun move(title: String, delta: Int) {
		val titles = rowTitles().filter { pinRank(it) == 2 }.toMutableList()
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
		const val RECOMMENDED_TITLE = "Recommended"
		private val RECENT = listOf("recently uploaded", "recent uploads", "nyligen uppladdat", "nyligen uppladdade", "senast uppladdade", "senaste uppladdningar")
		private val RECOMMENDED = listOf("recommended", "rekommenderat", "rekommenderade", "rekommendationer")

		/** 0: Recently uploaded (always first), 1: Recommended (always second), 2: the rest. */
		fun pinRank(title: String): Int {
			val t = title.trim().lowercase(java.util.Locale.ROOT)
			return when {
				t.isEmpty() -> 2
				RECENT.any { t.contains(it) } -> 0
				RECOMMENDED.any { t == it || t.startsWith(it) } -> 1
				else -> 2
			}
		}
	}
}

/** A channel: its picture, name and Subscribe button, then its rows (videos, shorts, playlists…). */
class ChannelPage(main: MainActivity, private val channelId: String, private val name: String, private val params: String?) : RowsPage(main, "channel") {
	private var subscribed: Boolean? = null
	private var subscribeButton: View? = null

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
		buildHeader(h?.title?.ifEmpty { null } ?: name.ifEmpty { "Channel" }, h?.subtitle.orEmpty(), h?.avatar)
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
		if (subtitle.isNotEmpty()) texts.addView(Theme.text(main, subtitle, 14f, Theme.TEXT2, lines = 1).apply { setPadding(0, Theme.dp(6), 0, 0) })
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
