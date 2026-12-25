$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot 'portableTrace.ps1')
& (Join-Path $PSScriptRoot 'testPortableRegistryTrace.ps1')
& node --test (Join-Path $PSScriptRoot '../../tests/unit/windows-portable-trace.test.mjs')
if ($LASTEXITCODE -ne 0) {
  throw 'The Windows portable trace replay tests failed'
}

function Get-MatchingRegistryState {
  param(
    [Parameter(Mandatory)] [string] $Root,
    [Parameter(Mandatory)] [string] $Search
  )

  $result = & reg.exe query $Root /s /f $Search 2>$null
  if ($LASTEXITCODE -ne 0) {
    return @()
  }
  return @(ConvertTo-MatchingRegistryState -Lines @($result) -Search $Search)
}

function Get-HostState {
  $programsDirectory = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
  $paths = @(
    (Join-Path $env:APPDATA 'OpenTubeX'),
    (Join-Path $env:LOCALAPPDATA 'OpenTubeX')
  )
  $state = [System.Collections.Generic.List[string]]::new()
  foreach ($path in $paths | Where-Object { Test-Path $_ }) {
    foreach ($item in @(Get-Item $path) + @(Get-ChildItem $path -Recurse)) {
      $state.Add("$($item.FullName)|$($item.LastWriteTimeUtc.Ticks)")
      if ($item -isnot [System.IO.DirectoryInfo]) {
        $state.Add("$($item.FullName)|$((Get-FileHash -LiteralPath $item.FullName).Hash)")
      }
    }
  }
  if (Test-Path $programsDirectory) {
    Get-ChildItem $programsDirectory -Filter '*OpenTubeX*.lnk' -Recurse |
      ForEach-Object { $state.Add($_.FullName) }
  }
  foreach ($line in @(Get-MatchingRegistryState -Root 'HKCU\Software' -Search 'OpenTubeX')) {
    if (Test-OpenTubeXRegistryPath -Path $line.Split(':', 2)[0]) {
      $state.Add($line)
    }
  }
  return @($state | Sort-Object -Unique)
}

function Update-AppProcessIds {
  param(
    [Parameter(Mandatory)] [int] $RootProcessId,
    [Parameter(Mandatory)] [AllowEmptyCollection()]
    [System.Collections.Generic.HashSet[int]] $ProcessIds
  )

  $ProcessIds.Add($RootProcessId) | Out-Null
  $processes = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId)
  do {
    $added = $false
    foreach ($process in $processes) {
      if ($ProcessIds.Contains([int] $process.ParentProcessId) -and
          $ProcessIds.Add([int] $process.ProcessId)) {
        $added = $true
      }
    }
  } while ($added)
}

function Wait-ForMainWindow {
  param(
    [Parameter(Mandatory)] [System.Diagnostics.Process] $Process,
    [int] $TimeoutSeconds = 45
  )

  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    $Process.Refresh()
    if ($Process.MainWindowHandle -ne [IntPtr]::Zero) { return }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "Timed out waiting for the packaged OpenTubeX window from process $($Process.Id)"
}

function Get-PortableDiagnostics {
  param(
    [Parameter(Mandatory)] [string] $Shortcut,
    [Parameter(Mandatory)] [string] $DataDirectory,
    [Parameter(Mandatory)] [int] $RootProcessId,
    [Parameter(Mandatory)] [System.Collections.Generic.HashSet[int]] $ProcessIds
  )

  Update-AppProcessIds -RootProcessId $RootProcessId -ProcessIds $ProcessIds
  $lines = [System.Collections.Generic.List[string]]::new()
  $lines.Add("Root process: $RootProcessId")
  foreach ($trackedId in $ProcessIds) {
    $process = Get-Process -Id $trackedId -ErrorAction SilentlyContinue
    if ($process) {
      $lines.Add("Process $trackedId is running: $($process.ProcessName)")
    } else {
      $lines.Add("Process $trackedId has exited")
    }
  }
  $lines.Add("Shortcut exists: $(Test-Path $Shortcut)")
  $lines.Add('Portable data files:')
  if (Test-Path $DataDirectory) {
    Get-ChildItem $DataDirectory -Recurse | ForEach-Object {
      $lines.Add($_.FullName)
    }
  }
  return $lines -join "`n"
}

