import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("org.jetbrains.kotlin.jvm")
}

kotlin {
    compilerOptions { jvmTarget = JvmTarget.JVM_17 }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    // Android brings its own copies of both (vosk-android, org.json).
    compileOnly("com.alphacephei:vosk:0.3.38")
    compileOnly("org.json:json:20240303")

    testImplementation(kotlin("test"))
    testImplementation("com.alphacephei:vosk:0.3.38")
    testImplementation("net.java.dev.jna:jna:5.18.1")
    testImplementation("org.json:json:20240303")
}

tasks.test {
    useJUnitPlatform()
    maxHeapSize = "1g"
    testLogging { events("failed", "skipped"); showStandardStreams = true }

    // Set by scripts/echo.sh. Tests that need them are skipped without them.
    val model = providers.environmentVariable("BENNY_MODEL").orElse("")
    val corpus = providers.environmentVariable("BENNY_CORPUS").orElse("")
    inputs.property("model", model)
    inputs.property("corpus", corpus)
}
