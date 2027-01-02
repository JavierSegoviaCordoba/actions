const fs = require('fs')
const path = require('path')

const workspace = path.resolve(process.env.GITHUB_WORKSPACE || process.cwd())
const ignoredDirs = new Set(['build', 'src', 'node_modules'])

const read = (dir, names) =>
    names
        .map(name => path.join(dir, name))
        .filter(file => fs.existsSync(file))
        .map(file => fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''))
        .join('\n')

const settingsOf = dir => read(dir, ['settings.gradle', 'settings.gradle.kts'])

const isBuild = dir => fs.existsSync(dir) && fs.statSync(dir).isDirectory()

function collectBuilds(dir, builds) {
    if (builds.has(dir)) return builds
    builds.add(dir)
    const included = [...settingsOf(dir).matchAll(/\bincludeBuild\s*\(?\s*["']([^"'$]+)["']/g)]
        .map(([, relative]) => path.resolve(dir, relative))
    return [...included, path.join(dir, 'buildSrc')]
        .filter(build => isBuild(build) && (build + path.sep).startsWith(workspace + path.sep))
        .reduce((found, build) => collectBuilds(build, found), builds)
}

function projectDirs(dir, builds) {
    const children = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !ignoredDirs.has(entry.name))
        .map(entry => path.join(dir, entry.name))
        .filter(child => !builds.has(child) && settingsOf(child) === '')
    return [dir, ...children.flatMap(child => projectDirs(child, builds))]
}

const isProject = dir => ['build.gradle', 'build.gradle.kts'].some(name => fs.existsSync(path.join(dir, name)))

const builds = collectBuilds(workspace, new Set())

const buildDirs = [...builds]
    .filter(build => build !== workspace)
    .flatMap(build => projectDirs(build, builds).filter(dir => dir === build || isProject(dir)))
    .map(dir => path.relative(workspace, path.join(dir, 'build')).split(path.sep).join('/'))

const paths = ['.gradle/configuration-cache', ...new Set(buildDirs)]

console.log(paths.join('\n'))

if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `paths<<END_OF_PATHS\n${paths.join('\n')}\nEND_OF_PATHS\n`)
}
