param(
  [string]$SourceDir = "$env:USERPROFILE\Downloads",
  [switch]$NoPush
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

$BriefingsDir = Join-Path $ProjectRoot "briefings"
if (-not (Test-Path $BriefingsDir)) {
  New-Item -ItemType Directory -Path $BriefingsDir | Out-Null
}

# 1. Copy new briefing .md files from Downloads ONLY if new or newer than existing briefings/ file
if (Test-Path $SourceDir -ErrorAction SilentlyContinue) {
  $FoundFiles = Get-ChildItem -Path $SourceDir -Filter "*.md" -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '(briefing|브리핑)' }
  foreach ($f in $FoundFiles) {
    $Dest = Join-Path $BriefingsDir $f.Name
    if (-not (Test-Path $Dest) -or ($f.LastWriteTime -gt (Get-Item $Dest).LastWriteTime)) {
      Copy-Item -Path $f.FullName -Destination $Dest -Force
      Write-Host "[복사 완료] $($f.Name) -> briefings/" -ForegroundColor Cyan
    } else {
      Write-Host "[최신본 유지] briefings/$($f.Name) 파일이 더 최신이므로 덮어쓰지 않습니다." -ForegroundColor DarkGray
    }
  }
}

# 2. Build static archive JSON/JS
Write-Host "`n[빌드 실행] node scripts/build-archive.mjs" -ForegroundColor Yellow
node scripts/build-archive.mjs
if ($LASTEXITCODE -ne 0) {
  throw "아카이브 빌드 중 오류가 발생했습니다."
}

# 3. Git Commit (all project files including scripts/) & Push
if (-not $NoPush -and (Test-Path (Join-Path $ProjectRoot ".git"))) {
  $Status = git status --porcelain
  if ($Status) {
    $Today = Get-Date -Format "yyyy-MM-dd HH:mm"
    git add -A
    git commit -m "chore: update company analysis archive and parser ($Today)"
  }

  $Remotes = git remote
  if ($Remotes) {
    $Unpushed = git rev-list "@{u}..HEAD" --count 2>$null
    if ($Status -or ($Unpushed -and [int]$Unpushed -gt 0)) {
      Write-Host "[Git Push] 원격 저장소(GitHub Pages)로 푸시합니다..." -ForegroundColor Green
      git push
    } else {
      Write-Host "[안내] 원격 저장소와 이미 최신 상태로 동기화되어 있습니다." -ForegroundColor Gray
    }
  } else {
    Write-Host "[안내] 로컬 커밋이 완료되었습니다. GitHub 원격 저장소 연결 후 푸시하세요." -ForegroundColor Green
  }
}
