package app.loltube.tv

import android.app.Application
import android.content.Context
import android.os.Build
import android.util.Log
import java.io.File

/**
 * Starts the sign-in and remembers why Loltube stopped (if it ever does), so the next start can show it on screen
 * instead of closing without a word.
 */
class LoltubeApp : Application() {
	override fun onCreate() {
		super.onCreate()
		app.loltube.tv.yt.Auth.init(this)
		app.loltube.tv.yt.Streams.init(this)
		LiSync.init(this)
		registerActivityLifecycleCallbacks(InUse(LiSync::hello))
		app.loltube.tv.cast.Casting.init(this)
		val previous = Thread.getDefaultUncaughtExceptionHandler()
		Thread.setDefaultUncaughtExceptionHandler { thread, error ->
			try {
				File(filesDir, CRASH_FILE).writeText("Thread: ${thread.name}\n" + describe(error))
			} catch (e: Throwable) {
				// Nothing more we can do.
			}
			previous?.uncaughtException(thread, error)
		}
	}

	/** The TV is short of memory: the pictures kept for scrolling back go (they come from the disk again). */
	override fun onTrimMemory(level: Int) {
		super.onTrimMemory(level)
		@Suppress("DEPRECATION")
		if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) app.loltube.tv.ui.Images.clearMemory()
	}

	companion object {
		private const val CRASH_FILE = "last-crash.txt"

		/** Version, device and stack trace, short enough to read on a TV. */
		fun describe(error: Throwable): String {
			val device = "Loltube ${BuildConfig.VERSION_NAME} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) · " +
				"${Build.MANUFACTURER} ${Build.MODEL}"
			val trace = Log.getStackTraceString(error).lines().take(60).joinToString("\n")
			return "$device\n\n$trace"
		}

		/** The last crash report, once (it is deleted when read). */
		fun takeLastCrash(context: Context): String? {
			val f = File(context.filesDir, CRASH_FILE)
			if (!f.exists()) return null
			val text = try {
				f.readText()
			} catch (e: Exception) {
				null
			}
			f.delete()
			return text
		}
	}
}
