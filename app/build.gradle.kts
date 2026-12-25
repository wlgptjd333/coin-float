import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing: keystore.properties (gitignored) or COINFLOAT_KEYSTORE_* environment variables (CI secrets).
// Without them the build falls back to the debug key, so forks and quick local builds keep working.
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
fun signingValue(env: String, key: String): String? = System.getenv(env)?.takeIf { it.isNotBlank() } ?: keystoreProps.getProperty(key)
val releaseKeystore = signingValue("COINFLOAT_KEYSTORE_FILE", "storeFile")

android {
    namespace = "com.coinfloat.app"
    compileSdk = 36

    defaultConfig {
        // The Google Play listing is its own package (com.byhyesung.coinfloat); GitHub releases and sideloaded
        // installs stay com.coinfloat.app. The Play bundle is built with -PplayPackage=com.byhyesung.coinfloat.
        applicationId = (project.findProperty("playPackage") as String?)?.takeIf { it.isNotBlank() } ?: "com.coinfloat.app"
        minSdk = 26
        targetSdk = 36
        // A merge to main that changes versionName releases it (release.yml). A commit message holding "[skip ci]" (a squash
        // that swallowed such a commit, as 1.70.0 did) skips that: merge with a clean message.
        versionCode = 401
        versionName = "1.99.149"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }
    }
    // the app is Korean only: the libraries' strings in 80 other languages stay out of the APK
    androidResources {
        localeFilters += listOf("ko")
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = rootProject.file(releaseKeystore)
                storePassword = signingValue("COINFLOAT_KEYSTORE_PASSWORD", "storePassword")
                keyAlias = signingValue("COINFLOAT_KEY_ALIAS", "keyAlias")
                keyPassword = signingValue("COINFLOAT_KEY_PASSWORD", "keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
    }
    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.14"
    }
    packaging {
        resources {
            // licence texts, Kotlin metadata for reflection (unused) and the coroutines debugger's probes
            excludes += listOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/*.version", "/META-INF/*.kotlin_module", "/kotlin/**", "DebugProbesKt.bin", "/kotlin-tooling-metadata.json")
        }
    }
    // Compose screenshots in unit tests (Robolectric, native graphics): app/build/screens/, kept by CI
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
    // the dependency list Google Play reads stays in the Play bundle; the GitHub APK does not need it
    dependenciesInfo {
        includeInApk = false
    }
}

val robolectricSdk: Configuration by configurations.creating { isTransitive = false }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")

    val composeBom = platform("androidx.compose:compose-bom:2024.06.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    // DataStore Preferences
    implementation("androidx.datastore:datastore-preferences:1.1.1")

    // Google sign-in for the settings sync (Credential Manager; the Firebase calls are REST, in assets/cloud.js)
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

    // OkHttp (WebSocket & REST)
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.8.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Testing
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    testImplementation("org.json:json:20240303")
    testImplementation("org.robolectric:robolectric:4.14.1")
    // the Android jar Robolectric would download itself during the tests, without retry (one CI run failed on it):
    // Gradle fetches it with its own retries and cache instead, and the tests run offline
    robolectricSdk("org.robolectric:android-all-instrumented:15-robolectric-12650502-i7")
    testImplementation(composeBom)
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

// Robolectric 4.14.1 runs the screenshot tests on android-all-instrumented 15-...-i7 (it asks for this one; PREINSTRUMENTED_VERSION = 7)
val robolectricJars = tasks.register<Copy>("robolectricJars") {
    from(robolectricSdk)
    into(layout.buildDirectory.dir("robolectric-jars"))
}
tasks.withType<Test>().configureEach {
    dependsOn(robolectricJars)
    maxHeapSize = "2g"                      // room for the whole-screen screenshots (the default is 512 MB)
    systemProperty("robolectric.offline", "true")
    systemProperty("robolectric.dependency.dir", layout.buildDirectory.dir("robolectric-jars").get().asFile.absolutePath)
}
