#!/bin/bash
set -e

# Pass token via env: GITHUB_TOKEN=xxx bash build_mac.sh
if [[ -z "$GITHUB_TOKEN" ]]; then
  echo "Error: set GITHUB_TOKEN before running this script"
  exit 1
fi
REPO="letsalgoit/buildup_terminal"
TAG="v1.1.22"

echo "=== Step 1: Install Homebrew ==="
if ! command -v brew &>/dev/null; then
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi
# Apple Silicon path
if [[ -f "/opt/homebrew/bin/brew" ]]; then
  eval "$(/opt/homebrew/bin/brew shellenv)"
fi

echo "=== Step 2: Install Node.js ==="
if ! command -v node &>/dev/null; then
  brew install node
fi
echo "Node: $(node --version)"

echo "=== Step 3: Install Rust ==="
if ! command -v rustc &>/dev/null; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path
fi
source "$HOME/.cargo/env"
echo "Rust: $(rustc --version)"

echo "=== Step 4: Install Tauri CLI ==="
if ! cargo tauri --version &>/dev/null 2>&1; then
  cargo install tauri-cli --version "^2" --locked
fi

echo "=== Step 5: npm install ==="
npm install

echo "=== Step 6: Build ==="
export TAURI_SIGNING_PRIVATE_KEY="dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V5ClJXUlRZMEl5NCtDQkZzRlBaRE8vbUVHOS8wUEw4cXNzWGM1UWlyQmJFK3JTZEZmREZwMEFBQkFBQUFBQUFBQUFBQUlBQUFBQTJJc2Ntc0ZLOWgzcUVONlRzaE9sR29mWjhQOFVTeFI0QlpiVG4vSk92QjNhb0xTM2E1bnl3dCtZT3RYdUM3T0M1SHpqa1YzZmxqU2RDWDYwY2VzN3Jwb1pVTDFmMkxQKzRCaTNkK3BSUmNiYjB5R3U3QkRkY1V5QjJJTWlqQU9Wb1F0MXhqeklTMzg5Cg=="
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="manish_letsalgoit"
npm run tauri build

echo "=== Step 7: Find built files ==="
DMG=$(find src-tauri/target/release/bundle/dmg -name "*.dmg" 2>/dev/null | head -1)
SIG=$(find src-tauri/target/release/bundle/dmg -name "*.sig" 2>/dev/null | head -1)
UPDATER=$(find src-tauri/target/release/bundle/macos -name "*.tar.gz" 2>/dev/null | head -1)
UPDATER_SIG=$(find src-tauri/target/release/bundle/macos -name "*.tar.gz.sig" 2>/dev/null | head -1)

if [[ -z "$DMG" ]]; then
  echo "ERROR: .dmg not found. Build may have failed."
  exit 1
fi
echo "DMG: $DMG"

echo "=== Step 8: Upload to GitHub release $TAG ==="
RELEASE_JSON=$(curl -sf -H "Authorization: token $GITHUB_TOKEN" \
  "https://api.github.com/repos/$REPO/releases/tags/$TAG")
UPLOAD_URL=$(echo "$RELEASE_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['upload_url'])" | sed 's/{?name,label}//')

upload_file() {
  local FILE="$1"
  local NAME
  NAME=$(basename "$FILE" | python3 -c "import sys,urllib.parse; print(urllib.parse.quote(sys.stdin.read().strip()))")
  echo "Uploading $NAME..."
  curl -s -X POST \
    -H "Authorization: token $GITHUB_TOKEN" \
    -H "Content-Type: application/octet-stream" \
    --data-binary @"$FILE" \
    "${UPLOAD_URL}?name=${NAME}" > /dev/null
  echo "  Done."
}

upload_file "$DMG"
[[ -n "$SIG" ]] && upload_file "$SIG"
[[ -n "$UPDATER" ]] && upload_file "$UPDATER"
[[ -n "$UPDATER_SIG" ]] && upload_file "$UPDATER_SIG"

echo ""
echo "=== ALL DONE ==="
echo "Files uploaded to: https://github.com/$REPO/releases/tag/$TAG"
echo "DMG is at: $DMG"
echo "(You can also just AirDrop the DMG directly)"
