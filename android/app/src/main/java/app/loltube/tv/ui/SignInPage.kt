package app.loltube.tv.ui

import android.graphics.Bitmap
import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import app.loltube.tv.MainActivity
import app.loltube.tv.R
import app.loltube.tv.yt.Auth
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Sign in with a code on your phone (or by scanning the QR code), like YouTube's own TV app. */
class SignInPage(main: MainActivity) : Page(main) {
	private val frame = FrameLayout(main)
	override val view: View get() = frame
	private val codeView = Theme.text(main, "", 54f, Theme.ACCENT, Theme.bold)
	private val urlView = Theme.text(main, "", 18f, Theme.TEXT, Theme.medium, lines = 2)
	private val statusView = Theme.text(main, "Asking YouTube for a code…", 15f, Theme.TEXT2, lines = 3)
	private val qr = ImageView(main)
	private val again = pill(main, "New code", R.drawable.ic_refresh) { start() }
	private val cancel = pill(main, "Cancel", 0) { main.pop() }
	private var job: Job? = null

	init {
		val box = LinearLayout(main).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER_VERTICAL
		}
		val texts = LinearLayout(main).apply { orientation = LinearLayout.VERTICAL }
		texts.addView(Theme.text(main, "Sign in to YouTube", 34f, Theme.TEXT, Theme.display))
		texts.addView(Theme.text(main, "1. On your phone or computer, go to", 17f, Theme.TEXT2).apply { setPadding(0, Theme.dp(26), 0, 0) })
		texts.addView(urlView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(6) })
		texts.addView(Theme.text(main, "2. Enter this code", 17f, Theme.TEXT2).apply { setPadding(0, Theme.dp(22), 0, 0) })
		texts.addView(codeView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(6) })
		texts.addView(Theme.text(main, "3. Choose your account and allow it. This page closes by itself.", 15f, Theme.TEXT2, lines = 2).apply { setPadding(0, Theme.dp(18), 0, 0) })
		texts.addView(statusView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(18) })
		val buttons = LinearLayout(main).apply { orientation = LinearLayout.HORIZONTAL }
		buttons.addView(again, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = Theme.dp(12) })
		buttons.addView(cancel)
		texts.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = Theme.dp(26) })
		box.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
		val qrBox = FrameLayout(main).apply {
			background = Theme.rect(Color.WHITE, 18)
			setPadding(Theme.dp(14), Theme.dp(14), Theme.dp(14), Theme.dp(14))
		}
		qrBox.addView(qr, FrameLayout.LayoutParams(Theme.dp(230), Theme.dp(230)))
		box.addView(qrBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { leftMargin = Theme.dp(40) })
		frame.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL).apply {
			setMargins(Theme.dp(60), 0, Theme.dp(80), 0)
		})
	}

	override fun onShow() = start()

	override fun onHide() {
		job?.cancel()
	}

	override fun focusFirst(): Boolean = cancel.requestFocus()

	private fun start() {
		job?.cancel()
		codeView.text = "…"
		statusView.text = "Asking YouTube for a code…"
		qr.setImageDrawable(null)
		job = main.scope.launch {
			val code = try {
				withContext(Dispatchers.IO) { Auth.startSignIn() }
			} catch (e: Exception) {
				ensureActive() // "New code" was pressed, or you left: nothing to say about the old one
				statusView.text = "YouTube gave no code: ${e.message}. Try a new code."
				again.requestFocus()
				return@launch
			}
			codeView.text = code.userCode
			urlView.text = code.url.removePrefix("https://")
			statusView.text = "Waiting for you to enter the code…"
			val link = code.url + (if (code.url.contains('?')) "&" else "?") + "user_code=" + code.userCode
			qr.setImageBitmap(qrBitmap(link, Theme.dp(230)))
			var interval = code.intervalMs
			while (true) {
				delay(interval)
				when (withContext(Dispatchers.IO) { Auth.poll(code) }) {
					Auth.Poll.DONE -> {
						statusView.text = "Signed in!"
						main.toast("Signed in to YouTube")
						withContext(Dispatchers.IO) { Auth.loadAccount() }
						main.pop()
						return@launch
					}
					Auth.Poll.DENIED -> {
						statusView.text = "You said no on your phone. Choose New code to try again."
						again.requestFocus()
						return@launch
					}
					Auth.Poll.EXPIRED -> {
						statusView.text = "The code ran out. Choose New code."
						again.requestFocus()
						return@launch
					}
					Auth.Poll.SLOWER -> interval += 3000
					Auth.Poll.WAIT -> Unit
				}
			}
		}
	}

	private fun qrBitmap(text: String, size: Int): Bitmap? = try {
		val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 1))
		val pixels = IntArray(size * size)
		for (y in 0 until size) for (x in 0 until size) pixels[y * size + x] = if (matrix.get(x, y)) Color.BLACK else Color.WHITE
		Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
	} catch (e: Exception) {
		null
	}
}
