// pack.mjs -- signs src-tauri/target/release/pawplayer.exe, packs it into src-tauri/target/msix/PawPlayer_<version>_x64.msix
// and signs that. Run by npm run build:app after tauri build, and before it with --check, which only looks whether signing can
// work, so a missing login is said before the long build. Taken from Phosphor's tools/msix/pack.mjs.
// The version is package.json's MAJOR.MINOR, then the commit count, then 0 (the fourth field is the Store's), so each
// commit gives an MSIX that installs over the last one. Older packages stay beside it. --apk names a copy of the Android
// package the same way (npm run build:android).
// Signing is a PowerShell file of your own, named in PAW_SIGN_LIB, with Get-SigningSettings, Test-SigningLogin and Invoke-Signing (Azure Artifact Signing; its settings are in the environment or in
// %USERPROFILE%\.tauri\pawscript-signing.json). Only the files' hashes leave the PC. The certificate's subject is the
// manifest's publisher, and neither it nor another setting is printed. With no settings the package is signed with
// OpenValence's test certificate from Cert:\CurrentUser\My and the exe is not signed. Windows installs that package only
// when the certificate is in LocalMachine\TrustedPeople (Phosphor's install-test-cert.ps1 puts it there).
// Every signature has an RFC 3161 timestamp, so it stays valid after the certificate has expired.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lockStamp } from '../../dev/make-notices.mjs';

const tauri = fileURLToPath(new URL('..', import.meta.url));
const [major, minor] = JSON.parse(readFileSync(tauri + '../package.json', 'utf8')).version.split('.');
const commits = process.env.PAW_BUILD || execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: tauri, encoding: 'utf8' }).trim();   // PAW_BUILD: the public copy has a history of its own
const version = `${major}.${minor}.${commits}.0`;
if (process.argv.includes('--apk')) { // Gradle's name says nothing: a copy with the version in it
  if (!readFileSync(tauri + 'gen/android/app/src/main/assets/THIRD-PARTY.txt', 'utf8').includes(`Lock files: ${lockStamp()}`)) { console.error('apk: assets/THIRD-PARTY.txt is of other lock files than these: run node dev/make-notices.mjs'); process.exit(1); }
  const apk = `${tauri}target/apk/PawPlayer_${version}_arm64.apk`;
  mkdirSync(tauri + 'target/apk', { recursive: true });
  copyFileSync(tauri + 'gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk', apk);
  console.log(`apk: ${apk}`);
  process.exit(0);
}
if (process.platform !== 'win32') { console.log('msix: only Windows has MSIX packages, so there is no package here'); process.exit(0); }
const out = tauri + 'target/msix/', layout = out + 'layout/', msix = `${out}PawPlayer_${version}_x64.msix`;
const exe = tauri + 'target/release/pawplayer.exe', TEST = 'CN=07BEAB46-322D-482C-8BCF-609C4A25D7D8';
const fail = (why) => { console.error(`msix: ${why}`); process.exit(1); };

/** Runs `body` in PowerShell with sign.ps1 loaded and its settings in $s, when there are any -> what it wrote. A failure
 *  ends the build, its text without the settings' values. */
