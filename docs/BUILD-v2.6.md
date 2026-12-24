# Build and sign Alektor 2.6.0 for Windows

The end user runs one NSIS setup file. The following steps are for the maintainer. The build contains no signing step. Do not commit the generated files or any certificate material. The [laptop guide](TEST-v2.6-el.md) covers the actual application tests.

## Build machine

Use Windows x64, Node.js 18 or newer, npm, .NET 10 SDK, NSIS 3 with makensis.exe on PATH, and a recent Windows SDK with MakeAppx.exe and SignTool.exe on PATH. Open a Windows Developer PowerShell in the repository root. The helper is self-contained. Target Windows 10 version 2004 (19041) or later, or Windows 11. The listener also needs an allowed deployment policy and permission from the signed-in user.

### Unsigned test

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run test:sensor
$env:ALEKTOR_REVISION = '6'
npm.cmd run build
```

The test installer is `dist\Alektor-Setup.exe`. Windows builds also produce an unsigned sparse MSIX. The installer skips identity registration for an unsigned helper. Test UI Automation, both switches, diagnostics and the delivery paths. Expect **UIA only — no identity**. Signing only the outer installer does not enable the listener. Never install a test root certificate or turn off Windows protections for this test.

On Linux, use the same commands with `npm`, the .NET 10 SDK, tar, zip, unzip and NSIS installed. This cross-compiles the x64 helper and produces an unsigned UIA-only Windows installer plus the existing Unix packages. The Linux build omits the Windows SDK identity package. Run `node --test test/installers.test.js` after that build. PowerShell stand-ins run when `ALEKTOR_TEST_PWSH` points to a PowerShell executable.

## Owner signing order

Perform these steps locally with the SSL.com YubiKey. Use the complete SHA-1 thumbprint of the signing certificate that starts with **E3A2BF3C**. No private key leaves the hardware. Run each step separately, check the result, and stop on any error. The commands below are instructions only.

The helper now handles recent Windows notifications, background observations and the optional Chrome/Edge bridge. Rebuild all three files with revision `6` (2.6.0.6) after signed package `2.6.0.5`. Revision 6 starts the Windows card through `cmd.exe`, retries a paused notification listener every ten minutes and sends the ChatGPT universal link to iPhones. Use a higher revision for any later package.

1. Prepare both manifests using the exact Subject from the signing certificate. Use a higher revision (0–65535) for each updated signed identity package under the same release. Changing the publisher changes identity. Windows must already trust the public chain.

```powershell
$thumb = (Read-Host 'Full signing certificate thumbprint').Replace(' ', '')
if ($thumb -notmatch '^E3A2BF3C[0-9A-Fa-f]{32}$') { throw 'Check the full thumbprint' }
$certificate = Get-Item "Cert:\CurrentUser\My\$thumb"
$env:ALEKTOR_PUBLISHER = $certificate.Subject
$env:ALEKTOR_REVISION = '6'
npm.cmd ci --ignore-scripts
npm.cmd run sensor:prepare
```

If the hardware provider exposes the certificate in LocalMachine instead, use that certificate store and the corresponding SignTool store option. Check that the generated publisher is identical in `dist\sensor\app.manifest` and `dist\sensor\identity\AppxManifest.xml`. XML entities are escaped automatically. The application manifest is embedded in the EXE. The identity package references that external EXE, so MakeAppx uses /nv as described in [Microsoft's sparse package instructions](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/grant-identity-to-nonpackaged-apps).

2. Sign **dist\sensor\Alektor.Sensor.exe** first. Its embedded profiles are covered by this signature. The helper rejects malformed profiles and loads no external scripts. The signed MSIX can also carry label-only updates.

```powershell
signtool.exe sign /sha1 $thumb /fd SHA256 /tr http://ts.ssl.com /td SHA256 dist\sensor\Alektor.Sensor.exe
signtool.exe verify /pa /v dist\sensor\Alektor.Sensor.exe
```

3. Sign **dist\sensor\Alektor.Sensor.msix** using the same certificate. This sparse package holds the identity, capabilities and logos. The helper executable stays external.

```powershell
signtool.exe sign /sha1 $thumb /fd SHA256 /tr http://ts.ssl.com /td SHA256 dist\sensor\Alektor.Sensor.msix
signtool.exe verify /pa /v dist\sensor\Alektor.Sensor.msix
```

4. Pack the two signed files into the installer. Use **sensor:pack** here. Running **build** or **sensor:prepare** again regenerates the staging files and may invalidate or overwrite signatures.

```powershell
npm.cmd run sensor:pack
```

5. Sign **dist\Alektor-Setup.exe** last, then verify it.

```powershell
signtool.exe sign /sha1 $thumb /fd SHA256 /tr http://ts.ssl.com /td SHA256 dist\Alektor-Setup.exe
signtool.exe verify /pa /v dist\Alektor-Setup.exe
```

Install the resulting file through the normal Windows UI. The per-user installation registers the package against the helper directory and invokes the helper's consent window. A denied or revoked permission leaves UIA available. A successful subscription alone is insufficient proof of callbacks. Confirm **Live event received** for the event path or **New notification found** for the periodic fallback, then confirm classification with an actual supported app. The latter tests GetNotificationsAsync and does not prove a NotificationChanged callback. Test upgrade, uninstall and a fresh installation. No step above uploads files, creates a release or changes a download link.

## Optional label-only profile updates

The label-only path applies exclusively to the original profiles.json. Any change to bin/agent-profiles.json needs a full helper and installer rebuild. Keep the previous staging directory, the original signed helper and the same publisher. Edit the existing labels in `native/windows/Alektor.Sensor/profiles.json`, increase `ALEKTOR_REVISION` and run `npm.cmd run test:sensor` followed by `npm.cmd run sensor:profiles`. This replaces the sparse package only. Sign the new MSIX, pack and sign the new installer as in steps 3–5. The helper loads labels only from a protected, signed installed identity package and falls back to embedded defaults if unavailable or invalid. Changes to executable names, app identities, channels or the schema require a new helper. This update path still needs verification on a signed installation.

## 2.6.1

Version 2.6.1 changes the helper, so all three files are built and signed again in the order above. The identity package becomes `2.6.1.<revision>`. Any revision works for the first package of 2.6.1, for example `1`.

The control names that the installed program may fetch are in `labels/v1.json`. Generate the file with `npm.cmd run labels` after any change to the names in `bin/agent-profiles.json` or `native/windows/Alektor.Sensor/profiles.json`, and raise `BUILTIN` in `bin/labels.js` in the same change. The revision in the file is a date and a counter (`2026121901`). Installed copies take the file only from `main`, only when its revision is higher than the one they were built with. To change names between releases, make the same change (names, a higher `BUILTIN`, `npm.cmd run labels`), run `npm.cmd test`, which compares the file with its sources, and put only `labels/v1.json` on `main`. No signing is needed for it. The file cannot add apps, processes or code.

## 2.6.2

Version 2.6.2 changes only JavaScript. The identity package follows the version in `package.json`, so it becomes `2.6.2.<revision>`, and the helper is published and signed again with it: all three files, in the order above. The helper source is the same as in 2.6.1.

## Optional background tabs since revision 5

`sensor:pack` generates the unpacked Manifest V3 folder from `browser/`, the signed helper's built-in catalog and `installer/browser-build.js`. The installed copy is in `%LOCALAPPDATA%\Programs\Alektor\Browser`. The source template alone is incomplete. No separate extension signing or publishing is part of this test build. The public manifest key keeps the unpacked ID stable. The installed files are writable by the current user, so load only the copy from an installer you trust.

Setup registers the local native messaging manifest under the current user's Chrome and Edge keys. It accepts only the generated extension origin. Uninstall removes owned registrations and installed files. Remove the extension in each browser profile as well. Loading it is optional and requires developer mode. Managed browsers can prohibit it. The bridge shares the signed helper executable, uses the local broker and requires no HTTP server.

See [the laptop checklist](TEST-v2.6-el.md) for tray, browser and phone tests. The browser test uses a mock native port. A real Windows host, signed registration and physical phone still require verification.
