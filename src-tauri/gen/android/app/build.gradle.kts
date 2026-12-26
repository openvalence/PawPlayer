import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// The release key: pawplayer-android.properties in ~/.tauri, beside its keystore and outside the repo (storeFile,
// storePassword, keyAlias, keyPassword). A PC without it signs with its own debug key.
val releaseKey = File(System.getProperty("user.home"), ".tauri/pawplayer-android.properties").takeIf { it.exists() }

android {
    compileSdk = 37
    namespace = "org.openvalence.pawplayer"
    defaultConfig {
        // Stash on a LAN is plain HTTP, and the <video> loads it from the WebView, which Android blocks by default. Android
        // reads this at install, so it cannot name the address typed in the app later: cleartext is allowed for the app.
        // The page only loads its own files and the Stash address (the CSP in tauri.conf.json); Stash's API goes through Rust.
        manifestPlaceholders["usesCleartextTraffic"] = "true"
        applicationId = "org.openvalence.pawplayer"
        minSdk = 24
        targetSdk = 37
        // PAW_BUILD, the commit count (src-tauri/msix/pack.mjs): 0.2.214 is 2214, so Android sees each release as newer than the last
        val build = System.getenv("PAW_BUILD")?.toIntOrNull()
        val base = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        versionCode = if (build != null) 2000 + build else tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = if (build != null) base.substringBeforeLast('.') + "." + build else base
    }
    signingConfigs {
        if (releaseKey != null) create("release") {
            val key = Properties().apply { releaseKey.inputStream().use { load(it) } }
            storeFile = File(releaseKey.parentFile, key.getProperty("storeFile"))
            storePassword = key.getProperty("storePassword")
            keyAlias = key.getProperty("keyAlias")
            keyPassword = key.getProperty("keyPassword")
        }
    }
    buildTypes {
        getByName("debug") {
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            if (releaseKey == null) logger.warn("No release key on this PC, so the APK is signed with its debug key")
            signingConfig = signingConfigs.getByName(if (releaseKey != null) "release" else "debug")
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
