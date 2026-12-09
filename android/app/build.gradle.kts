import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The display page URL. Release builds use the production site.
// A debug build can point to a local server:
//   ./gradlew assembleDebug -PdisplayUrl=http://192.168.1.10:8788/s/
// or put `displayUrl=...` in android/local.properties.
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
// With the slash: the server redirects /s to /s/, and the WebView follows a redirect without asking the app,
// so the app would never save the page for a start without Wi-Fi.
val prodUrl = "https://tv.barvysta.com.ua/s/"
val debugUrl: String = (findProperty("displayUrl") as String?)
    ?: localProps.getProperty("displayUrl")
    ?: prodUrl

// Release signing comes from android/keystore.properties (not in git). See README.md.
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "ua.com.barvysta.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "ua.com.barvysta.tv"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "DISPLAY_URL", "\"$prodUrl\"")
        manifestPlaceholders["cleartext"] = "false"
    }

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "DISPLAY_URL", "\"$debugUrl\"")
            // A local dev server is plain http.
            manifestPlaceholders["cleartext"] = "true"
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
