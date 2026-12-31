import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val speechModel = "vosk-model-small-en-us-0.15"

// Benny himself is a web page. Until apps/face has been built, a placeholder stands in.
val face = tasks.register<Sync>("copyFace") {
    val built = rootDir.resolve("../face/dist")
    from(if (built.resolve("index.html").exists()) built else file("src/placeholder/face"))
    into(layout.buildDirectory.dir("generated/faceAssets/face"))
}

// scripts/echo.sh build downloads this.
val model = tasks.register<Sync>("copyModel") {
    val folder = rootDir.resolve(".model/$speechModel")
    doFirst { check(folder.resolve("am/final.mdl").exists()) { "No speech model in $folder. Run scripts/echo.sh build." } }
    from(folder)
    into(layout.buildDirectory.dir("generated/modelAssets/$speechModel"))
}

android {
    namespace = "com.benny.os"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.benny.os"
        minSdk = 30
        // The Echo runs Android 11, and later targets only add rules it does not have.
        targetSdk = 30
        versionCode = 1
        versionName = "0.1.0"
        ndk { abiFilters += "arm64-v8a" }
        buildConfigField("String", "SPEECH_MODEL", "\"$speechModel\"")
    }

    buildFeatures { buildConfig = true }

    buildTypes {
        debug {
            // So the debug build also runs in an emulator on an ordinary computer.
            ndk { abiFilters += "x86_64" }
        }
        release {
            // Installed straight onto one Echo, never published, so this Mac's debug key is enough.
            signingConfig = signingConfigs.getByName("debug")
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets["main"].assets.srcDirs(
        layout.buildDirectory.dir("generated/faceAssets"),
        layout.buildDirectory.dir("generated/modelAssets"),
    )

    packaging { jniLibs { useLegacyPackaging = false } }
    lint { disable += setOf("ExpiredTargetSdkVersion", "OldTargetApi", "GradleDependency") }
}

kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_17 } }

tasks.named("preBuild") { dependsOn(face, model) }

dependencies {
    implementation(project(":ears"))
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("com.alphacephei:vosk-android:0.3.75")
    testImplementation(kotlin("test"))
}
