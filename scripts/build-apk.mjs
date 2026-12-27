import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const androidDir = fileURLToPath(new URL('../android/', import.meta.url))
const capCli = fileURLToPath(new URL('../node_modules/@capacitor/cli/bin/capacitor', import.meta.url))
const onWindows = process.platform === 'win32'
const npmCli = process.env.npm_execpath
const localProperties = fileURLToPath(new URL('../android/local.properties', import.meta.url))
const projectSdk = fileURLToPath(new URL('../.android-sdk/', import.meta.url))
const projectJdkRoot = fileURLToPath(new URL('../.jdk21/', import.meta.url))
const localJdkDir = existsSync(projectJdkRoot)
  ? readdirSync(projectJdkRoot).find((name) => name.startsWith('jdk-21'))
  : undefined
const localJdk = localJdkDir ? fileURLToPath(new URL(`../.jdk21/${localJdkDir}/`, import.meta.url)) : undefined
const sdkFromLocalProperties = existsSync(localProperties)
  ? readFileSync(localProperties, 'utf8').match(/^sdk\.dir=(.+)$/m)?.[1]?.replace(/\\:/g, ':')
  : undefined
const androidSdk = [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  sdkFromLocalProperties,
  process.env.LOCALAPPDATA && `${process.env.LOCALAPPDATA}\\Android\\Sdk`,
  projectSdk,
].find((candidate) => candidate && existsSync(candidate))
const projectGradleHome = fileURLToPath(new URL('../.gradle-cache/', import.meta.url))

if (!androidSdk) {
  console.error('Android SDK not found. Install Android SDK Platform 37 and set ANDROID_HOME, or use Android Studio once to create android/local.properties.')
  process.exit(1)
}
if (!npmCli) {
  console.error('Run this command with npm: npm run android:apk')
  process.exit(1)
}

function run(label, command, args, cwd = root) {
  console.log(`\n> ${label}`)
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      ANDROID_HOME: androidSdk,
      ANDROID_SDK_ROOT: androidSdk,
      JAVA_HOME: localJdk ?? process.env.JAVA_HOME,
      Path: localJdk
        ? `${fileURLToPath(new URL(`../.jdk21/${localJdkDir}/bin/`, import.meta.url))}${process.platform === 'win32' ? ';' : ':'}${process.env.Path ?? process.env.PATH ?? ''}`
        : process.env.Path ?? process.env.PATH,
      GRADLE_USER_HOME: process.env.GRADLE_USER_HOME ?? projectGradleHome,
      CAP_TELEMETRY_DISABLED: 'true',
    },
  })
  if (result.error) {
    console.error(result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('Build the React app', process.execPath, [npmCli, 'run', 'build'])

if (!existsSync(androidDir)) {
  run('Create the Android platform project', process.execPath, [capCli, 'add', 'android'])
}

run('Copy the web app into Android', process.execPath, [capCli, 'sync', 'android'])
run(
  'Build the debug APK',
  onWindows ? process.env.ComSpec ?? 'cmd.exe' : 'bash',
  onWindows ? ['/d', '/s', '/c', 'gradlew.bat assembleDebug'] : ['./gradlew', 'assembleDebug'],
  androidDir,
)
const apkSource = fileURLToPath(new URL('../android/app/build/outputs/apk/debug/app-debug.apk', import.meta.url))
const apkNamed = fileURLToPath(new URL('../android/app/build/outputs/apk/debug/PDF Studio.apk', import.meta.url))
copyFileSync(apkSource, apkNamed)
console.log('\nAPK: android/app/build/outputs/apk/debug/PDF Studio.apk')
