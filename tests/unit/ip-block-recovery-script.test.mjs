import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile, mkdtemp, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import cp from 'node:child_process'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

import { NON_TRANSFERABLE_SETTINGS } from '../../src/settingTraits.js'
import { PROCESS_TREE_SPAWN_OPTIONS, stopProcessTree } from '../../src/main/processTree.js'

const source = await readFile(new URL('../../src/main/ipBlockRecovery.js', import.meta.url), 'utf8')
const start = source.indexOf('\nasync function executeIpBlockRecoveryScript(')
const end = source.indexOf('\nconst ipBlockRecoveryScriptCooldownMs', start)
assert.ok(start > 0 && end > start)

function loadRunner(platform, spawn, fileStat = async () => ({ isFile: () => true }), stopTree = stopProcessTree) {
  let savedPath
  const execute = runInNewContext(`(${source.slice(start, end).trim()})`, {
    path: platform === 'win32' ? path.win32 : path.posix,
    process: { platform, env: { SystemRoot: 'C:\\Windows' } },
    PROCESS_TREE_SPAWN_OPTIONS,
    stopProcessTree: stopTree,
    console: { error() {} },
    cp: { spawn },
    setTimeout,
    clearTimeout,
    asyncFs: { stat: fileStat },
    readSetting: async (key) => {
      assert.equal(key, 'videoIpBlockScriptPath')
      return savedPath
    }
  })
  return (scriptPath, configuredPath = scriptPath, timeoutMs = undefined) => {
    savedPath = configuredPath
    return execute(scriptPath, timeoutMs)
  }
}

function captureSpawn(calls) {
  return (command, args, options) => {
    calls.push({ command, args: Array.from(args), options })
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('close', 0, null))
    return child
  }
}

for (const filename of ['recover & calc.bat', 'recover%PATH%.cmd', 'recover!PATH!.bat', 'recover".bat', 'recover\n.bat']) {
  test(`rejects shell syntax in Windows batch path ${JSON.stringify(filename)}`, async () => {
    const calls = []
    const run = loadRunner('win32', captureSpawn(calls))
    await assert.rejects(run(`C:\\scripts\\${filename}`))
    assert.equal(calls.length, 0)
  })
}

for (const [extension, executable, expectedArgs] of [
  ['bat', 'cmd.exe', ['/d', '/v:off', '/s', '/c', '""C:\\My Scripts\\recover.bat""']],
  ['cmd', 'cmd.exe', ['/d', '/v:off', '/s', '/c', '""C:\\My Scripts\\recover.cmd""']],
  ['ps1', 'WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\My Scripts\\recover.ps1']],
  ['vbs', 'cscript.exe', ['//Nologo', 'C:\\My Scripts\\recover.vbs']],
  ['exe', null, []]
]) {
  test(`runs Windows ${extension} files with explicit arguments and no implicit shell`, async () => {
    const calls = []
    const run = loadRunner('win32', captureSpawn(calls))
    const script = `C:\\My Scripts\\recover.${extension}`
    const result = await run(script)
    assert.equal(result.exitCode, 0)
    assert.equal(calls[0].command, executable ? `C:\\Windows\\System32\\${executable}` : script)
    assert.deepEqual(calls[0].args, expectedArgs)
    assert.equal(calls[0].options.shell, false)
    assert.equal(calls[0].options.windowsVerbatimArguments, extension === 'bat' || extension === 'cmd')
  })
}

test('stops a timed-out script with the subprocesses it started and closes its stdin', { skip: process.platform === 'win32' }, async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-recovery-'))
  const pidFile = path.join(directory, 'subprocess.pid')
  t.after(async () => {
    try {
      process.kill(Number(await readFile(pidFile, 'utf8')), 'SIGKILL')
    } catch {}
    await rm(directory, { recursive: true, force: true })
  })
  const script = path.join(directory, 'recover.sh')
  await writeFile(script, `#!/bin/sh\nsleep 60 &\necho $! > '${pidFile}'\nwait\n`, { mode: 0o700 })
  const spawnOptions = []
  const run = loadRunner(process.platform, (command, args, options) => {
    spawnOptions.push(options)
    return cp.spawn(command, args, options)
  }, stat)
  await assert.rejects(run(script, script, 2000), /did not finish/)
  assert.deepEqual(Array.from(spawnOptions[0].stdio), ['ignore', 'pipe', 'pipe'])
  const pid = Number(await readFile(pidFile, 'utf8'))
  assert.ok(pid > 0)
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

test('a timed-out run still ends when stopping its process tree fails', async () => {
  const run = loadRunner('linux', () => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    return child
  }, undefined, async () => { throw new Error('kill failed') })
  await assert.rejects(run('/scripts/recover.sh', '/scripts/recover.sh', 10), /did not finish within/)
})

test('rejects missing files and directories before spawning', async () => {
  const calls = []
  await assert.rejects(loadRunner('linux', captureSpawn(calls), async () => { throw new Error('ENOENT') })('/missing'))
  await assert.rejects(loadRunner('linux', captureSpawn(calls), async () => ({ isFile: () => false }))('/directory'))
  assert.equal(calls.length, 0)
})

