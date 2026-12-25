. (Join-Path $PSScriptRoot 'portableRegistryTrace.ps1')

$processStartEventId = 1
$fileEventId = @{
  NameCreate = 10
  NameDelete = 11
  Write = 16
  SetInformation = 17
  SetDelete = 18
  Rename = 19
  Flush = 21
  DeletePath = 26
  RenamePath = 27
  SetLinkPath = 28
  RenameAlternate = 29
  CreateNewFile = 30
}
$registryProviderName = 'Microsoft-Windows-Kernel-Registry'
$processProviderName = 'Microsoft-Windows-Kernel-Process'
$fileProviderName = 'Microsoft-Windows-Kernel-File'

function Get-TraceEventData {
  param([Parameter(Mandatory)] [System.Xml.XmlElement] $Event)

  $eventData = @{}
  foreach ($dataNode in $Event.SelectNodes(
    "./*[local-name()='EventData']/*[local-name()='Data']"
  )) {
    $eventData[$dataNode.GetAttribute('Name')] = $dataNode.InnerText
  }
  return $eventData
}

function Get-NormalizedTraceEvents {
  param(
    [Parameter(Mandatory)] [string] $TraceFile,
    [Parameter(Mandatory)] [string[]] $ProviderName
  )

  # A system-wide trace can decode to gigabytes of XML. Keep only one event in
  # memory, and let the consumer process it before reading the next event.
  $reader = [System.Xml.XmlReader]::Create($TraceFile)
  try {
    while ($reader.Read()) {
      if ($reader.NodeType -ne [System.Xml.XmlNodeType]::Element -or
          $reader.LocalName -ne 'Event') {
        continue
      }
      $subtree = $reader.ReadSubtree()
      try {
        $document = [System.Xml.XmlDocument]::new()
        $document.Load($subtree)
      } finally { $subtree.Dispose() }
      $event = $document.DocumentElement
      $system = $event.SelectSingleNode("./*[local-name()='System']")
      if (-not $system) { continue }
      $provider = $system.SelectSingleNode("./*[local-name()='Provider']")
      $eventIdNode = $system.SelectSingleNode("./*[local-name()='EventID']")
      if (-not $provider -or -not $eventIdNode -or
          $provider.GetAttribute('Name') -notin $ProviderName) {
        continue
      }
      $execution = $system.SelectSingleNode("./*[local-name()='Execution']")
      $processId = if ($execution -and $execution.HasAttribute('ProcessID')) {
        [int] $execution.GetAttribute('ProcessID')
      } else { $null }

      [PSCustomObject]@{
        ProviderName = $provider.GetAttribute('Name')
        EventId = [int] $eventIdNode.InnerText
        ProcessId = $processId
        Data = Get-TraceEventData $event
      }
    }
  } finally { $reader.Dispose() }
}

