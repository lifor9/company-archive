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

# 1. Copy new *_morning_briefing.md files from Downloads if available
if (Test-Path $SourceDir) {
  $FoundFiles = Get-ChildItem -Path $SourceDir -Filter "*_morning_briefing.md" -File -ErrorAction SilentlyContinue
  foreach ($f in $FoundFiles) {
    $Dest = Join-Path $BriefingsDir $f.Name
    Copy-Item -Path $f.FullName -Destination $Dest -Force
    Write-Host "[복사 완료] $($f.Name) -> briefings/" -ForegroundColor Cyan
  }
}

# 2. Build static archive JSON/JS
Write-Host "`n[빌드 실행] node scripts/build-archive.mjs" -ForegroundColor Yellow
node scripts/build-archive.mjs
if ($LASTEXITCODE -ne 0) {
  throw "아카이브 빌드 중 오류가 발생했습니다."
}

# 3. Git Commit & Push if inside a Git repository with remote
if (-not $NoPush -and (Test-Path (Join-Path $ProjectRoot ".git"))) {
  $Status = git status --porcelain
  if ($Status) {
    $Today = Get-Date -Format "yyyy-MM-dd HH:mm"
    git add briefings updates docs .github README.md
    git commit -m "chore: update company analysis archive ($Today)"
    $Remotes = git remote
    if ($Remotes) {
      Write-Host "[Git Push] 원격 저장소로 푸시합니다..." -ForegroundColor Green
      git push
    } else {
      Write-Host "[안내] 로컬 커밋이 완료되었습니다. GitHub 원격 저장소(git remote add origin ...) 연결 후 푸시하세요." -ForegroundColor Green
    }
  } else {
    Write-Host "[안내] 변경된 브리핑 데이터가 없습니다." -ForegroundColor Gray
  }
}
