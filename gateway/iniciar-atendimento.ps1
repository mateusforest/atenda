$ErrorActionPreference = 'Stop'
$stateDir = Join-Path $env:LOCALAPPDATA 'Atenda\WhatsApp-1'
$envFile = Join-Path $stateDir 'atendimento.env'
$portalFile = Join-Path $stateDir 'portal.env'
# ConvertFrom-StringData trata \ como escape e falha com caminhos do Windows (\Users).
$config = @{}
foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') { $config[$Matches[1]] = $Matches[2].Trim().Trim('"') }
}
$node = (Get-Command node.exe).Source
$worker = Join-Path $PSScriptRoot 'atendimento.mjs'
$mutex = [Threading.Mutex]::new($false, 'Local\AtendaWhatsAppAtendimento')
if (!$mutex.WaitOne(0)) { exit }
$worker = '"--env-file=' + $portalFile + '" "--env-file=' + $envFile + '" "' + $worker + '"'
$service = $null
try {
    $gateway = $null
    while ($true) {
        $socket = [Net.Sockets.TcpClient]::new()
        try { $socket.Connect('127.0.0.1',38741) } catch {}
        $online = $socket.Connected
        $socket.Dispose()
        if (!$online -and (!$gateway -or $gateway.HasExited)) {
            $gateway = Start-Process -FilePath $node -ArgumentList 'iniciar-atenda.cjs' -WorkingDirectory $config.WA_AKG_DIR -WindowStyle Hidden -PassThru
        }
        # O atendimento roda em processo separado para este laco religar o gateway quando so ele cair.
        if ($online -and (!$service -or $service.HasExited)) {
            $service = Start-Process -FilePath $node -ArgumentList $worker -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
        }
        Start-Sleep -Seconds 8
    }
} finally {
    if ($service -and !$service.HasExited) { $service.Kill() }
    $mutex.ReleaseMutex(); $mutex.Dispose()
}

