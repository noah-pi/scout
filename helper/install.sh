#!/bin/bash
# Sets up Scout's video helper on your Mac. Everything goes in ~/.scout, plus
# one small file per Chrome that tells it where the helper is. No admin
# password. Run it again to update; run it with --remove to take it all out.
#
#   bash helper/install.sh        from your Scout folder
#   curl -fsSL https://raw.githubusercontent.com/noah-pi/scout/main/helper/install.sh | bash
set -euo pipefail

NAME=com.noahpi.scout_video
SCOUT_ID=iigiaeiifobebfnbgakjalejflhebpmf
SOURCE=https://raw.githubusercontent.com/noah-pi/scout/main/helper/scout_video.py
DIR="${HOME:?}/.scout"

if [ "$(uname)" = Darwin ]; then
  ROOT="$HOME/Library/Application Support"
  BROWSERS=("Google/Chrome" "Google/Chrome Beta" "Google/Chrome Canary" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge")
else
  ROOT="${XDG_CONFIG_HOME:-$HOME/.config}"
  BROWSERS=("google-chrome" "google-chrome-beta" "chromium")
fi

if [ "${1:-}" = --remove ]; then
  for b in "${BROWSERS[@]}"; do rm -f "${ROOT:?}/${b:?}/NativeMessagingHosts/${NAME:?}.json"; done
  rm -rf "${DIR:?}/venv" "${DIR:?}/python"
  rm -f "${DIR:?}/scout_video.py" "${DIR:?}/scout-video"
  rmdir "${DIR:?}" 2>/dev/null || true
  echo "Removed Scout's video helper. Your saved videos are still in Downloads."
  exit 0
fi

mkdir -p "$DIR"
here="$(cd "$(dirname "${BASH_SOURCE[0]:-/nowhere}")" 2>/dev/null && pwd || true)"
if [ -n "$here" ] && [ -f "$here/scout_video.py" ]; then
  cp "$here/scout_video.py" "$DIR/scout_video.py"
else
  curl -fsSL "$SOURCE" -o "$DIR/scout_video.py"
fi

# yt-dlp needs a recent Python. Apple's is older, so if there's no newer one,
# uv (from PyPI) fetches a private copy that only the helper uses.
recent='import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 11))'
if ! "$DIR/venv/bin/python" -c "$recent" 2>/dev/null; then
  python=""
  for p in python3.14 python3.13 python3.12 python3.11 /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
    if command -v "$p" >/dev/null && "$p" -c "$recent" 2>/dev/null; then python="$p"; break; fi
  done
  if [ -n "$python" ]; then
    "$python" -m venv --clear "$DIR/venv"
  else
    if ! python3 -c '' 2>/dev/null; then
      echo "macOS needs its command line tools first. Run: xcode-select --install   Then run this again."
      exit 1
    fi
    echo "Getting a newer Python for the helper…"
    boot="$(mktemp -d)"
    python3 -m venv "$boot/v"
    "$boot/v/bin/pip" install -q --disable-pip-version-check uv
    UV_PYTHON_INSTALL_DIR="$DIR/python" "$boot/v/bin/uv" venv -q --clear --seed --managed-python --python 3.13 "$DIR/venv"
    rm -rf "${boot:?}/v"
    rmdir "${boot:?}"
  fi
fi

echo "Getting yt-dlp, and the two tools it needs…"
"$DIR/venv/bin/python" -m pip install -q --disable-pip-version-check -U "yt-dlp[default]" deno imageio-ffmpeg

cat > "$DIR/scout-video" <<SH
#!/bin/bash
exec "$DIR/venv/bin/python" "$DIR/scout_video.py" "\$@"
SH
chmod +x "$DIR/scout-video"

for b in "${BROWSERS[@]}"; do
  # Google Chrome always; the others only if you have them.
  [ -d "$ROOT/$b" ] || [ "$b" = "${BROWSERS[0]}" ] || continue
  mkdir -p "$ROOT/$b/NativeMessagingHosts"
  cat > "$ROOT/$b/NativeMessagingHosts/$NAME.json" <<JSON
{
  "name": "$NAME",
  "description": "Saves videos for Scout, with yt-dlp",
  "path": "$DIR/scout-video",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$SCOUT_ID/"]
}
JSON
done
echo "Done. Go back to Scout's page in Chrome."
