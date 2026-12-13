# Sobe o hub se preciso e abre a janela do app.
# Chamado pelo atalho (via app-launch.vbs, sem console). O hubd sobe com
# HUB_LIFECYCLE=app: quando a janela fecha, ele encerra sozinho.
#
#   powershell -ExecutionPolicy Bypass -File ops\app-launch.ps1

$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$porta = 4310
$base = "http://127.0.0.1:$porta"

function HubNoAr {
  try {
    $r = Invoke-WebRequest -Uri "$base/api/health" -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

# 1. já está rodando? então só abre a janela
if (-not (HubNoAr)) {
  # 2. sobe escondido, herdando HUB_LIFECYCLE para o auto-encerramento
  $env:HUB_LIFECYCLE = 'app'
  Start-Process -FilePath 'node' `
    -ArgumentList 'apps/hubd/src/server.ts' `
    -WorkingDirectory $root `
    -WindowStyle Hidden

  # 3. espera ficar saudável (até 15s) antes de abrir a janela
  $ok = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (HubNoAr) { $ok = $true; break }
  }
  if (-not $ok) {
    # não abriu: mostra o motivo em vez de uma janela morta
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show(
      "O hubd não subiu em 15s.`n`nRode manualmente para ver o erro:`n  node apps/hubd/src/server.ts",
      'HUB') | Out-Null
    exit 1
  }
}

# 4. abre a janela do app instalado (PWA do Chrome); se não existir, modo --app
$chromeProxy = "$env:LOCALAPPDATA\Google\Chrome\Application\chrome_proxy.exe"
$appId = 'pajpndbkkpococbainjbkdmjeofacebf'   # HUB — orquestrador de agentes
if (Test-Path $chromeProxy) {
  Start-Process -FilePath $chromeProxy -ArgumentList "--profile-directory=Default", "--app-id=$appId"
} else {
  $edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
  if (Test-Path $edge) { Start-Process -FilePath $edge -ArgumentList "--app=$base", "--window-size=1440,900" }
  else { Start-Process $base }
}
