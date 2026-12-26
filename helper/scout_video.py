#!/usr/bin/env python3
"""Scout's video helper: runs yt-dlp for the Scout extension.

Chrome starts it when Scout asks for a video and stops it afterwards; nothing
runs in between. It takes one web address at a time and writes one file to
Downloads/Scout videos. From Terminal: ~/.scout/scout-video 'https://…'

Messages are Chrome's native messaging format: a 4-byte length, then JSON.
"""
import json
import os
import re
import struct
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import urlsplit

VERSION = 1
FOLDER = "Scout videos"
OUT = Path(os.environ.get("SCOUT_VIDEO_OUT") or Path.home() / "Downloads") / FOLDER

# The largest version a Mac opens by itself (H.264 or HEVC, with AAC); VP9 and
# AV1 only when there's nothing else.
MAC = "[vcodec~='^(avc|h264|hvc|hev|h265)']"
FORMAT = f"bv*{MAC}+ba[acodec^=mp4a]/b{MAC}/bv*+ba/b"

SIGN_IN = re.compile(r"sign in to confirm|login required|log ?in to|private video|members[- ]only|age[- ]restricted|--cookies", re.I)
FINAL = [
    (re.compile(r"\bDRM\b"), "drm", "This video is protected (DRM), so it can’t be saved."),
    (re.compile(r"live event will begin|premieres in|not currently live|this live event", re.I), "live", "This hasn’t finished airing, so there’s no file to save yet."),
    (re.compile(r"video unavailable|has been removed|no longer available|account.*terminated", re.I), "gone", "The site says this video isn’t available."),
    (re.compile(r"no space left", re.I), "disk", "There isn’t enough disk space."),
]

child = None  # the yt-dlp under way


def web_address(url):
    parts = urlsplit(url if isinstance(url, str) else "")
    if parts.scheme not in ("http", "https") or not parts.hostname or re.search(r"[\s\x00-\x1f]", url):
        raise ValueError("Not a web address.")
    return url


def command(url, cookies):
    import imageio_ffmpeg

    return [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist", "--no-mtime",
        "--js-runtimes", f"deno:{Path(sys.executable).parent / 'deno'}",
        "--ffmpeg-location", imageio_ffmpeg.get_ffmpeg_exe(),
        "-f", FORMAT, "--merge-output-format", "mp4",
        "--match-filters", "!is_live", "--embed-metadata",
        "--retries", "5", "--fragment-retries", "10", "--concurrent-fragments", "4",
        "--newline", "--progress", "--progress-delta", "0.7",
        "--progress-template", "download:SCOUT %(info.vcodec)s %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s",
        "--print", "after_move:SCOUTFILE %(filepath)s", "--no-simulate", "--no-quiet",
        "-P", str(OUT), "-o", "%(title).90B - %(webpage_url_domain)s %(id)s - %(epoch>%Y-%m-%d)s.%(ext)s",
        *(["--cookies-from-browser", "chrome"] if cookies else []),
        "--", url,
    ]


def run(url, cookies, tell):
    """Returns (file, None) or (None, the error text)."""
    global child
    OUT.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1"}
    child = subprocess.Popen(command(url, cookies), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True, encoding="utf-8", errors="replace")
    saved, errors, skipped = None, [], False
    for line in child.stdout:
        line = line.strip()
        if line.startswith("SCOUTFILE "):
            saved = Path(line[10:])
        elif line.startswith("SCOUT "):
            codec, done, total = (line.split() + ["NA", "NA", "NA"])[1:4]
            try:
                part = min(1.0, float(done) / float(total))
            except (ValueError, ZeroDivisionError):
                part = None
            # Picture first, then sound: most of the bytes are the picture.
            if part is not None:
                part = 0.92 + 0.07 * part if codec == "none" else 0.92 * part
            tell({"type": "progress", "part": part})
        elif line.startswith("ERROR") or (line and errors and errors[-1] == "ERROR:"):
            # yt-dlp puts a carriage return after some ERROR:s, which reads
            # here as a line of its own; the reason is on the next.
            errors.append(line)
        elif "does not pass filter" in line:
            skipped = True
    child.wait()
    if saved and saved.exists():
        return saved, None
    return None, "this live event" if skipped else "\n".join(errors) or f"yt-dlp stopped (code {child.returncode})"


def update():
    # Nightly builds: sites change faster than the monthly releases.
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "-U", "--pre", "yt-dlp[default]"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300, check=False)


def save(url, cookies, tell):
    url = web_address(url)
    error = ""
    for attempt in (1, 2):
        saved, error = run(url, cookies, tell)
        if saved:
            return {"type": "saved", "file": f"{FOLDER}/{saved.name}"}
        if SIGN_IN.search(error):
            if cookies:
                return {"type": "failed", "kind": "refused", "error": "The site still refused, even with your sign-in."}
            return {"type": "failed", "kind": "signin", "error": "The site wants a sign-in for this one."}
        for pattern, kind, text in FINAL:
            if pattern.search(error):
                return {"type": "failed", "kind": kind, "error": text}
        if attempt == 1:
            tell({"type": "updating"})
            update()
    line = re.sub(r"^ERROR:\s*(\[[^\]]+\]\s*)?", "", error.splitlines()[-1])
    return {"type": "failed", "kind": "ytdlp", "error": f"yt-dlp couldn’t save it: {line[:160]}"}


def read_message():
    head = sys.stdin.buffer.read(4)
    if len(head) < 4:
        return None
    size = struct.unpack("=I", head)[0]
    if size > 1_000_000:
        return None
    return json.loads(sys.stdin.buffer.read(size))


def write_message(message):
    data = json.dumps(message).encode()
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()


def stop_when_chrome_hangs_up():
    # Chrome closes this end when you press Cancel or quit.
    sys.stdin.buffer.read(1)
    if child and child.poll() is None:
        child.terminate()
        try:
            child.wait(5)
        except subprocess.TimeoutExpired:
            child.kill()
    os._exit(0)


def from_chrome():
    message = read_message()
    if not isinstance(message, dict):
        return
    if message.get("type") == "hello":
        write_message({"ok": True, "version": VERSION})
    elif message.get("type") == "save":
        threading.Thread(target=stop_when_chrome_hangs_up, daemon=True).start()
        try:
            result = save(message.get("url"), message.get("cookies") is True, write_message)
        except Exception as error:  # Whatever it was, Scout should hear it.
            result = {"type": "failed", "kind": "helper", "error": str(error)[:200]}
        write_message(result)


def from_terminal(url):
    def tell(message):
        part = message.get("part")
        text = "Updating yt-dlp, then trying again…" if message["type"] == "updating" else f"Saving… {int(part * 100)}%" if part is not None else "Saving…"
        print(f"\r{text:<44}", end="", flush=True)

    result = save(url, "--signed-in" in sys.argv, tell)
    print("\r" + (f"Saved to Downloads/{result['file']}" if result["type"] == "saved" else result["error"]).ljust(44))
    return 0 if result["type"] == "saved" else 1


if __name__ == "__main__":
    first = sys.argv[1] if len(sys.argv) > 1 else ""
    if first.startswith("chrome-extension://"):
        from_chrome()
    elif first.startswith("http"):
        sys.exit(from_terminal(first))
    else:
        print("Usage: scout-video 'https://…' [--signed-in]")
        sys.exit(2)
