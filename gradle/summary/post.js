const fs = require('fs')
const path = require('path')

const maxFailedTests = 30
const maxStackTraceLines = 20
const ignoredDirs = new Set(['.git', '.gradle', '.idea', '.kotlin', 'node_modules'])
const sourceExtensions = new Set(['.groovy', '.java', '.kt', '.kts', '.scala'])

const workspace = process.env.GITHUB_WORKSPACE || process.cwd()
const summaryDir = path.join(process.env.RUNNER_TEMP || '', 'gradle-summary')

const builds = readBuilds()
const { testResults, sources } = scanWorkspace()
const tests = testResults.flatMap(readTests)

const markdown = [buildsSection(builds), failuresSection(builds), testsSection(tests)]
    .filter(section => section !== '')
    .join('\n')

if (markdown !== '') {
    const title = `## 🐘 Gradle · ${process.env.RUNNER_OS || 'local'}\n\n`
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${title}${markdown}\n`)
}

tests.filter(test => test.status === 'failed').forEach(test => annotate(test, sources))

function readBuilds() {
    if (!fs.existsSync(summaryDir)) return []
    const results = readSummaryFiles('result-')
    const tasks = readSummaryFiles('tasks-')
    const emptyTasks = { executed: 0, fromCache: 0, upToDate: 0, skipped: 0, failed: 0, failedTasks: [] }
    return results.map(({ content: result }, index) => {
        const nextFinishedAt = index + 1 < results.length ? results[index + 1].content.finishedAt : Infinity
        const buildTasks = tasks.find(({ time }) => time >= result.finishedAt && time < nextFinishedAt)
        const { firstTaskStartedAt, failedTasks, ...counts } = buildTasks ? buildTasks.content : emptyTasks
        const startedAt = result.configuredAt ?? firstTaskStartedAt ?? result.finishedAt
        return {
            requestedTasks: result.requestedTasks,
            configurationCache: result.configurationCache,
            durationMs: result.finishedAt - startedAt,
            tasks: counts,
            failedTasks,
            failures: result.failures,
        }
    })
}

function readSummaryFiles(prefix) {
    return fs
        .readdirSync(summaryDir)
        .filter(file => file.startsWith(prefix) && file.endsWith('.json'))
        .map(file => ({
            time: Number(file.slice(prefix.length).split('-')[0]),
            content: JSON.parse(fs.readFileSync(path.join(summaryDir, file), 'utf8')),
        }))
        .sort((first, second) => first.time - second.time)
}

function scanWorkspace() {
    const testResults = []
    const sources = new Map()
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const entryPath = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                if (ignoredDirs.has(entry.name)) continue
                if (entry.name === 'build') {
                    const testResultsDir = path.join(entryPath, 'test-results')
                    if (fs.existsSync(testResultsDir)) walkTestResults(testResultsDir, testResults)
                    continue
                }
                walk(entryPath)
            } else if (sourceExtensions.has(path.extname(entry.name))) {
                const files = sources.get(entry.name) || []
                files.push(path.relative(workspace, entryPath).split(path.sep).join('/'))
                sources.set(entry.name, files)
            }
        }
    }
    walk(workspace)
    return { testResults, sources }
}

function walkTestResults(dir, testResults) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const entryPath = path.join(dir, entry.name)
        if (entry.isDirectory()) walkTestResults(entryPath, testResults)
        else if (entry.name.startsWith('TEST-') && entry.name.endsWith('.xml')) testResults.push(entryPath)
    }
}

function readTests(file) {
    const xml = fs.readFileSync(file, 'utf8')
    const relativeDir = path.relative(workspace, path.dirname(file)).split(path.sep)
    const buildIndex = relativeDir.lastIndexOf('build')
    const module = relativeDir.slice(0, buildIndex).join('/') || 'root'
    const task = relativeDir.slice(buildIndex + 2).join('/')
    const testCases = [...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)]
    return testCases.map(([, attributes, body = '']) => {
        const failure = body.match(/<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/)
        const status = failure ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed'
        return {
            name: decode(attribute(attributes, 'name')),
            className: decode(attribute(attributes, 'classname')),
            module,
            task,
            status,
            message: failure ? decode(attribute(failure[2], 'message')) : '',
            stackTrace: failure ? decode((failure[3] || '').replace(/<!\[CDATA\[|\]\]>/g, '')) : '',
        }
    })
}

function attribute(attributes, name) {
    const match = attributes.match(new RegExp(`\\b${name}="([^"]*)"`))
    return match ? match[1] : ''
}

function decode(text) {
    return text
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(parseInt(decimal, 10)))
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&')
}

function buildsSection(builds) {
    if (builds.length === 0) return ''
    const rows = builds.map(build => {
        const status = build.failures.length === 0 ? '✅' : '❌'
        const command = `\`${build.requestedTasks || 'help'}\``
        const time = isConfigurationFailure(build) ? '➖' : duration(build.durationMs)
        return `| ${status} | ${command} | ${configurationCache(build)} | ${tasks(build.tasks)} | ${time} |`
    })
    return ['| | Command | Configuration cache | Tasks | ⏱️ |', '|---|---|---|---|---|', ...rows, ''].join('\n')
}

