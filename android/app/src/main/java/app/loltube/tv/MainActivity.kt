package app.loltube.tv

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import app.loltube.tv.ui.Cards
import app.loltube.tv.ui.ChannelPage
import app.loltube.tv.ui.HomePage
import app.loltube.tv.ui.Images
import app.loltube.tv.ui.LibraryPage
import app.loltube.tv.ui.MenuItem
import app.loltube.tv.ui.Menus
import app.loltube.tv.ui.NewestPage
import app.loltube.tv.ui.Page
import app.loltube.tv.ui.PlaylistPage
import app.loltube.tv.ui.SearchPage
import app.loltube.tv.ui.SettingsPage
import app.loltube.tv.ui.Shine
import app.loltube.tv.ui.SignInPage
import app.loltube.tv.ui.SubscriptionsPage
import app.loltube.tv.ui.Theme
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.Hidden
import app.loltube.tv.yt.InnerTube
import app.loltube.tv.yt.Item
import app.loltube.tv.yt.Kind
import app.loltube.tv.yt.Streams
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** The menu on the left and the page next to it. */
class MainActivity : ComponentActivity(), LiveNow.Screen {
	lateinit var prefs: Prefs
		private set
	lateinit var cards: Cards
		private set
	val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

	private lateinit var root: FrameLayout
	private lateinit var content: FrameLayout
	private lateinit var bar: LinearLayout
	private lateinit var clock: TextView
	private lateinit var backdrop: ImageView
	private var backdropUrl: String? = null
	private var toastView: TextView? = null
	lateinit var preview: app.loltube.tv.ui.Preview
		private set
	/** The small window with somebody who is live. */
	lateinit var live: app.loltube.tv.ui.LiveWindow
		private set
	/** LIVE in the menu: only there while somebody is. */
	private var liveNav: View? = null
	private var lastKeyAt = 0L

	private class Nav(val id: String, val label: String, val icon: Int, val view: LinearLayout, val iconView: ImageView, val labelView: TextView)

	private val navs = ArrayList<Nav>()
	private var selectedNav: Nav? = null
	private val roots = HashMap<String, Page>()
	private val stack = ArrayList<Page>()
	private var navJob: Runnable? = null

	val page: Page? get() = stack.lastOrNull()

	/** The menu entry Android itself put the selection on when a page went away under it: nobody chose it. */
	private var strayed: View? = null

