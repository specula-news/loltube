plugins {
	id("com.android.application")
}

// GitHub Actions numbers every build; that number becomes the version (1.0.<build>), so the
// in-app updater can tell which GitHub release is newer. Local builds are 1.0.0.
val buildNumber = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 0
val appVersionName = "1.0.$buildNumber"

android {
	namespace = "app.loltube.tv"
	compileSdk = 37

	defaultConfig {
		applicationId = "app.loltube.tv"
		minSdk = 23
		targetSdk = 36
		versionCode = 1000 + buildNumber
		versionName = appVersionName
	}

	signingConfigs {
		// A fixed key so every build (local or GitHub Actions) can update the installed app.
		create("loltube") {
			storeFile = file("loltube-release.jks")
			storePassword = "loltube"
			keyAlias = "loltube"
			keyPassword = "loltube"
		}
	}

	buildTypes {
		release {
			isMinifyEnabled = false
			isShrinkResources = false
			signingConfig = signingConfigs.getByName("loltube")
		}
		debug {
			signingConfig = signingConfigs.getByName("loltube")
		}
	}

	buildFeatures {
		buildConfig = true
	}

	lint {
		abortOnError = false
		checkReleaseBuilds = false
	}
}

base.archivesName.set("loltube-v$appVersionName")

dependencies {
	// Coroutines, the back button, the grids.
	implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
	implementation("androidx.activity:activity:1.13.0")
	implementation("androidx.recyclerview:recyclerview:1.4.0")

	// The player: Media3 ExoPlayer (the TV's video chip), DASH for YouTube's streams, HLS for live videos.
	implementation("androidx.media3:media3-exoplayer:1.11.1")
	implementation("androidx.media3:media3-exoplayer-dash:1.11.1")
	implementation("androidx.media3:media3-exoplayer-hls:1.11.1")
	implementation("androidx.media3:media3-ui:1.11.1")

	// QR code for signing in with the phone.
	implementation("com.google.zxing:core:3.5.3")
}