function isConfigurationFailure(build) {
    const tasksCount = Object.values(build.tasks).reduce((sum, count) => sum + count, 0)
    return tasksCount === 0 && build.failures.length > 0
}

function configurationCache(build) {
    if (isConfigurationFailure(build)) return '➖'
    if (build.configurationCache === 'reused') return '♻️ Reused'
    if (build.configurationCache === 'stored') return '💾 Stored'
    return '🚫 Disabled'
}

function tasks({ executed, fromCache, upToDate, failed }) {
    const parts = [
        executed > 0 ? `🔨 ${executed} executed` : '',
        fromCache > 0 ? `📦 ${fromCache} from cache` : '',
        upToDate > 0 ? `⏭️ ${upToDate} up-to-date` : '',
        failed > 0 ? `💥 ${failed} failed` : '',
    ]
    const text = parts.filter(part => part !== '').join(' · ')
    return text === '' ? '➖' : text
}

function duration(milliseconds) {
    if (milliseconds < 10000) return `${(milliseconds / 1000).toFixed(1)}s`
    const seconds = Math.round(milliseconds / 1000)
    if (seconds < 60) return `${seconds}s`
    return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function failuresSection(builds) {
    const failedTasks = builds.flatMap(build => build.failedTasks)
    const failedTasksLines = [
        ...new Set(failedTasks.map(task => `- \`${task.path}\`: ${tableSafe(taskReason(task.messages))}`)),
    ]
    const buildFailures = builds
        .filter(build => build.failures.length > 0 && build.failedTasks.length === 0)
        .map(build => `\`${build.requestedTasks || 'help'}\`\n\n\`\`\`text\n${distinct(build.failures).join('\n')}\n\`\`\``)
    const sections = []
    if (failedTasksLines.length > 0) sections.push(['### 💥 Failed tasks', '', ...failedTasksLines, ''].join('\n'))
    if (buildFailures.length > 0) sections.push(['### 💥 Build failures', '', ...buildFailures, ''].join('\n'))
    return sections.join('\n')
}

function taskReason(messages) {
    const reasons = messages.filter(message => !message.startsWith('Execution failed for task'))
    return (reasons.length > 0 ? reasons : messages).map(withoutReportLinks).join(' · ')
}

function withoutReportLinks(message) {
    return message.replace(/\s*See the report at: file:\S+/g, '').trim()
}

function distinct(messages) {
    const unique = [...new Set(messages.map(withoutReportLinks))]
    return unique.filter(message => !unique.some(other => other !== message && other.includes(message)))
}

function tableSafe(text) {
    return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
}

function testsSection(tests) {
    if (tests.length === 0) return ''
    const count = status => tests.filter(test => test.status === status).length
    const failed = tests.filter(test => test.status === 'failed')
    const title = `### 🧪 Tests: ✅ ${count('passed')} · ❌ ${count('failed')} · ⏭️ ${count('skipped')}`
    const details = failed.slice(0, maxFailedTests).map(failedTest)
    const hidden = failed.length - details.length
    const more = hidden > 0 ? [`… and ${hidden} more failed tests`, ''] : []
    return [title, '', ...details, ...more].join('\n')
}

function failedTest(test) {
    const simpleClassName = test.className.split('.').pop()
    const stackTrace = test.stackTrace.trim().split(/\r?\n/).slice(0, maxStackTraceLines).join('\n')
    const location = `${test.module} · ${test.task}`
    return [
        `<details><summary>❌ <code>${html(simpleClassName)}</code> › ${html(test.name)} <sub>${html(location)}</sub></summary>`,
        '',
        '```text',
        (stackTrace || test.message).replace(/```/g, "'''"),
        '```',
        '</details>',
        '',
    ].join('\n')
}

function html(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function annotate(test, sources) {
    const simpleClassName = test.className.split('.').pop()
    const title = `${simpleClassName} › ${test.name}`
    const message = test.message || test.stackTrace.trim().split(/\r?\n/)[0] || 'Test failed'
    const location = sourceLocation(test, sources)
    const properties = location ? `file=${location.file},line=${location.line},` : ''
    console.log(`::error ${properties}title=${property(title)}::${data(message)}`)
}

function sourceLocation(test, sources) {
    const frames = [...test.stackTrace.matchAll(/at ([\w$.]+)\.[\w$<>-]+\(([^:()]+):(\d+)\)/g)]
    const frame = frames.find(([, className]) => className.split('$')[0] === test.className)
    if (!frame) return null
    const [, className, fileName, line] = frame
    const packagePath = className.split('.').slice(0, -1).join('/')
    const candidates = sources.get(fileName) || []
    const file = candidates.find(candidate => candidate.endsWith(`${packagePath}/${fileName}`)) || candidates[0]
    return file ? { file, line } : null
}

function data(text) {
    return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
}

function property(text) {
    return data(text).replace(/:/g, '%3A').replace(/,/g, '%2C')
}
