package app.loltube.tv.ui

import android.content.res.ColorStateList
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
import app.loltube.tv.LiSync
import app.loltube.tv.MainActivity
import app.loltube.tv.Net
import app.loltube.tv.OurApp
import app.loltube.tv.OurApps
import app.loltube.tv.Prefs
import app.loltube.tv.R
import app.loltube.tv.Release
import app.loltube.tv.UpdateServer
import app.loltube.tv.cast.Casting
import app.loltube.tv.yt.Auth
import app.loltube.tv.yt.Discover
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
		setPadding(Theme.dp(18), Theme.dp(main.pageTopDp(18)), Theme.dp(10), Theme.dp(48))
		clipChildren = false
		clipToPadding = false
	}
	private val navRows = LinkedHashMap<Section, View>()

	private val contentScroll = TvScrollView(main)
	private val content = LinearLayout(main).apply {
		orientation = LinearLayout.VERTICAL
		setPadding(Theme.dp(18), Theme.dp(main.pageTopDp(18)), Theme.dp(44), Theme.dp(80))
	}
	private val sectionTitle = Theme.text(main, "", 22f, Theme.TEXT, Theme.bold).apply { setPadding(Theme.dp(14), 0, 0, 0) }
	private val sectionAbout = Theme.text(main, "", 13.5f, Theme.TEXT2, lines = 2).apply { setPadding(Theme.dp(14), Theme.dp(4), 0, Theme.dp(8)) }
	private val rows = LinearLayout(main).apply { orientation = LinearLayout.VERTICAL }

	private var current = Section.entries.firstOrNull { it.name == lastSection } ?: Section.PLAYBACK
	private var pendingSection: Section? = null

	private enum class Section(val label: String, val icon: Int, val group: String?, val about: String) {
		ACCOUNT("Account", R.drawable.ic_person, null, "Your YouTube sign-in"),
		LISERVER("Cloud (Li'Server)", R.drawable.ic_cloud, null, "Your settings in the cloud on your Li'Server: what was saved and when, and sync all your apps at once"),
		COLOURS("Colours & text", R.drawable.ic_cat_palette, "Appearance", "Accent colour and text size"),
		CARDS("Cards", R.drawable.ic_cat_stack, "Appearance", "Card size, where the title goes, what the cards show"),
		LAYOUT("Top bar & layout", R.drawable.ic_tune, "Appearance", "Top bar size and the space under it, menu on top or at the side, its pages, the background"),
		HOME("Home & previews", R.drawable.ic_home, "Appearance", "The banner, previews and the rows on Home"),
		PLAYBACK("Playback", R.drawable.ic_play, "Watching", "Picture quality, format, speed and the next video"),
		SUBTITLES("Subtitles & audio", R.drawable.ic_subtitles, "Watching", "Subtitles, their language and size"),
		PHONE("Play from the phone", R.drawable.ic_phone, "Watching", "The Cast button of the YouTube app plays here"),
		SPONSOR("SponsorBlock & DeArrow", R.drawable.ic_next, "Watching", "Skip sponsor reads and more; honest titles"),
		UPDATES("Updates & about", R.drawable.ic_refresh, "More", "Version, updates, Lolish's Manager and reports"),
	}

	/** A look setting changed: the screens are built again when you leave Settings (or with "Apply now"). */
	private var lookChanged = false

	private fun look(change: () -> Unit) {
		change()
		lookChanged = true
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
		if (lookChanged) {
			lookChanged = false
			// After the next page has opened, so Loltube comes back on that page with the new look.
			main.overlay().post {
				val next = main.page?.navId?.takeIf { it.isNotEmpty() && it != "settings" }
				main.restartUi(next)
			}
		}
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

	override fun atLeftEdge(focus: View): Boolean = nav.findFocus() != null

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
		lastSection = section.name
		pendingSection = section
		for ((key, row) in navRows) row.isSelected = key == section
		sectionTitle.text = section.label
		sectionAbout.text = "${section.about}  ·  ◀ ▶ change a value  ·  BACK = back to the list"
		rows.removeAllViews()
		when (section) {
			Section.ACCOUNT -> buildAccount()
			Section.LISERVER -> buildLiServer()
			Section.COLOURS -> buildColours()
			Section.CARDS -> buildCards()
			Section.LAYOUT -> buildLayout()
			Section.HOME -> buildHome()
			Section.PLAYBACK -> buildPlayback()
			Section.SUBTITLES -> buildSubtitles()
			Section.PHONE -> buildPhone()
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

	// ── Cloud (Li'Server): your settings there, what was saved and when, sync all your apps ─────────────
	private fun buildLiServer() {
		val host = LiSync.base()?.removePrefix("https://")
		if (LiSync.trying) {
			header("Trying")
			action(
				"Trying ${LiSync.tryingName}'s settings",
				"Yours are kept on this TV and automatic sync is paused: nothing is saved as yours meanwhile",
				"Go back",
			) { tryingMenu() }
		}
		header("Account")
		action(
			"Li'Server address",
			if (LiSync.address.isEmpty()) "The Li'Server your updates come from (Lolflix's, or Settings › Updates)" else "Typed here",
			host ?: "Not set",
		) { editLiAddress() }
		if (LiSync.signedIn) {
			action("Account", "${LiSync.user} on ${host ?: "your Li'Server"}", "Sign out") {
				Menus.show(main, "Sign out of Li'Server?", listOf(
					MenuItem("Sign out", "Your settings stay on this TV; they are no longer synced") {
						main.background({ LiSync.signOut() }) {
							main.toast("Signed out of Li'Server")
							refresh()
						}
					},
					MenuItem("Cancel") {},
				))
			}
		} else {
			action("Account", "Not signed in · OK signs in with your Li'Server user name and password", "Sign in") { liSignIn { chooseWhere() } }
		}

		header("Sync")
		action(
			"Sync automatically",
			"On: saved a few seconds after each change, and a newer copy from another TV is taken when LolTube starts. Off: this TV only.",
			if (LiSync.onServer) "On" else "Off",
		) {
			when {
				LiSync.onServer -> {
					LiSync.keepLocal()
					main.toast("Sync is off: your settings stay on this TV")
					refresh()
				}
				!LiSync.signedIn -> liSignIn { keepOnServer() }
				else -> keepOnServer()
			}
		}
		info("Saved from this TV", "The last time this TV saved its settings to the cloud", LiSync.format(LiSync.savedFromHereAt))
		val remote = LiSync.lastRemote
		val remoteRow = row(
			"Newest copy on Li'Server",
			when {
				!LiSync.signedIn -> "Sign in to see it"
				remote == null -> "Asking Li'Server… (OK asks again)"
				remote.settings == null -> "Nothing saved there yet (OK asks again)"
				else -> "Saved from ${remote.device.ifBlank { "a TV" }} (OK asks again)"
			},
		)
		setValue(remoteRow, when {
			!LiSync.signedIn -> ""
			remote == null -> "…"
			remote.settings == null -> "None yet"
			else -> LiSync.format(remote.saved * 1000)
		})
		remoteRow.row.setOnClickListener { askCloud(force = true) }
		remoteRow.row.setOnKeyListener { _, keyCode, _ -> keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT }
		info("Loaded on this TV", "The last time this TV took the copy from the cloud", LiSync.format(LiSync.loadedHereAt))
		info("What is synced", "Look, cards, top bar & layout, Home rows, playback, subtitles, SponsorBlock & DeArrow", "${LiSync.syncedCount()} settings")
		note("Never synced: your YouTube sign-in, passwords, search history and the update server. Every Li'Server user has their own copy.")

		header("Now")
		if (LiSync.signedIn) {
			action("Save to cloud now", "Replaces the copy on Li'Server with this TV's settings") {
				main.toast("Saving…")
				main.background({ LiSync.upload() }, fail = { e -> main.toast(e.message ?: "Couldn't save") }) {
					main.toast("Saved")
					if (main.page === this) refresh()
				}
			}
			action("Load from cloud", "Replaces this TV's settings with the copy on Li'Server (asks first)") { loadFromServer() }
		}
		action("Sync all my apps now", "LolTube, Lolflix and Loltab each save their changes, or take a newer copy from the cloud") { syncAll() }

		header("Share")
		if (LiSync.signedIn) {
			action(
				"Share my settings",
				if (LiSync.sharing) {
					"Shared since ${LiSync.format(LiSync.sharedAt)} · everyone with an account on ${host ?: "your Li'Server"} can try them · OK stops sharing"
				} else {
					"Let everyone with an account on ${host ?: "your Li'Server"} try your look and settings (never your sign-ins)"
				},
				if (LiSync.sharing) "On" else "Off",
			) { toggleShare() }
			action("Try someone's settings", "The look and settings others share on your Li'Server; you can go back to your own") { trySomeone() }
			note("Never shared: your YouTube sign-in, passwords, servers, search history and this TV's picture settings (size, codec, HDR).")
			askShare()
		} else {
			action("Share my settings", "Sign in to Li'Server first", "Sign in") { liSignIn() }
		}
		if (LiSync.signedIn) askCloud(force = false)
	}

	/** Whether Li'Server still has your shared copy (once when Cloud opens, at most every 30 s). */
	private fun askShare() {
		if (System.currentTimeMillis() - LiSync.shareCheckedAt < 30_000) return
		val before = LiSync.sharing to LiSync.sharedAt
		main.background({ LiSync.shareState() }, fail = {}) {
			if ((LiSync.sharing to LiSync.sharedAt) != before && main.page === this && current == Section.LISERVER) refresh()
		}
	}

	private fun toggleShare() {
		if (LiSync.sharing) {
			Menus.show(main, "Stop sharing your settings?", listOf(
				MenuItem("Stop sharing", "Others can no longer try them; whoever is trying them keeps them until they go back") {
					main.background({ LiSync.stopSharing() }, fail = { e -> main.toast(e.message ?: "Couldn't stop sharing") }) {
						main.toast("Your settings are no longer shared")
						if (main.page === this && current == Section.LISERVER) refresh()
					}
				},
				MenuItem("Cancel") {},
			))
			return
		}
		if (LiSync.trying) {
			main.toast("Go back to your own settings or keep ${LiSync.tryingName}'s first")
			return
		}
		Menus.show(main, "Share your settings?", listOf(
			MenuItem("Share them", "Your look, cards, layout, Home rows, playback, subtitles and SponsorBlock choices") {
				main.toast("Sharing…")
				main.background({ LiSync.shareNow() }, fail = { e -> main.toast(e.message ?: "Couldn't share") }) {
					main.toast("Shared: everyone on your Li'Server can try them")
					if (main.page === this && current == Section.LISERVER) refresh()
				}
			},
			MenuItem("Cancel") {},
		), body = "Everyone with an account on your Li'Server can try them and go back to their own. While shared, the copy follows your changes. Never shared: your YouTube sign-in, passwords, servers, search history and this TV's picture settings.")
	}

	private fun trySomeone() {
		main.background({ LiSync.sharedCopies() }, fail = { e -> main.toast(e.message ?: "Li'Server couldn't be reached") }) { all ->
			val others = all.filter { !it.mine }
			if (others.isEmpty()) {
				main.toast(if (all.isEmpty()) "Nobody shares their LolTube settings yet" else "Only you share your LolTube settings so far")
				return@background
			}
			Menus.show(main, "Try someone's settings", others.map { copy ->
				MenuItem(copy.name, "Shared ${LiSync.format(copy.saved * 1000)} · ${copy.keys} settings") { confirmTry(copy) }
			} + MenuItem("Cancel") {})
		}
	}

	private fun confirmTry(copy: LiSync.SharedCopy) {
		Menus.show(main, "Try ${copy.name}'s settings?", listOf(
			MenuItem("Try them", if (LiSync.trying) "Your own stay kept on this TV" else "Yours are kept on this TV; Settings › Cloud brings them back") {
				main.toast("Loading ${copy.name}'s settings…")
				main.background({ LiSync.trySettings(copy) }, fail = { e -> main.toast(e.message ?: "Couldn't load them") }) {}
			},
			MenuItem("Cancel") {},
		), body = "LolTube starts its screens again with their look and settings. Your sign-ins, servers and this TV's picture settings stay as they are, and nothing is saved as yours until you choose Keep them.")
	}

	private fun tryingMenu() {
		val name = LiSync.tryingName
		Menus.show(main, "Trying $name's settings", listOf(
			MenuItem("Go back to my own", "Your settings as they were before you tried $name's") {
				main.background({ LiSync.goBackToOwn() }, fail = { e -> main.toast(e.message ?: "Couldn't bring them back") }) {}
			},
			MenuItem("Keep them", "They become your settings" + if (LiSync.onServer) " and are saved as yours on Li'Server" else "") {
				main.background({ LiSync.keepTried() }, fail = { e -> main.toast(e.message ?: "Couldn't keep them") }) {
					main.toast("$name's settings are yours now")
					if (main.page === this && current == Section.LISERVER) refresh()
				}
			},
			MenuItem("Cancel") {},
		))
	}

	/** A row that only shows something. */
	private fun info(title: String, detail: String, value: String) {
		val v = row(title, detail)
		setValue(v, value)
		v.row.setOnKeyListener { _, keyCode, _ -> keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT }
	}

	/** What the cloud has (once when Cloud opens, again with OK): the rows show its date and device. */
	private fun askCloud(force: Boolean) {
		if (!force && LiSync.lastRemote != null && System.currentTimeMillis() - LiSync.lastRemoteAt < 30_000) return
		main.background({ LiSync.fetch() }, fail = { e -> if (force) main.toast(e.message ?: "Li'Server couldn't be reached") }) {
			if (main.page === this && current == Section.LISERVER) refresh()
		}
	}

	/** Sync this app now and ask Lolflix and Loltab to do the same. */
	private fun syncAll() {
		main.toast("Syncing…")
		LiSync.askOtherApps(main)
		main.background({ LiSync.smartSync() }, fail = { e -> main.toast("LolTube: ${e.message ?: "couldn't sync"}") }) { what ->
			main.toast("LolTube: $what · Lolflix and Loltab were asked to sync too")
			if (main.page === this && current == Section.LISERVER) refresh()
		}
	}

	private fun editLiAddress() {
		Menus.input(
			main, "Li'Server address", "https://your-server:5000", LiSync.address,
			"Leave it empty to use the Li'Server your updates come from. Changing it signs you out of the old one.",
		) { typed ->
			if (typed.isNotEmpty() && UpdateServer.httpsBase(typed) == null) {
				main.toast("Use an https address, like https://example.com:5000")
			} else {
				LiSync.setAddress(typed)
				main.background({ main.refreshServer() }, fail = {}) { refresh() }
			}
		}
	}

	/** User name, then password; [then] runs once signed in. */
	private fun liSignIn(then: (() -> Unit)? = null) {
		main.background({ main.refreshServer() }, fail = {}) {
			if (LiSync.base() == null) {
				main.toast("Set your Li'Server's address first")
				editLiAddress()
				return@background
			}
			Menus.input(main, "Li'Server user name", "User name", LiSync.user, "Your user on ${LiSync.base()?.removePrefix("https://")}") { name ->
				if (name.isEmpty()) return@input
				Menus.input(main, "Password for $name", "Password", "", "Typed with the remote; it is only sent to your Li'Server.", password = true) { pass ->
					if (pass.isEmpty()) return@input
					main.toast("Signing in…")
					main.background({ LiSync.signIn(name, pass) }, fail = { e -> main.toast(e.message ?: "Couldn't sign in") }) { who ->
						main.toast("Signed in to Li'Server as $who")
						refresh()
						then?.invoke()
					}
				}
			}
		}
	}

	private fun chooseWhere() {
		val user = LiSync.user
		Menus.show(main, "Where your settings are kept", listOf(
			MenuItem("On this TV only", "Nothing is saved on Li'Server", checked = !LiSync.onServer) {
				LiSync.keepLocal()
				refresh()
			},
			MenuItem(
				if (LiSync.signedIn) "On Li'Server ($user)" else "On Li'Server",
				if (LiSync.signedIn) "The same settings on every TV where you sign in as $user" else "Sign in to Li'Server first",
				checked = LiSync.onServer,
			) {
				if (!LiSync.signedIn) liSignIn { keepOnServer() } else keepOnServer()
			},
		))
	}

	/** Switching to Li'Server: when it already has settings for you (from another TV), you choose which to keep. */
	private fun keepOnServer() {
		main.background({ LiSync.fetch() }, fail = { e -> main.toast(e.message ?: "Li'Server couldn't be reached") }) { remote ->
			if (remote.settings == null) {
				main.background({
					LiSync.keepOnServer()
					LiSync.upload()
				}) {
					main.toast("Your settings are now kept on Li'Server")
					refresh()
				}
				return@background
			}
			val from = listOf(remote.device, if (remote.saved > 0) java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT).format(java.util.Date(remote.saved * 1000)) else "")
				.filter { it.isNotBlank() }.joinToString(", ")
			Menus.show(main, "Li'Server already has settings for ${LiSync.user}", listOf(
				MenuItem("Use the ones on Li'Server", "This TV's settings are replaced") {
					main.background({
						LiSync.keepOnServer()
						LiSync.apply(remote)
					}) {}
				},
				MenuItem("Keep this TV's and save them there", "The ones on Li'Server are replaced") {
					main.background({
						LiSync.keepOnServer()
						LiSync.upload()
					}) {
						main.toast("This TV's settings are saved on Li'Server")
						refresh()
					}
				},
				MenuItem("Cancel") {},
			), subtitle = if (from.isEmpty()) "" else "Saved from $from")
		}
	}

	private fun loadFromServer() {
		main.background({ LiSync.fetch() }, fail = { e -> main.toast(e.message ?: "Li'Server couldn't be reached") }) { remote ->
			if (remote.settings == null) {
				main.toast("Li'Server has no settings saved for ${LiSync.user} yet")
				return@background
			}
			Menus.show(main, "Load the copy from the cloud?", listOf(
				MenuItem("Load it", "This TV's settings are replaced; LolTube starts its screens again with them") {
					main.background({ LiSync.apply(remote) }, fail = { e -> main.toast(e.message ?: "Couldn't load it") }) {
						main.toast("Loaded the copy from " + LiSync.format(remote.saved * 1000))
					}
				},
				MenuItem("Cancel") {},
			), subtitle = "Saved " + (if (remote.saved > 0) LiSync.format(remote.saved * 1000) else "on Li'Server") +
				(if (remote.device.isNotBlank()) " from ${remote.device}" else ""))
		}
	}

	private fun applyRow() {
		header("")
		action("Apply now", "Look changes are otherwise applied when you leave Settings") {
			lookChanged = false
			main.restartUi("settings")
		}
	}

	private fun buildColours() {
		header("Colour")
		stepper("Accent colour", "Buttons, rings and highlights", Prefs.ACCENTS.mapIndexed { i, a -> i to a.first }, { prefs.accent }) { v -> look { prefs.accent = v } }
		header("Text")
		stepper("Text size", "All text in Loltube", listOf(90, 100, 110, 120, 130).map { it to "$it%" }, { prefs.textScale }) { v -> look { prefs.textScale = v } }
		applyRow()
		resetRow(listOf("accent", "textScale"))
	}

	private fun buildCards() {
		header("Size and shape")
		stepper("Card size", "How big the video cards are", listOf(0 to "Small", 1 to "Medium", 2 to "Large", 3 to "Huge"), { prefs.cardSize }) { v -> look { prefs.cardSize = v } }
		stepper("Card size on Newest uploads", "Its own size, or the same as above (hold OK on a card there to change it too)", listOf(-1 to "Same as above", 0 to "Small", 1 to "Medium", 2 to "Large", 3 to "Huge"), { prefs.pageCardSize("newest") }) { v -> look { prefs.setPageCardSize("newest", v) } }
		stepper("Corners", "", listOf(0 to "Square", 6 to "Slightly round", 12 to "Round", 20 to "Very round"), { prefs.cardRadius }) { v -> look { prefs.cardRadius = v } }
		stepper("Selected card grows", "", listOf(100 to "Not at all", 104 to "A little", 110 to "Some", 116 to "More", 122 to "A lot"), { prefs.focusZoom }) { v -> look { prefs.focusZoom = v } }
		toggle("Selected card is animated", "Off: it only grows", { prefs.shine }) { v ->
			prefs.shine = v
			Theme.motion(main, prefs)
		}
		stepper("Animation", "", Shine.STYLES.mapIndexed { i, s -> i to s.name }, { prefs.shineStyle }, about = { Shine.STYLES.getOrNull(prefs.shineStyle)?.about.orEmpty() }) { v ->
			prefs.shineStyle = v
			Theme.motion(main, prefs)
		}
		stepper("Animation speed", "To see them: hold OK on a video card, then Animation…", Shine.SPEEDS.mapIndexed { i, s -> i to s }, { prefs.shineSpeed }) { v ->
			prefs.shineSpeed = v
			Theme.motion(main, prefs)
		}
		stepper("Ring around the selected card", "", listOf(2 to "Thin", 4 to "Normal", 6 to "Thick"), { prefs.ringWidth }) { v -> look { prefs.ringWidth = v } }
		header("What the cards show")
		stepper("Title", "On the picture (like Lolflix) or below it", listOf("on" to "On the picture", "under" to "Below the picture"), { prefs.cardText }) { v -> look { prefs.cardText = v } }
		toggle("Channel name", "", { prefs.cardChannel }) { v -> look { prefs.cardChannel = v } }
		toggle("Views and when it was uploaded", "", { prefs.cardInfo }) { v -> look { prefs.cardInfo = v } }
		toggle("Length of the video", "", { prefs.cardDuration }) { v -> look { prefs.cardDuration = v } }
		toggle("Hide Shorts", "No Shorts on Home, in subscriptions and in search", { prefs.hideShorts }) { v -> look { prefs.hideShorts = v } }
		applyRow()
		resetRow(listOf("cardSize", "cardRadius", "focusZoom", "shine", "shineStyle", "shineSpeed", "ringWidth", "cardText", "cardChannel", "cardInfo", "cardDuration", "hideShorts"))
	}

	private fun buildLayout() {
		header("Top bar")
		stepper("Top bar size", "How thick the top bar is (or how wide the sidebar), with its icons and names", listOf(0 to "Slim", 1 to "Small", 2 to "Medium", 3 to "Large"), { prefs.navSize }) { v -> look { prefs.navSize = v } }
		stepper("Space under the top bar", "The empty space between the menu and the page", listOf(0 to "None", 1 to "Small", 2 to "Normal"), { prefs.pageGap }) { v -> look { prefs.pageGap = v } }
		stepper("Menu position", "Buttons on top (like Lolflix), or a sidebar on the left", listOf("top" to "Top", "left" to "Left"), { prefs.navPosition }) { v -> look { prefs.navPosition = v } }
		toggle("Names next to the icons", "Off: icons only (Search, Settings and the account are always icons on top)", { prefs.navLabels }) { v -> look { prefs.navLabels = v } }
		action("Pages in the menu", "Move them, or hide the ones you don't use", "${prefs.navOrder.size - prefs.navHidden.size} shown") { menuPages() }
		stepper("Start in", "The page Loltube opens on", listOf("home" to "Home", "subscriptions" to "Subscriptions", "newest" to "Newest uploads", "library" to "Library"), { prefs.startPage }) { prefs.startPage = it }
		toggle("Clock", "In the menu", { prefs.showClock }) {
			prefs.showClock = it
			main.applyLook()
		}
		header("Pages")
		toggle("The selected video behind the page", "Its picture, faded, behind Home and the other pages", { prefs.backdrop }) { v -> look { prefs.backdrop = v } }
		stepper("How strongly", "", listOf(20 to "Faint", 32 to "Light", 42 to "Normal", 60 to "Strong"), { prefs.backdropStrength }) { v -> look { prefs.backdropStrength = v } }
		stepper("Space between rows", "", listOf(0 to "Compact", 1 to "Normal", 2 to "Roomy"), { prefs.rowSpacing }) { v -> look { prefs.rowSpacing = v } }
		applyRow()
		resetRow(listOf("navPosition", "navSize", "pageGap", "navLabels", "navOrder", "navHidden", "startPage", "showClock", "backdrop", "backdropStrength", "rowSpacing"))
	}

	private fun buildHome() {
		header("Banner")
		toggle("Banner on Home", "The big picture of a recommended video at the top of Home", { prefs.hero }) { v -> look { prefs.hero = v } }
		stepper("Banner size", "", listOf(0 to "Small", 1 to "Medium", 2 to "Large"), { prefs.bannerSize }) { v -> look { prefs.bannerSize = v } }
		stepper("Next video in the banner", "", listOf(0 to "Only when you press ◀ ▶", 5 to "Every 5 s", 10 to "Every 10 s", 20 to "Every 20 s"), { prefs.bannerSeconds }) { prefs.bannerSeconds = it }
		header("Previews")
		toggle("Preview a video when its card stays selected", "Plays in a box under the row. Down selects it: Left or Right starts moving it, holding OK changes its size, OK or Back keeps it so for every preview. Down goes back to it; then OK: full screen, Back: close.", { prefs.previews }) {
			prefs.previews = it
			refresh()
		}
		if (prefs.previews) {
			stepper("Preview starts after", "", listOf(1, 2, 3, 4, 5, 6, 8, 10, 15).map { it to (if (it == 1) "1 second" else "$it seconds") }, { prefs.previewDelay }) { prefs.previewDelay = it }
			toggle("Sound in previews", "", { prefs.previewSound }) { prefs.previewSound = it }
			stepper("Preview box size", if (prefs.previewWidth > 0) "You set your own size: that is used" else "", listOf(0 to "As my cards", 1 to "A little bigger than my cards", 2 to "As big as there is room for"), { prefs.previewSize }) { prefs.previewSize = it }
			if (prefs.previewX >= 0) action("Put the preview back under the row", "Now every preview opens in the place and size you gave it") {
				prefs.previewX = -1
				prefs.previewY = -1
				prefs.previewWidth = -1
				main.toast("Previews open under the row again")
				refresh()
			}
		}
		header("When somebody is live")
		toggle("Friends on your streaming page", "A small window with their stream comes up. OK: full screen, Back: close. LIVE in the menu shows who is live. Needs your Li'Server.", { prefs.liveFriends }) {
			prefs.liveFriends = it
			app.loltube.tv.LiveNow.again()
		}
		toggle("Channels you subscribe to", "The same for YouTube: once for each live video", { prefs.liveChannels }) {
			prefs.liveChannels = it
			app.loltube.tv.LiveNow.again()
		}
		val quiet = app.loltube.tv.LiveNow.quiet().sorted()
		if (quiet.isNotEmpty()) action("Channels that don't pop up", "OK: choose one to have it pop up again", "${quiet.size}") {
			Menus.show(main, "Channels that don't pop up", quiet.map { name ->
				MenuItem(name, "Let it pop up again") {
					app.loltube.tv.LiveNow.setQuiet(name, false)
					refresh()
				}
			})
		}
		header("Rows")
		val rows = (HomePage.knownRows + prefs.hiddenRows).distinct()
		val hiddenRow = HomePage.hiddenIn(prefs)
		action("Home rows", "Move rows up or down, hide or show them", "${rows.count { !hiddenRow(it) }} shown · ${rows.count { hiddenRow(it) }} hidden") { homeRows() }
		action("Discovery", "The newest videos of popular channels, from the last ${Discover.DAYS} days, under Recommended: choose the subjects",
			Discover.TOPICS.filter { it.key !in prefs.discoverOff }.joinToString(" · ") { it.name }.ifEmpty { "Off" }) { discovery() }
		val gone = prefs.hiddenChannels
		action("Hidden channels", if (gone.isEmpty()) "Hold OK on a video, then Don't show this channel" else "OK: choose one to see it again", if (gone.isEmpty()) "None" else "${gone.size}") { if (gone.isNotEmpty()) hiddenChannels() }
		applyRow()
		resetRow(Prefs.HOME_KEYS)
	}

	/** Settings › Layout & menu › Pages in the menu: order and visibility. */
	private fun menuPages() {
		val names = mapOf("home" to "Home", "subscriptions" to "Subscriptions", "newest" to "Newest uploads", "library" to "Library")
		val order = (prefs.navOrder + names.keys).distinct().filter { it in names }
		val items = ArrayList<MenuItem>()
		for (id in order) {
			val hidden = id in prefs.navHidden
			items.add(MenuItem(names[id] ?: id, if (hidden) "Hidden · OK: show or move" else "OK: move or hide", checked = !hidden) { pageMenu(id, order, names) })
		}
		items.add(MenuItem("Put the menu back as it was", icon = R.drawable.ic_refresh) {
			look {
				prefs.navOrder = emptyList()
				prefs.navHidden = emptyList()
			}
			main.toast("Menu reset")
			refresh()
		})
		Menus.show(main, "Pages in the menu", items, subtitle = "Search, Settings and your account are always there", wide = true, onClose = { refresh() })
	}

	private fun pageMenu(id: String, order: List<String>, names: Map<String, String>) {
		val hidden = id in prefs.navHidden
		fun move(delta: Int) {
			val list = order.toMutableList()
			val i = list.indexOf(id)
			val j = i + delta
			if (i >= 0 && j >= 0 && j < list.size) {
				list[i] = list[j]
				list[j] = id
				look { prefs.navOrder = list }
			}
			menuPages()
		}
		Menus.show(main, names[id] ?: id, listOf(
			MenuItem(if (hidden) "Show it in the menu" else "Hide it from the menu") {
				val shown = order.count { it !in prefs.navHidden }
				if (!hidden && shown <= 1) {
					main.toast("Keep at least one page")
				} else {
					look { prefs.navHidden = if (hidden) prefs.navHidden - id else prefs.navHidden + id }
				}
				menuPages()
			},
			MenuItem("Move left / up") { move(-1) },
			MenuItem("Move right / down") { move(1) },
			MenuItem("First") {
				look { prefs.navOrder = listOf(id) + order.filter { it != id } }
				menuPages()
			},
		))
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

	private fun buildPhone() {
		header("The YouTube app on your phone")
		toggle("Play in LolTube from the phone", "The Cast button of the YouTube app (and YouTube Music) shows this TV", { prefs.cast }) {
			prefs.cast = it
			Casting.again()
			refresh()
		}
		if (!prefs.cast) return
		action("Link a phone with a TV code", "Once for each phone. Then it works from anywhere while LolTube is open.") { main.push(LinkPage(main)) }
		action("Name on the phone", "What the phone calls this TV", prefs.castName) {
			Menus.input(main, "Name on the phone", "LolTube", prefs.castName, "Handy with more than one TV: LolTube bedroom") { typed ->
				prefs.castName = typed
				Casting.again()
				refresh()
			}
		}
		action("Check the Wi-Fi", "Can phones find this TV without a code? Open the Cast list on the phone first") {
			main.toast("Checking…")
			main.background({ Casting.check() }, fail = { main.toast("That didn't work: ${it.message}") }) { c ->
				Menus.show(main, "Phones on the Wi-Fi", listOf(MenuItem("OK") {}, MenuItem("Link a phone with a TV code") { main.push(LinkPage(main)) }), body = when {
					c.asked && c.works -> "A phone has looked for TVs on this Wi-Fi, and this TV answered. Choose ${prefs.castName} on the phone."
					c.works -> "This TV is ready, but no phone has looked for it yet. Open the Cast list on the phone and check again. When it still says this, the Wi-Fi keeps them apart: link the phone with a TV code."
					else -> "This TV doesn't hear phones on the Wi-Fi. Link the phone with a TV code instead: that always works."
				})
				main.quietReport(if (c.asked) "cast-check, asked" else "cast-check", c.details)
			}
		}
		if (Casting.linked) action("Unlink every phone", "They have to be linked again") {
			Menus.show(main, "Unlink every phone?", listOf(
				MenuItem("Unlink", "Their Cast button no longer shows this TV, until it is chosen on the same Wi-Fi or linked again") {
					Casting.forget()
					main.toast("Every phone is unlinked")
					refresh()
				},
				MenuItem("Cancel") {},
			))
		}
		if (Casting.deaf && !Casting.home) note("This TV doesn't let LolTube answer phones on the Wi-Fi: link them with a TV code.")
		else note("On the same Wi-Fi no code is needed: open a video in the YouTube app, press the Cast button and choose ${prefs.castName}. " +
			(if (Casting.home) "LolHome opens LolTube when it is closed." else "LolTube has to be open, unless LolHome is on this TV: then LolHome opens it."))
		note("The TV's own Chromecast is in the same list under the TV's name. That one always opens YouTube's own app.")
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
		managed.clear()
		OurApps.ALL.forEach { managedRow(it) }
		header("Help")
		action("Send a report to Li'Server", "What Loltube saw lately, so problems can be fixed") { main.sendReport() }
		note("Loltube ${BuildConfig.VERSION_NAME}: YouTube for your TV in the Lolish look. No ads, SponsorBlock, DeArrow, up to 4K.")
	}

	/** The rows of our other apps, to bring up to date when you come back (one was installed). */
	private val managed = ArrayList<() -> Unit>()

	fun refreshManaged() = managed.forEach { it() }

	/**
	 * One of our other apps, as in Lolflix: which version is on this TV, whether a newer one is ready, and Install, Update or
	 * Open on the right. OK does what it says; holding OK (or Install and Update) shows all there is to do.
	 */
	private fun managedRow(app: OurApp) {
		var newest: Release? = null
		var checked = false
		val v = row(app.name, app.about)
		fun show() {
			val (status, button) = OurApps.state(OurApps.installed(main, app)?.second, newest?.version, checked)
			v.detail?.text = "${app.about} · $status"
			setValue(v, button)
			v.value.setTextColor(if (button == "Open") Theme.rowColors() else ColorStateList.valueOf(Theme.ACCENT))
		}
		show()
		v.row.setOnClickListener {
			val here = OurApps.installed(main, app)
			val r = newest
			if (here != null && (r == null || !Net.isNewer(r.version, here.second))) main.openApp(here.first) else main.manageApp(app, r)
		}
		v.row.setOnLongClickListener {
			main.manageApp(app, newest)
			true
		}
		v.row.setOnKeyListener { _, keyCode, _ -> keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT }
		managed.add { if (v.row.isAttachedToWindow) show() }
		fun done(r: Release?) {
			newest = r
			checked = true
			if (v.row.isAttachedToWindow) show()
		}
		main.background({
			main.refreshServer()
			OurApps.latest(app)
		}, fail = { done(null) }) { done(it) }
	}

	// ── Rows like Lolflix's settings ─────────────────────────────────────────────
	private class RowViews(val row: LinearLayout, val value: TextView, val left: ImageView, val right: ImageView, val detail: TextView? = null)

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
		val about = if (detail.isBlank()) null else Theme.text(main, detail, 12f, Theme.TEXT2, lines = 2).apply {
			setTextColor(Theme.rowColors2())
			isDuplicateParentStateEnabled = true
			setPadding(0, Theme.dp(2), 0, 0)
			texts.addView(this)
		}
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
		return RowViews(row, value, left, right, about)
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

	/** A value stepped through with ◀ ▶ (OK steps forward). [about]: what the chosen one is, in place of [detail]. */
	private fun <T> stepper(title: String, detail: String, options: List<Pair<T, String>>, current: () -> T, about: (() -> String)? = null, set: (T) -> Unit) {
		val v = row(title, about?.invoke() ?: detail)
		v.left.visibility = View.VISIBLE
		v.right.visibility = View.VISIBLE
		fun label(): String = options.firstOrNull { it.first == current() }?.second ?: current().toString()
		setValue(v, label())
		fun step(direction: Int) {
			val i = options.indexOfFirst { it.first == current() }.let { if (it < 0) 0 else it }
			val next = (i + direction + options.size) % options.size
			set(options[next].first)
			setValue(v, label())
			if (about != null) v.detail?.text = about()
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
					if (current.group == "Appearance") lookChanged = true
					main.toast("${current.label} reset")
					refresh()
				},
				MenuItem("Cancel") {},
			))
		}
	}

	/** Which subjects Discovery is about. */
	private fun discovery() {
		Menus.show(main, "Discovery", Discover.TOPICS.map { t ->
			MenuItem(t.name, "${t.about} · ${t.channels.size} channels", stay = true, ticked = { t.key !in prefs.discoverOff }) {
				look { prefs.discoverOff = if (t.key in prefs.discoverOff) prefs.discoverOff - t.key else prefs.discoverOff + t.key }
			}
		}, subtitle = "Newest first. None ticked: no Discovery row", wide = true, onClose = { refresh() })
	}

	private fun hiddenChannels() {
		Menus.show(main, "Hidden channels", prefs.hiddenChannels.sortedBy { it.substringAfter('|').lowercase() }.map { e ->
			MenuItem(e.substringAfter('|').ifEmpty { e.substringBefore('|') }, "Show it again") {
				look { prefs.hiddenChannels = prefs.hiddenChannels - e }
				refresh()
			}
		}, onClose = { refresh() })
	}

	// ── Home rows: show/hide and move ────────────────────────────────────────────
	private fun homeRows() {
		val known = (HomePage.knownRows + prefs.hiddenRows).distinct()
		if (known.isEmpty()) {
			main.toast("Open Home once, then its rows show up here")
			return
		}
		val order = prefs.rowOrder
		val sorted = known.withIndex()
			.sortedWith(compareBy<IndexedValue<String>>({ HomePage.pinRank(it.value) }, { (i, t) -> order.indexOf(t).let { if (it >= 0) it else order.size + i } }))
			.map { it.value }
		val hiddenRow = HomePage.hiddenIn(prefs)
		val items = ArrayList<MenuItem>()
		for (t in sorted) {
			val hidden = hiddenRow(t)
			val pinned = when (HomePage.pinRank(t)) {
				0 -> "Always first"
				1 -> "Always second"
				HomePage.DISCOVERY -> "Always under Recommended"
				else -> null
			}
			val hint = when {
				hidden && HomePage.isAdvert(t) -> "YouTube's own advert, hidden · OK shows it"
				hidden -> "Hidden · OK shows it"
				pinned != null -> "$pinned · OK: hide"
				else -> "OK: move or hide"
			}
			items.add(MenuItem(t, hint, checked = !hidden) { rowMenu(t, sorted.filter { HomePage.pinRank(it) == HomePage.OTHERS }) })
		}
		items.add(MenuItem("New rows from YouTube", if (prefs.hideNewRows) "Hidden: only the rows ticked above are shown · OK shows new ones too" else "Shown. YouTube makes up rows with new names all the time · OK hides them",
			checked = !prefs.hideNewRows) {
			look {
				if (prefs.hideNewRows) prefs.hideNewRows = false
				else HomePage.onlyKnown(prefs, sorted.filter { !hiddenRow(it) })
			}
			homeRows()
		})
		items.add(MenuItem("Put the rows back as YouTube orders them", icon = R.drawable.ic_refresh) {
			look {
				prefs.rowOrder = emptyList()
				prefs.hiddenRows = emptyList()
				prefs.keptRows = emptyList()
				prefs.hideNewRows = false
			}
			main.toast("Home rows reset")
			refresh()
		})
		Menus.show(main, "Home rows", items, subtitle = "Ticked rows are shown. Changes show when you leave Settings", wide = true, onClose = { refresh() })
	}

	private fun rowMenu(title: String, sorted: List<String>) {
		val hidden = HomePage.hiddenIn(prefs)(title)
		fun move(delta: Int) {
			val list = sorted.toMutableList()
			val i = list.indexOf(title)
			val j = i + delta
			if (i >= 0 && j >= 0 && j < list.size) {
				list[i] = list[j]
				list[j] = title
				look { prefs.rowOrder = list }
			}
			homeRows()
		}
		val showHide = MenuItem(if (hidden) "Show this row" else "Hide this row") {
			look { HomePage.setHidden(prefs, title, !hidden) }
			homeRows()
		}
		if (HomePage.pinRank(title) < HomePage.OTHERS) {
			Menus.show(main, title, listOf(showHide), subtitle = "Recently uploaded is always first on Home, Recommended second, Discovery third")
			return
		}
		Menus.show(main, title, listOf(
			showHide,
			MenuItem("Move up") { move(-1) },
			MenuItem("Move down") { move(1) },
			MenuItem("To the top") {
				look { prefs.rowOrder = listOf(title) + sorted.filter { it != title } }
				homeRows()
			},
		))
	}

	companion object {
		/** The section you were in, so "Apply now" comes back to it. */
		private var lastSection: String? = null
	}
}