function Get-ComparablePathTail {
  param([Parameter(Mandatory)] [string] $Path)

  $normalized = $Path.Replace('/', '\').TrimEnd('\').ToUpperInvariant()
  if ($normalized -match '^[A-Z]:(?<Tail>\\.*)$') {
    return $Matches.Tail
  }
  return $normalized
}

function Test-AppOwnedHostPath {
  param(
    [Parameter(Mandatory)] [string] $Candidate,
    [Parameter(Mandatory)] [string[]] $DirectoryTails,
    [Parameter(Mandatory)] [string[]] $FileTails
  )

  $candidatePath = Get-ComparablePathTail $Candidate
  foreach ($directoryTail in $DirectoryTails) {
    if ($candidatePath.EndsWith($directoryTail) -or
        $candidatePath.Contains("$directoryTail\")) {
      return $true
    }
  }
  foreach ($fileTail in $FileTails) {
    if ($candidatePath.EndsWith($fileTail)) {
      return $true
    }
  }
  return $false
}

function Assert-NoAppOwnedHostWrites {
  param(
    [Parameter(Mandatory)] [string] $TraceFile,
    [Parameter(Mandatory)] [string] $OutputFile,
    [Parameter(Mandatory)] [System.Collections.Generic.HashSet[int]] $ProcessIds,
    [Parameter(Mandatory)] [string[]] $HostDirectoryTails,
    [Parameter(Mandatory)] [string[]] $HostFileTails
  )

  $output = & tracerpt.exe $TraceFile -of XML -o $OutputFile -y 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Could not decode the registry trace:`n$output"
  }
  Write-Host "Checking portable host writes in $((Get-Item $OutputFile).Length) bytes of trace XML."

  $appRegistryWrites = [System.Collections.Generic.List[string]]::new()
  $externalOpenTubeXRegistryWrites = [System.Collections.Generic.List[string]]::new()
  $registryKeyPaths = @{}

  $processParents = @{}
  # Read process starts first so short-lived children are known even when their
  # events precede the parent's events in tracerpt output.
  Get-NormalizedTraceEvents -TraceFile $OutputFile -ProviderName $processProviderName | ForEach-Object {
    if ($_.EventId -eq $processStartEventId -and $_.Data['ProcessID'] -and $_.Data['ParentProcessID']) {
      $processParents[[int] $_.Data.ProcessID] = [int] $_.Data.ParentProcessID
    }
  }
  do {
    $addedProcess = $false
    foreach ($entry in $processParents.GetEnumerator()) {
      if ($ProcessIds.Contains($entry.Value) -and $ProcessIds.Add($entry.Key)) {
        $addedProcess = $true
      }
    }
  } while ($addedProcess)

  $filePaths = @{}
  $appHostFileWrites = [System.Collections.Generic.List[string]]::new()
  $fileMutationEventIds = @(
    $fileEventId.Write,
    $fileEventId.SetInformation,
    $fileEventId.SetDelete,
    $fileEventId.Rename,
    $fileEventId.Flush,
    $fileEventId.DeletePath,
    $fileEventId.RenamePath,
    $fileEventId.SetLinkPath,
    $fileEventId.RenameAlternate,
    $fileEventId.CreateNewFile
  )

  Get-NormalizedTraceEvents -TraceFile $OutputFile -ProviderName $fileProviderName, $registryProviderName | ForEach-Object {
    if ($null -eq $_.ProcessId) { return }

    $eventProcessId = $_.ProcessId
    $eventId = $_.EventId
    $eventData = $_.Data
    if ($_.ProviderName -eq $fileProviderName) {
      $fileObjects = @($eventData['FileObject'], $eventData['FileKey'] | Where-Object { $_ } | ForEach-Object { $_.Trim() })
      $eventPath = "$(if ($eventData.ContainsKey('FilePath')) { $eventData.FilePath } else { $eventData['FileName'] })".Trim()
      if ($eventPath) {
        foreach ($fileObject in $fileObjects) { $filePaths[$fileObject] = $eventPath }
      } else {
        $eventPath = $fileObjects | ForEach-Object { $filePaths[$_] } | Where-Object { $_ } | Select-Object -First 1
      }
      if ($ProcessIds.Contains($eventProcessId) -and
          $eventId -in $fileMutationEventIds -and $eventPath -and
          $appHostFileWrites.Count -lt 30 -and
          (Test-AppOwnedHostPath -Candidate $eventPath `
            -DirectoryTails $HostDirectoryTails -FileTails $HostFileTails)) {
        $payload = @($eventData.GetEnumerator() | Sort-Object Key |
          ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ' '
        $appHostFileWrites.Add(
          "event $eventId, process $eventProcessId, path $eventPath`: $payload"
        )
      }
      if ($eventId -eq $fileEventId.NameDelete -and $eventData['FileKey']) {
        $filePaths.Remove($eventData.FileKey.Trim())
      }
      return
    }

    $keyObject = "$($eventData['KeyObject'])".Trim()
    if ($keyObject -and
        $eventId -in @($registryEventId.CreateKey, $registryEventId.OpenKey) -and
        $eventData.ContainsKey('Status') -and
        (Convert-RegistryEventNumber $eventData.Status) -eq $registrySuccessStatus) {
      $basePath = "$($eventData['BaseName'])".Trim()
      $trackedBasePath = $registryKeyPaths["$($eventData['BaseObject'])".Trim()]
      if ($trackedBasePath) {
        if (-not $basePath) {
          $basePath = $trackedBasePath
        } elseif ($basePath -notmatch '^(?:\\REGISTRY\\|HKEY_)') {
          $basePath = "$trackedBasePath\$basePath"
        }
      }
      $keyPath = @($basePath, "$($eventData['RelativeName'])".Trim() | Where-Object { $_ }) -join '\'
      if ($keyPath) {
        $registryKeyPaths[$keyObject] = $keyPath
      }
    }
    if ($registryKeyPaths[$keyObject] -and -not "$($eventData['KeyName'])".Trim()) {
      $eventData.ResolvedKeyName = $registryKeyPaths[$keyObject]
    }
    $payload = @($eventData.GetEnumerator() | Sort-Object Key |
      ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ' '
    $description = "event $eventId, process $eventProcessId`: $payload"
    if ($eventId -eq $registryEventId.Close) {
      $registryKeyPaths.Remove($keyObject)
    }
    if (-not (Test-PortableHostRegistryMutation -EventId $eventId `
        -EventData $eventData)) {
      return
    }
    if ($ProcessIds.Contains($eventProcessId)) {
      if ($appRegistryWrites.Count -lt 30) { $appRegistryWrites.Add($description) }
    } elseif ($externalOpenTubeXRegistryWrites.Count -lt 30) {
      $externalOpenTubeXRegistryWrites.Add($description)
    }
  }

  if ($appRegistryWrites.Count -gt 0) {
    $details = $appRegistryWrites | Out-String
    throw "The portable OpenTubeX process changed application-owned host registry state:`n$details"
  }
  if ($externalOpenTubeXRegistryWrites.Count -gt 0) {
    $details = $externalOpenTubeXRegistryWrites | Out-String
    throw "Windows changed OpenTubeX registry state outside the portable process:`n$details"
  }
  if ($appHostFileWrites.Count -gt 0) {
    $details = $appHostFileWrites | Out-String
    throw "The portable OpenTubeX process changed app-owned host files:`n$details"
  }
}
