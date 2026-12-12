#!/usr/bin/env bash
set -euo pipefail
umask 077
platform=$(uname -s)
if [[ "$platform" != "@PLATFORM@" ]]; then echo "This installer is for @PLATFORM@."; exit 1; fi
# Finder launches the .app directly. Keep the v2 terminal path on headless systems.
ui=terminal
if [[ "$platform" == Darwin ]]; then
  ui=mac
elif [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  if command -v zenity >/dev/null; then ui=zenity
  elif command -v kdialog >/dev/null; then ui=kdialog; fi
fi
dialog() {
  case "$ui" in
    mac) osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "Alektor" buttons {"Cancel", "OK"} default button "OK" cancel button "Cancel"' -e 'end run' "$1" ;;
    zenity) zenity --question --title=Alektor --width=480 --ok-label=OK --text="$1" ;;
    kdialog) kdialog --title Alektor --yesno "$1" ;;
    terminal) printf '%s\n' "$1"; read -rp 'OK [Enter] · Cancel [Ctrl+C] ' _ </dev/tty ;;
  esac
}
dialog 'Alektor 2.1 · Andreas Kariavoulas · MIT

Quit Claude Desktop first. Get sound and ntfy phone alerts. Setup installs Node.js locally if needed, backs up settings and adds MCP, hooks and Desktop shortcuts. Two switches start ON by default.
A. Claude Chat (notify_user)
B. Code (Claude Code, Codex, Gemini hooks)

Κλείσε πλήρως το Claude Desktop. Ήχος και ειδοποιήσεις ntfy στο κινητό. Εγκαθιστά τοπικά το Node.js αν λείπει, κρατά αντίγραφα και προσθέτει MCP, hooks και συντομεύσεις. Οι δύο διακόπτες ξεκινούν ενεργοί.
Α. Συνομιλίες Claude (notify_user)
Β. Κώδικας (Claude Code, Codex, Gemini)' || exit 0
trap 'dialog "Setup failed. Check the network and agent configuration files. / Η εγκατάσταση απέτυχε. Έλεγξε το δίκτυο και τις ρυθμίσεις." || true' ERR
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
if [[ "$platform" == Darwin ]]; then decoder=-D; else decoder=--decode; fi
base64 "$decoder" <<'PAYLOAD' | tar xzf -
@PAYLOAD@
PAYLOAD

root="$HOME/.alektor"
mkdir -p "$root" "$HOME/.local/bin"
if node -e 'process.exit(+process.versions.node.split(".")[0] < 18 ? 1 : 0)' 2>/dev/null; then
  runtime=$(node -p 'process.execPath')
else
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) echo 'Install Node.js 18+ for this CPU first.'; exit 1 ;;
  esac
  os=$(echo "$platform" | tr '[:upper:]' '[:lower:]')
  base=https://nodejs.org/dist/latest-v22.x
  curl -fsSL "$base/SHASUMS256.txt" -o sums
  grep -E " node-v22[.0-9]+-$os-$arch.tar.gz$" sums > digest
  archive=$(awk '{print $2}' digest)
  curl -fsSL "$base/$archive" -o "$archive"
  if [[ "$platform" == Darwin ]]; then shasum -a 256 -c digest; else sha256sum -c digest; fi
  tar xzf "$archive" "${archive%.tar.gz}/bin/node"
  cp "${archive%.tar.gz}/bin/node" "$root/node"
  runtime="$root/node"
fi
"$runtime" bin/alektor.js setup
"$runtime" bin/alektor.js desktop-install
wrapper="$HOME/.local/bin/alektor"
if [[ ! -e "$wrapper" ]] || grep -q '^# Alektor installer$' "$wrapper"; then
  printf '#!/usr/bin/env bash\n# Alektor installer\nexec %q %q "$@"\n' "$runtime" "$root/alektor.js" > "$wrapper"
  chmod +x "$wrapper"
else
  echo "Existing $wrapper kept. Use the Desktop shortcuts."
fi
printf '#!/usr/bin/env bash\nset -e\n%q %q uninstall --purge\n' "$runtime" "$root/alektor.js" > "$root/uninstall.command"
chmod +x "$root/uninstall.command"
if [[ "$platform" == Darwin ]]; then
  cp "$root/uninstall.command" "$HOME/Desktop/Alektor Uninstall.command"
else
  echo "Uninstall with $root/uninstall.command"
fi
"$runtime" pair.js --terminal
if [[ "$platform" == Darwin ]]; then open pair.html || true
elif [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then xdg-open "$tmp/pair.html" || true; fi
dialog 'Subscribe in ntfy, then click OK to test. Restart Claude Desktop and your agents. Switch Chat or Code from the Desktop.
Κάνε εγγραφή στο ntfy και πάτησε OK για δοκιμή. Άνοιξε ξανά το Claude Desktop και τους agents. Άλλαξε Chat ή Code από την επιφάνεια εργασίας.' || exit 0
"$runtime" bin/alektor.js test
echo 'Restart your agents / Επανεκκίνηση των εφαρμογών. Codex: /hooks'