function signing(body, file = '') {
  const r = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'; $s = $null
    try { if ($env:PAW_SIGN_LIB) { . $env:PAW_SIGN_LIB; $s = Get-SigningSettings }; if ($s) { ${body} } }
    catch {
      $m = "$_"
      if ($s) {
        $names = @($s.Values) + @($s.MSIX_PUBLISHER -split ',\\s*' | ForEach-Object { ($_ -split '=', 2)[1] }) + @(([uri]$s.AZURE_ARTIFACT_SIGNING_ENDPOINT).Host)
        foreach ($v in $names | Where-Object { $_ -and $_.Length -gt 3 } | Sort-Object Length -Descending) { $m = $m -replace [regex]::Escape($v), '***' }
      }
      [Console]::Error.WriteLine($m); exit 1
    }`], { encoding: 'utf8', windowsHide: true, env: { ...process.env, PAW_SIGN_FILE: file, PAW_SIGN_LIB: process.env.PAW_SIGN_LIB || '' } });
  if (r.error) fail(`PowerShell 7 (pwsh) did not start, and signing needs it: ${r.error.message}`);
  if (r.status) fail(`signing failed, so there is no package. ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const NONE = "msix: no signing settings on this PC, so the package gets the test certificate and the exe is not signed";
if (process.argv.includes('--check')) {
  console.log(signing("Test-SigningLogin; 'yes'") ? 'msix: signed in to Artifact Signing' : NONE);
  process.exit(0);
}

rmSync(msix, { force: true }); // whatever fails below, no earlier build of this version is taken for this one
if (!existsSync(exe)) fail(`${exe} is missing; run tauri build first`);
const publisher = signing('Test-SigningLogin; $s.MSIX_PUBLISHER');
if (publisher) signing('Invoke-Signing $s $env:PAW_SIGN_FILE', exe); else console.log(NONE);

const kits = 'C:/Program Files (x86)/Windows Kits/10/bin/';
const sdk = existsSync(kits) && readdirSync(kits).filter((v) => existsSync(kits + v + '/x64/makeappx.exe'))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
if (!sdk) fail(`there is no makeappx.exe under ${kits}; install the Windows SDK`);
const notices = tauri + 'msix/THIRD-PARTY.txt';
if (!readFileSync(notices, 'utf8').includes(`Lock files: ${lockStamp()}`)) fail('msix/THIRD-PARTY.txt is of other lock files than these: run node dev/make-notices.mjs');
const run = (tool, args) => {
  try { execFileSync(kits + sdk + '/x64/' + tool, args, { encoding: 'utf8', windowsHide: true }); return true; }
  catch (e) { if (!publisher) console.error(`${e.stdout ?? ''}${e.stderr ?? ''}`.trim()); return false; }
};

rmSync(layout, { recursive: true, force: true });
mkdirSync(layout + 'Assets', { recursive: true });
copyFileSync(exe, layout + 'pawplayer.exe');
copyFileSync(tauri + '../LICENSE', layout + 'LICENSE.txt');
copyFileSync(notices, layout + 'THIRD-PARTY.txt');
for (const a of ['StoreLogo', 'Square44x44Logo', 'Square71x71Logo', 'Square150x150Logo']) {
  copyFileSync(`${tauri}icons/${a}.png`, `${layout}Assets/${a}.png`);
}
const xml = (publisher || TEST).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
writeFileSync(layout + 'AppxManifest.xml', readFileSync(tauri + 'msix/AppxManifest.xml', 'utf8').replace('{{VERSION}}', version).replace('{{PUBLISHER}}', () => xml));
if (!run('makeappx.exe', ['pack', '/o', '/d', layout, '/p', msix])) { rmSync(msix, { force: true }); fail('makeappx could not make the package'); }

process.on('exit', (code) => { if (code) rmSync(msix, { force: true }); }); // not signed: no package
if (publisher) signing('Invoke-Signing $s $env:PAW_SIGN_FILE', msix);
else {
  if (!run('signtool.exe', ['sign', '/fd', 'SHA256', '/a', '/s', 'My', '/n', TEST.slice(3), '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256', msix])) {
    fail(`signing failed, so there is no package. It needs a certificate for ${TEST} in Cert:\\CurrentUser\\My, and the network for the timestamp.`);
  }
  // /tw: a signature with no timestamp is a warning, exit code 2
  if (!run('signtool.exe', ['verify', '/pa', '/tw', msix])) fail('the signature is not valid or has no timestamp, so there is no package');
}
console.log(`msix: ${msix} (${version}, ${publisher ? 'it and the exe signed with Artifact Signing' : 'signed with the test certificate'}, timestamped)`);
