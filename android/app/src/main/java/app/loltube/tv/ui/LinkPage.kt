package app.loltube.tv.ui

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import app.loltube.tv.MainActivity
import app.loltube.tv.R
import app.loltube.tv.cast.Casting
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Settings, Play from the phone, Link a phone: the code to type in the YouTube app. */
class LinkPage(main: MainActivity) : Page(main) {
	private val frame = FrameLayout(main)
	override val view: View get() = frame
	private val codeView = Theme.text(main, "", 54f, Theme.ACCENT, Theme.bold)
	private val statusView = Theme.text(main, "", 15f, Theme.TEXT2, lines = 3)
	private val again = pill(main, "New code", R.drawable.ic_refresh) { start() }
	private val done = pill(main, "Done", 0) { main.pop() }
	private var job: Job? = null

	init {
		val box = LinearLayout(main).apply { orientation = LinearLayout.VERTICAL }
		fun step(text: String, top: Int) = box.addView(Theme.text(main, text, 17f, Theme.TEXT2, lines = 2).apply { setPadding(0, Theme.dp(top), 0, 0) })
		box.addView(Theme.text(main, "Link a phone", 34f, Theme.TEXT, Theme.display))
		step("1. Open the YouTube app on the phone, and its Settings (your picture, then the cog wheel)", 26)
		step("2. Choose Watch on TV (it can be under General), then Enter TV code", 14)
		step("3. Type this code", 14)
		box.addView(codeView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(8) })
		box.addView(statusView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(18) })
		val buttons = LinearLayout(main).apply { orientation = LinearLayout.HORIZONTAL }
		buttons.addView(done, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(12) })
		buttons.addView(again)
		box.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(26) })
		frame.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL).apply {
			setMargins(Theme.dp(60), 0, Theme.dp(80), 0)
		})
	}

	override fun onShow() {
		Casting.onPhone = { name -> statusView.text = "$name is linked. From now on its Cast button shows ${main.prefs.castName} when LolTube is open." }
		start()
	}

	override fun onHide() {
		Casting.onPhone = null
		job?.cancel()
	}

	override fun focusFirst(): Boolean = done.requestFocus()

	private fun start() {
		job?.cancel()
		codeView.text = "…"
		statusView.text = "Asking YouTube for a code…"
		job = main.scope.launch {
			while (true) {
				try {
					val code = withContext(Dispatchers.IO) { Casting.tvCode() }
					codeView.text = code.chunked(3).joinToString(" ")
					statusView.text = "Waiting for the phone…"
				} catch (e: CancellationException) {
					throw e
				} catch (e: Exception) {
					codeView.text = "…"
					statusView.text = "YouTube gave no code: ${e.message}"
					return@launch
				}
				delay(FRESH_MS) // (a code is only good for a while)
			}
		}
	}

	private companion object {
		const val FRESH_MS = 5 * 60_000L
	}
}
