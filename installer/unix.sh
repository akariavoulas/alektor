#!/usr/bin/env bash
set -euo pipefail
umask 077
platform=$(uname -s)
if [[ "$platform" != "@PLATFORM@" ]]; then echo "This installer is for @PLATFORM@."; exit 1; fi
echo 'Alektor · Andreas Kariavoulas · MIT'
echo 'Get sounds and ntfy phone alerts for approvals and finished tasks.'
echo 'Installs Node.js locally if needed, backs up agent settings, adds hooks, MCP and Desktop shortcuts.'
echo 'Ήχος και ειδοποιήσεις ntfy για εγκρίσεις και ολοκλήρωση εργασιών.'
echo 'Εγκαθιστά τοπικά το Node.js αν λείπει, κρατά αντίγραφα και προσθέτει hooks, MCP και συντομεύσεις.'
read -rp 'Install / Εγκατάσταση [Enter] · Cancel [Ctrl+C] ' _ </dev/tty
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
read -rp 'Subscribe in ntfy, then Enter to test / Μετά την εγγραφή πάτησε Enter για δοκιμή ' _ </dev/tty
"$runtime" bin/alektor.js test
echo 'Restart your agents / Επανεκκίνηση των εφαρμογών. Codex: /hooks'
