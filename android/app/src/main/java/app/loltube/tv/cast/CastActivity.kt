package app.loltube.tv.cast

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import app.loltube.tv.MainActivity

/**
 * A phone chose this TV while LolTube was closed: LolHome opens "loltube://cast?code=…&theme=cl". Nothing to see here: it hands
 * the code on and makes sure LolTube is on the screen, without disturbing a video that plays in it.
 */
class CastActivity : Activity() {
	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		val uri = intent?.data
		val code = uri?.takeIf { it.scheme == "loltube" && it.host == "cast" }?.getQueryParameter("code").orEmpty()
		if (savedInstanceState == null && Regex("[\\w-]{4,100}").matches(code)) Casting.code(code, if (uri?.getQueryParameter("theme") == "m") "m" else "cl")
		// The first in its task: LolTube was not open, so its Home comes. Else what was open is under this one.
		if (isTaskRoot) startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
		finish()
	}
}
