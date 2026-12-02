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
	// Back button with Android's predictive back, the WebView's document-start scripts.
	implementation("androidx.activity:activity:1.13.0")
	implementation("androidx.webkit:webkit:1.12.1")
}
