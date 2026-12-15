package app.loltube.tv.ui

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import app.loltube.tv.BuildConfig
import app.loltube.tv.MainActivity
import app.loltube.tv.Prefs
import app.loltube.tv.R
import app.loltube.tv.UpdateServer
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.SponsorBlock

/** Settings, one section under the other; each section can be put back as it was. */
class SettingsPage(main: MainActivity) : Page(main) {
	override val navId = "settings"
	private val prefs: Prefs get() = main.prefs
	private val frame = FrameLayout(main)
	override val view: View get() = frame
	private val scroll = TvScrollView(main)
	private val list = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(40), Theme.dp(30), Theme.dp(60), Theme.dp(160))
	}
	private val entries = ArrayList<View>()

	init {
		scroll.addView(list, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		frame.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
	}

	override fun onShow() = build()

	override fun onAccountChanged() {
		if (main.page === this) build()
	}

	override fun focusFirst(): Boolean = entries.firstOrNull()?.requestFocus() == true

	/** Builds the page again (values changed) and keeps the selection where it was. */
	private fun rebuild() {
		val index = entries.indexOf(main.currentFocus)
		build()
		if (index >= 0) entries.getOrNull(index)?.requestFocus()
	}

	private fun build() {
		list.removeAllViews()
		entries.clear()
		list.addView(Theme.text(main, "Settings", 30f, Theme.TEXT, Theme.display))

		section("Account")
		if (Auth.signedIn) {
			entry("Signed in", Auth.name.ifEmpty { "Your YouTube account" }, Auth.handle, R.drawable.ic_person) { main.accountMenu() }
		} else {
			entry("Sign in to YouTube", "", "Your subscriptions, Home and history", R.drawable.ic_person) { main.signIn() }
		}

		section("Playback", Prefs.PLAYBACK_KEYS)
		choice("Picture quality", "The tallest picture to play. 4K needs a fast connection.", prefs.maxHeight,
			listOf(0 to "Best this TV plays", 2160 to "4K (2160p)", 1440 to "1440p", 1080 to "1080p", 720 to "720p", 480 to "480p"), R.drawable.ic_tune) { prefs.maxHeight = it }
		choice("Video format", "Auto picks what the TV's video chip plays best (AV1, VP9 or H.264).", prefs.codec,
			listOf("auto" to "Auto", "vp09" to "VP9", "av01" to "AV1", "avc1" to "H.264 (most compatible)"), R.drawable.ic_movie) { prefs.codec = it }
		toggle("Keep the chosen quality", "Don't drop to a lower picture when the network is slow", prefs.keepQuality) { prefs.keepQuality = it }
		toggle("HDR", "HDR videos in HDR when the TV supports it", prefs.hdr) { prefs.hdr = it }
		choice("Speed", "", prefs.speed, listOf(50, 75, 100, 125, 150, 175, 200).map { it to (if (it == 100) "Normal" else "${it / 100.0}×") }, R.drawable.ic_forward) { prefs.speed = it }
		toggle("Subtitles", "Show subtitles when the video has them", prefs.captions) { prefs.captions = it }
		choice("Subtitle language", "Used when the video has it", prefs.captionLang,
			listOf("" to "The video's own", "en" to "English", "sv" to "Svenska", "de" to "Deutsch", "fr" to "Français", "es" to "Español", "no" to "Norsk", "da" to "Dansk", "fi" to "Suomi"),
			R.drawable.ic_subtitles) { prefs.captionLang = it }
		choice("Subtitle size", "", prefs.captionSize, listOf(75, 100, 125, 150, 200).map { it to "$it %" }, R.drawable.ic_subtitles) { prefs.captionSize = it }
		toggle("Play the next video", "When a video ends, the next one starts after a countdown", prefs.autoplay) { prefs.autoplay = it }
		choice("Countdown", "", prefs.autoplaySeconds, listOf(0, 5, 8, 10, 15).map { it to (if (it == 0) "None" else "$it seconds") }, R.drawable.ic_next) { prefs.autoplaySeconds = it }
		choice("Skip step", "LEFT and RIGHT jump this far", prefs.seekSeconds, listOf(5, 10, 15, 30, 60).map { it to "$it seconds" }, R.drawable.ic_forward) { prefs.seekSeconds = it }

		section("SponsorBlock & DeArrow", Prefs.SB_KEYS)
		toggle("SponsorBlock", "Skips sponsor reads and more, marked by other viewers", prefs.sponsorBlock) { prefs.sponsorBlock = it }
		if (prefs.sponsorBlock) {
			for ((cat, label) in SponsorBlock.CATEGORIES) {
				choice(label, "", prefs.sbMode(cat), listOf("skip" to "Skip", "show" to "Show on the timeline", "off" to "Off"), R.drawable.ic_next) { prefs.setSbMode(cat, it) }
			}
			toggle("Say when something was skipped", "", prefs.sbToast) { prefs.sbToast = it }
		}
		toggle("DeArrow titles", "Honest titles chosen by viewers instead of clickbait", prefs.deArrow) { prefs.deArrow = it }

		section("Look & Home", Prefs.LOOK_KEYS)
		choice("Start in", "", prefs.startPage, listOf("home" to "Home", "subscriptions" to "Subscriptions", "newest" to "Newest uploads"), R.drawable.ic_home) { prefs.startPage = it }
		choice("Card size", "", prefs.cardSize, listOf(0 to "Small", 1 to "Medium", 2 to "Large", 3 to "Huge"), R.drawable.ic_library) {
			prefs.cardSize = it
			main.toast("Open the page again to see the new size")
		}
		choice("Selected card grows", "", prefs.focusZoom, listOf(100 to "Not at all", 104 to "A little", 108 to "Some", 114 to "More", 120 to "A lot"), R.drawable.ic_library) { prefs.focusZoom = it }
		toggle("Clock", "In the top right corner", prefs.showClock) {
			prefs.showClock = it
			main.applyLook()
		}
		toggle("Hide Shorts", "No Shorts on Home, in subscriptions and in search", prefs.hideShorts) { prefs.hideShorts = it }
		toggle("Banner on Home", "The big picture of a recommended video at the top of Home", prefs.hero) { prefs.hero = it }
		toggle("Previews", "A preview of the selected video plays in its card after a moment", prefs.previews) { prefs.previews = it }
		if (prefs.previews) {
			choice("Preview starts after", "", prefs.previewDelay, listOf(2, 3, 5, 8, 12).map { it to "$it seconds" }, R.drawable.ic_play) { prefs.previewDelay = it }
			toggle("Previews with sound", "", prefs.previewSound) { prefs.previewSound = it }
		}
		entry("Home rows", "${HomePage.knownRows.size} rows · ${prefs.hiddenRows.size} hidden", "Move rows up or down, hide or show them", R.drawable.ic_sort) { homeRows() }

		section("Updates & apps")
		entry("Check for updates", "You have ${BuildConfig.VERSION_NAME}", "From Li'Server, or GitHub when Li'Server can't be reached", R.drawable.ic_download) { main.checkUpdates() }
		toggle("Update automatically", "Look for a new Loltube when it starts", prefs.autoUpdate) { prefs.autoUpdate = it }
		entry("Update server", prefs.updateServer.ifEmpty { UpdateServer.base?.removePrefix("https://")?.let { "$it (from Lolflix)" } ?: "Lolflix's, or GitHub" }, "Your Li'Server's address", R.drawable.ic_link) { main.editUpdateServer() }
		entry("Lolflix", "Lolish's Manager", "Jellyfin for Android TV: install, update or open it", R.drawable.ic_movie) {
			main.manageApp("Lolflix", "specula-news/Lolishs_Project", listOf("is.xyz.mpv", "app.lumen.player"), Regex("-(jellyfin|standalone)-release\\.apk$", RegexOption.IGNORE_CASE))
		}
		entry("Loltab", "Lolish's Manager", "Web browser for Android TV, in the Lolish look", R.drawable.ic_link) {
			main.manageApp("Loltab", "specula-news/loltab", listOf("app.loltab.browser"), Regex("^loltab.*\\.apk$", RegexOption.IGNORE_CASE))
		}

		section("Help")
		entry("Send a report to Li'Server", "", "What Loltube saw lately, so problems can be fixed", R.drawable.ic_info) { main.sendReport() }
		entry("About Loltube", "Version ${BuildConfig.VERSION_NAME}", "YouTube for your TV in the Lolish look: no ads, SponsorBlock, DeArrow, 4K", R.drawable.ic_info) {}
	}

	private fun section(title: String, resetKeys: List<String>? = null) {
		val line = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			setPadding(0, Theme.dp(30), 0, Theme.dp(8))
		}
		line.addView(Theme.text(main, title, 20f, Theme.ACCENT, Theme.bold), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		if (resetKeys != null) {
			val reset = Theme.text(main, "Reset this section", 13f, Theme.TEXT2, Theme.medium).apply {
				isFocusable = true
				isClickable = true
				background = Theme.pillBackground()
				setTextColor(Theme.pillColors())
				setPadding(Theme.dp(14), Theme.dp(7), Theme.dp(14), Theme.dp(7))
				setOnClickListener {
					Menus.show(main, "Reset $title?", listOf(
						MenuItem("Reset", "Back to how it was when Loltube was new") {
							prefs.reset(resetKeys)
							main.toast("$title reset")
							rebuild()
						},
						MenuItem("Cancel") {},
					))
				}
			}
			line.addView(reset)
			entries.add(reset)
		}
		list.addView(line)
	}

	private fun entry(label: String, value: String, hint: String, icon: Int, onClick: () -> Unit) {
		val row = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
			isFocusable = true
			isClickable = true
			background = Theme.rowBackground()
			setPadding(Theme.dp(18), Theme.dp(13), Theme.dp(20), Theme.dp(13))
			setOnClickListener { onClick() }
		}
		val colors = Theme.rowColors()
		val faint = Theme.rowColors2()
		if (icon != 0) {
			row.addView(android.widget.ImageView(main).apply {
				setImageResource(icon)
				imageTintList = colors
				isDuplicateParentStateEnabled = true
			}, LinearLayout.LayoutParams(Theme.dp(22), Theme.dp(22)).apply { rightMargin = Theme.dp(16) })
		}
		val texts = LinearLayout(main).apply {
			orientation = LinearLayout.VERTICAL
			isDuplicateParentStateEnabled = true
		}
		texts.addView(Theme.text(main, label, 16f, Theme.TEXT, Theme.medium).apply {
			setTextColor(colors)
			isDuplicateParentStateEnabled = true
		})
		if (hint.isNotEmpty()) texts.addView(Theme.text(main, hint, 12.5f, Theme.TEXT2, lines = 2).apply {
			setTextColor(faint)
			isDuplicateParentStateEnabled = true
			setPadding(0, Theme.dp(3), 0, 0)
		})
		row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		if (value.isNotEmpty()) row.addView(Theme.text(main, value, 15f, Theme.TEXT2, Theme.bold).apply {
			setTextColor(faint)
			isDuplicateParentStateEnabled = true
			gravity = Gravity.END
			setPadding(Theme.dp(16), 0, 0, 0)
		}, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		list.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = Theme.dp(6) })
		entries.add(row)
	}

	private fun toggle(label: String, hint: String, on: Boolean, set: (Boolean) -> Unit) {
		entry(label, if (on) "On" else "Off", hint, if (on) R.drawable.ic_check else 0) {
			set(!on)
			rebuild()
		}
	}

	private fun <T> choice(label: String, hint: String, current: T, options: List<Pair<T, String>>, icon: Int, set: (T) -> Unit) {
		val shown = options.firstOrNull { it.first == current }?.second ?: current.toString()
		entry(label, shown, hint, icon) {
			Menus.show(main, label, options.map { (value, text) ->
				MenuItem(text, checked = value == current) {
					set(value)
					rebuild()
				}
			}, subtitle = hint)
		}
	}

	/** Settings › Home rows: show/hide and move. */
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
			rebuild()
		})
		Menus.show(main, "Home rows", items, subtitle = "Changes show the next time Home loads", wide = true)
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