	private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, now ->
		if (now == null) return@OnGlobalFocusChangeListener
		if (now !== strayed) strayed = null
		if (isIn(now, content)) page?.lastFocus = now
		if (!preview.isBox(now) && !isIn(now, content)) preview.leave()
	}

	/** Taken away again in onDestroy: what stays on a list like this keeps the whole old screen in memory. */
	private val accountListener: () -> Unit = { runOnUiThread { if (!isDestroyed) accountChanged() } }
	private var syncApplied: (() -> Unit)? = null
	private var syncMessage: ((String) -> Unit)? = null

	/** Where the preview box is drawn (over the page). */
	fun overlay(): FrameLayout = root

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		prefs = Prefs(this)
		Theme.init(this)
		Theme.apply(this, prefs)
		Images.init(this)
		cards = Cards(this, prefs)
		Places.init(this)
		preview = app.loltube.tv.ui.Preview(this)
		live = app.loltube.tv.ui.LiveWindow(this)
		window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		window.setFormat(android.graphics.PixelFormat.TRANSLUCENT) // for the preview's picture; later it would blink once
		buildLayout()
		goFullScreen()
		Auth.listeners.add(accountListener)
		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = onBack()
		})
		root.viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)

		val reopen = intent.getStringExtra(EXTRA_OPEN_PAGE)
		intent.removeExtra(EXTRA_OPEN_PAGE)
		val start = reopen ?: startPageId()
		selectNav(if (navs.any { it.id == start }) start else navs.firstOrNull { it.id != "account" }?.id ?: "settings", focusPage = true)
		updateAccountNav()
		if (Auth.signedIn && Auth.name.isEmpty()) background({ Auth.loadAccount() }) {}
		// (The challenge solver only starts when a video needs it: the visionOS streams don't.)
		LoltubeApp.takeLastCrash(this)?.let { crash -> root.post { showCrash(crash) } }
		root.postDelayed({ checkUpdatesQuietly() }, 4000)
		// Settings kept on Li'Server: the newer copy wins (once per start); changes are saved there as you make them.
		syncApplied = {
			if (!isFinishing && !isDestroyed) {
				LiSync.appliedNote = LiSync.applyNote ?: "Your settings were loaded from Li'Server"
				LiSync.applyNote = null
				restartUi(page?.navId?.takeIf { it.isNotEmpty() })
			}
		}
		syncMessage = { if (!isFinishing && !isDestroyed) toast(it) }
		LiSync.onApplied = syncApplied
		LiSync.onMessage = syncMessage
		LiSync.appliedNote?.let { note ->
			LiSync.appliedNote = null
			root.postDelayed({ toast(note) }, 600)
		}
		root.postDelayed({
			background({
				refreshServer()
				LiSync.startupSync()
			}, fail = {}) {}
		}, 2500)
		Diag.log("opened: ${intent.action} ${intent.categories} flags=${Integer.toHexString(intent.flags)}")
		// (Not when the screens are only built again: the video link that opened Loltube would play once more.)
		if (savedInstanceState == null) handleIntent(intent)
		tickClock()
	}

	override fun onNewIntent(intent: Intent) {
		super.onNewIntent(intent)
		Diag.log("opened again: ${intent.action} ${intent.categories} flags=${Integer.toHexString(intent.flags)}")
		handleIntent(intent)
	}

	override fun onResume() {
		super.onResume()
		goFullScreen()
		// back from installing one of our other apps: its row says so
		(page as? app.loltube.tv.ui.SettingsPage)?.refreshManaged()
		LiveNow.resumed(this, this)
	}

	override fun onPause() {
		super.onPause()
		LiveNow.paused(this)
		live.close()
		preview.stop()
	}

	// ── Somebody is live ─────────────────────────────────────────────────────────
	override fun liveChanged() {
		val nav = liveNav ?: return
		val any = LiveNow.list.isNotEmpty()
		if (any == (nav.visibility == View.VISIBLE)) return
		if (!any && nav.hasFocus()) focusNav()
		nav.visibility = if (any) View.VISIBLE else View.GONE
	}

	override fun liveNews(live: Live): Boolean {
		if (this.live.isFor(live)) return true
		if (this.live.showing) {
			toast("${live.name} is live too: LIVE in the menu")
			return true
		}
		// Not over a menu, while you type, or under your thumb.
		if (!hasWindowFocus() || currentFocus is android.widget.EditText || android.os.SystemClock.uptimeMillis() - lastKeyAt < 1_200) return false
		this.live.show(live, wide = false)
		return true
	}

	/** LIVE in the menu. */
	private fun openLive() {
		val all = LiveNow.list
		if (all.size == 1) {
			live.show(all[0], wide = true)
			return
		}
		val now = System.currentTimeMillis() / 1000
		Menus.show(this, "Live now", all.map { l ->
			val min = if (l.friend && l.since > 0) (now - l.since) / 60 else 0
			val hint = l.title + if (min > 0) " · for ${if (min < 60) "$min min" else "${min / 60} h ${min % 60} min"}" else ""
			MenuItem(l.name, hint, icon = if (l.friend) R.drawable.ic_person else R.drawable.ic_tv) { live.show(l, wide = true) }
		})
	}

	override fun onDestroy() {
		live.close()
		preview.stop()
		scope.cancel()
		// Every opening of Loltube makes a new screen; the old ones stayed in memory (with all their cards) through
		// these, until the TV had none left.
		Auth.listeners.remove(accountListener)
		if (LiSync.onApplied === syncApplied) LiSync.onApplied = null
		if (LiSync.onMessage === syncMessage) LiSync.onMessage = null
		super.onDestroy()
	}

	override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
		@Suppress("DEPRECATION")
		super.onActivityResult(requestCode, resultCode, data)
		if (requestCode != REQUEST_PLAYER) return
		// How far you came, on the card you opened and the ones beside it (the player may have gone on to them).
		(page?.lastFocus?.parent as? ViewGroup)?.let { row -> for (i in 0 until row.childCount) cards.showProgress(row.getChildAt(i)) }
		// OK on "is live" in the player.
		val now = data?.getStringExtra(PlayerActivity.RESULT_LIVE)?.let { key -> LiveNow.list.firstOrNull { it.key == key } }
		if (now != null) root.post { live.show(now, wide = true) }
		val channel = data?.getStringExtra(PlayerActivity.RESULT_CHANNEL)
		if (channel != null) {
			push(ChannelPage(this, channel, data?.getStringExtra(PlayerActivity.RESULT_CHANNEL_NAME).orEmpty(), null))
		} else {
			page?.onReturn()
		}
	}

	// ── Layout: Lolflix's top bar, the page under it, the selected video's picture faded behind ─────
	private fun buildLayout() {
		root = FrameLayout(this).apply { setBackgroundColor(Theme.BG) }
		backdrop = ImageView(this).apply {
			scaleType = ImageView.ScaleType.CENTER_CROP
			alpha = 0f
		}
		root.addView(backdrop, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val scrimSide = View(this).apply {
			background = android.graphics.drawable.GradientDrawable(
				android.graphics.drawable.GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(0xF2131110.toInt(), 0x99131110.toInt(), 0x00131110),
			)
		}
		root.addView(scrimSide, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		val scrimBottom = View(this).apply {
			background = android.graphics.drawable.GradientDrawable(
				android.graphics.drawable.GradientDrawable.Orientation.BOTTOM_TOP, intArrayOf(0xFF131110.toInt(), 0x40131110, 0x00131110),
			)
		}
		root.addView(scrimBottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		content = FrameLayout(this).apply {
			clipChildren = false
			clipToPadding = false
		}
		val left = prefs.navPosition == "left"
		val ns = navSize()
		val sideWidth = sideWidthDp()
		root.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply {
			if (left) leftMargin = Theme.dp(sideWidth + 1) else topMargin = Theme.dp(ns.bar + 1)
		})

		bar = LinearLayout(this).apply {
			orientation = if (left) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
			gravity = if (left) Gravity.CENTER_HORIZONTAL else Gravity.CENTER_VERTICAL
			setBackgroundColor(Theme.BAR)
			if (left) setPadding(Theme.dp(10), Theme.dp(ns.pad * 2 + 4), Theme.dp(10), Theme.dp(ns.pad * 2)) else setPadding(Theme.dp(26), 0, Theme.dp(26), 0)
		}
		val logo = ImageView(this).apply { setImageResource(R.drawable.ic_launcher) }
		bar.addView(logo, LinearLayout.LayoutParams(Theme.dp(ns.logo), Theme.dp(ns.logo)).apply {
			if (left) bottomMargin = Theme.dp(ns.pad * 2) else rightMargin = Theme.dp(16)
		})
		val labels = prefs.navLabels
		addNav("settings", "Settings", R.drawable.ic_settings, iconOnly = !left || !labels)
		addNav("search", "Search", R.drawable.ic_search, iconOnly = !left || !labels)
		val pages = mapOf(
			"home" to ("Home" to R.drawable.ic_home),
			"subscriptions" to ("Subscriptions" to R.drawable.ic_tv),
			"newest" to ("Newest uploads" to R.drawable.ic_star),
			"library" to ("Library" to R.drawable.ic_library),
		)
		val hidden = prefs.navHidden.toSet()
		for (id in (prefs.navOrder + pages.keys).distinct()) {
			val (label, icon) = pages[id] ?: continue
			if (id in hidden) continue
			addNav(id, label, icon, iconOnly = !labels)
		}
		bar.addView(View(this), if (left) LinearLayout.LayoutParams(1, 0, 1f) else LinearLayout.LayoutParams(0, 1, 1f))
		addLiveNav(left)
		clock = Theme.text(this, "", if (left) ns.text else ns.text + 4f, Theme.TEXT, Theme.bold)
		bar.addView(clock, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			if (left) bottomMargin = Theme.dp(12) else rightMargin = Theme.dp(16)
		})
		addNav("account", "Sign in", R.drawable.ic_person, iconOnly = !left || !labels)
		if (left) {
			root.addView(bar, FrameLayout.LayoutParams(Theme.dp(sideWidth), ViewGroup.LayoutParams.MATCH_PARENT))
			root.addView(View(this).apply { setBackgroundColor(Theme.DIVIDER) }, FrameLayout.LayoutParams(Theme.dp(1), ViewGroup.LayoutParams.MATCH_PARENT).apply {
				leftMargin = Theme.dp(sideWidth)
			})
		} else {
			root.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(ns.bar)))
			root.addView(View(this).apply { setBackgroundColor(Theme.DIVIDER) }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(1)).apply {
				topMargin = Theme.dp(ns.bar)
			})
		}
		setContentView(root)
	}

	/** How wide the pages are: the screen, less the sidebar when the menu is on the left. */
	fun contentWidthPx(): Int {
		val side = if (prefs.navPosition == "left") Theme.dp(sideWidthDp() + 1) else 0
		return resources.displayMetrics.widthPixels - side
	}

	/** A menu size: bar height, icon, text, padding, logo, sidebar width with and without names (dp / sp). */
	class NavSize(val bar: Int, val icon: Int, val text: Float, val pad: Int, val logo: Int, val side: Int, val sideIcons: Int)

	fun navSize(): NavSize = NAV_SIZES[prefs.navSize.coerceIn(0, NAV_SIZES.size - 1)]

	/** A page's top space: [normal] dp at "Normal", half at "Small", almost none at "None". */
	fun pageTopDp(normal: Int): Int = when (prefs.pageGap) {
		0 -> 4
		1 -> normal / 2
		else -> normal
	}

	/** The top bar's height in dp (0 with the menu on the left). */
	fun barHeightDp(): Int = if (prefs.navPosition == "left") 0 else navSize().bar

	private fun sideWidthDp(): Int = navSize().let { if (prefs.navLabels) it.side else it.sideIcons }

	/** The page Loltube opens on (Settings › Layout & menu › Start in). */
	private fun startPageId(): String = when (prefs.startPage) {
		"subscriptions", "newest", "library" -> prefs.startPage
		else -> "home"
	}

	/** Builds everything again with the new look, staying on [openPage]. */
	fun restartUi(openPage: String? = null) {
		preview.stop()
		if (openPage != null) intent.putExtra(EXTRA_OPEN_PAGE, openPage)
		recreate()
	}

	private fun addNav(id: String, label: String, icon: Int, iconOnly: Boolean = false) {
		val item = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.navBackground()
			val ns = navSize()
			val h = if (iconOnly) ns.pad else ns.pad + 4
			setPadding(Theme.dp(h), Theme.dp(ns.pad), Theme.dp(h), Theme.dp(ns.pad))
			contentDescription = label
		}
		val iconView = ImageView(this).apply {
			setImageResource(icon)
			imageTintList = Theme.navColors()
			isDuplicateParentStateEnabled = true
		}
		val iconDp = if (iconOnly) navSize().icon else navSize().icon - 3
		item.addView(iconView, LinearLayout.LayoutParams(Theme.dp(iconDp), Theme.dp(iconDp)))
		val labelView = Theme.text(this, label, navSize().text, Theme.TEXT2, Theme.bold).apply {
			setTextColor(Theme.navColors())
			isDuplicateParentStateEnabled = true
			visibility = if (iconOnly) View.GONE else View.VISIBLE
		}
		item.addView(labelView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = Theme.dp(navSize().pad + 1) })
		val nav = Nav(id, label, icon, item, iconView, labelView)
		navs.add(nav)
		item.setOnClickListener {
			navJob?.let { root.removeCallbacks(it) }
			if (id == "account") accountMenu() else selectNav(id, focusPage = true)
		}
		item.setOnFocusChangeListener { _, has ->
			// Moving along the menu opens Home, Subscriptions, Newest and Library; Search, Settings and the account
			// open only with OK, so passing over them never pulls the selection down into a page.
			// (Come up to from the page: nothing opens by itself then, only when you move along the menu or press OK.)
			if (!has && landed === item) landed = null
			if (has && landed !== item && id !in CLICK_ONLY && selectedNav?.id != id) {
				navJob?.let { root.removeCallbacks(it) }
				val job = Runnable { if (item.hasFocus()) selectNav(id, focusPage = false) }
				navJob = job
				root.postDelayed(job, 420)
			}
		}
		val left = prefs.navPosition == "left"
		if (left && !iconOnly) item.gravity = Gravity.CENTER_VERTICAL or Gravity.START
		bar.addView(item, LinearLayout.LayoutParams(if (left && !iconOnly) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			if (left) bottomMargin = Theme.dp(4) else rightMargin = Theme.dp(6)
		})
	}

	private fun addLiveNav(left: Boolean) {
		val ns = navSize()
		val item = LinearLayout(this).apply {
			gravity = Gravity.CENTER
			isFocusable = true
			isClickable = true
			background = Theme.navBackground()
			setPadding(Theme.dp(ns.pad), Theme.dp(ns.pad), Theme.dp(ns.pad), Theme.dp(ns.pad))
			contentDescription = "Live now"
			visibility = if (LiveNow.list.isEmpty()) View.GONE else View.VISIBLE
			setOnClickListener { openLive() }
		}
		item.addView(Theme.text(this, "LIVE", ns.text - 2f, 0xFFFFFFFF.toInt(), Theme.bold).apply {
			background = Theme.rect(app.loltube.tv.ui.LiveWindow.RED, 6)
			setPadding(Theme.dp(8), Theme.dp(3), Theme.dp(8), Theme.dp(3))
		})
		bar.addView(item, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			if (left) bottomMargin = Theme.dp(8) else rightMargin = Theme.dp(12)
		})
		liveNav = item
	}

	private fun tintNav(nav: Nav) {
		nav.view.isSelected = nav === selectedNav
		if (nav.id == "account" && Auth.photo != null && Auth.signedIn) nav.iconView.imageTintList = null
	}

	private fun isIn(view: View, parent: View): Boolean {
		var v: Any? = view
		while (v is View) {
			if (v === parent) return true
			v = v.parent
		}
		return false
	}

	/** The selected video's picture, faded behind the page (like Lolflix). */
	fun setBackdrop(item: Item?) {
		val plain = page is SettingsPage || page is SignInPage
		val big = if (prefs.backdrop && !plain) item?.picture(big = true) else null
		if (big == backdropUrl) return
		backdropUrl = big
		root.removeCallbacks(backdropLater)
		if (big == null) {
			backdrop.animate().alpha(0f).setDuration(250L).start()
			return
		}
		// (When you stop on a card: a big picture for every card you run past is a lot of work for nothing.)
		backdropItem = item
		root.postDelayed(backdropLater, 350)
	}

	private var backdropItem: Item? = null
	private val backdropLater = Runnable { loadBackdrop() }

	private fun loadBackdrop() {
		val item = backdropItem
		val big = backdropUrl ?: return
		Images.load(backdrop, big, fade = false) { bmp ->
			if (backdropUrl != big) return@load
			if (bmp == null) {
				val small = item?.pictureFallback()
				if (small != null) Images.load(backdrop, small, fade = false) { b2 -> if (b2 != null && backdropUrl == big) showBackdrop() }
			} else {
				showBackdrop()
			}
		}
	}

	private fun showBackdrop() {
		backdrop.alpha = 0f
		backdrop.animate().alpha(prefs.backdropStrength.coerceIn(10, 80) / 100f).setDuration(420L).start()
	}

	// ── Pages ────────────────────────────────────────────────────────────────────
	private fun rootPage(id: String): Page = roots.getOrPut(id) {
		when (id) {
			"search" -> SearchPage(this)
			"subscriptions" -> SubscriptionsPage(this)
			"newest" -> NewestPage(this)
			"library" -> LibraryPage(this)
			"settings" -> SettingsPage(this)
			else -> HomePage(this)
		}
	}

	fun selectNav(id: String, focusPage: Boolean) {
		val nav = navs.firstOrNull { it.id == id } ?: return
		preview.leave()
		val previous = selectedNav
		selectedNav = nav
		previous?.let { tintNav(it) }
		tintNav(nav)
		while (stack.isNotEmpty()) {
			val p = stack.removeAt(stack.size - 1)
			p.onHide()
			content.removeView(p.view)
		}
		val p = rootPage(id)
		if (id == "settings" || id == "search") setBackdrop(null)
		stack.add(p)
		if (p.view.parent == null) content.addView(p.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		p.onShow()
		if (focusPage) p.view.post { if (!p.restoreFocus()) nav.view.requestFocus() }
	}

	/** Opens a page over the current one (a channel, a playlist); BACK closes it. */
	fun push(p: Page) {
		preview.leave()
		if (p is SignInPage) setBackdrop(null)
		page?.let { it.view.visibility = View.GONE }
		strayed = currentFocus?.takeIf { isIn(it, bar) }
		stack.add(p)
		content.addView(p.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		p.onShow()
		p.view.post { p.focusFirst() }
	}

	fun pop() {
		if (stack.size <= 1) return
		val p = stack.removeAt(stack.size - 1)
		p.onHide()
		content.removeView(p.view)
		val under = page ?: return
		under.view.visibility = View.VISIBLE
		under.onReturn()
		under.view.post { if (!under.restoreFocus()) selectedNav?.view?.requestFocus() }
	}

	/** The menu has the selection, and you put it there. */
	fun barHasFocus(): Boolean = bar.hasFocus() && currentFocus !== strayed

	fun focusNav() {
		selectedNav?.view?.requestFocus()
	}

	/** The menu button you came up to from the page: [focusNavOver]. */
	private var landed: View? = null

	/**
	 * Up from the top of a page: to the menu button straight above [from], not always to the page's own. The page stays
	 * open; the button opens its page with OK, and Down goes back to where you were.
	 */
	private fun focusNavOver(from: View) {
		val at = IntArray(2)
		from.getLocationInWindow(at)
		val x = at[0] + (from.width * from.scaleX / 2).toInt() // (the selected card is drawn bigger)
		var best: View? = null
		var far = Int.MAX_VALUE
		for (i in 0 until bar.childCount) {
			val v = bar.getChildAt(i)
			if (!v.isFocusable || v.visibility != View.VISIBLE || v.width == 0) continue
			v.getLocationInWindow(at)
			// (How far x is from the button's nearest edge: 0 right under it.)
			val d = maxOf(at[0] - x, x - (at[0] + v.width), 0)
			if (d < far) {
				far = d
				best = v
			}
		}
		landed = best
		if (best?.requestFocus() != true) {
			landed = null
			focusNav()
		}
	}

	private fun onBack() {
		if (live.onBack() || preview.onBack()) return
		val focus = currentFocus
		if (focus != null && isIn(focus, content) && page?.onBack() == true) return
		if (stack.size > 1) {
			pop()
			return
		}
		if (focus != null && isIn(focus, content)) {
			focusNav()
			return
		}
		val start = startPageId()
		if (selectedNav?.id != start && navs.any { it.id == start }) {
			selectNav(start, focusPage = false)
			navs.firstOrNull { it.id == start }?.view?.requestFocus()
			return
		}
		finish()
	}

	/**
	 * Where [direction] goes from [focus] inside the page; null when the page ends there. (Up and down a page of rows
	 * finds its own way: the row above may be scrolled out at the top, further off than the menu, and Android's search
	 * over the whole screen would take the menu.)
	 */
	private fun nextInPage(focus: View, direction: Int): View? {
		if (direction == View.FOCUS_UP || direction == View.FOCUS_DOWN) {
			var v: Any? = focus.parent
			while (v is View && v !== content) {
				if (v is app.loltube.tv.ui.TvScrollView) {
					android.view.FocusFinder.getInstance().findNextFocus(v, focus, direction)?.takeIf { it !== focus }?.let { return it }
					break
				}
				v = v.parent
			}
		}
		return focus.focusSearch(direction)?.takeIf { isIn(it, content) }
	}

	// How long the screen takes to answer the remote, without and with a preview on: count, sum, worst (ms).
	private val answers = arrayOf(LongArray(3), LongArray(3))

	private fun timeKey(event: KeyEvent) {
		if (event.action != KeyEvent.ACTION_DOWN || page == null) return
		val pressed = event.eventTime
		val a = answers[if (preview.showing) 1 else 0]
		val c = android.view.Choreographer.getInstance()
		// (The frame after the one that shows it has begun: by then it was on screen.)
		c.postFrameCallback { c.postFrameCallback {
			val ms = android.os.SystemClock.uptimeMillis() - pressed
			a[0]++
			a[1] += ms
			a[2] = maxOf(a[2], ms)
			if (a === answers[1] && a[0] == 60L) quietReport("speed", speedNote())
		} }
	}

	private fun speedNote(): String {
		fun s(a: LongArray): String = if (a[0] == 0L) "none" else "${a[1] / a[0]} ms, worst ${a[2]} ms (${a[0]} keys)"
		val r = Runtime.getRuntime()
		return "keys with a preview: ${s(answers[1])}; without: ${s(answers[0])} | ${page?.sizeNote()} | " +
			"heap ${(r.totalMemory() - r.freeMemory()) shr 20} of ${r.maxMemory() shr 20} MB, native ${android.os.Debug.getNativeHeapAllocatedSize() shr 20} MB"
	}

	override fun dispatchKeyEvent(event: KeyEvent): Boolean {
		lastKeyAt = event.eventTime
		timeKey(event)
		if (live.onKey(event) || preview.onKey(event)) return true
		val focus = currentFocus
		if (event.action == KeyEvent.ACTION_DOWN && focus != null) {
			val inContent = isIn(focus, content)
			val inBar = isIn(focus, bar)
			val left = prefs.navPosition == "left"
			if (left && inContent && event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT && page?.atLeftEdge(focus) == true) {
				focusNav()
				return true
			}
			if (inContent && page?.onKey(event) == true) return true
			// The red key loads the page again (the same as its ↻ button).
			if (event.keyCode == KeyEvent.KEYCODE_PROG_RED && (inContent || inBar)) {
				val p = page
				if (p is app.loltube.tv.ui.Refreshable) {
					p.refresh(false)
					return true
				}
			}
			// Into the page: DOWN from the top bar, RIGHT from the sidebar. Out of it: UP / LEFT at its edge.
			val intoPage = if (left) KeyEvent.KEYCODE_DPAD_RIGHT else KeyEvent.KEYCODE_DPAD_DOWN
			val outOfPage = if (left) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_UP
			val awayFromPage = if (left) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_UP
			when (event.keyCode) {
				intoPage -> if (inBar) {
					page?.restoreFocus()
					return true
				}
				KeyEvent.KEYCODE_SEARCH -> {
					selectNav("search", focusPage = true)
					return true
				}
			}
			if (event.keyCode == outOfPage && inContent) {
				if (nextInPage(focus, if (left) View.FOCUS_LEFT else View.FOCUS_UP) == null) {
					if (left) focusNav() else focusNavOver(focus)
					return true
				}
			}
			if (event.keyCode == awayFromPage && inBar) return true
			// Sidebar: UP / DOWN at the top or bottom of a page stay in the page.
			if (left && inContent && (event.keyCode == KeyEvent.KEYCODE_DPAD_UP || event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN)) {
				val dir = if (event.keyCode == KeyEvent.KEYCODE_DPAD_UP) View.FOCUS_UP else View.FOCUS_DOWN
				if (nextInPage(focus, dir) == null && focus.focusSearch(dir) != null) return true
			}
			// The menu's own direction: move along it, never out of it.
			if (inBar) {
				val along = if (left) (event.keyCode == KeyEvent.KEYCODE_DPAD_UP || event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN)
				else (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT || event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)
				if (along) {
					val dir = when (event.keyCode) {
						KeyEvent.KEYCODE_DPAD_UP -> View.FOCUS_UP
						KeyEvent.KEYCODE_DPAD_DOWN -> View.FOCUS_DOWN
						KeyEvent.KEYCODE_DPAD_LEFT -> View.FOCUS_LEFT
						else -> View.FOCUS_RIGHT
					}
					val next = focus.focusSearch(dir)
					if (next == null || !isIn(next, bar)) return true
				}
			}
		}
		return super.dispatchKeyEvent(event)
	}

	// ── Helpers for pages ────────────────────────────────────────────────────────
	/** Runs [work] in the background and hands the result to [done] (or the error to [fail]) here. */
	fun <T> background(work: () -> T, fail: ((Exception) -> Unit)? = null, done: (T) -> Unit): Job = scope.launch {
		try {
			val result = withContext(Dispatchers.IO) { work() }
			done(result)
		} catch (e: CancellationException) {
			throw e
		} catch (e: Exception) {
			Diag.log("background: ${e.javaClass.simpleName}: ${e.message}")
			if (fail != null) fail(e) else toast(e.message ?: "Something went wrong")
		}
	}

	fun toast(text: String) {
		toastView?.let { root.removeView(it) }
		val t = Theme.text(this, text, 16f, Theme.TEXT, Theme.medium, lines = 3).apply {
			background = Theme.rect(0xF02A251F.toInt(), 16, Theme.SURFACE3, 1)
			setPadding(Theme.dp(22), Theme.dp(14), Theme.dp(22), Theme.dp(14))
			elevation = Theme.dpf(12f)
		}
		root.addView(t, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
			bottomMargin = Theme.dp(40)
		})
		toastView = t
		t.postDelayed({
			if (toastView === t) {
				root.removeView(t)
				toastView = null
			}
		}, 3500)
	}

	private val clockTick = Runnable { tickClock() }

	private fun tickClock() {
		clock.visibility = if (prefs.showClock) View.VISIBLE else View.GONE
		clock.text = android.text.format.DateFormat.getTimeFormat(this).format(Date())
		clock.removeCallbacks(clockTick) // (Settings calls this too: one clock, not one more each time)
		clock.postDelayed(clockTick, 15_000)
	}

	fun applyLook() {
		tickClock()
		roots.values.forEach { if (it !== page) it.onAccountChanged() }
	}

	// ── Opening things ───────────────────────────────────────────────────────────
	fun open(item: Item) {
		when (item.kind) {
			Kind.CHANNEL -> push(ChannelPage(this, item.browseId ?: item.id, item.title, item.params))
			Kind.PLAYLIST -> push(PlaylistPage(this, item.playlistId ?: item.id, item.title))
			else -> play(item.id, item.title, item.playlistId, item.progress, startMs = preview.positionOf(item.id))
		}
	}

	fun play(videoId: String, title: String = "", playlistId: String? = null, progress: Int = 0, startMs: Long = 0L) {
		// Both ways on their way while the player's window comes up: the signed-in one takes seconds, and is needed either way.
		Streams.lookedAt(videoId)
		app.loltube.tv.yt.Ahead.start(videoId) { Streams.load(videoId, quick = true) }
		preview.stop()
		live.close()
		val i = Intent(this, PlayerActivity::class.java)
			.putExtra(PlayerActivity.EXTRA_PRESSED, android.os.SystemClock.elapsedRealtime())
			.putExtra(PlayerActivity.EXTRA_VIDEO, videoId)
			.putExtra(PlayerActivity.EXTRA_TITLE, title)
			.putExtra(PlayerActivity.EXTRA_PROGRESS, progress)
			.putExtra(PlayerActivity.EXTRA_START_MS, startMs)
		if (playlistId != null) i.putExtra(PlayerActivity.EXTRA_PLAYLIST, playlistId)
		@Suppress("DEPRECATION")
		startActivityForResult(i, REQUEST_PLAYER)
	}

	/** Hold OK on a card. [extra]: more choices from the page (move or hide the row…). */
	fun itemMenu(item: Item, extra: List<MenuItem> = emptyList()) {
		val list = ArrayList<MenuItem>()
		val card = currentFocus?.takeIf { cards.itemOf(it) === item }
		when (item.kind) {
			Kind.CHANNEL -> list.add(MenuItem("Open channel", icon = R.drawable.ic_tv) { open(item) })
			Kind.PLAYLIST -> {
				list.add(MenuItem("Open playlist", icon = R.drawable.ic_library) { open(item) })
				list.add(MenuItem("Play all", icon = R.drawable.ic_play) { playPlaylist(item.playlistId ?: item.id) })
			}
			else -> {
				list.add(MenuItem("Play", icon = R.drawable.ic_play) { open(item) })
				list.add(MenuItem("Go to the channel", item.channel, icon = R.drawable.ic_tv) { openChannelOf(item) })
				if (Auth.signedIn) list.add(MenuItem("Save to Watch later", icon = R.drawable.ic_download) { watchLater(item) })
			}
		}
		val name = if (item.kind == Kind.CHANNEL) item.title else item.channel
		if (item.kind != Kind.PLAYLIST && name.isNotBlank()) {
			if (Hidden(prefs.hiddenChannels).has(item)) list.add(MenuItem("Show this channel again", name, icon = R.drawable.ic_check) { showChannel(name, item) })
			else list.add(MenuItem("Don't show this channel", "$name · gone from Home, Discovery, Newest uploads and Up next", icon = R.drawable.ic_thumb_down) { hideChannel(name, item) })
		}
		list.addAll(extra)
		list.add(MenuItem("Animation…", if (prefs.shine) Shine.STYLES.getOrNull(prefs.shineStyle)?.name.orEmpty() else "Off", icon = R.drawable.ic_star) { motionMenu(card) })
		Menus.show(this, item.title, list, subtitle = listOf(item.channel, item.meta).filter { it.isNotBlank() }.joinToString(" • "))
	}

	/** Hold OK on a card › Don't show this channel. Only in Loltube: nothing changes on YouTube, and a subscription stays. */
	private fun hideChannel(name: String, item: Item) {
		val id = if (item.kind == Kind.CHANNEL) item.id else item.channelId
		prefs.hiddenChannels = prefs.hiddenChannels.filter { it.substringAfter('|', "") != name } + "${id.orEmpty()}|$name"
		dropHidden()
		toast("$name won't show any more. Settings › Home & previews › Hidden channels brings it back")
		// The card didn't say which channel it is, only its name: looked up, so that it is known by both.
		if (id == null) background({ Streams.channelOf(item.id) }, fail = { Diag.log("hidden channel: ${it.message}") }) { found ->
			if (found.isNotEmpty() && "|$name" in prefs.hiddenChannels) {
				prefs.hiddenChannels = prefs.hiddenChannels - "|$name" + "$found|$name"
				dropHidden()
			}
		}
	}

	private fun showChannel(name: String, item: Item) {
		val id = (if (item.kind == Kind.CHANNEL) item.id else item.channelId).orEmpty()
		prefs.hiddenChannels = prefs.hiddenChannels.filter { e -> !e.substringAfter('|', "").equals(name, ignoreCase = true) && (id.isEmpty() || e.substringBefore('|') != id) }
		toast("$name shows again the next time Home loads")
	}

	/** Takes the cards of hidden channels off the pages that are open. */
	private fun dropHidden() {
		val hidden = Hidden(prefs.hiddenChannels)
		for (p in (roots.values + stack).distinct()) p.dropCards { hidden.has(it) }
	}

	/** The selected card's animation: each choice works at once and plays on [card] (the one that was held), and the menu stays. */
	private fun motionMenu(card: View?) {
		fun chosen() {
			Theme.motion(this, prefs)
			if (card != null && card.isAttachedToWindow) Shine.show(card, Theme.ACCENT)
		}
		val items = ArrayList<MenuItem>()
		Shine.STYLES.forEachIndexed { i, s ->
			items.add(MenuItem(s.name, s.about, stay = true, ticked = { prefs.shine && prefs.shineStyle == i }) {
				prefs.shine = true
				prefs.shineStyle = i
				chosen()
			})
		}
		items.add(MenuItem("Speed", stay = true, says = { "${Shine.SPEEDS.getOrElse(prefs.shineSpeed) { Shine.SPEEDS[Shine.NORMAL] }} · OK changes it" }) {
			prefs.shineSpeed = (prefs.shineSpeed + 1).mod(Shine.SPEEDS.size)
			chosen()
		})
		items.add(MenuItem("Off", "The selected card only grows", stay = true, ticked = { !prefs.shine }) {
			prefs.shine = false
			chosen()
		})
		// At the edge that is farthest from the card, so that you see it.
		val at = IntArray(2)
		card?.getLocationInWindow(at)
		val left = card != null && at[0] + card.width / 2 > root.width / 2
		Menus.show(this, "Animation", items, subtitle = "OK plays it on the card. Back when it is right.", side = true, left = left)
	}

	private fun playPlaylist(playlistId: String) {
		background({ app.loltube.tv.yt.Parse.feed(InnerTube.browse("VL$playlistId")).items().firstOrNull { it.isVideo } }) { first ->
			if (first == null) toast("This playlist is empty") else play(first.id, first.title, playlistId)
		}
	}

	fun openChannelOf(item: Item) {
		val known = item.channelId
		if (known != null) {
			push(ChannelPage(this, known, item.channel, null))
			return
		}
		toast("Opening ${item.channel.ifEmpty { "the channel" }}…")
		background({ Streams.channelOf(item.id) }) { id ->
			if (id.isEmpty()) toast("Couldn't find the channel") else push(ChannelPage(this, id, item.channel, null))
		}
	}

	private fun watchLater(item: Item) {
		background({
			val body = JSONObject()
				.put("playlistId", "WL")
				.put("actions", JSONArray().put(JSONObject().put("addedVideoId", item.id).put("action", "ACTION_ADD_VIDEO")))
			InnerTube.post("browse/edit_playlist", body)
		}) { toast("Saved to Watch later") }
	}

	private fun handleIntent(intent: Intent?) {
		// From the player that LolHome opened: a channel, or a friend who is live.
		intent?.getStringExtra(PlayerActivity.RESULT_CHANNEL)?.let { channel ->
			val name = intent.getStringExtra(PlayerActivity.RESULT_CHANNEL_NAME).orEmpty()
			intent.removeExtra(PlayerActivity.RESULT_CHANNEL)
			root.post { push(ChannelPage(this, channel, name, null)) }
			return
		}
		intent?.getStringExtra(PlayerActivity.RESULT_LIVE)?.let { key ->
			intent.removeExtra(PlayerActivity.RESULT_LIVE)
			LiveNow.list.firstOrNull { it.key == key }?.let { now ->
				root.post { live.show(now, wide = true) }
				return
			}
		}
		val data = intent?.data ?: return
		ForHome.friendOf(data)?.let { friend ->
			background({ refreshServer() }, fail = {}) { live.show(friend, wide = true) }
			return
		}
		val id = videoIdFrom(data) ?: return
		root.post { play(id) }
	}

	private fun videoIdFrom(uri: Uri): String? {
		val host = uri.host ?: return null
		if (host.endsWith("youtu.be")) return uri.lastPathSegment
		uri.getQueryParameter("v")?.let { return it }
		val segs = uri.pathSegments
		if (segs.size >= 2 && (segs[0] == "shorts" || segs[0] == "live" || segs[0] == "embed")) return segs[1]
		return null
	}

	// ── Account ──────────────────────────────────────────────────────────────────
	private fun accountChanged() {
		updateAccountNav()
		roots.values.forEach { it.onAccountChanged() }
	}

	private fun updateAccountNav() {
		val nav = navs.firstOrNull { it.id == "account" } ?: return
		nav.labelView.text = if (Auth.signedIn) Auth.name.ifEmpty { "Your account" } else "Sign in"
		val photo = Auth.photo
		if (Auth.signedIn && photo != null) {
			nav.iconView.outlineProvider = object : android.view.ViewOutlineProvider() {
				override fun getOutline(view: View, outline: android.graphics.Outline) {
					outline.setOval(0, 0, view.width, view.height)
				}
			}
			nav.iconView.clipToOutline = true
			nav.iconView.scaleType = ImageView.ScaleType.CENTER_CROP
			Images.load(nav.iconView, photo)
		} else {
			nav.iconView.clipToOutline = false
			nav.iconView.setImageResource(R.drawable.ic_person)
		}
		tintNav(nav)
	}

	fun accountMenu() {
		if (!Auth.signedIn) {
			signIn()
			return
		}
		Menus.show(
			this, Auth.name.ifEmpty { "Your account" },
			listOf(
				MenuItem("Sign out", "Loltube forgets your sign-in on this TV", icon = R.drawable.ic_logout) {
					Auth.signOut()
					toast("Signed out")
				},
				MenuItem("Sign in with another account", icon = R.drawable.ic_person) { signIn() },
			),
			subtitle = Auth.handle,
		)
	}

	fun signIn() {
		push(SignInPage(this))
	}

	// ── Updates (Li'Server first, GitHub as its backup) ────────────────────────────
	fun refreshServer(): String? = UpdateServer.refresh(this, prefs.updateServer)

	private fun loltubeApk(r: Release): Asset? = r.assets.firstOrNull { it.name.endsWith(".apk") && it.name.startsWith("loltube") }

	private fun checkUpdatesQuietly() {
		if (!prefs.autoUpdate) return
		if (System.currentTimeMillis() - prefs.lastUpdateCheck < 3L * 3600 * 1000) return
		background({
			refreshServer()
			Net.latestRelease(UPDATE_REPO)
		}, fail = {}) { r ->
			prefs.lastUpdateCheck = System.currentTimeMillis()
			if (r != null && loltubeApk(r) != null && Net.isNewer(r.tag, BuildConfig.VERSION_NAME)) offerUpdate(r)
		}
	}

	fun checkUpdates() {
		toast("Looking for a newer Loltube…")
		background({
			refreshServer()
			Net.latestRelease(UPDATE_REPO)
		}) { r ->
			prefs.lastUpdateCheck = System.currentTimeMillis()
			when {
				r == null || loltubeApk(r) == null -> toast("No release found yet")
				Net.isNewer(r.tag, BuildConfig.VERSION_NAME) -> offerUpdate(r)
				else -> Menus.message(this, "Loltube is up to date", "You have ${BuildConfig.VERSION_NAME}, the newest version (from ${r.from}).")
			}
		}
	}

	private fun offerUpdate(r: Release) {
		val apk = loltubeApk(r) ?: return
		Menus.show(
			this, "Loltube ${r.version} is ready",
			listOf(
				MenuItem("Update now", mb(apk.size), icon = R.drawable.ic_download) { install("loltube", apk, ownPackage = true) },
				MenuItem("Later") {},
			),
			subtitle = "You have ${BuildConfig.VERSION_NAME} · from ${r.from}",
			body = r.notes.take(1200),
			wide = true,
		)
	}

	fun install(id: String, asset: Asset, ownPackage: Boolean) {
		if (!Installer.canInstall(this)) {
			Menus.message(
				this, "Allow installing",
				"Android asks you once: let Loltube install apps. Turn it on in the screen that opens, then come back and choose the update again.",
				listOf(MenuItem("Open the setting") { openInstallPermission() }, MenuItem("Cancel") {}),
			)
			return
		}
		toast("Downloading ${asset.name}…")
		background({
			if (UpdateServer.base == null) refreshServer()
			var lastShown = -10
			val file = Installer.download(this, id, asset.url, asset.size) { percent, _, _ ->
				if (percent >= lastShown + 20) {
					lastShown = percent
					runOnUiThread { toast("Downloading… $percent %") }
				}
			}
			Installer.install(this, file, ownPackage)
		}) { toast("Android asks you to confirm the installation") }
	}

	private fun openInstallPermission() {
		try {
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
				startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
			} else {
				startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
			}
		} catch (e: ActivityNotFoundException) {
			toast("This TV has no such setting screen")
		}
	}

	/** Lolish's Manager: everything to do with one of our other apps ([release]: the newest, when it is known already). */
	fun manageApp(app: OurApp, release: Release?) {
		if (release == null) {
			toast("Looking for the newest ${app.name}…")
			background({
				refreshServer()
				OurApps.latest(app)
			}, fail = { manageMenu(app, null) }) { manageMenu(app, it) }
		} else manageMenu(app, release)
	}

	private fun manageMenu(app: OurApp, release: Release?) {
		val here = OurApps.installed(this, app)
		val newer = release != null && (here == null || Net.isNewer(release.version, here.second))
		val open = here?.let { (pkg, version) -> MenuItem("Open ${app.name}", "Version $version", icon = R.drawable.ic_play) { openApp(pkg) } }
		val files = app.files(release, here?.first).map { a ->
			val label = if (here == null) "Install ${release?.version}" else if (newer) "Update to ${release?.version}" else "Install ${release?.version} again"
			MenuItem(label, "${a.name} · ${mb(a.size)}", icon = R.drawable.ic_download) { install(app.name.lowercase(), a, ownPackage = false) }
		}
		// what the row said comes first
		val items = if (newer) files + listOfNotNull(open) else listOfNotNull(open) + files
		val status = if (here == null) "Not on this TV" else "On this TV: ${here.second}"
		Menus.show(
			this, app.name, items.ifEmpty { listOf(MenuItem("OK") {}) },
			subtitle = status + (release?.let { " · newest ${it.version} (${it.from})" } ?: " · the newest couldn't be looked up"),
			body = release?.notes?.take(800).orEmpty(), wide = true,
		)
	}

	fun openApp(pkg: String) {
		if (!OurApps.open(this, pkg)) toast("The app can't be opened")
	}

	fun editUpdateServer() {
		Menus.input(
			this, "Update server", "https://your-server:5000", prefs.updateServer,
			"Your Li'Server's address. Leave it empty to use the one Lolflix uses. GitHub is used when Li'Server can't be reached.",
		) { typed ->
			if (typed.isNotEmpty() && UpdateServer.httpsBase(typed) == null) {
				toast("Use an https address, like https://example.com:5000")
			} else {
				prefs.updateServer = typed
				background({ refreshServer() }) { host -> toast(if (host == null) "Updates come from GitHub" else "Updates come from ${host.removePrefix("https://")}") }
			}
		}
	}

	// ── Problems ─────────────────────────────────────────────────────────────────
	private fun showCrash(text: String) {
		Menus.message(
			this, "Loltube stopped last time", text.take(1500),
			listOf(
				MenuItem("Send it to Li'Server") { sendReport("crash", text) },
				MenuItem("OK") {},
			),
		)
	}

	fun sendReport(why: String = "report", extra: String = "") {
		toast("Sending a report…")
		background({
			refreshServer()
			Net.postReport(Diag.report(this, why, extra).toString())
		}) { toast("Report sent to Li'Server") }
	}

	private val quietSent = HashSet<String>()

	/** A report without a word on screen, once per [why] per app run (e.g. which rows Home got). */
	fun quietReport(why: String, extra: String = "") {
		if (!synchronized(quietSent) { quietSent.add(why) }) return
		background({
			refreshServer()
			Net.postReport(Diag.report(this, why, extra).toString())
		}, fail = {}) {}
	}

	@Suppress("DEPRECATION")
	private fun goFullScreen() {
		try {
			val decor = window.decorView
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
				decor.windowInsetsController?.let {
					it.hide(WindowInsets.Type.systemBars())
					it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
				}
			} else {
				decor.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or
					View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
					View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
			}
		} catch (e: Exception) {
			// full screen is nice to have
		}
	}

	companion object {
		const val UPDATE_REPO = "specula-news/loltube"
		/** Menu sizes (Settings › Layout & menu › Menu size). */
		val NAV_SIZES = listOf(
			NavSize(44, 18, 13.5f, 5, 26, 196, 60),
			NavSize(54, 20, 15f, 7, 32, 212, 66),
			NavSize(62, 22, 16f, 8, 36, 222, 72),
			NavSize(70, 24, 17f, 9, 40, 232, 76),
		)
		const val EXTRA_OPEN_PAGE = "open_page"
		private val CLICK_ONLY = setOf("account", "search", "settings")
		const val REQUEST_PLAYER = 7

		fun mb(bytes: Long): String = if (bytes > 0) "${(bytes + 524288) / 1048576} MB" else ""
	}
}
