const fs = require('fs')
const os = require('os')
const path = require('path')

const initScript = 'gradle-summary.init.gradle'
const gradleUserHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle')
const initScriptsDir = path.join(gradleUserHome, 'init.d')

fs.mkdirSync(initScriptsDir, { recursive: true })
fs.copyFileSync(path.join(__dirname, initScript), path.join(initScriptsDir, initScript))
