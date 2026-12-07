plugins {
    java
}

dependencies {
    testImplementation(platform("org.junit:junit-bom:6.1.3"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    systemProperty("failingTest", providers.gradleProperty("failingTest").getOrElse("false"))
}

check(!providers.gradleProperty("brokenBuildScript").isPresent) { "The build script is broken" }
