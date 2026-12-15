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
import app.loltube.tv.R
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.Feed
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Parse
import app.loltube.tv.yt.Tab
import org.json.JSONObject

/** A page with a heading and a grid of cards that loads more as you go down. */
open class GridPage(main: MainActivity, protected val pageName: String, leftOffsetDp: Int = 0) : Page(main) {
	protected val frame = FrameLayout(main)
	final override val view: View get() = frame
	protected val header = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(44 + leftOffsetDp), Theme.dp(26), Theme.dp(40), Theme.dp(6))
	}
	protected val titleView = Theme.text(main, "", 30f, Theme.TEXT, Theme.display)
	protected val subView = Theme.text(main, "", 14f, Theme.TEXT2, lines = 2)
	protected val grid = TvRecyclerView(main)
	protected val state = StateBox(main)
	private val cardWidth: Int
	private var spanCount = 1
	protected val adapter: CardAdapter
	protected var continuation: String? = null
	private var loadingMore = false
	protected var loaded = false

	/** How more cards are loaded from a token (browse by default). */
	protected open fun loadMore(token: String): Feed = Parse.feed(InnerTube.more(token))

	init {
		header.addView(titleView)
		header.addView(subView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(6) })
		frame.addView(header, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		val screen = main.contentWidthPx()
		val available = screen - Theme.dp(72 + leftOffsetDp)
		val gap = Theme.dp(18)
		val span = maxOf(2, available / (main.cards.cardWidth + gap))
		spanCount = span
		cardWidth = available / span - gap
		adapter = CardAdapter(main.cards, cardWidth, { main.open(it) }, { main.itemMenu(it) }, { onCardFocus(it) }) { more() }
		adapter.onCardFocus = { item, card ->
			main.setBackdrop(item)
			val position = grid.getChildAdapterPosition(card)
			main.preview.cardFocused(item, card, "grid:$pageName:${if (position >= 0) position / spanCount else -1}")
		}
		grid.layoutManager = GridLayoutManager(main, span)
		grid.adapter = adapter
		grid.setPadding(Theme.dp(25 + leftOffsetDp), Theme.dp(4), Theme.dp(25), Theme.dp(120))
		frame.addView(grid, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(headerHeightDp()) })
		frame.addView(state.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(headerHeightDp()) })
	}

	protected open fun headerHeightDp(): Int = 104

	override fun onHide() {
		main.preview.stop()
	}

	protected open fun onCardFocus(item: Item) {}

	override fun focusFirst(): Boolean {
		state.button?.let { if (it.isShown && it.requestFocus()) return true }
		val first = grid.layoutManager?.findViewByPosition(0) ?: grid.getChildAt(0)
		return first?.requestFocus() == true
	}

	/** How a page orders what it loaded (Newest uploads: newest first). */
	protected open fun arrange(items: List<Item>): List<Item> = items

	protected fun setItems(items: List<Item>, token: String?) {
		var list = arrange(items)
		if (main.prefs.hideShorts) list = list.filter { it.kind != Kind.SHORT }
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
		main.background({ loadMore(token) }, fail = { loadingMore = false }) { feed ->
			loadingMore = false
			continuation = feed.anyContinuation()
			var list = arrange(feed.items())
			if (main.prefs.hideShorts) list = list.filter { it.kind != Kind.SHORT }
			adapter.append(list)
			if (continuation == null) adapter.ended() else adapter.hasMore = true
		}
	}

	/** Loads the first cards; [empty] when there are none. */
	protected fun load(work: () -> Feed, empty: () -> Unit) {
		state.loading()
		adapter.replace(emptyList())
		main.background(work, fail = { e ->
			state.show("Couldn't load this", e.message ?: "", "Try again", { reload() }, "Send a report" to { main.sendReport("$pageName failed") })
			if (main.page === this) focusFirst()
		}) { feed ->
			loaded = true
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

	protected fun focusInside(): Boolean {
		var v: Any? = main.currentFocus
		while (v is View) {
			if (v === frame) return true
			v = v.parent
		}
		return false
	}
}

/** The newest videos of every channel you subscribe to, newest first. */
class NewestPage(main: MainActivity) : GridPage(main, "newest") {
	override val navId = "newest"
	private val refresh = pill(main, "Refresh", R.drawable.ic_refresh) { reloadToTop() }

	init {
		header.addView(refresh, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(10) })
		adapter.footer = "Refresh: get the newest uploads" to { reloadToTop() }
	}

	override fun headerHeightDp(): Int = 160

	override fun arrange(items: List<Item>): List<Item> = app.loltube.tv.yt.Ages.newestFirst(items)

	/** About a month of uploads (or 300 videos), then "Refresh" at the end. */
	override fun enough(): Boolean {
		if (adapter.items.size >= 300) return true
		val oldest = adapter.items.asReversed().firstNotNullOfOrNull { app.loltube.tv.yt.Ages.secondsAgo(it.meta) } ?: return false
		return oldest > 31L * 86_400L
	}

	private fun reloadToTop() {
		loaded = false
		reload()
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
		subView.text = "From the channels you subscribe to"
		if (!Auth.signedIn) {
			state.show("Sign in to see your subscriptions", "", "Sign in", { main.signIn() })
			return
		}
		load({ Parse.feed(InnerTube.browse("FEsubscriptions")) }) {
			state.show("No new videos", "Your subscriptions have nothing new, or YouTube sent nothing. A report was sent to your Li'Server.", "Try again", { reload() })
		}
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

	init {
		channelScroll.addView(channels, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		frame.addView(channelScroll, FrameLayout.LayoutParams(Theme.dp(CHANNELS_DP + 20), ViewGroup.LayoutParams.MATCH_PARENT).apply { topMargin = Theme.dp(104) })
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
		val current = tabs.firstOrNull { it.params == selected }
		subView.text = if (current == null || current.params == null) "Everything new, newest first" else current.title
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
		if (adapter.items.isEmpty()) box.post { box.requestFocus() }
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
