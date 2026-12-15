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
import app.loltube.tv.ui.SignInPage
import app.loltube.tv.ui.SubscriptionsPage
import app.loltube.tv.ui.Theme
import app.loltube.tv.yt.Auth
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
class MainActivity : ComponentActivity() {
	lateinit var prefs: Prefs
		private set
	lateinit var cards: Cards
		private set
	val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

	private lateinit var root: FrameLayout
	private lateinit var content: FrameLayout
	private lateinit var sidebar: LinearLayout
	private lateinit var clock: TextView
	private var toastView: TextView? = null

	private class Nav(val id: String, val label: String, val icon: Int, val view: LinearLayout, val iconView: ImageView, val labelView: TextView)

	private val navs = ArrayList<Nav>()
	private var selectedNav: Nav? = null
	private val roots = HashMap<String, Page>()
	private val stack = ArrayList<Page>()
	private var navJob: Runnable? = null
	private var expanded = false

	val page: Page? get() = stack.lastOrNull()

	private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, now ->
		if (now == null) return@OnGlobalFocusChangeListener
		val inSidebar = isIn(now, sidebar)
		if (inSidebar != expanded) setExpanded(inSidebar)
		if (!inSidebar && isIn(now, content)) page?.lastFocus = now
	}

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		prefs = Prefs(this)
		Theme.init(this)
		Images.init(this)
		cards = Cards(this, prefs)
		window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
		buildLayout()
		goFullScreen()
		Auth.listeners.add { runOnUiThread { accountChanged() } }
		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = onBack()
		})
		root.viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)

		val start = when (prefs.startPage) {
			"subscriptions", "newest" -> prefs.startPage
			else -> "home"
		}
		selectNav(start, focusPage = true)
		updateAccountNav()
		if (Auth.signedIn && Auth.name.isEmpty()) background({ Auth.loadAccount() }) {}
		LoltubeApp.takeLastCrash(this)?.let { crash -> root.post { showCrash(crash) } }
		root.postDelayed({ checkUpdatesQuietly() }, 4000)
		handleIntent(intent)
		tickClock()
	}

	override fun onNewIntent(intent: Intent) {
		super.onNewIntent(intent)
		handleIntent(intent)
	}

	override fun onResume() {
		super.onResume()
		goFullScreen()
	}

	override fun onDestroy() {
		scope.cancel()
		super.onDestroy()
	}

	override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
		@Suppress("DEPRECATION")
		super.onActivityResult(requestCode, resultCode, data)
		if (requestCode != REQUEST_PLAYER) return
		val channel = data?.getStringExtra(PlayerActivity.RESULT_CHANNEL)
		if (channel != null) {
			push(ChannelPage(this, channel, data?.getStringExtra(PlayerActivity.RESULT_CHANNEL_NAME).orEmpty(), null))
		} else {
			page?.onReturn()
		}
	}

	// ── Layout ───────────────────────────────────────────────────────────────────
	private fun buildLayout() {
		root = FrameLayout(this).apply { setBackgroundColor(Theme.BG) }
		content = FrameLayout(this).apply {
			clipChildren = false
			clipToPadding = false
		}
		root.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply {
			leftMargin = Theme.dp(NAV_COLLAPSED)
		})
		sidebar = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.CENTER_VERTICAL
			setPadding(Theme.dp(14), Theme.dp(24), Theme.dp(14), Theme.dp(24))
			background = android.graphics.drawable.GradientDrawable(
				android.graphics.drawable.GradientDrawable.Orientation.LEFT_RIGHT,
				intArrayOf(0xFF0C0A09.toInt(), 0xF00C0A09.toInt(), 0x000C0A09),
			)
		}
		addNav("account", "Sign in", R.drawable.ic_person)
		addNav("search", "Search", R.drawable.ic_search)
		addNav("home", "Home", R.drawable.ic_home)
		addNav("subscriptions", "Subscriptions", R.drawable.ic_tv)
		addNav("newest", "Newest uploads", R.drawable.ic_star)
		addNav("library", "Library", R.drawable.ic_library)
		addNav("settings", "Settings", R.drawable.ic_settings)
		root.addView(sidebar, FrameLayout.LayoutParams(Theme.dp(NAV_COLLAPSED), ViewGroup.LayoutParams.MATCH_PARENT))
		clock = Theme.text(this, "", 18f, Theme.TEXT2, Theme.bold)
		root.addView(clock, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
			setMargins(0, Theme.dp(20), Theme.dp(32), 0)
		})
		setContentView(root)
	}

	private fun addNav(id: String, label: String, icon: Int) {
		val item = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.states(Theme.rect(0, 24), Theme.rect(Theme.ACCENT, 24))
			setPadding(Theme.dp(14), Theme.dp(12), Theme.dp(18), Theme.dp(12))
		}
		val iconView = ImageView(this).apply {
			setImageResource(icon)
			isDuplicateParentStateEnabled = true
		}
		item.addView(iconView, LinearLayout.LayoutParams(Theme.dp(24), Theme.dp(24)))
		val labelView = Theme.text(this, label, 16f, Theme.TEXT, Theme.bold).apply {
			setTextColor(Theme.textColors(Theme.TEXT, Theme.ACCENT_DARK))
			isDuplicateParentStateEnabled = true
			visibility = View.GONE
		}
		item.addView(labelView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = Theme.dp(16) })
		val nav = Nav(id, label, icon, item, iconView, labelView)
		navs.add(nav)
		item.setOnClickListener {
			navJob?.let { root.removeCallbacks(it) }
			if (id == "account") accountMenu() else selectNav(id, focusPage = true)
		}
		item.setOnFocusChangeListener { _, has ->
			tintNav(nav)
			if (has && id != "account" && id != "settings" && selectedNav?.id != id) {
				navJob?.let { root.removeCallbacks(it) }
				val job = Runnable { if (item.hasFocus()) selectNav(id, focusPage = false) }
				navJob = job
				root.postDelayed(job, 380)
			}
		}
		sidebar.addView(item, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = Theme.dp(6) })
		tintNav(nav)
	}

	private fun tintNav(nav: Nav) {
		val color = when {
			nav.view.hasFocus() || nav.view.isFocused -> Theme.ACCENT_DARK
			nav === selectedNav -> Theme.ACCENT
			else -> Theme.TEXT2
		}
		nav.iconView.imageTintList = android.content.res.ColorStateList.valueOf(color)
		if (nav.id == "account" && Auth.photo != null && Auth.signedIn) nav.iconView.imageTintList = null
	}

	private fun setExpanded(on: Boolean) {
		expanded = on
		for (n in navs) n.labelView.visibility = if (on) View.VISIBLE else View.GONE
		val lp = sidebar.layoutParams
		lp.width = if (on) Theme.dp(NAV_EXPANDED) else Theme.dp(NAV_COLLAPSED)
		sidebar.layoutParams = lp
	}

	private fun isIn(view: View, parent: View): Boolean {
		var v: Any? = view
		while (v is View) {
			if (v === parent) return true
			v = v.parent
		}
		return false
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
		stack.add(p)
		if (p.view.parent == null) content.addView(p.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		p.onShow()
		if (focusPage) p.view.post { if (!p.restoreFocus()) nav.view.requestFocus() }
	}

	/** Opens a page over the current one (a channel, a playlist); BACK closes it. */
	fun push(p: Page) {
		page?.let { it.view.visibility = View.GONE }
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

	fun focusNav() {
		selectedNav?.view?.requestFocus()
	}

	private fun onBack() {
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
		val start = if (prefs.startPage == "subscriptions" || prefs.startPage == "newest") prefs.startPage else "home"
		if (selectedNav?.id != start) {
			selectNav(start, focusPage = false)
			navs.firstOrNull { it.id == start }?.view?.requestFocus()
			return
		}
		finish()
	}

	override fun dispatchKeyEvent(event: KeyEvent): Boolean {
		val focus = currentFocus
		if (event.action == KeyEvent.ACTION_DOWN && focus != null) {
			val inContent = isIn(focus, content)
			if (inContent && page?.onKey(event) == true) return true
			when (event.keyCode) {
				KeyEvent.KEYCODE_DPAD_RIGHT -> if (isIn(focus, sidebar)) {
					val p = page
					if (p != null && p.restoreFocus()) return true
				}
				KeyEvent.KEYCODE_DPAD_LEFT -> if (inContent) {
					val next = focus.focusSearch(View.FOCUS_LEFT)
					if (next == null || isIn(next, sidebar)) {
						focusNav()
						return true
					}
				}
				KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> if (isIn(focus, sidebar)) {
					// Up and down stay in the menu.
					val next = focus.focusSearch(if (event.keyCode == KeyEvent.KEYCODE_DPAD_UP) View.FOCUS_UP else View.FOCUS_DOWN)
					if (next == null || !isIn(next, sidebar)) return true
				}
				KeyEvent.KEYCODE_SEARCH -> {
					selectNav("search", focusPage = true)
					return true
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

	private fun tickClock() {
		clock.visibility = if (prefs.showClock) View.VISIBLE else View.GONE
		clock.text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
		clock.postDelayed({ tickClock() }, 15_000)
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
			else -> play(item.id, item.title, item.playlistId, item.progress)
		}
	}

	fun play(videoId: String, title: String = "", playlistId: String? = null, progress: Int = 0) {
		val i = Intent(this, PlayerActivity::class.java)
			.putExtra(PlayerActivity.EXTRA_VIDEO, videoId)
			.putExtra(PlayerActivity.EXTRA_TITLE, title)
			.putExtra(PlayerActivity.EXTRA_PROGRESS, progress)
		if (playlistId != null) i.putExtra(PlayerActivity.EXTRA_PLAYLIST, playlistId)
		@Suppress("DEPRECATION")
		startActivityForResult(i, REQUEST_PLAYER)
	}

	/** Hold OK on a card. [extra]: more choices from the page (move or hide the row…). */
	fun itemMenu(item: Item, extra: List<MenuItem> = emptyList()) {
		val list = ArrayList<MenuItem>()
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
		list.addAll(extra)
		Menus.show(this, item.title, list, subtitle = listOf(item.channel, item.meta).filter { it.isNotBlank() }.joinToString(" • "))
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
		background({ Streams.load(item.id).channelId }) { id ->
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
		val data = intent?.data ?: return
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
	private fun refreshServer(): String? = UpdateServer.refresh(this, prefs.updateServer)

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

	/** Lolish's Manager: install, update or open our other apps. */
	fun manageApp(name: String, repo: String, packages: List<String>, apkPattern: Regex) {
		toast("Looking for the newest $name…")
		background({
			refreshServer()
			val installed = packages.mapNotNull { pkg ->
				try {
					val info = packageManager.getPackageInfo(pkg, 0)
					val label = info.applicationInfo?.let { packageManager.getApplicationLabel(it).toString() }.orEmpty()
					if (pkg == "is.xyz.mpv" && !label.contains("Lol", ignoreCase = true)) null else pkg to (info.versionName ?: "?")
				} catch (e: PackageManager.NameNotFoundException) {
					null
				}
			}
			installed to Net.latestRelease(repo)
		}) { (installed, release) ->
			val items = ArrayList<MenuItem>()
			for ((pkg, version) in installed) items.add(MenuItem("Open $name", "Version $version", icon = R.drawable.ic_play) { openApp(pkg) })
			val assets = release?.assets?.filter { it.name.endsWith(".apk") && apkPattern.containsMatchIn(it.name) }.orEmpty()
			for (a in assets) {
				val have = installed.firstOrNull()?.second
				val label = when {
					have == null -> "Install ${release?.version}"
					release != null && Net.isNewer(release.version, have) -> "Update to ${release.version}"
					else -> "Install ${release?.version} again"
				}
				items.add(MenuItem(label, "${a.name} · ${mb(a.size)}", icon = R.drawable.ic_download) { install(name.lowercase(), a, ownPackage = false) })
			}
			if (items.isEmpty()) items.add(MenuItem("OK") {})
			val status = if (installed.isEmpty()) "Not installed on this TV" else "On this TV: " + installed.joinToString { it.second }
			Menus.show(this, name, items, subtitle = status + (release?.let { " · newest ${it.version} (${it.from})" } ?: ""), body = release?.notes?.take(800).orEmpty(), wide = true)
		}
	}

	private fun openApp(pkg: String) {
		val intent = packageManager.getLeanbackLaunchIntentForPackage(pkg) ?: packageManager.getLaunchIntentForPackage(pkg)
		if (intent == null) {
			toast("The app can't be opened")
			return
		}
		startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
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
		const val NAV_COLLAPSED = 84
		const val NAV_EXPANDED = 270
		const val REQUEST_PLAYER = 7

		fun mb(bytes: Long): String = if (bytes > 0) "${(bytes + 524288) / 1048576} MB" else ""
	}
}