test('executes a literal Unix filename containing spaces and shell syntax', { skip: process.platform === 'win32' }, async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-recovery-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const script = path.join(directory, 'recover ; echo injected.sh')
  await writeFile(script, '#!/bin/sh\nprintf recovered\nprintf diagnostic >&2\nexit 7\n', { mode: 0o700 })
  const result = await loadRunner(process.platform, cp.spawn, stat)(script)
  assert.equal(result.stdout, 'recovered')
  assert.equal(result.stderr, 'diagnostic')
  assert.equal(result.exitCode, 7)
})

test('only executes the recovery script configured in saved settings', async () => {
  const calls = []
  const run = loadRunner('linux', captureSpawn(calls))
  await assert.rejects(run('/attacker/script.sh', '/saved/recovery.sh'))
  await assert.rejects(run('/attacker/script.sh', ''))
  await assert.rejects(run('/attacker/script.sh', 42))
  assert.equal(calls.length, 0)
  await run('/saved/recovery.sh', '/saved/recovery.sh')
  assert.equal(calls[0].command, '/saved/recovery.sh')
})

function loadRunStarter(execute, { closeAllConnections = async () => {}, clearYtDlpPlaybackCache = async () => {} } = {}) {
  const runStart = source.indexOf('\nconst ipBlockRecoveryScriptCooldownMs')
  const runEnd = source.indexOf('\n/**', source.indexOf('\nfunction startIpBlockRecoveryScript('))
  assert.ok(runStart > 0 && runEnd > runStart)
  const resets = []
  const record = name => async () => { resets.push(name) }
  const { start, getRun, isRunning } = runInNewContext(`let ipBlockRecoveryScriptPromise = null
    let ipBlockRecoveryScriptRunning = false
    ${source.slice(runStart, runEnd)}
    ({ start: startIpBlockRecoveryScript, getRun: () => ipBlockRecoveryScriptPromise, isRunning: () => ipBlockRecoveryScriptRunning })`, {
    executeIpBlockRecoveryScript: execute,
    session: { defaultSession: { closeAllConnections: async () => { await closeAllConnections(); resets.push('connections') } } },
    discardPoTokenAttestation: record('attestation'),
    clearYtDlpPlaybackCacheOfEarlierExtractions: async () => { await clearYtDlpPlaybackCache(); resets.push('yt-dlp cache') },
    sendToAppWindows: channel => resets.push(channel),
    IpcChannels: { IP_BLOCK_RECOVERY_SCRIPT_STARTED: 'started', IP_BLOCK_RECOVERY_SCRIPT_FINISHED: 'finished' },
    console: { error() {} },
    // The cooldown must not keep the test process alive
    setTimeout: (callback, delay) => setTimeout(callback, delay).unref(),
  })
  return { start, getRun, isRunning, resets }
}

for (const [outcome, execute] of [
  ['an exit code', async (scriptPath, timeoutMs, onStart) => { onStart(); return { exitCode: 1 } }],
  ['an error', async (scriptPath, timeoutMs, onStart) => { onStart(); throw new Error('VPN client failed') }],
]) {
  test(`forgets the previous IP address before a run with ${outcome} settles`, async () => {
    // The script may have switched the server behind an unchanged proxy URL
    let finishClear
    const { start, getRun, isRunning, resets } = loadRunStarter(execute, {
      clearYtDlpPlaybackCache: () => new Promise(resolve => { finishClear = resolve })
    })
    assert.equal(start('/scripts/recover.sh'), true)
    assert.equal(start('/scripts/recover.sh'), false, 'Only one run at a time')
    // Windows hold off their connection and sync errors while it runs
    assert.equal(resets[0], 'started')
    assert.equal(isRunning(), true)
    let settled = false
    const run = getRun().catch(() => {}).finally(() => { settled = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(resets.toSorted(), ['attestation', 'connections', 'started'])
    assert.equal(settled, false, 'The run waits for the stored sources to be cleared')
    finishClear()
    await run
    // Windows hear of it once the main process has reset its state
    assert.deepEqual(resets.slice(-2), ['yt-dlp cache', 'finished'])
    assert.equal(isRunning(), false)
  })
}

test('a rejected script never tells the windows that a run started', async () => {
  const { start, getRun, isRunning, resets } = loadRunStarter(async () => { throw new Error('Requested recovery script does not match the saved setting') })
  start('/scripts/other.sh')
  await assert.rejects(getRun())
  assert.equal(resets.includes('started'), false)
  assert.equal(isRunning(), false)
})

test('a failed reset neither fails the run nor skips the other resets', async () => {
  const { start, getRun, resets } = loadRunStarter(async (scriptPath, timeoutMs, onStart) => { onStart(); return { exitCode: 0 } }, {
    closeAllConnections: async () => { throw new Error('closing failed') }
  })
  start('/scripts/recover.sh')
  assert.deepEqual(await getRun(), { exitCode: 0 })
  assert.deepEqual(resets.toSorted(), ['attestation', 'finished', 'started', 'yt-dlp cache'])
})

test('imported, backed up and synced settings cannot choose programs to execute or yt-dlp arguments', () => {
  for (const key of ['videoIpBlockScriptPath', 'ytDlpPath', 'ytDlpFfmpegPath', 'externalPlayerExecutable', 'ytDlpDownloadCustomArgs', 'ytDlpDownloadTemplates']) {
    assert.ok(NON_TRANSFERABLE_SETTINGS.has(key), key)
  }
})
