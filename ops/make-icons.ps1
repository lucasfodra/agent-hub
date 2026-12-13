# Gera os ícones do PWA (não é usado em runtime).
#   powershell -ExecutionPolicy Bypass -File ops/make-icons.ps1
# O desenho: quadrado arredondado com gradiente roxo→ciano e um "H" escuro.
Add-Type -AssemblyName System.Drawing

function New-HubIcon {
  param([int]$Size, [string]$Out)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

  # fundo transparente
  $g.Clear([System.Drawing.Color]::Transparent)

  $radius = [int]($Size * 0.22)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $radius * 2
  $path.AddArc(0, 0, $d, $d, 180, 90)
  $path.AddArc($Size - $d, 0, $d, $d, 270, 90)
  $path.AddArc($Size - $d, $Size - $d, $d, $d, 0, 90)
  $path.AddArc(0, $Size - $d, $d, $d, 90, 90)
  $path.CloseFigure()

  $rect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 160, 140, 255),
    [System.Drawing.Color]::FromArgb(255, 76, 214, 232),
    [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)
  $g.FillPath($brush, $path)

  # "H" escuro
  $ink = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 10, 11, 15))
  $stroke = [math]::Round($Size * 0.11)
  $top = [math]::Round($Size * 0.27)
  $height = [math]::Round($Size * 0.46)
  $left = [math]::Round($Size * 0.31)
  $right = [math]::Round($Size * 0.69) - $stroke
  $mid = [math]::Round($Size * 0.5) - [math]::Round($stroke / 2)

  $g.FillRectangle($ink, $left, $top, $stroke, $height)
  $g.FillRectangle($ink, $right, $top, $stroke, $height)
  $g.FillRectangle($ink, $left, $mid, ($right + $stroke - $left), $stroke)

  $g.Dispose()
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "ok $Out ($Size x $Size)"
}

$web = Join-Path $PSScriptRoot '..\apps\web'
New-HubIcon -Size 512 -Out (Join-Path $web 'icon-512.png')
New-HubIcon -Size 192 -Out (Join-Path $web 'icon-192.png')
New-HubIcon -Size 180 -Out (Join-Path $web 'apple-touch-icon.png')
