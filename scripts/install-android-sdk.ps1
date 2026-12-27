$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sdkRoot = Join-Path $repoRoot '.android-sdk'
$toolsDir = Join-Path $sdkRoot 'cmdline-tools\latest'
$sdkManager = Join-Path $toolsDir 'bin\sdkmanager.bat'
$archive = Join-Path $repoRoot '.android-sdk-tools.zip'
$staging = Join-Path $repoRoot '.android-sdk-staging'
$toolsUrl = 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip'
$expectedSha256 = '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
$jdkRoot = Join-Path $repoRoot '.jdk21'
$jdkArchive = Join-Path $repoRoot '.temurin-jdk21.zip'

if (-not (Test-Path -LiteralPath $sdkManager)) {
    Invoke-WebRequest -Uri $toolsUrl -OutFile $archive
    $actualSha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualSha256 -ne $expectedSha256) {
        throw "Android command-line tools checksum mismatch: $actualSha256"
    }

    New-Item -ItemType Directory -Force -Path $staging | Out-Null
    Expand-Archive -LiteralPath $archive -DestinationPath $staging -Force
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $toolsDir) | Out-Null
    Move-Item -LiteralPath (Join-Path $staging 'cmdline-tools') -Destination $toolsDir
}

$jdkHome = Get-ChildItem -LiteralPath $jdkRoot -Directory -Filter 'jdk-21*' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $jdkHome) {
    $jdkAsset = (Invoke-RestMethod -Uri 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse')[0]
    Invoke-WebRequest -Uri $jdkAsset.binary.package.link -OutFile $jdkArchive
    $actualJdkSha256 = (Get-FileHash -LiteralPath $jdkArchive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualJdkSha256 -ne $jdkAsset.binary.package.checksum.ToLowerInvariant()) {
        throw "Temurin JDK checksum mismatch: $actualJdkSha256"
    }
    New-Item -ItemType Directory -Force -Path $jdkRoot | Out-Null
    Expand-Archive -LiteralPath $jdkArchive -DestinationPath $jdkRoot -Force
    $jdkHome = Get-ChildItem -LiteralPath $jdkRoot -Directory -Filter 'jdk-21*' |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}

$env:JAVA_HOME = $jdkHome
$env:Path = (Join-Path $jdkHome 'bin') + [IO.Path]::PathSeparator + $env:Path

$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot
$env:GRADLE_USER_HOME = Join-Path $repoRoot '.gradle-cache'
$env:CAP_TELEMETRY_DISABLED = 'true'

# The Gradle wrapper uses a 10 second connect timeout that can fail in this environment.
$gradleCache = Join-Path $env:GRADLE_USER_HOME 'wrapper\dists\gradle-9.8.2-bin\3hrm1h0dxkrpo87ppknrqn4cy'
$gradleZip = Join-Path $gradleCache 'gradle-9.8.2-bin.zip'
$gradleSha256 = '21bd5da2de49b642904077f38c0efdc7778e92b3ed0889392dca61b97e389607'
if (-not (Test-Path -LiteralPath $gradleZip)) {
    New-Item -ItemType Directory -Force -Path $gradleCache | Out-Null
    Invoke-WebRequest -Uri 'https://downloads.gradle.org/distributions/gradle-9.8.2-bin.zip' -OutFile $gradleZip
}
$actualGradleSha256 = (Get-FileHash -LiteralPath $gradleZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualGradleSha256 -ne $gradleSha256) {
    throw "Gradle distribution checksum mismatch: $actualGradleSha256"
}

& $sdkManager "--sdk_root=$sdkRoot" --install 'platforms;android-37.0' 'build-tools;36.0.0' 'build-tools;37.0.0' 'platform-tools'
if ($LASTEXITCODE -ne 0) {
    throw 'Android SDK package installation failed.'
}

& npm.cmd run android:apk
if ($LASTEXITCODE -ne 0) {
    throw 'The APK build failed.'
}
