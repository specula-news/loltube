package app.loltube.tv.ui

import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import app.loltube.tv.BuildConfig
import app.loltube.tv.MainActivity
import app.loltube.tv.Prefs
import app.loltube.tv.R
import app.loltube.tv.UpdateServer
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.SponsorBlock
import java.util.Locale

/**
 * Settings laid out like Lolflix's: the sections on the left (grouped under Appearance, Watching and More), the
 * chosen section on the right. ◀ ▶ change a value on the spot, OK opens or switches, BACK goes to the list.
 */
class SettingsPage(main: MainActivity) : Page(main) {
	override val navId = "settings"
	private val prefs: Prefs get() = main.prefs
	private val handler = Handler(Looper.getMainLooper())

	private val root = LinearLayout(main).apply {
		orientation = LinearLayout.HORIZONTAL
		clipChildren = false
	}
	override val view: View get() = root

	private val navScroll = TvScrollView(main)
	private val nav = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(18), Theme.dp(18), Theme.dp(10), Theme.dp(48))
		clipChildren = false
		clipToPadding = false
	}
	private val navRows = LinkedHashMap<Section, View>()

	private val contentScroll = TvScrollView(main)
	private val content = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(18), Theme.dp(18), Theme.dp(44), Theme.dp(80))
	}
	private val sectionTitle = Theme.text(main, "", 22f, Theme.TEXT, Theme.bold).apply { setPadding(Theme.dp(14), 0, 0, 0) }
	private val sectionAbout = Theme.text(main, "", 13.5f, Theme.TEXT2, lines = 2).apply { setPadding(Theme.dp(14), Theme.dp(4), 0, Theme.dp(8)) }
	private val rows = LinearLayout(main).apply { orientation = LinearLayout.VERTICAL }

	private var current = Section.PLAYBACK
	private var pendingSection: Section? = null

	private enum class Section(val label: String, val icon: Int, val group: String?, val about: String) {
		ACCOUNT("Account", R.drawable.ic_person, null, "Your YouTube sign-in"),
		LOOK("Look", R.drawable.ic_cat_palette, "Appearance", "Card size and zoom, the clock and Shorts"),
		HOME("Home & previews", R.drawable.ic_home, "Appearance", "The banner, previews and the rows on Home"),
		PLAYBACK("Playback", R.drawable.ic_play, "Watching", "Picture quality, format, speed and the next video"),
		SUBTITLES("Subtitles & audio", R.drawable.ic_subtitles, "Watching", "Subtitles, their language and size"),
		SPONSOR("SponsorBlock & DeArrow", R.drawable.ic_next, "Watching", "Skip sponsor reads and more; honest titles"),
		UPDATES("Updates & about", R.drawable.ic_refresh, "More", "Version, updates, Lolish's Manager and reports"),
	}

	init {
		navScroll.addView(nav)
		root.addView(navScroll, LinearLayout.LayoutParams(Theme.dp(250), ViewGroup.LayoutParams.MATCH_PARENT))
		root.addView(View(main).apply { setBackgroundColor(Theme.BORDER) }, LinearLayout.LayoutParams(Theme.dp(1), ViewGroup.LayoutParams.MATCH_PARENT).apply {
			topMargin = Theme.dp(24)
			bottomMargin = Theme.dp(24)
		})
		content.addView(sectionTitle)
		content.addView(sectionAbout)
		content.addView(rows)
		contentScroll.addView(content)
		root.addView(contentScroll, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
	}

	override fun onShow() = build()

	override fun onHide() {
		handler.removeCallbacksAndMessages(null)
	}

	override fun onAccountChanged() {
		if (main.page === this) showSection(current, focusList = false)
	}

	override fun focusFirst(): Boolean = navRows[current]?.requestFocus() == true

	/** BACK in the right column goes to the section list first. */
	override fun onBack(): Boolean {
		if (contentScroll.findFocus() == null) return false
		navRows[current]?.requestFocus()
		return true
	}

	override fun onKey(event: KeyEvent): Boolean {
		if (event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT && nav.findFocus() != null) {
			val waiting = pendingSection ?: current
			handler.removeCallbacks(showPending)
			showSection(waiting, focusList = true)
			return true
		}
		if (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT && nav.findFocus() != null) return true
		return false
	}

	private val showPending = Runnable {
		val waiting = pendingSection ?: return@Runnable
		if (waiting != current && navRows[waiting]?.hasFocus() == true) showSection(waiting, focusList = false)
	}

	private fun build() {
		nav.removeAllViews()
		navRows.clear()
		nav.addView(Theme.text(main, "Settings", 26f, Theme.TEXT, Theme.display).apply { setPadding(Theme.dp(12), 0, 0, 0) })
		nav.addView(Theme.text(main, "Loltube ${BuildConfig.VERSION_NAME}", 12f, Theme.TEXT3).apply { setPadding(Theme.dp(12), Theme.dp(3), 0, Theme.dp(6)) })
		var group: String? = null
		for (s in Section.entries) {
			if (s.group != group) {
				group = s.group
				s.group?.let { nav.addView(groupCaption(it)) }
			}
			navRows[s] = navRow(s)
		}
		showSection(current, focusList = false)
	}

	private fun groupCaption(text: String): View = Theme.text(main, text.uppercase(Locale.getDefault()), 11f, Theme.TEXT3, Theme.bold).apply {
		letterSpacing = 0.16f
		setPadding(Theme.dp(12), Theme.dp(14), 0, Theme.dp(4))
	}

	private fun navRow(s: Section): View {
		val row = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.navBackground()
			setPadding(Theme.dp(12), 0, Theme.dp(10), 0)
			contentDescription = s.label
		}
		row.addView(ImageView(main).apply {
			setImageResource(s.icon)
			imageTintList = Theme.navColors()
			isDuplicateParentStateEnabled = true
		}, LinearLayout.LayoutParams(Theme.dp(18), Theme.dp(18)))
		row.addView(Theme.text(main, s.label, 14.5f, Theme.TEXT2, Theme.medium).apply {
			setTextColor(Theme.navColors())
			isDuplicateParentStateEnabled = true
			setPadding(Theme.dp(12), 0, 0, 0)
		}, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		row.setOnFocusChangeListener { _, focused ->
			if (!focused) return@setOnFocusChangeListener
			pendingSection = s
			handler.removeCallbacks(showPending)
			if (s != current) handler.postDelayed(showPending, 160L)
		}
		row.setOnClickListener {
			handler.removeCallbacks(showPending)
			showSection(s, focusList = true)
		}
		nav.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Theme.dp(40)).apply { bottomMargin = Theme.dp(2) })
		return row
	}

	private fun showSection(section: Section, focusList: Boolean) {
		current = section
		pendingSection = section
		for ((key, row) in navRows) row.isSelected = key == section
		sectionTitle.text = section.label
		sectionAbout.text = "${section.about}  ·  ◀ ▶ change a value  ·  BACK = back to the list"
		rows.removeAllViews()
		when (section) {
			Section.ACCOUNT -> buildAccount()
			Section.LOOK -> buildLook()
			Section.HOME -> buildHome()
			Section.PLAYBACK -> buildPlayback()
			Section.SUBTITLES -> buildSubtitles()
			Section.SPONSOR -> buildSponsor()
			Section.UPDATES -> buildUpdates()
		}
		contentScroll.scrollTo(0, 0)
		content.alpha = 0f
		content.translationX = Theme.dpf(8f)
		content.animate().alpha(1f).translationX(0f).setDuration(160L).start()
		if (focusList) firstRow()?.requestFocus()
	}

	private fun firstRow(): View? {
		for (i in 0 until rows.childCount) {
			val c = rows.getChildAt(i)
			if (c.isFocusable) return c
		}
		return null
	}

	/** Builds the section again (a value changed) and keeps the selection on the same row. */
	private fun refresh() {
		val focused = rows.findFocus()
		val index = if (focused != null) rows.indexOfChild(focused) else -1
		showSection(current, focusList = false)
		content.animate().cancel()
		content.alpha = 1f
		content.translationX = 0f
		if (index >= 0) rows.getChildAt(index.coerceAtMost(rows.childCount - 1))?.requestFocus()
	}

	// ── The sections ─────────────────────────────────────────────────────────────
	private fun buildAccount() {
		header("YouTube")
		if (Auth.signedIn) {
			action("Signed in", Auth.handle.ifEmpty { "Your subscriptions, Home and history come from this account" }, Auth.name.ifEmpty { "Your account" }) { main.accountMenu() }
			action("Sign out", "Loltube forgets your sign-in on this TV") {
				Menus.show(main, "Sign out?", listOf(
					MenuItem("Sign out", "You can sign in again with a code") {
						Auth.signOut()
						main.toast("Signed out")
					},
					MenuItem("Cancel") {},
				))
			}
			action("Sign in with another account", "A code for your phone or computer") { main.signIn() }
		} else {
			action("Sign in to YouTube", "Enter a code on your phone or computer, like YouTube's own TV app") { main.signIn() }
		}
	}

	private fun buildLook() {
		header("Cards")
		stepper("Card size", "How big the video cards are", listOf(0 to "Small", 1 to "Medium", 2 to "Large", 3 to "Huge"), { prefs.cardSize }) {
			prefs.cardSize = it
			main.toast("Open the page again to see the new size")
		}
		stepper("Selected card grows", "", listOf(100 to "Not at all", 104 to "A little", 110 to "Some", 116 to "More", 122 to "A lot"), { prefs.focusZoom }) { prefs.focusZoom = it }
		toggle("Hide Shorts", "No Shorts on Home, in subscriptions and in search", { prefs.hideShorts }) { prefs.hideShorts = it }
		header("Extras")
		toggle("Clock", "Top right corner of the top bar", { prefs.showClock }) {
			prefs.showClock = it
			main.applyLook()
		}
		resetRow(Prefs.LOOK_KEYS.filter { it in listOf("cardSize", "focusZoom", "showClock", "hideShorts") })
	}

	private fun buildHome() {
		header("Start")
		stepper("Start in", "The page Loltube opens on", listOf("home" to "Home", "subscriptions" to "Subscriptions", "newest" to "Newest uploads"), { prefs.startPage }) { prefs.startPage = it }
		toggle("Banner on Home", "The big picture of a recommended video at the top of Home", { prefs.hero }) { prefs.hero = it }
		header("Previews")
		toggle("Preview a video when its card stays selected", "Plays in a box under the row and keeps playing while you move along it. Down, then OK: full screen. Back: stop.", { prefs.previews }) {
			prefs.previews = it
			refresh()
		}
		if (prefs.previews) {
			stepper("Preview starts after", "", listOf(1, 2, 3, 4, 5, 6, 8, 10, 15).map { it to (if (it == 1) "1 second" else "$it seconds") }, { prefs.previewDelay }) { prefs.previewDelay = it }
			toggle("Sound in previews", "", { prefs.previewSound }) { prefs.previewSound = it }
		}
		header("Rows")
		action("Home rows", "Move rows up or down, hide or show them", "${HomePage.knownRows.size} rows · ${prefs.hiddenRows.size} hidden") { homeRows() }
		resetRow(listOf("startPage", "hero", "previews", "previewDelay", "previewSound", "rowOrder", "hiddenRows"))
	}

	private fun buildPlayback() {
		header("Picture")
		stepper("Picture quality", "The tallest picture to play. 4K needs a fast connection.", listOf(0 to "Best this TV plays", 2160 to "4K", 1440 to "1440p", 1080 to "1080p", 720 to "720p", 480 to "480p"), { prefs.maxHeight }) { prefs.maxHeight = it }
		stepper("Video format", "Auto picks what the TV's video chip plays best", listOf("auto" to "Auto", "vp09" to "VP9", "av01" to "AV1", "avc1" to "H.264"), { prefs.codec }) { prefs.codec = it }
		toggle("Keep the chosen quality", "Don't drop to a lower picture when the network is slow", { prefs.keepQuality }) { prefs.keepQuality = it }
		toggle("HDR", "HDR videos in HDR when the TV supports it", { prefs.hdr }) { prefs.hdr = it }
		header("Watching")
		stepper("Speed", "", listOf(50, 75, 100, 125, 150, 175, 200).map { it to (if (it == 100) "Normal" else "${it / 100.0}×") }, { prefs.speed }) { prefs.speed = it }
		stepper("Skip step", "LEFT and RIGHT in the player jump this far", listOf(5, 10, 15, 30, 60).map { it to "$it s" }, { prefs.seekSeconds }) { prefs.seekSeconds = it }
		header("The next video")
		toggle("Play the next video", "When a video ends, the next one starts after a countdown", { prefs.autoplay }) { prefs.autoplay = it }
		stepper("Countdown", "", listOf(0, 5, 8, 10, 15).map { it to (if (it == 0) "None" else "$it s") }, { prefs.autoplaySeconds }) { prefs.autoplaySeconds = it }
		resetRow(listOf("maxHeight", "codec", "keepQuality", "hdr", "speed", "seekSeconds", "autoplay", "autoplaySeconds"))
	}

	private fun buildSubtitles() {
		header("Subtitles")
		toggle("Subtitles", "Show subtitles when the video has them", { prefs.captions }) { prefs.captions = it }
		stepper("Language", "Used when the video has it",
			listOf("" to "The video's own", "en" to "English", "sv" to "Svenska", "de" to "Deutsch", "fr" to "Français", "es" to "Español", "no" to "Norsk", "da" to "Dansk", "fi" to "Suomi"),
			{ prefs.captionLang }) { prefs.captionLang = it }
		stepper("Size", "", listOf(75, 100, 125, 150, 200).map { it to "$it%" }, { prefs.captionSize }) { prefs.captionSize = it }
		note("In the player, the Subtitles and Sound buttons switch them for the video you watch.")
		resetRow(listOf("captions", "captionLang", "captionSize"))
	}

	private fun buildSponsor() {
		header("SponsorBlock")
		toggle("SponsorBlock", "Skips sponsor reads and more, marked by other viewers", { prefs.sponsorBlock }) {
			prefs.sponsorBlock = it
			refresh()
		}
		if (prefs.sponsorBlock) {
			for ((cat, label) in SponsorBlock.CATEGORIES) {
				stepper(label, "", listOf("skip" to "Skip", "show" to "Show", "off" to "Off"), { prefs.sbMode(cat) }) { prefs.setSbMode(cat, it) }
			}
			toggle("Say when something was skipped", "", { prefs.sbToast }) { prefs.sbToast = it }
		}
		header("DeArrow")
		toggle("DeArrow titles", "Honest titles chosen by viewers instead of clickbait", { prefs.deArrow }) { prefs.deArrow = it }
		resetRow(Prefs.SB_KEYS)
	}

	private fun buildUpdates() {
		header("Loltube")
		action("Check for updates", "From Li'Server, or GitHub when Li'Server can't be reached", BuildConfig.VERSION_NAME) { main.checkUpdates() }
		toggle("Update automatically", "Look for a new Loltube when it starts", { prefs.autoUpdate }) { prefs.autoUpdate = it }
		action("Update server", "Your Li'Server's address", prefs.updateServer.ifEmpty { UpdateServer.base?.removePrefix("https://")?.let { "From Lolflix" } ?: "Lolflix's / GitHub" }) { main.editUpdateServer() }
		header("Lolish's Manager")
		action("Lolflix", "Jellyfin for Android TV: install, update or open it") {
			main.manageApp("Lolflix", "specula-news/Lolishs_Project", listOf("is.xyz.mpv", "app.lumen.player"), Regex("-(jellyfin|standalone)-release\\.apk$", RegexOption.IGNORE_CASE))
		}
		action("Loltab", "Web browser for Android TV, in the Lolish look") {
			main.manageApp("Loltab", "specula-news/loltab", listOf("app.loltab.browser"), Regex("^loltab.*\\.apk$", RegexOption.IGNORE_CASE))
		}
		header("Help")
		action("Send a report to Li'Server", "What Loltube saw lately, so problems can be fixed") { main.sendReport() }
		note("Loltube ${BuildConfig.VERSION_NAME}: YouTube for your TV in the Lolish look. No ads, SponsorBlock, DeArrow, up to 4K.")
	}

	// ── Rows like Lolflix's settings ─────────────────────────────────────────────
	private class RowViews(val row: LinearLayout, val value: TextView, val left: ImageView, val right: ImageView)

	private fun header(text: String) {
		rows.addView(Theme.text(main, text.uppercase(Locale.getDefault()), 11.5f, Theme.ACCENT, Theme.bold).apply {
			letterSpacing = 0.16f
			setPadding(Theme.dp(14), Theme.dp(if (rows.childCount == 0) 4 else 16), 0, Theme.dp(5))
		})
	}

	private fun note(text: String) {
		rows.addView(Theme.text(main, text, 13.5f, Theme.TEXT2, lines = 0).apply {
			setLineSpacing(0f, 1.25f)
			setPadding(Theme.dp(14), Theme.dp(10), Theme.dp(14), Theme.dp(6))
		})
	}

	private fun row(title: String, detail: String): RowViews {
		val row = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.rowBackground()
			minimumHeight = Theme.dp(44)
			setPadding(Theme.dp(14), Theme.dp(6), Theme.dp(10), Theme.dp(6))
		}
		val texts = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			isDuplicateParentStateEnabled = true
		}
		texts.addView(Theme.text(main, title, 15f, Theme.TEXT, Theme.medium).apply {
			setTextColor(Theme.rowColors())
			isDuplicateParentStateEnabled = true
		})
		if (detail.isNotBlank()) texts.addView(Theme.text(main, detail, 12f, Theme.TEXT2, lines = 2).apply {
			setTextColor(Theme.rowColors2())
			isDuplicateParentStateEnabled = true
			setPadding(0, Theme.dp(2), 0, 0)
		})
		row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		fun chevron(icon: Int) = ImageView(main).apply {
			setImageResource(icon)
			imageTintList = Theme.rowColors2()
			isDuplicateParentStateEnabled = true
			visibility = View.GONE
		}
		val left = chevron(R.drawable.ic_chevron_left)
		row.addView(left, LinearLayout.LayoutParams(Theme.dp(18), Theme.dp(18)))
		val value = Theme.text(main, "", 14f, Theme.TEXT, Theme.medium).apply {
			setTextColor(Theme.rowColors())
			isDuplicateParentStateEnabled = true
			gravity = Gravity.CENTER
			minWidth = Theme.dp(48)
			visibility = View.GONE
		}
		row.addView(value, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			leftMargin = Theme.dp(6)
			rightMargin = Theme.dp(6)
		})
		val right = chevron(R.drawable.ic_chevron_right)
		row.addView(right, LinearLayout.LayoutParams(Theme.dp(18), Theme.dp(18)))
		rows.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = Theme.dp(2) })
		return RowViews(row, value, left, right)
	}

	private fun setValue(v: RowViews, text: String) {
		v.value.text = text
		v.value.visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
	}

	/** A row that opens something; ◀ ▶ stay on it. */
	private fun action(title: String, detail: String, value: String = "", onClick: () -> Unit) {
		val v = row(title, detail)
		setValue(v, value)
		v.row.setOnClickListener { onClick() }
		v.row.setOnKeyListener { _, keyCode, _ -> keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT }
	}

	/** On / Off: OK, ◀ or ▶ switch it. */
	private fun toggle(title: String, detail: String, isOn: () -> Boolean, onChange: (Boolean) -> Unit) {
		val v = row(title, detail)
		v.left.visibility = View.VISIBLE
		v.right.visibility = View.VISIBLE
		setValue(v, if (isOn()) "On" else "Off")
		val flip = {
			onChange(!isOn())
			setValue(v, if (isOn()) "On" else "Off")
		}
		v.row.setOnClickListener { flip() }
		v.row.setOnKeyListener { _, keyCode, event ->
			if (keyCode != KeyEvent.KEYCODE_DPAD_LEFT && keyCode != KeyEvent.KEYCODE_DPAD_RIGHT) return@setOnKeyListener false
			if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) flip()
			true
		}
	}

	/** A value stepped through with ◀ ▶ (OK steps forward). */
	private fun <T> stepper(title: String, detail: String, options: List<Pair<T, String>>, current: () -> T, set: (T) -> Unit) {
		val v = row(title, detail)
		v.left.visibility = View.VISIBLE
		v.right.visibility = View.VISIBLE
		fun label(): String = options.firstOrNull { it.first == current() }?.second ?: current().toString()
		setValue(v, label())
		fun step(direction: Int) {
			val i = options.indexOfFirst { it.first == current() }.let { if (it < 0) 0 else it }
			val next = (i + direction + options.size) % options.size
			set(options[next].first)
			setValue(v, label())
		}
		v.row.setOnClickListener { step(1) }
		v.row.setOnKeyListener { _, keyCode, event ->
			val direction = when (keyCode) {
				KeyEvent.KEYCODE_DPAD_LEFT -> -1
				KeyEvent.KEYCODE_DPAD_RIGHT -> 1
				else -> return@setOnKeyListener false
			}
			if (event.action == KeyEvent.ACTION_DOWN) step(direction)
			true
		}
	}

	private fun resetRow(keys: List<String>) {
		header("")
		action("Reset this section", "Back to how it was when Loltube was new") {
			Menus.show(main, "Reset ${current.label}?", listOf(
				MenuItem("Reset") {
					prefs.reset(keys)
					main.toast("${current.label} reset")
					refresh()
				},
				MenuItem("Cancel") {},
			))
		}
	}

	// ── Home rows: show/hide and move ────────────────────────────────────────────
	private fun homeRows() {
		val known = (HomePage.knownRows + prefs.hiddenRows).distinct()
		if (known.isEmpty()) {
			main.toast("Open Home once, then its rows show up here")
			return
		}
		val order = prefs.rowOrder
		val sorted = known.withIndex().sortedBy { (i, t) -> order.indexOf(t).let { if (it >= 0) it else order.size + i } }.map { it.value }
		val items = ArrayList<MenuItem>()
		for (t in sorted) {
			val hidden = t in prefs.hiddenRows
			items.add(MenuItem(t, if (hidden) "Hidden · OK shows it" else "OK: move or hide", checked = !hidden) { rowMenu(t, sorted) })
		}
		items.add(MenuItem("Put the rows back as YouTube orders them", icon = R.drawable.ic_refresh) {
			prefs.rowOrder = emptyList()
			prefs.hiddenRows = emptyList()
			main.toast("Home rows reset")
			refresh()
		})
		Menus.show(main, "Home rows", items, subtitle = "Changes show the next time Home loads", wide = true, onClose = { refresh() })
	}

	private fun rowMenu(title: String, sorted: List<String>) {
		val hidden = title in prefs.hiddenRows
		fun move(delta: Int) {
			val list = sorted.toMutableList()
			val i = list.indexOf(title)
			val j = i + delta
			if (i >= 0 && j >= 0 && j < list.size) {
				list[i] = list[j]
				list[j] = title
				prefs.rowOrder = list
			}
			homeRows()
		}
		Menus.show(main, title, listOf(
			MenuItem(if (hidden) "Show this row" else "Hide this row") {
				prefs.hiddenRows = if (hidden) prefs.hiddenRows - title else prefs.hiddenRows + title
				homeRows()
			},
			MenuItem("Move up") { move(-1) },
			MenuItem("Move down") { move(1) },
			MenuItem("To the top") {
				prefs.rowOrder = listOf(title) + sorted.filter { it != title }
				homeRows()
			},
		))
	}
}