function Stop-RegistryTrace {
  param([Parameter(Mandatory)] [string] $SessionName)

  $output = & logman.exe stop $SessionName -ets 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Could not stop the registry trace:`n$output"
  }
}

$portableDirectory = Resolve-Path 'build\win-unpacked'
$executable = Join-Path $portableDirectory 'OpenTubeX.exe'
$marker = Join-Path $portableDirectory 'portable.marker'
$dataDirectory = Join-Path $portableDirectory 'OpenTubeX-data'
$shortcut = Join-Path $dataDirectory 'OpenTubeX.lnk'
$appProcess = $null
$appProcessIds = [System.Collections.Generic.HashSet[int]]::new()
$traceId = [Guid]::NewGuid().ToString('N')
$traceDirectory = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$traceSession = "OpenTubeX-portable-$traceId"
$traceFile = Join-Path $traceDirectory "$traceSession.etl"
$traceOutputFile = Join-Path $traceDirectory "$traceSession.xml"
$traceProvidersFile = Join-Path $traceDirectory "$traceSession-providers.txt"
$kernelRegistryProvider = '{70EB4F03-C1DE-4F73-A051-33D13D5413BD}'
$kernelProcessProvider = '{22FB2CD6-0E7B-422B-A0C7-2FAD1FD0E716}'
$kernelFileProvider = '{EDD08927-9CC4-4E65-B970-C2560FB5C289}'
# All events that portableRegistryTrace.ps1 reads, without the many queries and enumerations
$registryKeywords = '0x73c5'
$processStartKeywords = '0x10'
$fileMutationKeywords = '0x1e30'
$verboseTraceLevel = 5
$traceStarted = $false
$stdoutFile = Join-Path $traceDirectory "$traceSession.stdout.log"
$stderrFile = Join-Path $traceDirectory "$traceSession.stderr.log"
$hostDirectoryTails = @(
  (Get-ComparablePathTail (Join-Path $env:APPDATA 'OpenTubeX')),
  (Get-ComparablePathTail (Join-Path $env:LOCALAPPDATA 'OpenTubeX'))
)
$hostFileTails = @(
  (Get-ComparablePathTail (Join-Path $env:APPDATA `
    'Microsoft\Windows\Start Menu\Programs\OpenTubeX.lnk'))
)
$traceProviders = @(
  "$kernelRegistryProvider $registryKeywords $verboseTraceLevel",
  "$kernelProcessProvider $processStartKeywords $verboseTraceLevel",
  "$kernelFileProvider $fileMutationKeywords $verboseTraceLevel"
)
Set-Content $traceProvidersFile -Value $traceProviders -Encoding ascii

foreach ($requiredFile in @(
  $executable, $marker,
  (Join-Path $portableDirectory 'version.dll'),
  (Join-Path $portableDirectory '.interposer/Config.yml')
)) {
  if (-not (Test-Path $requiredFile)) {
    throw "The Windows portable package is missing $requiredFile"
  }
}

$interposerLogsDirectory = Join-Path $portableDirectory '.interposer\Logs'
$hostStateBefore = @(Get-HostState)
if (Test-Path $interposerLogsDirectory) {
  Remove-Item $interposerLogsDirectory -Recurse -Force
}
if (Test-Path $dataDirectory) {
  Remove-Item $dataDirectory -Recurse -Force
}
New-Item $dataDirectory -ItemType Directory | Out-Null

try {
  $traceOutput = & logman.exe start $traceSession -pf $traceProvidersFile `
    -o $traceFile -ets 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Could not start the registry trace:`n$traceOutput"
  }
  $traceStarted = $true

  $appProcess = Start-Process $executable -PassThru `
    -RedirectStandardOutput $stdoutFile -RedirectStandardError $stderrFile -ArgumentList @(
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--enable-logging=stderr'
  )
  Wait-ForMainWindow -Process $appProcess
  Update-AppProcessIds -RootProcessId $appProcess.Id -ProcessIds $appProcessIds

  & node (Join-Path $PSScriptRoot 'testPortableNetwork.mjs') $dataDirectory
  if ($LASTEXITCODE -ne 0) {
    throw 'The packaged Windows portable application failed its network checks'
  }
  Update-AppProcessIds -RootProcessId $appProcess.Id -ProcessIds $appProcessIds
}
catch {
  foreach ($log in @($stdoutFile, $stderrFile)) {
    if (Test-Path $log) { Get-Content $log }
  }
  if ($appProcess) {
    if ($appProcess.HasExited) { Write-Output "Application exit code: $($appProcess.ExitCode)" }
    Write-Output (Get-PortableDiagnostics -Shortcut $shortcut -DataDirectory $dataDirectory `
      -RootProcessId $appProcess.Id `
      -ProcessIds $appProcessIds)
  }
  throw
}
finally {
  if ($appProcess) {
    Update-AppProcessIds -RootProcessId $appProcess.Id -ProcessIds $appProcessIds
  }
  if ($appProcess -and -not $appProcess.HasExited) {
    foreach ($trackedId in $appProcessIds) {
      Stop-Process -Id $trackedId -Force -ErrorAction SilentlyContinue
    }
    $appProcess.WaitForExit()
  }
  if ($traceStarted) {
    Stop-RegistryTrace -SessionName $traceSession
  }
}

try {
  Assert-NoAppOwnedHostWrites -TraceFile $traceFile -OutputFile $traceOutputFile `
    -ProcessIds $appProcessIds -HostDirectoryTails $hostDirectoryTails `
    -HostFileTails $hostFileTails
}
catch {
  Write-Output (Get-PortableDiagnostics -Shortcut $shortcut -DataDirectory $dataDirectory `
    -RootProcessId $appProcess.Id `
    -ProcessIds $appProcessIds)
  throw
}
$hostStateAfter = @(Get-HostState)
$hostChanges = @(Compare-Object $hostStateBefore $hostStateAfter)
if ($hostChanges.Count -gt 0) {
  throw "The portable package changed app-owned host state:`n$($hostChanges | Out-String)"
}
if (Test-Path $interposerLogsDirectory) {
  throw "The portable package created unexpected Interposer logs in $interposerLogsDirectory"
}

Write-Output 'Windows portable network and application data isolation checks passed.'
Remove-Item $traceFile, $traceOutputFile, $traceProvidersFile, $stdoutFile, $stderrFile `
  -Force -ErrorAction SilentlyContinue
exit 0
