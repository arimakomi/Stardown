import { StardownConfig, getMaxFileSizeMb } from './stardownConfig';

export function generateConfigPy(config: StardownConfig): string {
  const maxMb = getMaxFileSizeMb(config.botApiMode);
  return `"""Typed configuration loader for Stardown Telegram Bot."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()


def _parse_int_set(raw: str) -> set[int]:
    result: set[int] = set()
    for part in raw.split(","):
        cleaned = part.strip()
        if cleaned.isdigit():
            result.add(int(cleaned))
    return result


def _parse_bool(raw: str, default: bool = True) -> bool:
    cleaned = raw.strip().lower()
    if not cleaned:
        return default
    return cleaned in {"1", "true", "yes", "on"}


@dataclass(slots=True)
class Settings:
    bot_name: str = "stardown"
    bot_token: str = ""
    admin_ids: set[int] = field(default_factory=set)
    allowed_ids: set[int] = field(default_factory=set)
    access_policy: str = "${config.accessPolicy}"
    force_join_channel: str = ""
    group_auto_download: bool = True
    bot_api_mode: str = "${config.botApiMode}"
    local_bot_api_url: str = ""
    max_file_size_mb: int = ${maxMb}
    default_quality: str = "${config.defaultQuality}"
    audio_format: str = "${config.audioFormat}"
    max_concurrent_downloads: int = ${config.maxConcurrentDownloads}
    proxy_url: str = ""
    ytdlp_proxy_url: str = ""
    cookies_file: Path = Path("data/cookies.txt")
    state_file: Path = Path("data/state.json")
    download_dir: Path = Path("downloads")

    @property
    def effective_ytdlp_proxy(self) -> str:
        raw = self.ytdlp_proxy_url.strip()
        if raw.lower() in {"direct", "none", "off"}:
            return ""
        return raw or self.proxy_url.strip()

    @classmethod
    def from_env(cls) -> "Settings":
        token = os.getenv("BOT_TOKEN", "").strip()
        if not token:
            raise RuntimeError("BOT_TOKEN is required. Run 'stardown config' or set .env.")

        download_dir = Path(os.getenv("DOWNLOAD_DIR", "downloads")).resolve()
        download_dir.mkdir(parents=True, exist_ok=True)

        cookies_file = Path(os.getenv("COOKIES_FILE", "data/cookies.txt")).resolve()
        cookies_file.parent.mkdir(parents=True, exist_ok=True)

        state_file = Path(os.getenv("STATE_FILE", str(cookies_file.parent / "state.json"))).resolve()
        state_file.parent.mkdir(parents=True, exist_ok=True)

        return cls(
            bot_name=os.getenv("BOT_NAME", "stardown").strip() or "stardown",
            bot_token=token,
            admin_ids=_parse_int_set(os.getenv("ADMIN_IDS", "")),
            allowed_ids=_parse_int_set(os.getenv("ALLOWED_IDS", "")),
            access_policy=os.getenv("ACCESS_POLICY", "${config.accessPolicy}").strip().lower(),
            force_join_channel=os.getenv("FORCE_JOIN_CHANNEL", "").strip(),
            group_auto_download=_parse_bool(os.getenv("GROUP_AUTO_DOWNLOAD", "true"), default=True),
            bot_api_mode=os.getenv("BOT_API_MODE", "${config.botApiMode}").strip().lower(),
            local_bot_api_url=os.getenv("LOCAL_BOT_API_URL", "").strip(),
            max_file_size_mb=int(os.getenv("MAX_FILE_SIZE_MB", "${maxMb}")),
            default_quality=os.getenv("DEFAULT_QUALITY", "${config.defaultQuality}").strip(),
            audio_format=os.getenv("AUDIO_FORMAT", "${config.audioFormat}").strip().lower(),
            max_concurrent_downloads=max(1, int(os.getenv("MAX_CONCURRENT_DOWNLOADS", "${config.maxConcurrentDownloads}"))),
            proxy_url=os.getenv("PROXY_URL", "").strip(),
            ytdlp_proxy_url=os.getenv("YTDLP_PROXY_URL", "").strip(),
            cookies_file=cookies_file,
            state_file=state_file,
            download_dir=download_dir,
        )
`;
}

export function generateDownloaderPy(config: StardownConfig): string {
  return `"""High-speed multi-connection asynchronous media downloader for Stardown."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Coroutine
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import yt_dlp

from config import Settings

logger = logging.getLogger("stardown.downloader")

_PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")

_PLATFORM_FA_MAP: dict[str, str] = {
    "youtube": "یوتیوب",
    "youtubetab": "یوتیوب",
    "instagram": "اینستاگرام",
    "tiktok": "تیک‌تاک",
    "twitter": "ایکس (توییتر)",
    "x": "ایکس (توییتر)",
    "aparat": "آپارات",
    "namasha": "نماشا",
    "telewebion": "تلوبیون",
    "soundcloud": "ساندکلود",
    "reddit": "ردیت",
    "pinterest": "پینترست",
    "facebook": "فیسبوک",
    "twitch": "توییچ",
    "vimeo": "ویمیو",
    "dailymotion": "دیلی‌موشن",
    "telegram": "تلگرام",
    "vk": "وی‌کی",
    "spotify": "اسپاتیفای",
    "bilibili": "بیلی‌بیلی",
    "threads": "تردز",
    "bluesky": "بلواسکای",
    "snapchat": "اسنپ‌چت",
    "bandcamp": "بندکمپ",
    "mixcloud": "میکس‌کلود",
    "kick": "کیک",
    "rumble": "رامبل",
    "streamable": "استریمبل",
    "imgur": "ایمگور",
    "coub": "کوب",
    "generic": "لینک مستقیم",
}

_PLATFORM_EMOJI_MAP: dict[str, str] = {
    "یوتیوب": "▶️",
    "اینستاگرام": "📸",
    "تیک‌تاک": "🎵",
    "ایکس (توییتر)": "𝕏",
    "آپارات": "🎬",
    "نماشا": "🎞",
    "تلوبیون": "📺",
    "ساندکلود": "☁️",
    "ردیت": "🟠",
    "پینترست": "📌",
    "فیسبوک": "📘",
    "توییچ": "🟣",
    "ویمیو": "🎞",
    "تلگرام": "✈️",
    "اسپاتیفای": "🎧",
    "تردز": "🧵",
    "بلواسکای": "🦋",
    "بندکمپ": "🎶",
    "میکس‌کلود": "🎛",
    "لینک مستقیم": "🔗",
}

_PROXY_HOST_REWRITES: dict[str, str] = {
    "fxtwitter.com": "x.com",
    "vxtwitter.com": "x.com",
    "fixupx.com": "x.com",
    "fixvx.com": "x.com",
    "twittpr.com": "x.com",
    "girlcockx.com": "x.com",
    "ddinstagram.com": "www.instagram.com",
    "kkinstagram.com": "www.instagram.com",
    "eeinstagram.com": "www.instagram.com",
    "instagramez.com": "www.instagram.com",
    "vxtiktok.com": "www.tiktok.com",
    "tnktok.com": "www.tiktok.com",
    "tfxktok.com": "www.tiktok.com",
    "rxddit.com": "www.reddit.com",
    "vxreddit.com": "www.reddit.com",
}

_STRIP_TRACKING_PARAMS: frozenset[str] = frozenset(
    {
        "igsh",
        "igshid",
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "si",
        "fbclid",
        "gclid",
        "_r",
        "_t",
        "checksum",
    }
)

_KNOWN_MEDIA_HOSTS: tuple[str, ...] = (
    "youtube.com",
    "youtu.be",
    "music.youtube.com",
    "youtube-nocookie.com",
    "instagram.com",
    "instagr.am",
    "ig.me",
    "ddinstagram.com",
    "kkinstagram.com",
    "eeinstagram.com",
    "instagramez.com",
    "tiktok.com",
    "vm.tiktok.com",
    "vt.tiktok.com",
    "vxtiktok.com",
    "tnktok.com",
    "tfxktok.com",
    "douyin.com",
    "iesdouyin.com",
    "twitter.com",
    "x.com",
    "t.co",
    "vxtwitter.com",
    "fxtwitter.com",
    "fixupx.com",
    "fixvx.com",
    "twittpr.com",
    "aparat.com",
    "namasha.com",
    "telewebion.com",
    "tamasha.com",
    "dalfak.com",
    "ifilo.net",
    "mp4.ir",
    "wisgoon.com",
    "soundcloud.com",
    "on.soundcloud.com",
    "reddit.com",
    "redd.it",
    "v.redd.it",
    "rxddit.com",
    "vxreddit.com",
    "pinterest.com",
    "pin.it",
    "facebook.com",
    "fb.watch",
    "fb.com",
    "fb.gg",
    "twitch.tv",
    "clips.twitch.tv",
    "vimeo.com",
    "dailymotion.com",
    "dai.ly",
    "bilibili.com",
    "b23.tv",
    "vk.com",
    "vkvideo.ru",
    "rutube.ru",
    "ok.ru",
    "threads.net",
    "threads.com",
    "bsky.app",
    "snapchat.com",
    "likee.video",
    "kwai.com",
    "rumble.com",
    "odysee.com",
    "bitchute.com",
    "kick.com",
    "streamable.com",
    "streamja.com",
    "streamff.com",
    "dubz.co",
    "catbox.moe",
    "loom.com",
    "medal.tv",
    "ted.com",
    "bandcamp.com",
    "mixcloud.com",
    "xiaohongshu.com",
    "xhslink.com",
    "weibo.com",
    "nicovideo.jp",
    "imgur.com",
    "coub.com",
)

_DIRECT_MEDIA_EXTS: tuple[str, ...] = (
    ".mp4",
    ".mkv",
    ".webm",
    ".mov",
    ".m4v",
    ".avi",
    ".flv",
    ".3gp",
    ".mpeg",
    ".mpg",
    ".ts",
    ".mp3",
    ".m4a",
    ".ogg",
    ".opus",
    ".flac",
    ".wav",
    ".aac",
    ".m3u8",
    ".mpd",
)

_TG_PUBLIC_POST_RE = re.compile(r"^/(?:s/)?[A-Za-z][A-Za-z0-9_]{3,}/\\d+(?:/|$)")
_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_SIZE_UNIT_MULT: dict[str, float] = {
    "b": 1.0,
    "kib": 1024.0,
    "kb": 1000.0,
    "mib": 1024.0 * 1024.0,
    "mb": 1000.0 * 1000.0,
    "gib": 1024.0 * 1024.0 * 1024.0,
    "gb": 1000.0 * 1000.0 * 1000.0,
}

_ARIA2_LINE_RE = re.compile(
    r"\\[#\\S+\\s+(?P<dl>[\\d.]+)(?P<dl_u>[KMG]?i?B)/(?P<tot>[\\d.]+)(?P<tot_u>[KMG]?i?B)"
    r"\\((?P<pct>\\d+)%\\)(?:[^\\]]*?DL:(?P<spd>[\\d.]+)(?P<spd_u>[KMG]?i?B))?"
    r"(?:[^\\]]*?ETA:(?P<eta>[\\dhms]+))?",
    re.IGNORECASE,
)


def to_persian_digits(value: str | int | float) -> str:
    return str(value).translate(_PERSIAN_DIGITS)


def normalize_media_url(url: str) -> str:
    """Rewrite Telegram embed/fixup proxy domains (fxtwitter, ddinstagram, etc.) & strip pure tracking params."""
    raw = (url or "").strip()
    if not raw:
        return raw
    try:
        parsed = urlparse(raw)
        host = (parsed.hostname or "").lower()
        if not host:
            return raw
        bare_host = host[4:] if host.startswith("www.") else host
        target_host = _PROXY_HOST_REWRITES.get(bare_host) or _PROXY_HOST_REWRITES.get(host)
        netloc = parsed.netloc
        if target_host:
            netloc = f"{target_host}:{parsed.port}" if parsed.port else target_host
            host = target_host.lower()

        query = parsed.query
        is_social = any(host == h or host.endswith(f".{h}") for h in _KNOWN_MEDIA_HOSTS)
        if query and is_social:
            pairs = [(k, v) for k, v in parse_qsl(query, keep_blank_values=True) if k.lower() not in _STRIP_TRACKING_PARAMS]
            query = urlencode(pairs, doseq=True)

        scheme = parsed.scheme or "https"
        return urlunparse((scheme, netloc, parsed.path, parsed.params, query, ""))
    except Exception:
        return raw


def localize_platform(raw_extractor: str | None) -> str:
    if not raw_extractor:
        return "رسانه آنلاین"
    key = raw_extractor.strip().lower()
    if key in _PLATFORM_FA_MAP:
        return _PLATFORM_FA_MAP[key]
    for prefix, fa_name in _PLATFORM_FA_MAP.items():
        if prefix in key:
            return fa_name
    return "رسانه آنلاین"


def platform_emoji(fa_platform: str) -> str:
    return _PLATFORM_EMOJI_MAP.get(fa_platform, "🌐")


def is_non_media_telegram_link(url: str) -> bool:
    """Return True for plain t.me profile/invite links that have no public post ID (not downloadable media)."""
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        path = parsed.path or ""
    except Exception:
        return False
    if host in {"t.me", "telegram.me", "telegram.dog"}:
        return not bool(_TG_PUBLIC_POST_RE.match(path))
    return False


def is_likely_media_url(url: str) -> bool:
    """Fast heuristic so groups show instant progress for media links without spamming normal web URLs."""
    try:
        parsed = urlparse(normalize_media_url(url))
        host = (parsed.hostname or "").lower()
        path = (parsed.path or "")
        low_path = path.lower()
    except Exception:
        return False
    if host in {"t.me", "telegram.me", "telegram.dog"}:
        return bool(_TG_PUBLIC_POST_RE.match(path))
    if any(host == h or host.endswith(f".{h}") for h in _KNOWN_MEDIA_HOSTS):
        return True
    if any(low_path.endswith(ext) for ext in _DIRECT_MEDIA_EXTS):
        return True
    return False


def format_compact_count_persian(num: int | float | None) -> str:
    if not num or num <= 0:
        return ""
    val = float(num)
    if val >= 1_000_000_000:
        return f"{to_persian_digits(f'{val / 1_000_000_000:.1f}')} میلیارد"
    if val >= 1_000_000:
        return f"{to_persian_digits(f'{val / 1_000_000:.1f}')} میلیون"
    if val >= 1_000:
        return f"{to_persian_digits(f'{val / 1_000:.1f}')} هزار"
    return to_persian_digits(f"{int(val):,}".replace(",", "٬"))


def format_upload_date_persian(raw_date: str | None) -> str:
    if not raw_date:
        return ""
    cleaned = re.sub(r"\\D", "", str(raw_date))
    if len(cleaned) == 8:
        return to_persian_digits(f"{cleaned[:4]}/{cleaned[4:6]}/{cleaned[6:8]}")
    return ""


def format_resolution_persian(height: int | None, width: int | None = None) -> str:
    if not height or height <= 0:
        return ""
    if height >= 2160:
        return f"۴کی ({to_persian_digits(height)}p)"
    if height >= 1440:
        return f"۲کی ({to_persian_digits(height)}p)"
    if height >= 1080:
        return f"فول اچ‌دی ({to_persian_digits(height)}p)"
    if height >= 720:
        return f"اچ‌دی ({to_persian_digits(height)}p)"
    return f"{to_persian_digits(height)}p"


@dataclass(slots=True)
class ProgressUpdate:
    stage: str
    pct: float
    speed: str = "—"
    eta: str = "—"
    size_text: str = "—"
    downloaded_text: str = "—"
    title: str = ""
    platform: str = ""
    detail: str = ""


ProgressCallback = Callable[[ProgressUpdate], Coroutine[Any, Any, None]]


@dataclass(slots=True)
class MediaInfo:
    url: str
    title: str
    uploader: str
    platform: str
    duration: int
    thumbnail: str | None
    is_playlist: bool
    view_count: int = 0
    like_count: int = 0
    upload_date: str = ""
    max_height: int = 0
    est_size_bytes: int = 0
    quality_sizes: dict[str, int] = field(default_factory=dict)
    is_audio_only: bool = False


@dataclass(slots=True)
class DownloadResult:
    file_path: Path
    title: str
    uploader: str
    platform: str
    duration: int
    width: int | None
    height: int | None
    is_audio: bool
    file_size_bytes: int
    work_dir: Path
    elapsed_seconds: float = 0.0


def format_bytes_human(num_bytes: int | float | None) -> str:
    if not num_bytes or num_bytes <= 0:
        return "—"
    mb = num_bytes / (1024 * 1024)
    if mb >= 1024:
        return f"{to_persian_digits(f'{mb / 1024:.2f}')} گیگابایت"
    if mb >= 1:
        return f"{to_persian_digits(f'{mb:.1f}')} مگابایت"
    return f"{to_persian_digits(f'{num_bytes / 1024:.0f}')} کیلوبایت"


def format_speed_persian(bps: float | int | None) -> str:
    if not bps or bps <= 0:
        return "—"
    mb_s = bps / (1024 * 1024)
    if mb_s >= 1:
        return f"{to_persian_digits(f'{mb_s:.1f}')} مگابایت/ثانیه"
    kb_s = bps / 1024
    if kb_s >= 1:
        return f"{to_persian_digits(f'{kb_s:.0f}')} کیلوبایت/ثانیه"
    return f"{to_persian_digits(f'{bps:.0f}')} بایت/ثانیه"


def format_duration_persian(seconds: int | float | None) -> str:
    if not seconds or seconds <= 0:
        return "نامشخص"
    total = int(seconds)
    hrs, rem = divmod(total, 3600)
    mins, secs = divmod(rem, 60)
    if hrs:
        return to_persian_digits(f"{hrs:02d}:{mins:02d}:{secs:02d}")
    return to_persian_digits(f"{mins:02d}:{secs:02d}")


def format_eta_persian(seconds: int | float | None) -> str:
    if seconds is None or seconds < 0:
        return "—"
    total = int(seconds)
    if total == 0:
        return "چند لحظه"
    mins, secs = divmod(total, 60)
    if mins >= 60:
        hrs, mins = divmod(mins, 60)
        return f"{to_persian_digits(hrs)} ساعت و {to_persian_digits(mins)} دقیقه"
    if mins > 0:
        return f"{to_persian_digits(mins)} دقیقه و {to_persian_digits(secs)} ثانیه"
    return f"{to_persian_digits(secs)} ثانیه"


def format_elapsed_persian(seconds: float) -> str:
    if seconds <= 0:
        return "کمتر از ۱ ثانیه"
    if seconds < 60:
        return f"{to_persian_digits(f'{seconds:.1f}')} ثانیه"
    mins, secs = divmod(int(seconds), 60)
    return f"{to_persian_digits(mins)} دقیقه و {to_persian_digits(secs)} ثانیه"


def parse_aria2_eta(raw: str | None) -> int | None:
    if not raw:
        return None
    total = 0
    matched = False
    for val, unit in re.findall(r"(\\d+)([hms])", raw.lower()):
        matched = True
        num = int(val)
        if unit == "h":
            total += num * 3600
        elif unit == "m":
            total += num * 60
        else:
            total += num
    return total if matched else None


def parse_aria2_progress(line: str) -> tuple[float, float, float, float | None, int | None] | None:
    """Parse an aria2c live readout line into (downloaded_b, total_b, pct, speed_bps, eta_sec)."""
    m = _ARIA2_LINE_RE.search(line)
    if not m:
        return None
    dl_b = float(m.group("dl")) * _SIZE_UNIT_MULT.get(m.group("dl_u").lower(), 1.0)
    tot_b = float(m.group("tot")) * _SIZE_UNIT_MULT.get(m.group("tot_u").lower(), 1.0)
    pct = float(m.group("pct"))
    spd_bps: float | None = None
    if m.group("spd") and m.group("spd_u"):
        spd_bps = float(m.group("spd")) * _SIZE_UNIT_MULT.get(m.group("spd_u").lower(), 1.0)
    eta_sec = parse_aria2_eta(m.group("eta"))
    if eta_sec is None and spd_bps and spd_bps > 0 and tot_b > dl_b:
        eta_sec = int((tot_b - dl_b) / spd_bps)
    return dl_b, tot_b, pct, spd_bps, eta_sec


class LiveProgressTracker:
    """Computes accurate smoothed speed, ETA, and percentage even when extractor omits speed/eta."""

    def __init__(self, min_interval: float = 1.2) -> None:
        self.min_interval = min_interval
        self._filename: str = ""
        self._start_ts: float = 0.0
        self._last_sample_ts: float = 0.0
        self._last_bytes: float = 0.0
        self._ema_speed: float = 0.0
        self._last_emit_ts: float = 0.0

    def _reset_stream(self, filename: str, now: float) -> None:
        self._filename = filename
        self._start_ts = now
        self._last_sample_ts = now
        self._last_bytes = 0.0
        self._ema_speed = 0.0
        self._last_emit_ts = 0.0

    def compute(
        self,
        status: dict[str, Any],
        *,
        now: float | None = None,
        title: str = "",
        platform: str = "",
        force: bool = False,
    ) -> ProgressUpdate | None:
        ts = time.monotonic() if now is None else now
        filename = str(status.get("filename") or "")
        if filename and filename != self._filename:
            self._reset_stream(filename, ts)
        elif self._start_ts == 0.0:
            self._start_ts = ts
            self._last_sample_ts = ts

        downloaded = float(status.get("downloaded_bytes") or 0.0)
        total = float(status.get("total_bytes") or status.get("total_bytes_estimate") or 0.0)
        frag_idx = int(status.get("fragment_index") or 0)
        frag_cnt = int(status.get("fragment_count") or 0)
        elapsed = float(status.get("elapsed") or max(0.0, ts - self._start_ts))

        raw_speed = status.get("speed")
        speed_bps: float | None = float(raw_speed) if raw_speed and float(raw_speed) > 0 else None
        dt = ts - self._last_sample_ts
        dbytes = downloaded - self._last_bytes
        if speed_bps is None and dt >= 0.25 and dbytes > 0:
            speed_bps = dbytes / dt
        elif speed_bps is None and elapsed >= 0.35 and downloaded > 0:
            speed_bps = downloaded / elapsed

        if speed_bps and speed_bps > 0:
            self._ema_speed = speed_bps if self._ema_speed <= 0 else (0.6 * speed_bps + 0.4 * self._ema_speed)
            self._last_sample_ts = ts
            self._last_bytes = downloaded
        effective_speed = self._ema_speed if self._ema_speed > 0 else speed_bps

        if total > 0:
            pct = min(99.0, max(1.0, (downloaded / total) * 100.0))
        elif frag_cnt > 0 and frag_idx > 0:
            pct = min(99.0, max(1.0, (frag_idx / frag_cnt) * 100.0))
        else:
            pct = min(92.0, 8.0 + (downloaded / (1024 * 1024)) * 3.0) if downloaded > 0 else 5.0

        raw_eta = status.get("eta")
        eta_sec: float | None = float(raw_eta) if raw_eta is not None and float(raw_eta) >= 0 else None
        if eta_sec is None and effective_speed and effective_speed > 0 and total > downloaded:
            eta_sec = (total - downloaded) / effective_speed
        elif eta_sec is None and frag_cnt > frag_idx > 0 and elapsed > 0.3:
            eta_sec = (frag_cnt - frag_idx) * (elapsed / frag_idx)

        first_ready = self._last_emit_ts == 0.0 and (downloaded > 0 or frag_idx > 0) and (ts - self._start_ts >= 0.35)
        if not force and not first_ready and (ts - self._last_emit_ts) < self.min_interval:
            return None

        self._last_emit_ts = ts
        size_text = format_bytes_human(total) if total > 0 else format_bytes_human(downloaded)
        dl_text = format_bytes_human(downloaded) if downloaded > 0 else "—"
        detail = (
            f"دریافت‌شده: {dl_text} از {size_text}"
            if total > 0 and downloaded > 0
            else (f"دریافت‌شده: {dl_text}" if downloaded > 0 else "در حال اتصال و دریافت جریان رسانه...")
        )
        return ProgressUpdate(
            stage="downloading",
            pct=pct,
            speed=format_speed_persian(effective_speed),
            eta=format_eta_persian(eta_sec),
            size_text=size_text,
            downloaded_text=dl_text,
            title=title,
            platform=platform,
            detail=detail,
        )


def sanitize_user_error(exc: Exception) -> str:
    """Convert raw extraction errors into 100% Persian messages without naming internal tools."""
    raw = str(exc) or ""
    low = raw.lower()
    if "unsupported url" in low or "is not a valid url" in low or "no video formats" in low:
        return "این لینک شامل رسانه قابل دانلود نیست یا پشتیبانی نمی‌شود."
    if "sign in to confirm" in low or "login required" in low or "cookies" in low or "private" in low or "account" in low:
        return "این محتوا خصوصی است یا نیاز به احراز هویت دارد."
    if "video unavailable" in low or "not available" in low or "removed" in low or "404" in low:
        return "این رسانه حذف شده یا در دسترس نیست."
    if "file is larger than max-filesize" in low or "max_filesize" in low or "too large" in low:
        return "حجم فایل از سقف مجاز فعلی سرور بیشتر است. لطفاً کیفیت پایین‌تری انتخاب کنید."
    if "timed out" in low or "timeout" in low or "connection" in low or "proxy" in low or "network" in low:
        return "ارتباط با سرور مبدأ با وقفه مواجه شد. لطفاً چند لحظه بعد دوباره تلاش کنید."
    if "age" in low and "restrict" in low:
        return "این محتوا دارای محدودیت سنی است و قابل دریافت نیست."
    if "copyright" in low or "blocked" in low or "geo" in low:
        return "این رسانه به دلیل محدودیت منطقه‌ای یا حق نشر قابل دریافت نیست."
    return "دریافت این لینک با خطا مواجه شد. لطفاً از سالم بودن لینک اطمینان حاصل کرده و دوباره تلاش کنید."


def is_unsupported_media_error(exc: Exception) -> bool:
    """Only true for plain non-media websites — never swallow real Instagram/YouTube/TikTok errors."""
    low = str(exc).lower()
    return any(
        token in low
        for token in (
            "unsupported url",
            "no video formats found",
            "is not a valid url",
            "هیچ رسانه‌ای",
        )
    )


def _estimate_fmt_bytes(fmt: dict[str, Any], duration: int) -> int:
    sz = int(fmt.get("filesize") or fmt.get("filesize_approx") or 0)
    if sz > 0:
        return sz
    bitrate_kbps = float(fmt.get("tbr") or fmt.get("vbr") or fmt.get("abr") or 0.0)
    if bitrate_kbps > 0 and duration > 0:
        return int(bitrate_kbps * 125.0 * duration)
    return 0


def _is_direct_http_fmt(fmt: dict[str, Any]) -> bool:
    proto = str(fmt.get("protocol") or "").lower()
    st_url = str(fmt.get("url") or "")
    if proto not in {"http", "https"} or not st_url.startswith(("http://", "https://")):
        return False
    low_url = st_url.lower()
    return ".m3u8" not in low_url and ".mpd" not in low_url


class StardownExtractor:
    _CACHE_TTL: float = 600.0
    _CACHE_MAX_ITEMS: int = 256

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._semaphore = asyncio.Semaphore(settings.max_concurrent_downloads)
        self._probe_pool = ThreadPoolExecutor(
            max_workers=max(4, settings.max_concurrent_downloads * 2),
            thread_name_prefix="sd-probe",
        )
        self._download_pool = ThreadPoolExecutor(
            max_workers=max(4, settings.max_concurrent_downloads + 2),
            thread_name_prefix="sd-dl",
        )
        self._info_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._cache_lock = threading.Lock()

    def _get_cached_info(self, norm_url: str) -> dict[str, Any] | None:
        now = time.monotonic()
        with self._cache_lock:
            cached = self._info_cache.get(norm_url)
            if cached is None:
                return None
            ts, entry = cached
            if (now - ts) > self._CACHE_TTL:
                self._info_cache.pop(norm_url, None)
                return None
            return entry

    def _put_cached_info(self, norm_url: str, entry: dict[str, Any]) -> None:
        now = time.monotonic()
        with self._cache_lock:
            if len(self._info_cache) >= self._CACHE_MAX_ITEMS:
                expired = [k for k, (ts, _) in self._info_cache.items() if (now - ts) > self._CACHE_TTL]
                for k in expired:
                    self._info_cache.pop(k, None)
                if len(self._info_cache) >= self._CACHE_MAX_ITEMS:
                    oldest_key = min(self._info_cache, key=lambda k: self._info_cache[k][0])
                    self._info_cache.pop(oldest_key, None)
            self._info_cache[norm_url] = (now, entry)

    def invalidate_cache(self, url: str) -> None:
        norm = normalize_media_url(url)
        with self._cache_lock:
            self._info_cache.pop(norm, None)
            self._info_cache.pop(url, None)

    def purge_expired_cache(self) -> int:
        now = time.monotonic()
        with self._cache_lock:
            expired = [k for k, (ts, _) in self._info_cache.items() if (now - ts) > self._CACHE_TTL]
            for k in expired:
                self._info_cache.pop(k, None)
            return len(expired)

    def shutdown(self) -> None:
        self._probe_pool.shutdown(wait=False, cancel_futures=True)
        self._download_pool.shutdown(wait=False, cancel_futures=True)

    def _base_options(self) -> dict[str, Any]:
        opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "geo_bypass": True,
            "cachedir": False,
            "source_address": "0.0.0.0",
            "continuedl": True,
            "retries": 6,
            "fragment_retries": 6,
            "extractor_retries": 3,
            "file_access_retries": 3,
            "concurrent_fragment_downloads": 16,
            "http_chunk_size": 10 * 1024 * 1024,
            "throttledratelimit": 100_000,
            "buffersize": 262144,
            "socket_timeout": 20,
            "nocheckcertificate": False,
        }
        if self.settings.effective_ytdlp_proxy:
            opts["proxy"] = self.settings.effective_ytdlp_proxy
        if ${config.enableCookies ? 'True' : 'False'} and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
            opts["cookiefile"] = str(self.settings.cookies_file)
        return opts

    def _build_media_info(self, url: str, entry: dict[str, Any], *, is_playlist: bool = False) -> MediaInfo:
        formats = entry.get("formats") or []
        duration = int(entry.get("duration") or 0)
        max_height = int(entry.get("height") or 0)
        est_size = _estimate_fmt_bytes(entry, duration)
        has_video = max_height > 0 or str(entry.get("vcodec") or "none") != "none"

        best_audio_sz = 0
        best_vid_by_cap: dict[int, int] = {480: 0, 720: 0, 1080: 0, 99999: 0}
        best_prog_by_cap: dict[int, int] = {480: 0, 720: 0, 1080: 0, 99999: 0}

        for fmt in formats:
            vcodec = str(fmt.get("vcodec") or "none")
            acodec = str(fmt.get("acodec") or "none")
            h = int(fmt.get("height") or 0)
            sz = _estimate_fmt_bytes(fmt, duration)
            if h > max_height:
                max_height = h
            if vcodec != "none" or h > 0:
                has_video = True
            if sz > est_size and (h <= 1080 or h == 0):
                est_size = sz

            if vcodec == "none" and acodec != "none":
                if sz > best_audio_sz:
                    best_audio_sz = sz
            elif vcodec != "none" and acodec == "none" and h > 0:
                for cap in (480, 720, 1080, 99999):
                    if h <= cap and sz > best_vid_by_cap[cap]:
                        best_vid_by_cap[cap] = sz
            elif vcodec != "none" and acodec != "none":
                for cap in (480, 720, 1080, 99999):
                    if (h == 0 or h <= cap) and sz > best_prog_by_cap[cap]:
                        best_prog_by_cap[cap] = sz

        quality_sizes: dict[str, int] = {}
        if best_audio_sz > 0:
            quality_sizes["audio"] = best_audio_sz
        elif not has_video and est_size > 0:
            quality_sizes["audio"] = est_size

        for label, cap in (("480", 480), ("720", 720), ("1080", 1080), ("best", 99999)):
            dash_sz = (best_vid_by_cap[cap] + best_audio_sz) if best_vid_by_cap[cap] > 0 else 0
            prog_sz = best_prog_by_cap[cap]
            chosen = dash_sz or prog_sz
            if chosen > 0:
                quality_sizes[label] = chosen

        if est_size <= 0:
            est_size = quality_sizes.get("1080") or quality_sizes.get("best") or quality_sizes.get("audio") or 0

        best_thumb = entry.get("thumbnail")
        thumbs = entry.get("thumbnails")
        if isinstance(thumbs, list) and thumbs:
            valid_thumbs = [t for t in thumbs if isinstance(t, dict) and str(t.get("url") or "").startswith(("http://", "https://"))]
            if valid_thumbs:
                valid_thumbs.sort(key=lambda t: (int(t.get("preference") or 0), int(t.get("width") or 0), int(t.get("height") or 0)))
                best_thumb = str(valid_thumbs[-1]["url"])

        return MediaInfo(
            url=url,
            title=(entry.get("title") or "رسانه بدون عنوان")[:160],
            uploader=str(entry.get("uploader") or entry.get("channel") or "نامشخص")[:60],
            platform=localize_platform(entry.get("extractor_key")),
            duration=duration,
            thumbnail=best_thumb,
            is_playlist=is_playlist,
            view_count=int(entry.get("view_count") or 0),
            like_count=int(entry.get("like_count") or 0),
            upload_date=format_upload_date_persian(entry.get("upload_date")),
            max_height=max_height,
            est_size_bytes=est_size,
            quality_sizes=quality_sizes,
            is_audio_only=(not has_video and max_height == 0),
        )

    async def sniff_direct_media_url(self, url: str) -> tuple[bool, str]:
        """Follow shortlinks & inspect HTTP Content-Type/Content-Disposition in <2.5s to catch direct video links from ANY host."""
        norm_url = normalize_media_url(url)
        if is_likely_media_url(norm_url):
            return True, norm_url

        loop = asyncio.get_running_loop()

        def _sniff() -> tuple[bool, str]:
            proxy = self.settings.effective_ytdlp_proxy
            curl_bin = shutil.which("curl")
            if curl_bin:
                cmd = [
                    curl_bin,
                    "-sSL",
                    "--max-redirs",
                    "5",
                    "--connect-timeout",
                    "3",
                    "--max-time",
                    "4",
                    "-A",
                    _BROWSER_UA,
                    "--range",
                    "0-0",
                    "-o",
                    os.devnull if "os" in globals() else "/dev/null",
                    "-D",
                    "-",
                    "-w",
                    "\\n__FINAL_URL__:%{url_effective}\\n__CT__:%{content_type}",
                ]
                if proxy:
                    cmd.extend(["--proxy", "socks5h://" + proxy[9:] if proxy.lower().startswith("socks5://") else proxy])
                cmd.append(norm_url)
                res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                out = res.stdout.decode("utf-8", errors="ignore")
                final_url = norm_url
                ct = ""
                for line in out.splitlines():
                    if line.startswith("__FINAL_URL__:"):
                        cand = line.split(":", 1)[1].strip()
                        if cand.startswith(("http://", "https://")):
                            final_url = normalize_media_url(cand)
                    elif line.startswith("__CT__:"):
                        ct = line.split(":", 1)[1].strip().lower()
                    elif line.lower().startswith("content-disposition:"):
                        cd_low = line.lower()
                        if any(ext in cd_low for ext in _DIRECT_MEDIA_EXTS):
                            return True, final_url
                if is_likely_media_url(final_url):
                    return True, final_url
                if ct.startswith(("video/", "audio/")) or any(
                    tok in ct for tok in ("mpegurl", "dash+xml", "mp4", "matroska", "quicktime", "webm")
                ):
                    return True, final_url
                return False, final_url

            req = urllib.request.Request(norm_url, headers={"User-Agent": _BROWSER_UA, "Range": "bytes=0-0"})
            handlers = [urllib.request.ProxyHandler({"http": proxy, "https": proxy})] if (proxy and not proxy.lower().startswith("socks")) else []
            opener = urllib.request.build_opener(*handlers)
            with opener.open(req, timeout=4) as resp:
                final_url = normalize_media_url(resp.geturl() or norm_url)
                ct = str(resp.headers.get("Content-Type") or "").lower()
                cd = str(resp.headers.get("Content-Disposition") or "").lower()
                if is_likely_media_url(final_url) or any(ext in cd for ext in _DIRECT_MEDIA_EXTS):
                    return True, final_url
                if ct.startswith(("video/", "audio/")) or any(tok in ct for tok in ("mpegurl", "dash+xml")):
                    return True, final_url
                return False, final_url

        try:
            return await asyncio.wait_for(loop.run_in_executor(self._probe_pool, _sniff), timeout=5)
        except Exception:
            return False, norm_url

    async def probe(self, url: str) -> MediaInfo:
        norm_url = normalize_media_url(url)
        cached = self._get_cached_info(norm_url)
        if cached is not None:
            return self._build_media_info(norm_url, cached, is_playlist=False)

        loop = asyncio.get_running_loop()

        def _extract() -> dict[str, Any]:
            opts = {
                **self._base_options(),
                "skip_download": True,
                "socket_timeout": 15,
            }
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    return ydl.extract_info(norm_url, download=False)
            except Exception:
                if is_likely_media_url(norm_url):
                    raise
                parsed = urlparse(norm_url)
                origin = f"{parsed.scheme or 'https'}://{parsed.netloc}/" if parsed.netloc else norm_url
                retry_opts = {
                    **opts,
                    "http_headers": {
                        "User-Agent": _BROWSER_UA,
                        "Referer": origin,
                    },
                }
                with yt_dlp.YoutubeDL(retry_opts) as ydl:
                    return ydl.extract_info(norm_url, download=False)

        raw = await asyncio.wait_for(loop.run_in_executor(self._probe_pool, _extract), timeout=45)
        if not raw:
            raise ValueError("هیچ رسانه‌ای در این لینک پیدا نشد.")

        is_playlist = raw.get("_type") == "playlist"
        entry = raw["entries"][0] if is_playlist and raw.get("entries") else raw
        if isinstance(entry, dict):
            self._put_cached_info(norm_url, entry)
        return self._build_media_info(norm_url, entry, is_playlist=is_playlist)

    def _select_cached_streams(
        self,
        entry: dict[str, Any],
        preset: str,
        *,
        has_ffmpeg: bool,
    ) -> list[dict[str, Any]] | None:
        """Select optimal direct HTTP/HTTPS stream(s) directly from cached probe info in <1ms (zero network I/O)."""
        formats = [f for f in (entry.get("formats") or []) if isinstance(f, dict) and _is_direct_http_fmt(f)]
        if not formats:
            if _is_direct_http_fmt(entry):
                return [entry]
            return None

        duration = int(entry.get("duration") or 0)
        max_bytes = self.settings.max_file_size_mb * 1024 * 1024

        audio_only = [f for f in formats if str(f.get("vcodec") or "none") == "none" and str(f.get("acodec") or "none") != "none"]
        video_only = [f for f in formats if str(f.get("vcodec") or "none") != "none" and str(f.get("acodec") or "none") == "none"]
        progressive = [f for f in formats if str(f.get("vcodec") or "none") != "none" and str(f.get("acodec") or "none") != "none"]

        def _audio_score(f: dict[str, Any]) -> tuple[int, float, int]:
            ext = str(f.get("ext") or "").lower()
            ac = str(f.get("acodec") or "").lower()
            target = self.settings.audio_format
            ext_match = 2 if (ext == target or (target == "opus" and "opus" in ac)) else (1 if ext == "m4a" else 0)
            abr = float(f.get("abr") or f.get("tbr") or 0.0)
            return (ext_match, abr, _estimate_fmt_bytes(f, duration))

        if preset == "audio":
            if not has_ffmpeg:
                return None
            if audio_only:
                best_a = max(audio_only, key=_audio_score)
                return [best_a]
            if progressive:
                best_p = max(progressive, key=lambda f: float(f.get("abr") or f.get("tbr") or 0.0))
                return [best_p]
            return None

        height_cap = {"1080": 1080, "720": 720, "480": 480}.get(preset, 1080 if self.settings.max_file_size_mb <= 50 else 99999)

        def _video_score(f: dict[str, Any]) -> tuple[int, int, int, float]:
            h = int(f.get("height") or 0)
            vc = str(f.get("vcodec") or "").lower()
            ext = str(f.get("ext") or "").lower()
            is_h264 = 1 if (vc.startswith("avc1") or "h264" in vc) else 0
            is_mp4 = 1 if ext == "mp4" else 0
            tbr = float(f.get("vbr") or f.get("tbr") or 0.0)
            return (h, is_h264, is_mp4, tbr)

        best_audio = max(audio_only, key=lambda f: (1 if str(f.get("ext") or "").lower() == "m4a" else 0, float(f.get("abr") or f.get("tbr") or 0.0))) if audio_only else None
        audio_sz = _estimate_fmt_bytes(best_audio, duration) if best_audio else 0

        cand_vo = [
            f for f in video_only
            if (int(f.get("height") or 0) <= height_cap or height_cap >= 99999)
            and (_estimate_fmt_bytes(f, duration) == 0 or (_estimate_fmt_bytes(f, duration) + audio_sz) <= max_bytes)
        ]
        cand_prog = [
            f for f in progressive
            if (int(f.get("height") or 0) <= height_cap or height_cap >= 99999)
            and (_estimate_fmt_bytes(f, duration) == 0 or _estimate_fmt_bytes(f, duration) <= max_bytes)
        ]

        best_vo = max(cand_vo, key=_video_score) if (cand_vo and best_audio and has_ffmpeg) else None
        best_pr = max(cand_prog, key=_video_score) if cand_prog else None

        if best_vo and best_pr:
            h_vo = int(best_vo.get("height") or 0)
            h_pr = int(best_pr.get("height") or 0)
            # Prefer single progressive MP4 when height is equal (zero FFmpeg merge step!)
            if h_pr >= h_vo and str(best_pr.get("ext") or "").lower() == "mp4":
                return [best_pr]
            return [best_vo, best_audio]  # type: ignore[list-item]
        if best_vo and best_audio:
            return [best_vo, best_audio]
        if best_pr:
            return [best_pr]
        return None

    def _format_selector(self, preset: str) -> tuple[str, list[dict[str, Any]], bool]:
        if preset == "audio":
            audio_fmt = self.settings.audio_format
            return (
                "bestaudio[ext=m4a]/bestaudio/best",
                [
                    {
                        "key": "FFmpegExtractAudio",
                        "preferredcodec": audio_fmt,
                        "preferredquality": "320" if audio_fmt == "mp3" else "192",
                    },
                    {"key": "FFmpegMetadata"},
                ],
                True,
            )

        max_mb = self.settings.max_file_size_mb
        if preset == "best" and max_mb <= 50:
            cap = f"{max(10, max_mb - 2)}M"
            return (
                f"bv*[height<=1080][vcodec^=avc1][ext=mp4][filesize<{cap}]+ba[ext=m4a]/"
                f"bv*[height<=1080][ext=mp4][filesize<{cap}]+ba[ext=m4a]/"
                f"bv*[height<=720][ext=mp4][filesize<{cap}]+ba[ext=m4a]/"
                f"bv*[height<=480][ext=mp4][filesize<{cap}]+ba[ext=m4a]/"
                f"b[ext=mp4][filesize<{cap}]/b[filesize<{cap}]/"
                "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/b[height<=480]/best",
                [],
                False,
            )

        height_map = {
            "1080": "bv*[height<=1080][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/best",
            "720": "bv*[height<=720][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/best",
            "480": "bv*[height<=480][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[height<=480][ext=mp4]+ba[ext=m4a]/bv*[height<=480]+ba/b[height<=480]/best",
            "best": "bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/best",
        }
        selector = height_map.get(preset, height_map["best"])
        return selector, [], False

    def _can_use_aria2(self) -> str | None:
        aria2 = shutil.which("aria2c")
        if not aria2:
            return None
        proxy = self.settings.effective_ytdlp_proxy.lower()
        if proxy.startswith("socks"):
            return None
        return aria2

    def _download_thumbnail_only(
        self,
        norm_url: str,
        work_dir: Path,
        started_at: float,
        emit_fn: Callable[[ProgressUpdate], None],
    ) -> DownloadResult:
        info = self._get_cached_info(norm_url)
        if info is None:
            opts = {**self._base_options(), "skip_download": True, "socket_timeout": 15}
            with yt_dlp.YoutubeDL(opts) as ydl:
                raw = ydl.extract_info(norm_url, download=False)
            if not raw:
                raise ValueError("هیچ رسانه‌ای در این لینک پیدا نشد.")
            info = raw["entries"][0] if raw.get("_type") == "playlist" and raw.get("entries") else raw
            if isinstance(info, dict):
                self._put_cached_info(norm_url, info)

        media_info = self._build_media_info(norm_url, info)
        if not media_info.thumbnail:
            raise ValueError("تصویر کاور برای این لینک یافت نشد.")

        emit_fn(
            ProgressUpdate(
                stage="downloading",
                pct=45.0,
                speed="دریافت مستقیم",
                eta="چند لحظه",
                title=media_info.title,
                platform=media_info.platform,
                detail="در حال دریافت کاور با بالاترین کیفیت...",
            )
        )

        thumb_url = media_info.thumbnail
        parsed_ext = Path(urlparse(thumb_url).path).suffix.lower()
        ext = parsed_ext if parsed_ext in {".jpg", ".jpeg", ".png", ".webp"} else ".jpg"
        out_file = work_dir / f"cover{ext}"

        curl_bin = shutil.which("curl")
        proxy = self.settings.effective_ytdlp_proxy
        downloaded = False
        if curl_bin:
            cmd = [curl_bin, "-fsSL", "--connect-timeout", "10", "--max-time", "30"]
            if proxy:
                cmd.extend(["--proxy", "socks5h://" + proxy[9:] if proxy.lower().startswith("socks5://") else proxy])
            cmd.extend(["-o", str(out_file), thumb_url])
            res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            downloaded = res.returncode == 0 and out_file.exists() and out_file.stat().st_size > 0

        if not downloaded:
            req = urllib.request.Request(thumb_url, headers={"User-Agent": "Mozilla/5.0"})
            handlers = [urllib.request.ProxyHandler({"http": proxy, "https": proxy})] if (proxy and not proxy.lower().startswith("socks")) else []
            opener = urllib.request.build_opener(*handlers)
            with opener.open(req, timeout=20) as resp:
                out_file.write_bytes(resp.read())

        if ext == ".webp":
            ffmpeg_bin = shutil.which("ffmpeg")
            if ffmpeg_bin:
                jpg_file = work_dir / "cover.jpg"
                conv = subprocess.run(
                    [ffmpeg_bin, "-y", "-nostdin", "-loglevel", "error", "-i", str(out_file), "-q:v", "2", str(jpg_file)],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                if conv.returncode == 0 and jpg_file.exists() and jpg_file.stat().st_size > 0:
                    out_file.unlink(missing_ok=True)
                    out_file = jpg_file

        return DownloadResult(
            file_path=out_file,
            title=media_info.title,
            uploader=media_info.uploader,
            platform=media_info.platform,
            duration=media_info.duration,
            width=None,
            height=None,
            is_audio=False,
            file_size_bytes=out_file.stat().st_size,
            work_dir=work_dir,
            elapsed_seconds=max(0.1, time.monotonic() - started_at),
        )

    def _aria2_fetch_stream(
        self,
        aria2_bin: str,
        stream_url: str,
        headers: dict[str, Any] | None,
        work_dir: Path,
        out_name: str,
        *,
        pct_start: float,
        pct_span: float,
        title: str,
        platform: str,
        min_interval: float,
        emit_fn: Callable[[ProgressUpdate], None],
        raw_hook: Callable[[float, float, float | None, int | None], None] | None = None,
    ) -> Path:
        cmd = [
            aria2_bin,
            "--continue=true",
            "--max-connection-per-server=16",
            "--split=16",
            "--min-split-size=1M",
            "--stream-piece-selector=geom",
            "--optimize-concurrent-downloads=true",
            "--http-accept-gzip=true",
            "--lowest-speed-limit=25K",
            "--max-tries=5",
            "--retry-wait=1",
            "--timeout=10",
            "--connect-timeout=8",
            "--file-allocation=none",
            "--allow-overwrite=true",
            "--auto-file-renaming=false",
            "--summary-interval=1",
            "--console-log-level=warn",
            "--show-console-readout=true",
            "--disable-ipv6=true",
            "--dir",
            str(work_dir),
            "--out",
            out_name,
        ]
        proxy = self.settings.effective_ytdlp_proxy
        if proxy and not proxy.lower().startswith("socks"):
            cmd.extend(["--all-proxy", proxy])
        if ${config.enableCookies ? 'True' : 'False'} and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
            cmd.extend(["--load-cookies", str(self.settings.cookies_file)])
        if isinstance(headers, dict):
            for key, val in headers.items():
                if key and val is not None:
                    cmd.extend(["--header", f"{key}: {val}"])
        cmd.append(stream_url)

        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
        )
        last_emit = 0.0
        buf = bytearray()
        assert proc.stdout is not None
        try:
            while True:
                chunk = proc.stdout.read(512)
                if not chunk:
                    break
                buf.extend(chunk)
                while True:
                    idx_r = buf.find(b"\\r")
                    idx_n = buf.find(b"\\n")
                    sep = min(x for x in (idx_r, idx_n) if x != -1) if (idx_r != -1 or idx_n != -1) else -1
                    if sep == -1:
                        break
                    line = bytes(buf[:sep]).decode("utf-8", errors="ignore").strip()
                    del buf[: sep + 1]
                    parsed = parse_aria2_progress(line)
                    if not parsed:
                        continue
                    dl_b, tot_b, local_pct, spd_bps, eta_sec = parsed
                    if raw_hook is not None:
                        raw_hook(dl_b, tot_b, spd_bps, eta_sec)
                        continue
                    now = time.monotonic()
                    if last_emit != 0.0 and (now - last_emit) < min_interval:
                        continue
                    last_emit = now
                    overall_pct = min(98.0, max(1.0, pct_start + (local_pct / 100.0) * pct_span))
                    dl_txt = format_bytes_human(dl_b)
                    tot_txt = format_bytes_human(tot_b)
                    emit_fn(
                        ProgressUpdate(
                            stage="downloading",
                            pct=overall_pct,
                            speed=format_speed_persian(spd_bps),
                            eta=format_eta_persian(eta_sec),
                            size_text=tot_txt,
                            downloaded_text=dl_txt,
                            title=title,
                            platform=platform,
                            detail=f"دریافت‌شده: {dl_txt} از {tot_txt} (اتصال پرسرعت ۱۶ کاناله)",
                        )
                    )
            rc = proc.wait(timeout=20)
        except Exception:
            proc.kill()
            proc.wait()
            raise

        out_path = work_dir / out_name
        if rc != 0 or not out_path.exists() or out_path.stat().st_size == 0:
            raise RuntimeError(f"aria2c exited with status {rc}")
        return out_path

    def _try_turbo_aria2_download(
        self,
        norm_url: str,
        preset: str,
        fmt_selector: str,
        is_audio: bool,
        work_dir: Path,
        min_interval: float,
        started_at: float,
        emit_fn: Callable[[ProgressUpdate], None],
    ) -> DownloadResult | None:
        aria2_bin = self._can_use_aria2()
        ffmpeg_bin = shutil.which("ffmpeg")
        if not aria2_bin:
            return None

        # Fast-path: Zero-reprobe stream selection from probe cache (<1ms startup!)
        used_cache = False
        info = self._get_cached_info(norm_url)
        streams: list[dict[str, Any]] = []
        if info is not None:
            picked = self._select_cached_streams(info, preset, has_ffmpeg=bool(ffmpeg_bin))
            if picked:
                streams = picked
                used_cache = True

        if not streams:
            opts = {
                **self._base_options(),
                "format": fmt_selector,
                "skip_download": True,
                "socket_timeout": 15,
            }
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(norm_url, download=False)
            if not info:
                return None
            if info.get("_type") == "playlist" and info.get("entries"):
                info = info["entries"][0]
            if isinstance(info, dict) and info.get("formats"):
                self._put_cached_info(norm_url, info)

            if info.get("requested_formats"):
                streams = list(info["requested_formats"])
            elif info.get("url"):
                streams = [info]

        if not info or not streams or len(streams) > 2:
            return None
        if len(streams) == 2 and not ffmpeg_bin:
            return None
        if is_audio and not ffmpeg_bin:
            return None

        max_bytes = self.settings.max_file_size_mb * 1024 * 1024
        est_total = 0
        for st in streams:
            if not _is_direct_http_fmt(st):
                return None
            st_size = int(st.get("filesize") or st.get("filesize_approx") or 0)
            est_total += st_size
        if est_total > max_bytes:
            raise ValueError("file is larger than max-filesize")

        title = str(info.get("title") or "رسانه")[:180]
        uploader = str(info.get("uploader") or info.get("channel") or "نامشخص")[:60]
        platform = localize_platform(info.get("extractor_key"))
        emit_fn(
            ProgressUpdate(
                stage="downloading",
                pct=6.0,
                speed="در حال شتاب‌گیری...",
                eta="در حال محاسبه...",
                size_text=format_bytes_human(est_total) if est_total > 0 else "—",
                title=title,
                platform=platform,
                detail="اتصال پرسرعت ۱۶ کاناله برقرار شد...",
            )
        )

        try:
            if len(streams) == 2:
                # Parallel Dual-Stream DASH Download: fetch video & audio simultaneously!
                agg_lock = threading.Lock()
                dl_parts = [0.0, 0.0]
                tot_parts = [
                    float(streams[0].get("filesize") or streams[0].get("filesize_approx") or 0.0),
                    float(streams[1].get("filesize") or streams[1].get("filesize_approx") or 0.0),
                ]
                spd_parts = [0.0, 0.0]
                last_agg_emit = 0.0

                def _make_hook(slot: int) -> Callable[[float, float, float | None, int | None], None]:
                    def _hook(dl_b: float, tot_b: float, spd_bps: float | None, _eta: int | None) -> None:
                        nonlocal last_agg_emit
                        with agg_lock:
                            dl_parts[slot] = dl_b
                            if tot_b > 0:
                                tot_parts[slot] = tot_b
                            spd_parts[slot] = float(spd_bps or 0.0)
                            now = time.monotonic()
                            if last_agg_emit != 0.0 and (now - last_agg_emit) < min_interval:
                                return
                            last_agg_emit = now
                            sum_dl = dl_parts[0] + dl_parts[1]
                            sum_tot = tot_parts[0] + tot_parts[1]
                            sum_spd = spd_parts[0] + spd_parts[1]
                        pct = min(98.0, max(6.0, 6.0 + (sum_dl / sum_tot) * 92.0)) if sum_tot > 0 else 50.0
                        eta_s = int((sum_tot - sum_dl) / sum_spd) if (sum_spd > 0 and sum_tot > sum_dl) else None
                        dl_txt = format_bytes_human(sum_dl)
                        tot_txt = format_bytes_human(sum_tot) if sum_tot > 0 else "—"
                        emit_fn(
                            ProgressUpdate(
                                stage="downloading",
                                pct=pct,
                                speed=format_speed_persian(sum_spd),
                                eta=format_eta_persian(eta_s),
                                size_text=tot_txt,
                                downloaded_text=dl_txt,
                                title=title,
                                platform=platform,
                                detail=f"دریافت همزمان صدا و تصویر: {dl_txt} از {tot_txt}",
                            )
                        )

                    return _hook

                def _fetch_idx(idx: int) -> Path:
                    st = streams[idx]
                    ext = re.sub(r"[^a-zA-Z0-9]", "", str(st.get("ext") or "mp4")) or "mp4"
                    headers = st.get("http_headers") or info.get("http_headers")
                    return self._aria2_fetch_stream(
                        aria2_bin,
                        str(st["url"]),
                        headers,
                        work_dir,
                        f"stream_{idx}.{ext}",
                        pct_start=6.0,
                        pct_span=92.0,
                        title=title,
                        platform=platform,
                        min_interval=min_interval,
                        emit_fn=emit_fn,
                        raw_hook=_make_hook(idx),
                    )

                with ThreadPoolExecutor(max_workers=2, thread_name_prefix="sd-aria2") as pair_pool:
                    f0 = pair_pool.submit(_fetch_idx, 0)
                    f1 = pair_pool.submit(_fetch_idx, 1)
                    downloaded_paths = [f0.result(), f1.result()]
            else:
                st = streams[0]
                ext = re.sub(r"[^a-zA-Z0-9]", "", str(st.get("ext") or "mp4")) or "mp4"
                headers = st.get("http_headers") or info.get("http_headers")
                downloaded_paths = [
                    self._aria2_fetch_stream(
                        aria2_bin,
                        str(st["url"]),
                        headers,
                        work_dir,
                        f"stream_0.{ext}",
                        pct_start=6.0,
                        pct_span=92.0,
                        title=title,
                        platform=platform,
                        min_interval=min_interval,
                        emit_fn=emit_fn,
                    )
                ]
        except Exception:
            if used_cache:
                self.invalidate_cache(norm_url)
            raise

        total_disk = sum(p.stat().st_size for p in downloaded_paths)
        needs_ffmpeg = is_audio or len(downloaded_paths) == 2
        if needs_ffmpeg:
            emit_fn(
                ProgressUpdate(
                    stage="processing",
                    pct=100.0,
                    speed="—",
                    eta="چند لحظه",
                    size_text=format_bytes_human(total_disk),
                    title=title,
                    platform=platform,
                    detail="در حال ادغام سریع صدا و تصویر...",
                )
            )

        if is_audio:
            audio_fmt = self.settings.audio_format
            out_file = work_dir / f"output.{audio_fmt}"
            src_ext = downloaded_paths[0].suffix.lower().lstrip(".")
            src_acodec = str(streams[0].get("acodec") or "").lower()
            meta_args = ["-metadata", f"title={title}"]
            if uploader and uploader != "نامشخص":
                meta_args.extend(["-metadata", f"artist={uploader}"])

            # Zero-transcode fast stream copy when container/codec already matches target!
            can_copy = (audio_fmt == "m4a" and (src_ext == "m4a" or "mp4a" in src_acodec)) or (
                audio_fmt == "opus" and (src_ext == "opus" or "opus" in src_acodec)
            )
            copied_ok = False
            if can_copy:
                copy_run = subprocess.run(
                    [
                        ffmpeg_bin,
                        "-y",
                        "-nostdin",
                        "-loglevel",
                        "error",
                        "-threads",
                        "0",
                        "-i",
                        str(downloaded_paths[0]),
                        "-vn",
                        "-c:a",
                        "copy",
                        *meta_args,
                        str(out_file),
                    ],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    timeout=60,
                )
                copied_ok = copy_run.returncode == 0 and out_file.exists() and out_file.stat().st_size > 0

            if not copied_ok:
                codec_args = (
                    ["-c:a", "libmp3lame", "-b:a", "320k"]
                    if audio_fmt == "mp3"
                    else (["-c:a", "libopus", "-b:a", "192k"] if audio_fmt == "opus" else ["-c:a", "aac", "-b:a", "192k"])
                )
                subprocess.run(
                    [
                        ffmpeg_bin,
                        "-y",
                        "-nostdin",
                        "-loglevel",
                        "error",
                        "-threads",
                        "0",
                        "-i",
                        str(downloaded_paths[0]),
                        "-vn",
                        *codec_args,
                        *meta_args,
                        str(out_file),
                    ],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    check=True,
                    timeout=180,
                )
        elif len(downloaded_paths) == 2:
            out_file = work_dir / "output.mp4"
            # Skip slow second-pass +faststart disk rewrite on large files (>25MB) so merge finishes in <0.5s
            faststart_args = ["-movflags", "+faststart"] if total_disk <= 25 * 1024 * 1024 else []
            remux = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-threads",
                    "0",
                    "-i",
                    str(downloaded_paths[0]),
                    "-i",
                    str(downloaded_paths[1]),
                    "-map",
                    "0:v:0",
                    "-map",
                    "1:a:0",
                    "-c",
                    "copy",
                    "-shortest",
                    *faststart_args,
                    str(out_file),
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                timeout=120,
            )
            if remux.returncode != 0 or not out_file.exists() or out_file.stat().st_size == 0:
                subprocess.run(
                    [
                        ffmpeg_bin,
                        "-y",
                        "-nostdin",
                        "-loglevel",
                        "error",
                        "-threads",
                        "0",
                        "-i",
                        str(downloaded_paths[0]),
                        "-i",
                        str(downloaded_paths[1]),
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0",
                        "-c:v",
                        "copy",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "128k",
                        "-shortest",
                        *faststart_args,
                        str(out_file),
                    ],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    check=True,
                    timeout=180,
                )
        else:
            # Single progressive file: ZERO FFmpeg copy/remux overhead -> instant handoff to Telegram upload!
            out_file = downloaded_paths[0]

        return DownloadResult(
            file_path=out_file,
            title=title,
            uploader=uploader,
            platform=platform,
            duration=int(info.get("duration") or 0),
            width=info.get("width") or (streams[0].get("width") if streams else None),
            height=info.get("height") or (streams[0].get("height") if streams else None),
            is_audio=is_audio,
            file_size_bytes=out_file.stat().st_size,
            work_dir=work_dir,
            elapsed_seconds=max(0.1, time.monotonic() - started_at),
        )

    async def download(
        self,
        url: str,
        preset: str,
        on_progress: ProgressCallback | None = None,
        *,
        min_progress_interval: float = 1.2,
    ) -> DownloadResult:
        norm_url = normalize_media_url(url)
        async with self._semaphore:
            loop = asyncio.get_running_loop()
            started_at = time.monotonic()
            work_dir = self.settings.download_dir / uuid.uuid4().hex[:12]
            work_dir.mkdir(parents=True, exist_ok=True)
            fmt_selector, postprocessors, is_audio = self._format_selector(preset)
            tracker = LiveProgressTracker(min_interval=min_progress_interval)
            resolved_title = ""
            resolved_platform = ""

            def _emit(update: ProgressUpdate) -> None:
                if on_progress:
                    asyncio.run_coroutine_threadsafe(on_progress(update), loop)

            def _progress_hook(status: dict[str, Any]) -> None:
                nonlocal resolved_title, resolved_platform
                info_dict = status.get("info_dict") or {}
                if not resolved_title and info_dict.get("title"):
                    resolved_title = str(info_dict["title"])[:160]
                if not resolved_platform and info_dict.get("extractor_key"):
                    resolved_platform = localize_platform(info_dict.get("extractor_key"))
                st = status.get("status")
                if st == "downloading":
                    upd = tracker.compute(status, title=resolved_title, platform=resolved_platform)
                    if upd is not None:
                        _emit(upd)
                elif st == "finished":
                    # Do NOT jump prematurely to 100% processing when video finishes before audio stream starts
                    total = status.get("total_bytes") or status.get("downloaded_bytes") or 0
                    _emit(
                        ProgressUpdate(
                            stage="downloading",
                            pct=98.0,
                            speed="تکمیل جریان",
                            eta="چند لحظه",
                            size_text=format_bytes_human(total),
                            downloaded_text=format_bytes_human(total),
                            title=resolved_title,
                            platform=resolved_platform,
                            detail="دریافت جریان کامل شد؛ آماده‌سازی مرحله بعد...",
                        )
                    )

            def _post_hook(status: dict[str, Any]) -> None:
                if status.get("status") == "started":
                    _emit(
                        ProgressUpdate(
                            stage="processing",
                            pct=100.0,
                            speed="—",
                            eta="چند لحظه",
                            title=resolved_title,
                            platform=resolved_platform,
                            detail="در حال ادغام سریع صدا و تصویر...",
                        )
                    )

            def _run() -> DownloadResult:
                if preset == "thumb":
                    return self._download_thumbnail_only(norm_url, work_dir, started_at, _emit)

                # Try multi-connection aria2c turbo engine first for direct HTTP/HTTPS streams
                try:
                    turbo_res = self._try_turbo_aria2_download(
                        norm_url,
                        preset,
                        fmt_selector,
                        is_audio,
                        work_dir,
                        min_progress_interval,
                        started_at,
                        _emit,
                    )
                    if turbo_res is not None:
                        return turbo_res
                except ValueError:
                    raise
                except Exception as exc:
                    logger.debug("Turbo multi-connection fallback to native engine: %s", exc)
                    for leftover in work_dir.iterdir():
                        try:
                            if leftover.is_dir():
                                shutil.rmtree(leftover, ignore_errors=True)
                            else:
                                leftover.unlink(missing_ok=True)
                        except OSError:
                            pass

                opts: dict[str, Any] = {
                    **self._base_options(),
                    "format": fmt_selector,
                    "outtmpl": str(work_dir / "%(title).70s.%(ext)s"),
                    "merge_output_format": None if is_audio else "mp4",
                    "postprocessors": postprocessors,
                    "postprocessor_args": {} if is_audio else {"merger": ["-threads", "0"]},
                    "progress_hooks": [_progress_hook],
                    "postprocessor_hooks": [_post_hook],
                    "max_filesize": self.settings.max_file_size_mb * 1024 * 1024,
                }
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(norm_url, download=True)
                    if not info:
                        raise RuntimeError("دانلود فایل ناموفق بود.")
                    if info.get("_type") == "playlist" and info.get("entries"):
                        info = info["entries"][0]

                candidates = sorted(
                    (p for p in work_dir.iterdir() if p.is_file() and not p.name.endswith((".part", ".aria2"))),
                    key=lambda p: p.stat().st_size,
                    reverse=True,
                )
                if not candidates:
                    raise FileNotFoundError("فایل خروجی پس از دانلود یافت نشد.")

                out_file = candidates[0]
                req_fmts = info.get("requested_formats") or []
                vid_w = info.get("width") or (req_fmts[0].get("width") if req_fmts else None)
                vid_h = info.get("height") or (req_fmts[0].get("height") if req_fmts else None)
                return DownloadResult(
                    file_path=out_file,
                    title=str(info.get("title") or out_file.stem)[:180],
                    uploader=str(info.get("uploader") or info.get("channel") or "نامشخص")[:60],
                    platform=localize_platform(info.get("extractor_key")),
                    duration=int(info.get("duration") or 0),
                    width=vid_w,
                    height=vid_h,
                    is_audio=is_audio,
                    file_size_bytes=out_file.stat().st_size,
                    work_dir=work_dir,
                    elapsed_seconds=max(0.1, time.monotonic() - started_at),
                )

            try:
                return await asyncio.wait_for(loop.run_in_executor(self._download_pool, _run), timeout=480)
            except BaseException:
                self.cleanup(work_dir)
                raise

    @staticmethod
    def cleanup(work_dir: Path, file_path: Path | None = None) -> None:
        """Immediately remove downloaded file and its temporary directory from disk."""
        if file_path is not None:
            try:
                file_path.unlink(missing_ok=True)
            except OSError:
                pass
        try:
            shutil.rmtree(work_dir, ignore_errors=True)
        except OSError:
            pass

    def purge_stale_downloads(self, max_age_seconds: int = 1800) -> int:
        """Remove any leftover files or temporary folders from previous crashed/interrupted runs."""
        removed = 0
        now = time.time()
        if not self.settings.download_dir.exists():
            return 0
        for item in self.settings.download_dir.iterdir():
            try:
                age = now - item.stat().st_mtime
                if max_age_seconds <= 0 or age >= max_age_seconds:
                    if item.is_dir():
                        shutil.rmtree(item, ignore_errors=True)
                    else:
                        item.unlink(missing_ok=True)
                    removed += 1
            except OSError:
                pass
        return removed
`;
}

export function generateWidgetsPy(): string {
  return `"""Modern Telegram Bot API Widgets (sendWidget / editMessageWidgetData) & Rich Persian Message Cards.

Reference: https://core.telegram.org/bots/api#widget
All widget cards are RTL, self-contained HTML/CSS/JS documents themed dynamically per stage,
kept well below Telegram's 32KB uncompressed / 4KB compressed limits.
"""

from __future__ import annotations

import asyncio
import html as html_lib
import json
import logging
import time
from dataclasses import dataclass
from typing import Any

from telegram import Bot, InlineKeyboardMarkup
from telegram.constants import ParseMode
from telegram.error import BadRequest, RetryAfter, TelegramError

logger = logging.getLogger("stardown.widgets")

_PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def fa_num(value: str | int | float) -> str:
    return str(value).translate(_PERSIAN_DIGITS)


_SHARED_CSS = (
    "*{box-sizing:border-box}"
    "body{margin:0;padding:10px;direction:rtl;"
    "font-family:'Vazirmatn',-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,sans-serif;"
    "color:var(--tg-theme-text-color,#0f172a);background:transparent;line-height:1.5}"
    ".shell{--ac:var(--tg-theme-button-color,#0ea5e9);--ac2:#38bdf8;"
    "position:relative;overflow:hidden;border-radius:18px;padding:15px 14px 13px;"
    "background:linear-gradient(155deg,color-mix(in srgb,var(--ac) 14%,var(--tg-theme-bg-color,#fff)),"
    "var(--tg-theme-bg-color,#fff) 60%);"
    "border:1px solid color-mix(in srgb,var(--ac) 30%,transparent);"
    "box-shadow:0 6px 20px color-mix(in srgb,var(--ac) 10%,transparent);"
    "display:flex;flex-direction:column;gap:11px}"
    ".shell::before{content:'';position:absolute;top:0;left:0;right:0;height:3px;"
    "background:linear-gradient(90deg,var(--ac),var(--ac2))}"
    ".shell[data-st=probing]{--ac:#6366f1;--ac2:#818cf8}"
    ".shell[data-st=downloading]{--ac:#0ea5e9;--ac2:#22d3ee}"
    ".shell[data-st=processing]{--ac:#f59e0b;--ac2:#fb923c}"
    ".shell[data-st=uploading]{--ac:#8b5cf6;--ac2:#ec4899}"
    ".shell[data-st=done]{--ac:#10b981;--ac2:#34d399}"
    ".shell[data-st=error]{--ac:#ef4444;--ac2:#f87171}"
    ".head{display:flex;align-items:center;justify-content:space-between;gap:8px}"
    ".brand{display:flex;align-items:center;gap:9px;font-size:14px;font-weight:800}"
    ".ico{width:32px;height:32px;border-radius:11px;display:flex;align-items:center;justify-content:center;"
    "background:linear-gradient(135deg,var(--ac),var(--ac2));color:#fff;flex-shrink:0;"
    "box-shadow:0 4px 12px color-mix(in srgb,var(--ac) 35%,transparent)}"
    ".pill{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;"
    "background:color-mix(in srgb,var(--ac) 15%,transparent);color:var(--ac)}"
    ".pulse{width:6px;height:6px;border-radius:99px;background:currentColor;animation:pu 1.3s infinite}"
    "@keyframes pu{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.3;transform:scale(.7)}}"
    ".ttl{font-size:13.5px;font-weight:800;margin:0;word-break:break-word}"
    ".sub{font-size:11.8px;color:var(--tg-theme-hint-color,#64748b);margin:0}"
    ".grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
    ".g3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}"
    ".tile{background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12));"
    "border:1px solid color-mix(in srgb,var(--ac) 16%,transparent);"
    "border-radius:12px;padding:8px 10px}"
    ".k{font-size:10px;color:var(--tg-theme-hint-color,#64748b);font-weight:600}"
    ".v{font-size:12.5px;font-weight:800;margin-top:2px;font-variant-numeric:tabular-nums}"
    ".steps{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}"
    ".st{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 3px;border-radius:10px;"
    "font-size:10px;font-weight:700;color:var(--tg-theme-hint-color,#64748b);"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12))}"
    ".st b{width:18px;height:18px;border-radius:99px;display:flex;align-items:center;justify-content:center;"
    "font-size:10px;background:rgba(148,163,184,.22)}"
    ".st.act{background:color-mix(in srgb,var(--ac) 17%,transparent);color:var(--ac);"
    "box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ac) 48%,transparent)}"
    ".st.act b{background:var(--ac);color:#fff}"
    ".st.ok{background:rgba(16,185,129,.14);color:#10b981}"
    ".st.ok b{background:#10b981;color:#fff}"
    ".track{width:100%;height:11px;border-radius:99px;overflow:hidden;"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.2))}"
    ".bar{height:100%;width:0%;border-radius:99px;"
    "background:linear-gradient(90deg,var(--ac),var(--ac2),var(--ac));"
    "background-size:200% 100%;animation:sh 1.6s linear infinite;transition:width .35s ease}"
    ".shell[data-st=processing] .bar{background:repeating-linear-gradient(-45deg,var(--ac) 0 10px,var(--ac2) 10px 20px);"
    "background-size:28px 28px;animation:sp .8s linear infinite}"
    ".shell[data-st=done] .bar,.shell[data-st=error] .bar{background:linear-gradient(90deg,var(--ac),var(--ac2));animation:none}"
    "@keyframes sh{0%{background-position:200% 0}100%{background-position:-200% 0}}"
    "@keyframes sp{0%{background-position:0 0}100%{background-position:28px 0}}"
    ".row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px}"
    ".pct{font-size:14px;font-weight:900;font-variant-numeric:tabular-nums;color:var(--ac)}"
    ".foot{font-size:11px;color:var(--tg-theme-hint-color,#64748b);"
    "border-top:1px dashed color-mix(in srgb,var(--tg-theme-hint-color,#94a3b8) 25%,transparent);padding-top:8px}"
)

_DATA_HELPER_JS = (
    "function fa(s){return String(s).replace(/\\\\d/g,function(d){return '۰۱۲۳۴۵۶۷۸۹'[d];});}"
    "function readData(){"
    "var raw=(window.TelegramWidget&&window.TelegramWidget.chatData)||'{}';"
    "if(typeof raw==='string'){try{return JSON.parse(raw);}catch(e){return {};}}"
    "return raw||{};}"
    "function bind(fn){fn();if(window.TelegramWidget&&window.TelegramWidget.onEvent){"
    "window.TelegramWidget.onEvent('chatDataChanged',fn);}}"
)

_SVG_BOLT = "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3' stroke-linecap='round' stroke-linejoin='round'><path d='M13 2 3 14h9l-1 8 10-12h-9l1-8z'/></svg>"
_SVG_DL = "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3' stroke-linecap='round' stroke-linejoin='round'><path d='M12 3v12m0 0-4-4m4 4 4-4M4 19h16'/></svg>"
_SVG_MEDIA = "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><polygon points='6 4 20 12 6 20 6 4'/></svg>"
_SVG_STAT = "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><path d='M18 20V10M12 20V4M6 20v-6'/></svg>"
_SVG_HELP = "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='10'/><path d='M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01'/></svg>"

WELCOME_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='downloading'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_BOLT}</span><span>دانلودر هوشمند اِستارداون</span></div>"
    "<span class='pill'><span class='pulse'></span><span id='mode'>آماده دریافت</span></span></div>"
    "<p class='sub'>دریافت فوق‌سریع ویدئو، ریلز، استوری و موزیک از بیش از ۱۰۰۰ شبکه اجتماعی و وب‌سایت.</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سقف حجم فایل</div><div class='v' id='lim'>۵۰ مگابایت</div></div>"
    "<div class='tile'><div class='k'>دانلود خودکار گروه</div><div class='v' id='grp'>فعال</div></div>"
    "<div class='tile'><div class='k'>حداکثر کیفیت</div><div class='v'>تا ۴کی الترا</div></div>"
    "<div class='tile'><div class='k'>فرمت صوتی</div><div class='v' id='aud'>صوت باکیفیت</div></div>"
    "</div>"
    "<div class='foot'>کافیست لینک بفرستید یا بات را به گروه اضافه کنید تا لینک‌ها خودکار دانلود شوند.</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "if(d.limit)document.getElementById('lim').textContent=d.limit;"
    "if(d.group)document.getElementById('grp').textContent=d.group;"
    "if(d.audio)document.getElementById('aud').textContent=d.audio;"
    "if(d.mode)document.getElementById('mode').textContent=d.mode;});"
    "</script></body></html>"
)

MEDIA_PREVIEW_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='probing'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_MEDIA}</span><span>مشخصات رسانه</span></div>"
    "<span class='pill' id='plat'>رسانه آنلاین</span></div>"
    "<p class='ttl' id='ttl'>...</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سازنده / کانال</div><div class='v' id='up'>—</div></div>"
    "<div class='tile'><div class='k'>مدت زمان</div><div class='v' id='dur'>—</div></div>"
    "<div class='tile'><div class='k'>بالاترین کیفیت</div><div class='v' id='res'>خودکار</div></div>"
    "<div class='tile'><div class='k'>بازدید / حجم تقریبی</div><div class='v' id='meta'>—</div></div>"
    "</div>"
    "<div class='foot'>کیفیت یا فرمت دلخواهت رو از دکمه‌های زیر انتخاب کن:</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "document.getElementById('ttl').textContent=d.title||'رسانه آماده دانلود';"
    "document.getElementById('plat').textContent=d.platform||'رسانه آنلاین';"
    "document.getElementById('up').textContent=d.uploader||'نامشخص';"
    "document.getElementById('dur').textContent=d.duration||'نامشخص';"
    "document.getElementById('res').textContent=d.resolution||'بهترین کیفیت';"
    "document.getElementById('meta').textContent=d.meta||d.est_size||'آماده دریافت';});"
    "</script></body></html>"
)

PROBE_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' id='sh' data-st='probing'>"
    "<div class='head'><div class='brand'><span class='ico'>"
    "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/></svg>"
    "</span><span id='hdr'>در حال شناسایی کیفیت‌ها...</span></div>"
    "<span class='pill'><span class='pulse' id='dot'></span><span id='badge'>اسکن لینک</span></span></div>"
    "<p class='ttl' id='ttl'>در حال دریافت لیست کیفیت‌ها و فرمت‌های موجود...</p>"
    "<div class='foot' id='det'>لطفاً چند لحظه صبر کنید تا گزینه‌های انتخاب کیفیت آماده شوند.</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();var err=d.status==='error';"
    "document.getElementById('sh').setAttribute('data-st',err?'error':'probing');"
    "document.getElementById('hdr').textContent=err?'عدم شناسایی کیفیت‌ها':'در حال شناسایی کیفیت‌ها...';"
    "document.getElementById('badge').textContent=err?'ناموفق':'اسکن لینک';"
    "document.getElementById('dot').style.display=err?'none':'inline-block';"
    "if(d.title)document.getElementById('ttl').textContent=d.title;"
    "if(d.detail)document.getElementById('det').textContent=d.detail;});"
    "</script></body></html>"
)

PROGRESS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' id='sh' data-st='probing'>"
    f"<div class='head'><div class='brand'><span class='ico' id='ic'>{_SVG_DL}</span><span id='hdr'>تحلیل لینک</span></div>"
    "<span class='pill'><span class='pulse' id='dot'></span><span id='qual'>بهترین کیفیت</span></span></div>"
    "<p class='ttl' id='ttl'>در حال بررسی لینک...</p>"
    "<div class='steps'>"
    "<div class='st' id='s0'><b>۱</b><span>بررسی</span></div>"
    "<div class='st' id='s1'><b>۲</b><span>دانلود</span></div>"
    "<div class='st' id='s2'><b>۳</b><span>پردازش</span></div>"
    "<div class='st' id='s3'><b>۴</b><span>ارسال</span></div>"
    "</div>"
    "<div class='track'><div class='bar' id='bar'></div></div>"
    "<div class='row'><span class='sub' id='det'>لطفاً چند لحظه صبر کنید...</span><span class='pct' id='pct'>۰٪</span></div>"
    "<div class='grid'>"
    "<div class='tile'><div class='k' id='k1'>سرعت دریافت</div><div class='v' id='v1'>—</div></div>"
    "<div class='tile'><div class='k' id='k2'>زمان باقی‌مانده</div><div class='v' id='v2'>—</div></div>"
    "</div>"
    "<div class='foot' id='ft'>حجم فایل: —</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "var ORD={probing:0,downloading:1,processing:2,uploading:3,done:4,error:-1};"
    "var LBL={probing:'اسکن و تحلیل لینک',downloading:'در حال دانلود پرسرعت',processing:'پردازش و بهینه‌سازی',"
    "uploading:'در حال ارسال به تلگرام',done:'ارسال با موفقیت تکمیل شد',error:'خطا در عملیات'};"
    "var ICO={"
    "probing:\\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/></svg>\\","
    "downloading:\\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><path d='M12 3v12m0 0-4-4m4 4 4-4M4 19h16'/></svg>\\","
    "processing:\\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2'><circle cx='12' cy='12' r='3'/><path d='M12 2v3m0 14v3M4.9 4.9l2.1 2.1m10 10 2.1 2.1M2 12h3m14 0h3M4.9 19.1 7 17m10-10 2.1-2.1'/></svg>\\","
    "uploading:\\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><path d='M12 21V9m0 0-4 4m4-4 4 4M4 5h16'/></svg>\\","
    "done:\\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.5'><path d='m5 13 4 4L19 7'/></svg>\\","
    "error:\\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><circle cx='12' cy='12' r='9'/><path d='M12 8v5m0 3h.01'/></svg>\\"};"
    "bind(function(){var d=readData();var st=d.stage||'probing';var idx=ORD[st];if(idx===undefined)idx=0;"
    "document.getElementById('sh').setAttribute('data-st',st);"
    "document.getElementById('ic').innerHTML=ICO[st]||ICO.downloading;"
    "document.getElementById('hdr').textContent=LBL[st]||'در حال پردازش';"
    "document.getElementById('ttl').textContent=d.title||'در حال بررسی لینک...';"
    "document.getElementById('qual').textContent=d.quality||'بهترین کیفیت';"
    "document.getElementById('det').textContent=d.detail||'';"
    "var p=Math.max(0,Math.min(100,Number(d.pct||0)));"
    "document.getElementById('pct').textContent=fa(Math.round(p))+'٪';"
    "document.getElementById('bar').style.width=p+'%';"
    "document.getElementById('dot').style.display=(st==='done'||st==='error')?'none':'inline-block';"
    "var k1='سرعت دریافت',v1=d.speed||'—',k2='زمان باقی‌مانده',v2=d.eta||'—',ft='حجم فایل: '+(d.size||'—');"
    "if(st==='probing'){k1='عملیات';v1='استخراج کیفیت‌ها';k2='مرحله';v2='۱ از ۴';ft='در حال بررسی ساختار رسانه...';}"
    "else if(st==='downloading'&&d.downloaded&&d.downloaded!=='—'){ft='حجم دریافت‌شده: '+d.downloaded+(d.size&&d.size!=='—'?' از '+d.size:'');}"
    "else if(st==='processing'){k1='عملیات';v1='ادغام صدا و تصویر';k2='حجم فایل';v2=d.size||'—';ft='بهینه‌سازی برای پخش فوری در تلگرام';}"
    "else if(st==='uploading'){k1='مقصد ارسال';v1='سرور تلگرام';k2='حجم ارسالی';v2=d.size||'—';ft='در حال انتقال امن فایل به چت شما...';}"
    "else if(st==='done'){k1='حجم نهایی';v1=d.size||'—';k2='زمان کل';v2=d.elapsed||'پاک‌سازی شد';ft='فایل ارسال و نسخه موقت سرور پاک‌سازی شد.';}"
    "else if(st==='error'){k1='وضعیت';v1='متوقف شد';k2='کیفیت';v2=d.quality||'—';ft='لطفاً لینک را بررسی کرده و دوباره تلاش کنید.';}"
    "document.getElementById('k1').textContent=k1;document.getElementById('v1').textContent=v1;"
    "document.getElementById('k2').textContent=k2;document.getElementById('v2').textContent=v2;"
    "document.getElementById('ft').textContent=ft;"
    "for(var i=0;i<4;i++){var el=document.getElementById('s'+i);"
    "el.className='st'+(st==='done'||i<idx?' ok':(i===idx?' act':''));}});"
    "</script></body></html>"
)

STATS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='uploading'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_STAT}</span><span>پنل مدیریت اِستارداون</span></div>"
    "<span class='pill' id='mode'>استاندارد</span></div>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>دانلودهای موفق</div><div class='v' id='cnt'>۰</div></div>"
    "<div class='tile'><div class='k'>سقف حجم مجاز</div><div class='v' id='lim'>۵۰ مگابایت</div></div>"
    "<div class='tile'><div class='k'>دانلود خودکار گروه</div><div class='v' id='grp'>فعال</div></div>"
    "<div class='tile'><div class='k'>همزمانی مجاز</div><div class='v' id='con'>۳</div></div>"
    "<div class='tile'><div class='k'>اتصال تلگرام</div><div class='v' id='tgp'>مستقیم</div></div>"
    "<div class='tile'><div class='k'>اتصال دانلودر</div><div class='v' id='dlp'>مستقیم</div></div>"
    "</div></div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "var map={mode:'mode',cnt:'downloads',lim:'limit',grp:'group',con:'concurrency',tgp:'tg_proxy',dlp:'dl_proxy'};"
    "for(var k in map){if(d[map[k]]!==undefined)document.getElementById(k).textContent=fa(d[map[k]]);}});"
    "</script></body></html>"
)

HELP_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='done'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_HELP}</span><span>راهنمای سریع اِستارداون</span></div>"
    "<span class='pill'>چت خصوصی و گروه</span></div>"
    "<div class='tile'><div class='k'>۱. دانلود در گفتگوی خصوصی</div>"
    "<div class='sub'>لینک هر ویدئو یا فایل صوتی را بفرستید و کیفیت دلخواه (از کم‌حجم تا بهترین کیفیت یا فقط صدا) را انتخاب کنید.</div></div>"
    "<div class='tile'><div class='k'>۲. دانلود در گروه‌ها</div>"
    "<div class='sub'>بات را به گروه اضافه و ادمین کنید تا هر لینک خودکار دانلود شود، یا با دستور /dl لینک مورد نظر را دانلود کنید.</div></div>"
    "<div class='foot' id='adm'>برای شروع کافیست یک لینک ارسال کنید.</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();if(d.admin_hint)document.getElementById('adm').textContent=d.admin_hint;});"
    "</script></body></html>"
)


def esc(text: str) -> str:
    return html_lib.escape(text or "", quote=True)


def render_probe_fallback_html(data: dict[str, Any]) -> str:
    """Dedicated quality-scanning message with ZERO download progress UI."""
    if data.get("status") == "error":
        detail = esc(str(data.get("detail", "دریافت اطلاعات لینک با خطا مواجه شد.")))
        return (
            "❌ <b>عدم امکان شناسایی کیفیت‌ها</b>\\n\\n"
            f"<blockquote>╭ <b>خطا در بررسی لینک</b>\\n"
            f"╰ ⚠️ علت: <i>{detail}</i></blockquote>"
        )
    return (
        "🔍 <b>در حال شناسایی کیفیت‌ها...</b>\\n\\n"
        "<blockquote>╭ <b>بررسی لینک ارسالی</b>\\n"
        "├ 🎞 در حال دریافت لیست کیفیت‌ها و فرمت‌های موجود...\\n"
        "╰ ⏳ لطفاً چند لحظه صبر کنید...</blockquote>"
    )


def render_progress_fallback_html(data: dict[str, Any]) -> str:
    """Render sleek, modern, stage-unique Persian progress cards with live metrics & step rail."""
    stage = str(data.get("stage", "probing"))
    pct = max(0.0, min(100.0, float(data.get("pct", 0))))
    filled = int(round(pct / 100.0 * 12))
    title = esc(str(data.get("title", "رسانه")))
    quality = esc(str(data.get("quality", "بهترین کیفیت")))
    platform = esc(str(data.get("platform", "")))
    speed = esc(str(data.get("speed", "—")))
    eta = esc(str(data.get("eta", "—")))
    size = esc(str(data.get("size", "—")))
    downloaded = esc(str(data.get("downloaded", "—")))
    elapsed = esc(str(data.get("elapsed", "")))
    detail = esc(str(data.get("detail", "")))
    pct_fa = fa_num(f"{pct:.0f}")

    if stage == "probing":
        lines = [
            "🛰 <b>در حال اسکن و تحلیل لینک...</b>",
            "<code>●━━━○━━━○━━━○</code>  <b>مرحله ۱ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            "├ 🔍 عملیات: <i>استخراج کیفیت‌ها و مشخصات رسانه...</i>",
            f"╰ ⚡️ وضعیت: <code>{pct_fa}٪</code></blockquote>",
        ]
    elif stage == "downloading":
        bar = "█" * filled + "░" * (12 - filled)
        vol = f"{downloaded} از {size}" if downloaded != "—" and size != "—" else size
        head_tag = f"  ·  <code>{platform}</code>" if platform else ""
        lines = [
            f"⚡️ <b>در حال دانلود پرسرعت...</b>{head_tag}",
            "<code>✓━━━●━━━○━━━○</code>  <b>مرحله ۲ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎯 کیفیت: <code>{quality}</code>",
            f"├ 📊 پیشرفت: <code>{bar}</code> <b>{pct_fa}٪</b>",
            f"├ 📦 حجم: <code>{vol}</code>",
            f"├ 🚀 سرعت: <code>{speed}</code>",
            f"╰ ⏳ باقی‌مانده: <code>{eta}</code></blockquote>",
        ]
    elif stage == "processing":
        lines = [
            "🎛 <b>در حال پردازش و بهینه‌سازی نهایی...</b>",
            "<code>✓━━━✓━━━●━━━○</code>  <b>مرحله ۳ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎞 کیفیت: <code>{quality}</code>  ·  📦 <code>{size}</code>",
            "├ ⚙️ عملیات: <i>ادغام صدا و تصویر + بهینه‌سازی پخش فوری</i>",
            "╰ <code>▓▓▓▓▓▓▓▓▓▓▓▓</code> <b>۱۰۰٪</b></blockquote>",
        ]
    elif stage == "uploading":
        lines = [
            "🚀 <b>در حال ارسال فایل به تلگرام...</b>",
            "<code>✓━━━✓━━━✓━━━●</code>  <b>مرحله ۴ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎞 کیفیت: <code>{quality}</code>  ·  📦 <code>{size}</code>",
            "├ 📡 وضعیت: <i>انتقال امن فایل به گفتگوی شما...</i>",
            "╰ <code>▲▲▲▲▲▲▲▲▲▲▲▲</code> <b>در حال آپلود</b></blockquote>",
        ]
    elif stage == "done":
        time_line = f"├ ⚡️ زمان کل: <code>{elapsed}</code>" if elapsed else ""
        lines = [
            "✨ <b>دانلود و ارسال با موفقیت تکمیل شد!</b>",
            "<code>✓━━━✓━━━✓━━━✓</code>  <b>تکمیل شد</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎯 کیفیت: <code>{quality}</code>  ·  📦 <code>{size}</code>",
        ]
        if time_line:
            lines.append(time_line)
        lines.append("╰ 🧹 حافظه سرور: <i>پاک‌سازی خودکار انجام شد</i></blockquote>")
    else:
        lines = [
            "❌ <b>عملیات دانلود متوقف شد</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎯 کیفیت: <code>{quality}</code>",
            f"╰ ⚠️ علت: <i>{detail or 'خطای نامشخص در دریافت لینک'}</i></blockquote>",
        ]

    if detail and stage not in {"downloading", "error"}:
        lines.append(f"<i>{detail}</i>")
    return "\\n".join(lines)


def render_welcome_fallback_html(data: dict[str, Any]) -> str:
    limit = esc(str(data.get("limit", "۵۰ مگابایت")))
    grp = esc(str(data.get("group", "فعال")))
    aud = esc(str(data.get("audio", "صوت باکیفیت")))
    return (
        "⚡️ <b>اِستارداون · دانلودر فوق‌سریع هوشمند</b>\\n"
        "<i>دریافت آنی ویدئو، ریلز، استوری و موزیک با حداکثر سرعت</i>\\n\\n"
        "<blockquote>╭ <b>امکانات فعال شما</b>\\n"
        "├ 🚀 موتور دریافت: <b>پرسرعت چندکاناله</b>\\n"
        f"├ 📦 سقف حجم فایل: <b>{limit}</b>\\n"
        f"├ 👥 دانلود خودکار گروه: <b>{grp}</b>\\n"
        "├ 🎬 حداکثر کیفیت: <b>تا 4K UHD</b>\\n"
        f"╰ 🎧 فرمت صوتی: <b>{aud}</b></blockquote>\\n\\n"
        "<blockquote>🌐 <b>پشتیبانی از بیش از ۱۰۰۰ پلتفرم</b>\\n"
        "یوتیوب · اینستاگرام · تیک‌تاک · ایکس · آپارات · ساندکلود · پینترست · ردیت · فیسبوک · لینک مستقیم</blockquote>\\n\\n"
        "👇 <b>کافیه همین الان لینک بفرستی</b> یا بات رو به گروهت اضافه کنی!"
    )


def render_media_preview_fallback_html(data: dict[str, Any]) -> str:
    title = esc(str(data.get("title", "رسانه")))
    platform = esc(str(data.get("platform", "رسانه آنلاین")))
    emoji = esc(str(data.get("emoji", "🌐")))
    uploader = esc(str(data.get("uploader", "نامشخص")))
    duration = esc(str(data.get("duration", "نامشخص")))
    resolution = esc(str(data.get("resolution", "")))
    views = esc(str(data.get("views", "")))
    likes = esc(str(data.get("likes", "")))
    upload_date = esc(str(data.get("upload_date", "")))
    est_size = esc(str(data.get("est_size", "")))

    meta_rows = [
        "╭ <b>مشخصات رسانه</b>",
        f"├ 👤 سازنده: <b>{uploader}</b>",
        f"├ ⏱ مدت زمان: <code>{duration}</code>",
    ]
    if resolution:
        meta_rows.append(f"├ 🎞 بالاترین کیفیت: <code>{resolution}</code>")
    stats_bits: list[str] = []
    if views:
        stats_bits.append(f"👁 بازدید: <code>{views}</code>")
    if likes:
        stats_bits.append(f"❤️ لایک: <code>{likes}</code>")
    if stats_bits:
        meta_rows.append("├ " + "  ·  ".join(stats_bits))
    extra_bits: list[str] = []
    if upload_date:
        extra_bits.append(f"📅 انتشار: <code>{upload_date}</code>")
    if est_size and est_size != "—":
        extra_bits.append(f"📦 تخمین حجم: <code>{est_size}</code>")
    if extra_bits:
        meta_rows.append("╰ " + "  ·  ".join(extra_bits))
    else:
        meta_rows[-1] = "╰" + meta_rows[-1][1:]

    block = "\\n".join(meta_rows)
    return (
        f"{emoji} <b>{platform}</b>  •  <code>آماده دانلود</code>\\n\\n"
        f"🎬 <b>{title}</b>\\n\\n"
        f"<blockquote>{block}</blockquote>\\n\\n"
        "👇 <b>کیفیت یا فرمت دلخواهت رو انتخاب کن:</b>"
    )


def render_media_caption_html(
    *,
    title: str,
    platform: str,
    emoji: str,
    uploader: str,
    quality_label: str,
    duration_text: str,
    size_text: str,
    elapsed_text: str,
    bot_tag: str,
    is_audio: bool,
    is_photo: bool = False,
) -> str:
    icon = "🎵" if is_audio else ("🖼" if is_photo else "🎬")
    rows = [
        "╭ <b>جزئیات فایل دریافت‌شده</b>",
        f"├ {emoji} منبع: <b>{esc(platform)}</b>" + (f"  ·  👤 <b>{esc(uploader)}</b>" if uploader and uploader != "نامشخص" else ""),
    ]
    specs: list[str] = []
    if quality_label:
        specs.append(f"🎯 <code>{esc(quality_label)}</code>")
    if duration_text and duration_text != "نامشخص":
        specs.append(f"⏱ <code>{esc(duration_text)}</code>")
    if size_text and size_text != "—":
        specs.append(f"📦 <code>{esc(size_text)}</code>")
    if specs:
        rows.append("├ " + "  ·  ".join(specs))
    rows.append(f"╰ ⚡️ زمان دریافت: <code>{esc(elapsed_text)}</code>")
    block = "\\n".join(rows)
    return f"{icon} <b>{esc(title[:200])}</b>\\n\\n<blockquote>{block}</blockquote>\\n\\n📥 {esc(bot_tag)}"


def render_stats_fallback_html(data: dict[str, Any]) -> str:
    access_line = ""
    if data.get("access"):
        access_line = f"├ 🔐 سطح دسترسی: <b>{esc(str(data['access']))}</b>\\n"
    return (
        "⚙️ <b>پنل مدیریت اِستارداون (ویژه ادمین)</b>\\n\\n"
        "<blockquote>╭ <b>وضعیت لحظه‌ای سرور</b>\\n"
        f"├ ✅ کل دانلودهای موفق: <b>{esc(fa_num(data.get('downloads', 0)))}</b>\\n"
        f"├ 📡 حالت اتصال تلگرام: <b>{esc(str(data.get('mode', 'استاندارد')))}</b> (سقف <b>{esc(str(data.get('limit', '۵۰ مگابایت')))}</b>)\\n"
        f"├ 👥 دانلود خودکار در گروه: <b>{esc(str(data.get('group', 'فعال')))}</b>\\n"
        f"{access_line}"
        f"├ ⚡️ حداکثر دانلود همزمان: <b>{esc(fa_num(data.get('concurrency', 3)))}</b>\\n"
        f"├ 🌐 اتصال تلگرام: <b>{esc(str(data.get('tg_proxy', 'مستقیم')))}</b>\\n"
        f"╰ 🔀 اتصال دانلودر: <b>{esc(str(data.get('dl_proxy', 'مستقیم')))}</b></blockquote>"
    )


def render_help_fallback_html(data: dict[str, Any]) -> str:
    admin_hint = esc(str(data.get("admin_hint", "")))
    text = (
        "📘 <b>راهنمای استفاده از اِستارداون</b>\\n\\n"
        "<blockquote>╭ <b>۱. دانلود در گفتگوی خصوصی</b>\\n"
        "├ لینک هر ویدئو، ریلز، استوری یا موزیک را بفرستید و کیفیت دلخواه را انتخاب کنید.\\n"
        "╰ همچنین می‌توانید تا ۴ لینک را همزمان در یک پیام بفرستید تا یک‌جا دانلود شوند.</blockquote>\\n\\n"
        "<blockquote>╭ <b>۲. دانلود در گروه‌ها</b>\\n"
        "├ بات را به گروه اضافه و ادمین کنید تا هر لینک خودکار با بهترین کیفیت دانلود شود.\\n"
        "╰ همچنین می‌توانید با دستور <code>/dl لینک</code> یا ریپلای <code>/dl</code> روی هر پیام لینک‌دار، فایل را دریافت کنید.</blockquote>"
    )
    if admin_hint:
        text += f"\\n\\n<blockquote>🔐 {admin_hint}</blockquote>"
    return text


@dataclass(slots=True)
class WidgetHandle:
    chat_id: int
    message_id: int
    is_widget: bool


class WidgetMessenger:
    """Sends & updates Telegram Bot API Widgets with resilient HTML fallback and FloodWait protection."""

    def __init__(self) -> None:
        self._widget_supported: bool | None = None
        self._chat_cooldown_until: dict[int, float] = {}
        self._last_payload_hash: dict[tuple[int, int], int] = {}

    def prune_state(self) -> None:
        now = time.monotonic()
        expired = [cid for cid, until in self._chat_cooldown_until.items() if until <= now]
        for cid in expired:
            self._chat_cooldown_until.pop(cid, None)
        if len(self._last_payload_hash) > 1024:
            self._last_payload_hash.clear()

    async def send(
        self,
        bot: Bot,
        chat_id: int,
        widget_html: str,
        data: dict[str, Any],
        fallback_html: str,
        *,
        allow_widget: bool = True,
        reply_markup: InlineKeyboardMarkup | None = None,
        reply_to_message_id: int | None = None,
        message_thread_id: int | None = None,
    ) -> WidgetHandle:
        if allow_widget and self._widget_supported is not False:
            raw_json = json.dumps(data, ensure_ascii=False)
            payload: dict[str, Any] = {
                "chat_id": chat_id,
                "html": widget_html,
                "chat_data": raw_json,
            }
            if reply_markup is not None:
                payload["reply_markup"] = reply_markup.to_dict()
            if reply_to_message_id is not None:
                payload["reply_parameters"] = {"message_id": reply_to_message_id}
            if message_thread_id is not None:
                payload["message_thread_id"] = message_thread_id

            try:
                resp = await bot.do_api_request("sendWidget", api_kwargs=payload)
                if isinstance(resp, dict) and resp.get("message_id"):
                    self._widget_supported = True
                    mid = int(resp["message_id"])
                    self._last_payload_hash[(chat_id, mid)] = hash(raw_json)
                    return WidgetHandle(
                        chat_id=chat_id,
                        message_id=mid,
                        is_widget=True,
                    )
            except TelegramError as exc:
                low = str(exc).lower()
                if "method not found" in low or "unknown method" in low or "not supported" in low:
                    self._widget_supported = False
                logger.debug("sendWidget fallback to HTML card: %s", exc)
            except Exception as exc:
                logger.debug("sendWidget fallback to HTML card: %s", exc)

        send_kwargs: dict[str, Any] = {
            "chat_id": chat_id,
            "text": fallback_html,
            "parse_mode": ParseMode.HTML,
            "reply_markup": reply_markup,
            "disable_web_page_preview": True,
        }
        if reply_to_message_id is not None:
            send_kwargs["reply_to_message_id"] = reply_to_message_id
        if message_thread_id is not None:
            send_kwargs["message_thread_id"] = message_thread_id

        try:
            msg = await bot.send_message(**send_kwargs)
        except BadRequest:
            send_kwargs.pop("reply_to_message_id", None)
            try:
                msg = await bot.send_message(**send_kwargs)
            except BadRequest:
                send_kwargs.pop("message_thread_id", None)
                msg = await bot.send_message(**send_kwargs)

        self._last_payload_hash[(chat_id, msg.message_id)] = hash(fallback_html)
        return WidgetHandle(chat_id=chat_id, message_id=msg.message_id, is_widget=False)

    async def update(
        self,
        bot: Bot,
        handle: WidgetHandle,
        data: dict[str, Any],
        fallback_html: str,
        *,
        reply_markup: InlineKeyboardMarkup | None = None,
        force: bool = False,
    ) -> None:
        now = time.monotonic()
        if not force and now < self._chat_cooldown_until.get(handle.chat_id, 0.0):
            return

        key = (handle.chat_id, handle.message_id)
        if handle.is_widget:
            raw_json = json.dumps(data, ensure_ascii=False)
            h_val = hash(raw_json)
            if self._last_payload_hash.get(key) == h_val and reply_markup is None:
                return
            payload: dict[str, Any] = {
                "chat_id": handle.chat_id,
                "message_id": handle.message_id,
                "chat_data": raw_json,
            }
            for attempt in range(2 if force else 1):
                try:
                    await bot.do_api_request("editMessageWidgetData", api_kwargs=payload)
                    self._last_payload_hash[key] = h_val
                    return
                except RetryAfter as exc:
                    wait_s = float(exc.retry_after)
                    self._chat_cooldown_until[handle.chat_id] = time.monotonic() + wait_s + 0.5
                    if force and attempt == 0 and wait_s <= 2.0:
                        await asyncio.sleep(wait_s + 0.15)
                        continue
                    return
                except TelegramError as exc:
                    logger.debug("editMessageWidgetData skipped: %s", exc)
                    return

        h_val = hash(fallback_html)
        if self._last_payload_hash.get(key) == h_val and reply_markup is None:
            return
        for attempt in range(2 if force else 1):
            try:
                await bot.edit_message_text(
                    chat_id=handle.chat_id,
                    message_id=handle.message_id,
                    text=fallback_html,
                    parse_mode=ParseMode.HTML,
                    reply_markup=reply_markup,
                    disable_web_page_preview=True,
                )
                self._last_payload_hash[key] = h_val
                return
            except RetryAfter as exc:
                wait_s = float(exc.retry_after)
                self._chat_cooldown_until[handle.chat_id] = time.monotonic() + wait_s + 0.5
                if force and attempt == 0 and wait_s <= 2.0:
                    await asyncio.sleep(wait_s + 0.15)
                    continue
                return
            except TelegramError as exc:
                logger.debug("edit_message_text skipped: %s", exc)
                return

    async def delete(self, bot: Bot, handle: WidgetHandle) -> None:
        self._last_payload_hash.pop((handle.chat_id, handle.message_id), None)
        try:
            await bot.delete_message(chat_id=handle.chat_id, message_id=handle.message_id)
        except TelegramError:
            pass
`;
}

export function generateBotPy(): string {
  return `"""Stardown — Fast Universal Telegram Media Downloader Bot with Rich Persian Cards, Widgets & Group Auto-Download."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import uuid
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final
from urllib.parse import urlparse

from telegram import (
    BotCommand,
    BotCommandScopeChat,
    BotCommandScopeDefault,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Update,
)
from telegram.constants import ChatAction, ChatType, MessageEntityType, ParseMode
from telegram.error import BadRequest, Forbidden, RetryAfter, TelegramError, TimedOut
import telegram.ext as tg_ext
from telegram.ext import (
    Application,
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

from config import Settings
from downloader import (
    MediaInfo,
    ProgressUpdate,
    StardownExtractor,
    format_bytes_human,
    format_compact_count_persian,
    format_duration_persian,
    format_elapsed_persian,
    format_resolution_persian,
    is_likely_media_url,
    is_non_media_telegram_link,
    is_unsupported_media_error,
    normalize_media_url,
    platform_emoji,
    sanitize_user_error,
    to_persian_digits,
)
from widgets import (
    HELP_WIDGET_HTML,
    MEDIA_PREVIEW_WIDGET_HTML,
    PROBE_WIDGET_HTML,
    PROGRESS_WIDGET_HTML,
    STATS_WIDGET_HTML,
    WELCOME_WIDGET_HTML,
    WidgetHandle,
    WidgetMessenger,
    esc,
    render_help_fallback_html,
    render_media_caption_html,
    render_media_preview_fallback_html,
    render_probe_fallback_html,
    render_progress_fallback_html,
    render_stats_fallback_html,
    render_welcome_fallback_html,
)

logging.basicConfig(
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    level=logging.INFO,
)
logger = logging.getLogger("stardown")

URL_REGEX: Final[re.Pattern[str]] = re.compile(r"""https?://[^\\s<>"']+""", re.IGNORECASE)
BARE_MEDIA_URL_REGEX: Final[re.Pattern[str]] = re.compile(
    r"""(?<![A-Za-z0-9@/._])(?:www\\.)?(?:youtube\\.com|youtu\\.be|instagram\\.com|instagr\\.am|ddinstagram\\.com|tiktok\\.com|vm\\.tiktok\\.com|vt\\.tiktok\\.com|x\\.com|twitter\\.com|fxtwitter\\.com|vxtwitter\\.com|fixupx\\.com|aparat\\.com|namasha\\.com|telewebion\\.com|tamasha\\.com|dalfak\\.com|ifilo\\.net|mp4\\.ir|soundcloud\\.com|on\\.soundcloud\\.com|reddit\\.com|redd\\.it|v\\.redd\\.it|pinterest\\.com|pin\\.it|facebook\\.com|fb\\.watch|vimeo\\.com|twitch\\.tv|clips\\.twitch\\.tv|dailymotion\\.com|dai\\.ly|threads\\.net|threads\\.com|bsky\\.app|streamable\\.com|rutube\\.ru|odysee\\.com|rumble\\.com|kick\\.com|bilibili\\.com|b23\\.tv|vk\\.com)/[^\\s<>"']+""",
    re.IGNORECASE,
)
BARE_DIRECT_FILE_REGEX: Final[re.Pattern[str]] = re.compile(
    r"""(?<![A-Za-z0-9@/._])(?:[A-Za-z0-9-]+\\.)+[A-Za-z]{2,12}/[^\\s<>"']+\\.(?:mp4|mkv|webm|mov|m4v|avi|flv|mp3|m4a|ogg|opus|flac|wav|m3u8|mpd)(?:\\?[^\\s<>"']*)?""",
    re.IGNORECASE,
)
_ANON_GROUP_SYSTEM_IDS: Final[frozenset[int]] = frozenset({777000, 1087968824, 136817688})
_AUDIO_EXTS: Final[set[str]] = {".mp3", ".m4a", ".ogg", ".opus", ".flac", ".wav", ".aac"}
_PHOTO_EXTS: Final[set[str]] = {".jpg", ".jpeg", ".png", ".webp"}
_VIDEO_EXTS: Final[set[str]] = {".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi"}

QUALITY_LABELS: Final[dict[str, str]] = {
    "best": "بهترین کیفیت",
    "1080": "کیفیت ۱۰۸۰ (فول اچ‌دی)",
    "720": "کیفیت ۷۲۰ (اچ‌دی)",
    "480": "کیفیت ۴۸۰ (کم‌حجم)",
    "audio": "فقط صدا",
    "thumb": "تصویر کاور اصلی",
}

AUDIO_LABELS: Final[dict[str, str]] = {
    "mp3": "صوت باکیفیت (ام‌پی‌تری)",
    "m4a": "صوت فشرده (ام‌فور‌ای)",
    "opus": "صوت کم‌حجم (اوپوس)",
}


def _slice_utf16(text: str, offset: int, length: int) -> str:
    """Slice Python str using Telegram Bot API UTF-16 code-unit offsets (prevents emoji offset corruption)."""
    if not text or length <= 0 or offset < 0:
        return ""
    raw16 = text.encode("utf-16-le")
    start = offset * 2
    end = (offset + length) * 2
    if start >= len(raw16):
        return ""
    return raw16[start:end].decode("utf-16-le", errors="ignore")


def extract_all_urls(msg: Any, *, limit: int = 6) -> list[str]:
    """Extract up to 'limit' deduplicated URLs from entities (UTF-16 accurate), text, caption, link preview, and inline URL buttons."""
    if msg is None or limit <= 0:
        return []
    found: list[str] = []
    seen: set[str] = set()

    def _push(raw_url: str) -> None:
        cleaned = (raw_url or "").strip().strip("<>").rstrip(".,);!؟،'\\"]")
        if not cleaned or " " in cleaned:
            return
        full = cleaned if cleaned.lower().startswith(("http://", "https://")) else f"https://{cleaned}"
        parsed = urlparse(full)
        if not parsed.hostname or "." not in parsed.hostname:
            return
        if full not in seen:
            seen.add(full)
            found.append(full)

    sources: list[tuple[str, Any]] = [
        (getattr(msg, "text", None) or "", getattr(msg, "entities", None) or ()),
        (getattr(msg, "caption", None) or "", getattr(msg, "caption_entities", None) or ()),
    ]

    for text, entities in sources:
        for ent in entities:
            ent_type = getattr(ent, "type", None)
            if ent_type in {MessageEntityType.TEXT_LINK, "text_link"} and getattr(ent, "url", None):
                _push(str(ent.url))
            elif ent_type in {MessageEntityType.URL, "url"} and text:
                offset = int(getattr(ent, "offset", 0))
                length = int(getattr(ent, "length", 0))
                _push(_slice_utf16(text, offset, length))
            if len(found) >= limit:
                return found[:limit]

        if text:
            for m in URL_REGEX.finditer(text):
                _push(m.group(0))
                if len(found) >= limit:
                    return found[:limit]
            for m in BARE_MEDIA_URL_REGEX.finditer(text):
                _push(m.group(0))
                if len(found) >= limit:
                    return found[:limit]
            for m in BARE_DIRECT_FILE_REGEX.finditer(text):
                _push(m.group(0))
                if len(found) >= limit:
                    return found[:limit]

    # Telegram Bot API 7+ link_preview_options
    lpo = getattr(msg, "link_preview_options", None)
    if lpo and getattr(lpo, "url", None):
        _push(str(lpo.url))
        if len(found) >= limit:
            return found[:limit]

    # Forwarded channel posts with inline URL buttons (e.g. "🎬 مشاهده / دانلود ویدئو")
    markup = getattr(msg, "reply_markup", None)
    inline_kb = getattr(markup, "inline_keyboard", None) if markup else None
    if inline_kb:
        for row in inline_kb:
            for btn in row:
                btn_url = getattr(btn, "url", None)
                if btn_url:
                    _push(str(btn_url))
                    if len(found) >= limit:
                        return found[:limit]

    return found[:limit]


def extract_first_url(msg: Any) -> str | None:
    """Extract first URL from Telegram entities (URL / TEXT_LINK) or plain text/caption."""
    urls = extract_all_urls(msg, limit=1)
    return urls[0] if urls else None


@dataclass(slots=True)
class PendingRequest:
    url: str
    user_id: int
    title: str
    platform: str
    preview_handle: WidgetHandle | None = None
    created_at: float = field(default_factory=time.monotonic)


class StardownBot:
    _PENDING_TTL: float = 1800.0
    _PENDING_MAX: int = 1000
    _MEMBER_CACHE_TTL: float = 120.0
    _GROUP_DEDUP_TTL: float = 900.0

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.extractor = StardownExtractor(settings)
        self.widgets = WidgetMessenger()
        self.pending: dict[str, PendingRequest] = {}
        self._member_cache: dict[tuple[str, int], float] = {}
        self._seen_group_downloads: dict[tuple[int, int, str], float] = {}
        self.total_downloads = 0
        self.bot_username = ""
        self.can_read_all_group_messages: bool | None = None
        self._cleanup_task: asyncio.Task[None] | None = None
        self._local_api_active = False
        self._local_api_base = ""
        self._local_uri_ok = True
        self._load_state()

    def _can_persist_state(self) -> bool:
        sf = self.settings.state_file
        return sf.is_absolute() or sf.exists()

    def _load_state(self) -> None:
        sf = self.settings.state_file
        if not sf.exists():
            return
        try:
            raw = json.loads(sf.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            self.total_downloads = max(0, int(raw.get("total_downloads") or 0))
            saved_allowed = raw.get("allowed_ids")
            if isinstance(saved_allowed, list):
                for uid in saved_allowed:
                    if isinstance(uid, int) or (isinstance(uid, str) and uid.isdigit()):
                        self.settings.allowed_ids.add(int(uid))
            if isinstance(raw.get("group_auto_download"), bool):
                self.settings.group_auto_download = bool(raw["group_auto_download"])
            if raw.get("access_policy") in {"public", "whitelist"}:
                self.settings.access_policy = str(raw["access_policy"])
        except Exception as exc:
            logger.debug("Skipping state load from %s: %s", sf, exc)

    def _save_state(self) -> None:
        if not self._can_persist_state():
            return
        sf = self.settings.state_file
        try:
            sf.parent.mkdir(parents=True, exist_ok=True)
            tmp = sf.with_suffix(".tmp")
            payload = {
                "total_downloads": self.total_downloads,
                "allowed_ids": sorted(self.settings.allowed_ids),
                "group_auto_download": self.settings.group_auto_download,
                "access_policy": self.settings.access_policy,
            }
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(sf)
        except OSError as exc:
            logger.debug("Could not persist state to %s: %s", sf, exc)

    def _prune_runtime_caches(self) -> None:
        now = time.monotonic()
        expired_req = [rid for rid, req in self.pending.items() if (now - req.created_at) > self._PENDING_TTL]
        for rid in expired_req:
            self.pending.pop(rid, None)
        while len(self.pending) > self._PENDING_MAX:
            oldest_rid = next(iter(self.pending))
            self.pending.pop(oldest_rid, None)

        expired_mem = [k for k, exp in self._member_cache.items() if exp <= now]
        for k in expired_mem:
            self._member_cache.pop(k, None)

        expired_grp = [k for k, exp in self._seen_group_downloads.items() if exp <= now]
        for k in expired_grp:
            self._seen_group_downloads.pop(k, None)

        self.extractor.purge_expired_cache()
        self.widgets.prune_state()

    def _is_admin(self, user_id: int) -> bool:
        return user_id in self.settings.admin_ids

    def _is_authorized(self, user_id: int) -> bool:
        if self.settings.access_policy != "whitelist":
            return True
        return user_id in self.settings.admin_ids or user_id in self.settings.allowed_ids

    async def _get_bot_mention(self, bot) -> str:
        if not self.bot_username or self.can_read_all_group_messages is None:
            try:
                me = await bot.get_me()
                self.bot_username = me.username or ""
                self.can_read_all_group_messages = bool(getattr(me, "can_read_all_group_messages", False))
            except TelegramError:
                pass
        return f"@{self.bot_username}" if self.bot_username else "استارداون"

    def _group_invite_url(self) -> str:
        if not self.bot_username:
            return ""
        # Request post_messages+delete_messages admin rights on group add so Telegram delivers ALL group links automatically (bypassing Privacy Mode!)
        return f"https://t.me/{self.bot_username}?startgroup=true&admin=post_messages+delete_messages"

    def _limit_label(self) -> str:
        if self.settings.max_file_size_mb >= 1024:
            gb = self.settings.max_file_size_mb / 1000
            return f"{to_persian_digits(f'{gb:.0f}')} گیگابایت"
        return f"{to_persian_digits(self.settings.max_file_size_mb)} مگابایت"

    def _stats_payload(self) -> dict[str, Any]:
        access_txt = (
            f"لیست مجاز ({to_persian_digits(len(self.settings.allowed_ids))} کاربر)"
            if self.settings.access_policy == "whitelist"
            else "عمومی (همه کاربران)"
        )
        return {
            "downloads": self.total_downloads,
            "mode": "سرور محلی (۲ گیگابایت)" if self.settings.bot_api_mode == "local_api" else "استاندارد",
            "limit": self._limit_label(),
            "group": "فعال" if self.settings.group_auto_download else "غیرفعال",
            "access": access_txt,
            "concurrency": self.settings.max_concurrent_downloads,
            "tg_proxy": "فعال" if self.settings.proxy_url else "مستقیم",
            "dl_proxy": "فعال" if self.settings.effective_ytdlp_proxy else "مستقیم",
        }

    def _admin_keyboard(self) -> InlineKeyboardMarkup:
        grp_label = (
            "👥 دانلود خودکار گروه: فعال ✅"
            if self.settings.group_auto_download
            else "👥 دانلود خودکار گروه: غیرفعال ⏸"
        )
        acc_label = (
            "🔐 دسترسی: لیست مجاز (تغییر به عمومی)"
            if self.settings.access_policy == "whitelist"
            else "🌐 دسترسی: عمومی (تغییر به لیست مجاز)"
        )
        return InlineKeyboardMarkup(
            [
                [InlineKeyboardButton(grp_label, callback_data="adm:toggle_group")],
                [InlineKeyboardButton(acc_label, callback_data="adm:toggle_access")],
                [
                    InlineKeyboardButton("🔄 بروزرسانی آمار", callback_data="adm:refresh"),
                    InlineKeyboardButton("🧹 پاک‌سازی کش", callback_data="adm:clean"),
                ],
                [InlineKeyboardButton("⬆️ بروزرسانی هسته دانلود", callback_data="adm:update_core")],
            ]
        )

    def _build_quality_keyboard(self, req_id: str, info: MediaInfo) -> InlineKeyboardMarkup:
        def _with_size(label: str, key: str) -> str:
            sz = info.quality_sizes.get(key) or 0
            if sz > 0:
                return f"{label} · {format_bytes_human(sz)}"
            return label

        rows: list[list[InlineKeyboardButton]] = []
        if info.is_audio_only:
            rows.append(
                [
                    InlineKeyboardButton(
                        _with_size("🎵 دانلود فایل صوتی باکیفیت", "audio"),
                        callback_data=f"dl:{req_id}:audio",
                    )
                ]
            )
        else:
            rows.append(
                [
                    InlineKeyboardButton(
                        _with_size("⚡️ دانلود فوری (بهترین کیفیت)", "best"),
                        callback_data=f"dl:{req_id}:best",
                    )
                ]
            )
            vid_btns: list[InlineKeyboardButton] = []
            if info.max_height == 0 or info.max_height >= 1080:
                vid_btns.append(
                    InlineKeyboardButton(_with_size("🎬 ۱۰۸۰p", "1080"), callback_data=f"dl:{req_id}:1080")
                )
            if info.max_height == 0 or info.max_height >= 720:
                vid_btns.append(
                    InlineKeyboardButton(_with_size("🎬 ۷۲۰p", "720"), callback_data=f"dl:{req_id}:720")
                )
            if vid_btns:
                rows.append(vid_btns)

            rows.append(
                [
                    InlineKeyboardButton(_with_size("📱 ۴۸۰p کم‌حجم", "480"), callback_data=f"dl:{req_id}:480"),
                    InlineKeyboardButton(_with_size("🎵 فقط صدا", "audio"), callback_data=f"dl:{req_id}:audio"),
                ]
            )

        bottom_row: list[InlineKeyboardButton] = []
        if info.thumbnail:
            bottom_row.append(InlineKeyboardButton("🖼 کاور اصلی", callback_data=f"dl:{req_id}:thumb"))
        bottom_row.append(InlineKeyboardButton("✖️ انصراف", callback_data=f"cancel:{req_id}"))
        rows.append(bottom_row)
        return InlineKeyboardMarkup(rows)

    async def _periodic_cleanup_loop(self) -> None:
        while True:
            await asyncio.sleep(600)
            self._prune_runtime_caches()
            removed = self.extractor.purge_stale_downloads(max_age_seconds=1800)
            if removed:
                logger.info("Auto-cleaned %d stale temporary item(s) from downloads dir", removed)

    async def _post_init(self, app: Application) -> None:
        removed = self.extractor.purge_stale_downloads(max_age_seconds=0)
        if removed:
            logger.info("Cleaned %d leftover item(s) on startup", removed)
        self._cleanup_task = asyncio.create_task(self._periodic_cleanup_loop())

        try:
            me = await app.bot.get_me()
            self.bot_username = me.username or ""
            self.can_read_all_group_messages = bool(getattr(me, "can_read_all_group_messages", False))
            if not self.can_read_all_group_messages:
                logger.info(
                    "Note: BotFather Group Privacy is currently ON. Make the bot an Admin in groups (or disable Group Privacy in @BotFather) so normal group links auto-download without /dl."
                )

            # Default menu for regular users: ZERO admin commands exposed
            user_commands = [
                BotCommand("start", "شروع و معرفی بات دانلودر"),
                BotCommand("dl", "دانلود سریع لینک (مناسب چت و گروه)"),
                BotCommand("help", "راهنمای استفاده در چت خصوصی و گروه"),
            ]
            await app.bot.set_my_commands(user_commands, scope=BotCommandScopeDefault())

            # Admin-only menu scoped strictly to configured ADMIN_IDS chats
            admin_commands = [
                *user_commands,
                BotCommand("stats", "پنل مدیریت و آمار سرور"),
                BotCommand("group", "تنظیم دانلود خودکار در گروه‌ها"),
                BotCommand("allow", "افزودن کاربر به لیست مجاز"),
                BotCommand("revoke", "حذف کاربر از لیست مجاز"),
                BotCommand("update_core", "بروزرسانی هسته دانلود"),
            ]
            for admin_id in self.settings.admin_ids:
                try:
                    await app.bot.set_my_commands(
                        admin_commands,
                        scope=BotCommandScopeChat(chat_id=admin_id),
                    )
                except TelegramError as exc:
                    logger.debug("set_my_commands skipped for admin %s: %s", admin_id, exc)
        except TelegramError as exc:
            logger.debug("post_init skipped: %s", exc)

    async def _post_shutdown(self, app: Application) -> None:
        if self._cleanup_task and not self._cleanup_task.done():
            self._cleanup_task.cancel()
        self._save_state()
        self.extractor.purge_stale_downloads(max_age_seconds=0)
        self.extractor.shutdown()

    async def _check_force_join(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> bool:
        channel = self.settings.force_join_channel
        if not channel or not update.effective_user:
            return True
        uid = update.effective_user.id
        if self._is_admin(uid):
            return True
        cache_key = (channel, uid)
        now = time.monotonic()
        if self._member_cache.get(cache_key, 0.0) > now:
            return True
        try:
            member = await context.bot.get_chat_member(channel, uid)
            if member.status in {"member", "administrator", "creator"}:
                self._member_cache[cache_key] = now + self._MEMBER_CACHE_TTL
                return True
        except (BadRequest, Forbidden):
            return True

        keyboard = InlineKeyboardMarkup(
            [[InlineKeyboardButton("📢 عضویت در کانال", url=f"https://t.me/{channel.lstrip('@')}")]]
        )
        if update.effective_message:
            await update.effective_message.reply_text(
                f"برای استفاده از <b>اِستارداون</b> ابتدا در کانال {esc(channel)} عضو شوید و سپس لینک خود را دوباره بفرستید.",
                parse_mode=ParseMode.HTML,
                reply_markup=keyboard,
            )
        return False

    def _build_start_markup(self, user_id: int) -> InlineKeyboardMarkup:
        buttons: list[list[InlineKeyboardButton]] = []
        if self.bot_username:
            buttons.append(
                [
                    InlineKeyboardButton(
                        "➕ افزودن به گروه (دانلود خودکار)",
                        url=self._group_invite_url(),
                    )
                ]
            )
        row: list[InlineKeyboardButton] = [
            InlineKeyboardButton("📘 راهنمای استفاده", callback_data="ui:help")
        ]
        if self._is_admin(user_id):
            row.append(InlineKeyboardButton("⚙️ پنل مدیریت", callback_data="ui:admin"))
        buttons.append(row)
        return InlineKeyboardMarkup(buttons)

    async def cmd_start(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_chat:
            return
        if not self._is_authorized(update.effective_user.id):
            await update.effective_message.reply_text("دسترسی شما به این بات محدود شده است.")
            return

        await self._get_bot_mention(context.bot)
        data = {
            "limit": self._limit_label(),
            "group": "فعال ✅" if self.settings.group_auto_download else "غیرفعال ⏸",
            "audio": AUDIO_LABELS.get(self.settings.audio_format, "صوت باکیفیت"),
            "mode": "حالت ۲ گیگابایتی" if self.settings.bot_api_mode == "local_api" else "آماده دریافت",
        }
        markup = self._build_start_markup(update.effective_user.id)
        is_private = update.effective_chat.type == ChatType.PRIVATE
        await self.widgets.send(
            context.bot,
            update.effective_chat.id,
            WELCOME_WIDGET_HTML,
            data,
            render_welcome_fallback_html(data),
            allow_widget=is_private,
            reply_markup=markup,
        )

    async def cmd_help(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_chat:
            return
        await self._send_help_card(
            context.bot,
            update.effective_chat.id,
            update.effective_user.id,
            is_private=update.effective_chat.type == ChatType.PRIVATE,
        )

    async def _send_help_card(self, bot, chat_id: int, user_id: int, *, is_private: bool) -> None:
        admin_hint = ""
        if is_private and self._is_admin(user_id):
            admin_hint = "دستورات مدیریتی (ویژه ادمین): آمار /stats · گروه /group · مجوز /allow · لغو /revoke · بروزرسانی /update_core"
        data = {"admin_hint": admin_hint}
        await self.widgets.send(
            bot,
            chat_id,
            HELP_WIDGET_HTML,
            data,
            render_help_fallback_html(data),
            allow_widget=is_private,
        )

    async def _send_admin_panel(self, bot, chat_id: int, *, is_private: bool) -> None:
        data = self._stats_payload()
        await self.widgets.send(
            bot,
            chat_id,
            STATS_WIDGET_HTML,
            data,
            render_stats_fallback_html(data),
            allow_widget=is_private,
            reply_markup=self._admin_keyboard(),
        )

    async def cmd_stats(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_chat:
            return
        if not self._is_admin(update.effective_user.id):
            return
        await self._send_admin_panel(
            context.bot,
            update.effective_chat.id,
            is_private=update.effective_chat.type == ChatType.PRIVATE,
        )

    async def handle_my_chat_member(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Auto-detect when bot is added to a group and guide instant zero-command auto-download if Privacy Mode blocks normal messages."""
        cmu = getattr(update, "my_chat_member", None)
        chat = update.effective_chat
        if not cmu or not chat or chat.type not in {ChatType.GROUP, ChatType.SUPERGROUP}:
            return
        old_status = getattr(getattr(cmu, "old_chat_member", None), "status", "")
        new_status = getattr(getattr(cmu, "new_chat_member", None), "status", "")
        if new_status not in {"member", "administrator"} or old_status == new_status:
            return

        await self._get_bot_mention(context.bot)
        if new_status == "administrator" or self.can_read_all_group_messages:
            if old_status in {"left", "kicked", ""} or (old_status == "member" and new_status == "administrator"):
                with suppress(TelegramError):
                    await context.bot.send_message(
                        chat_id=chat.id,
                        text=(
                            "✅ <b>دانلود خودکار اِستارداون در گروه فعال شد!</b>\\n\\n"
                            "از این لحظه هر لینک ویدئو یا رسانه‌ای از <b>هر سایت یا پلتفرمی</b> در گروه ارسال شود، "
                            "بدون نیاز به دستور <code>/dl</code> به‌صورت خودکار با بهترین کیفیت دانلود و ارسال خواهد شد."
                        ),
                        parse_mode=ParseMode.HTML,
                    )
            return

        # Bot was added as regular member while BotFather Group Privacy is ON -> Telegram won't send normal group messages!
        kb = (
            InlineKeyboardMarkup(
                [[InlineKeyboardButton("🛡 ادمین کردن بات (فعال‌سازی دانلود خودکار)", url=self._group_invite_url())]]
            )
            if self.bot_username
            else None
        )
        with suppress(TelegramError):
            await context.bot.send_message(
                chat_id=chat.id,
                text=(
                    "⚠️ <b>یک قدم تا فعال‌سازی دانلود خودکار بدون دستور <code>/dl</code>:</b>\\n\\n"
                    "در حال حاضر به دلیل محدودیت حریم خصوصی تلگرام برای بات‌های غیر ادمین، پیام‌های عادی گروه برای بات ارسال نمی‌شود.\\n\\n"
                    "🔹 <b>راه‌حل فوری:</b> کافیست بات را در گروه <b>ادمین (Admin)</b> کنید (یا در <code>@BotFather</code> گزینه <code>Bot Settings → Group Privacy → Turn off</code> را بزنید) "
                    "تا هر لینک ویدئویی از هر سایتی بدون نیاز به <code>/dl</code> خودکار دانلود شود!"
                ),
                parse_mode=ParseMode.HTML,
                reply_markup=kb,
            )

    async def cmd_group(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        chat = update.effective_chat
        is_group = bool(chat and chat.type in {ChatType.GROUP, ChatType.SUPERGROUP})
        if not self._is_admin(update.effective_user.id):
            if not is_group:
                return
            # Allow group admins to check /group status inside their group
            try:
                cm = await context.bot.get_chat_member(chat.id, update.effective_user.id)  # type: ignore[union-attr]
                if cm.status not in {"administrator", "creator"}:
                    return
            except TelegramError:
                return
        else:
            arg = context.args[0].lower() if context.args else ""
            if arg in {"on", "enable", "true", "فعال", "روشن"}:
                self.settings.group_auto_download = True
                self._save_state()
            elif arg in {"off", "disable", "false", "غیرفعال", "خاموش"}:
                self.settings.group_auto_download = False
                self._save_state()

        await self._get_bot_mention(context.bot)
        state = "فعال ✅" if self.settings.group_auto_download else "غیرفعال ⏸"
        privacy_note = ""
        if is_group and chat is not None:
            try:
                me = await context.bot.get_me()
                bot_cm = await context.bot.get_chat_member(chat.id, me.id)
                if bot_cm.status != "administrator" and not self.can_read_all_group_messages:
                    privacy_note = (
                        "\\n\\n⚠️ <b>توجه:</b> بات هنوز در این گروه <b>ادمین نیست</b> و Group Privacy روشن است؛ "
                        "تلگرام لینک‌های عادی را بدون ادمین بودن بات ارسال نمی‌کند. بات را در گروه <b>Admin</b> کنید تا بدون <code>/dl</code> خودکار دانلود کند."
                    )
                else:
                    privacy_note = "\\n✅ دسترسی خواندن تمام لینک‌های گروه برقرار است (بدون نیاز به <code>/dl</code>)."
            except TelegramError:
                pass
        elif not self.can_read_all_group_messages:
            privacy_note = (
                "\\n💡 نکته: برای دریافت خودکار لینک‌ها بدون <code>/dl</code>، بات را در گروه <b>ادمین</b> کنید "
                "(یا در <code>@BotFather</code> گزینه <code>Group Privacy</code> را <code>Turn off</code> کنید)."
            )

        await update.effective_message.reply_text(
            f"دانلود خودکار لینک‌ها در گروه‌ها: <b>{state}</b>{privacy_note}",
            parse_mode=ParseMode.HTML,
        )

    async def cmd_allow(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            return
        if not context.args or not context.args[0].isdigit():
            allowed_list = "، ".join(f"<code>{uid}</code>" for uid in sorted(self.settings.allowed_ids)) or "خالی"
            await update.effective_message.reply_text(
                f"فرمت صحیح: <code>/allow 123456789</code>\\nکاربران مجاز فعلی: {allowed_list}",
                parse_mode=ParseMode.HTML,
            )
            return
        uid = int(context.args[0])
        self.settings.allowed_ids.add(uid)
        self._save_state()
        await update.effective_message.reply_text(
            f"کاربر با شناسه <code>{to_persian_digits(uid)}</code> به لیست مجاز اضافه و ذخیره شد.",
            parse_mode=ParseMode.HTML,
        )

    async def cmd_revoke(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            return
        if not context.args or not context.args[0].isdigit():
            await update.effective_message.reply_text(
                "فرمت صحیح: <code>/revoke 123456789</code>",
                parse_mode=ParseMode.HTML,
            )
            return
        uid = int(context.args[0])
        self.settings.allowed_ids.discard(uid)
        self._save_state()
        await update.effective_message.reply_text(
            f"دسترسی کاربر <code>{to_persian_digits(uid)}</code> از لیست مجاز لغو شد.",
            parse_mode=ParseMode.HTML,
        )

    async def cmd_dl(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Explicit /dl <url> or reply /dl command — works in groups even when Privacy Mode is ON."""
        msg = update.effective_message
        chat = update.effective_chat
        user = update.effective_user
        if not msg or not chat:
            return
        user_id = user.id if user else 0
        if self.settings.access_policy == "whitelist" and user_id and not self._is_authorized(user_id):
            return

        urls = extract_all_urls(msg, limit=4) or extract_all_urls(getattr(msg, "reply_to_message", None), limit=4)
        if not urls:
            await msg.reply_text(
                "برای دانلود کافیست بنویسید: <code>/dl لینک</code> یا روی پیام حاوی لینک عبارت <code>/dl</code> را ریپلای کنید.",
                parse_mode=ParseMode.HTML,
            )
            return

        is_private = chat.type == ChatType.PRIVATE
        thread_id = msg.message_thread_id if getattr(msg, "is_topic_message", False) else None
        for link in urls:
            await self._execute_download(
                bot=context.bot,
                chat_id=chat.id,
                url=link,
                preset="best",
                title_hint="در حال دریافت لینک...",
                is_private=is_private,
                reply_to_message_id=msg.message_id,
                message_thread_id=thread_id,
                silent_on_unsupported=False,
                delete_status_on_done=not is_private,
            )

    async def _run_core_update(self, bot, chat_id: int) -> None:
        status_msg = await bot.send_message(
            chat_id=chat_id,
            text="⏳ در حال بروزرسانی هسته دانلود اِستارداون...",
        )
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "pip",
            "install",
            "--upgrade",
            "git+https://github.com/yt-dlp/yt-dlp.git",
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        _, stderr = await proc.communicate()
        if proc.returncode == 0:
            await status_msg.edit_text(
                "✅ هسته دانلود اِستارداون با موفقیت به آخرین نسخه بروزرسانی شد.\\n"
                "🔄 بات به‌صورت خودکار در حال راه‌اندازی مجدد است..."
            )

            async def _delayed_restart() -> None:
                await asyncio.sleep(1.5)
                os._exit(0)

            asyncio.create_task(_delayed_restart())
        else:
            logger.warning("Core update failed: %s", stderr.decode("utf-8", errors="ignore")[-300:])
            await status_msg.edit_text("⚠️ بروزرسانی هسته با خطا مواجه شد. لطفاً اتصال اینترنت سرور را بررسی کنید.")

    async def cmd_update_core(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_chat:
            return
        if not self._is_admin(update.effective_user.id):
            return
        await self._run_core_update(context.bot, update.effective_chat.id)

    async def handle_message(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        msg = update.effective_message
        chat = update.effective_chat
        user = update.effective_user
        if not msg or not chat:
            return

        is_group = chat.type in {ChatType.GROUP, ChatType.SUPERGROUP}
        urls = extract_all_urls(msg, limit=6 if is_group else 4)
        url = urls[0] if urls else None

        if is_group:
            if not urls or not self.settings.group_auto_download:
                return
            user_id = user.id if user else 0
            is_anon_or_channel = getattr(msg, "sender_chat", None) is not None or user_id in _ANON_GROUP_SYSTEM_IDS
            if (
                self.settings.access_policy == "whitelist"
                and not is_anon_or_channel
                and user_id
                and not self._is_authorized(user_id)
            ):
                return

            # Filter out plain t.me/@channel signature links & prioritize known media domains first
            candidate_urls = [u for u in urls if not is_non_media_telegram_link(u)]
            if not candidate_urls:
                return
            candidate_urls.sort(key=lambda u: 0 if is_likely_media_url(u) else 1)

            thread_id = msg.message_thread_id if getattr(msg, "is_topic_message", False) else None
            now_mono = time.monotonic()
            for grp_url in candidate_urls[:4]:
                norm_cand = normalize_media_url(grp_url)
                dedup_key = (chat.id, msg.message_id, norm_cand)
                if self._seen_group_downloads.get(dedup_key, 0.0) > now_mono:
                    continue

                target_url = norm_cand
                title_hint = "در حال دریافت بهترین کیفیت..."
                if not is_likely_media_url(target_url):
                    # Step 1: Fast <2.5s redirect & HTTP Content-Type sniffer (catches shortlinks & direct video streams from ANY server)
                    is_direct_media, resolved_url = await self.extractor.sniff_direct_media_url(target_url)
                    target_url = resolved_url
                    if not is_direct_media and not is_likely_media_url(target_url):
                        # Step 2: Universal extractor & HTML5/<video>/og:video/HLS scanner across 1800+ sites & arbitrary web pages
                        try:
                            info = await self.extractor.probe(target_url)
                            title_hint = info.title
                        except Exception as exc:
                            if is_unsupported_media_error(exc):
                                continue
                            logger.debug("Silent group probe skipped for %s: %s", target_url, exc)
                            continue

                self._seen_group_downloads[dedup_key] = time.monotonic() + self._GROUP_DEDUP_TTL
                logger.info("Group auto-download triggered in chat=%s url=%s", chat.id, target_url)
                await self._execute_download(
                    bot=context.bot,
                    chat_id=chat.id,
                    url=target_url,
                    preset="best",
                    title_hint=title_hint,
                    is_private=False,
                    reply_to_message_id=msg.message_id,
                    message_thread_id=thread_id,
                    silent_on_unsupported=True,
                    delete_status_on_done=True,
                )
            return

        # Private chat flow
        if not user:
            return
        if not self._is_authorized(user.id):
            await msg.reply_text("دسترسی شما به این بات محدود شده است.")
            return
        if not await self._check_force_join(update, context):
            return
        if not url:
            await msg.reply_text("لطفاً یک لینک معتبر و کامل ارسال کنید تا دانلود آن شروع شود.")
            return

        # Batch fast-path: if user sent 2..4 links in one message, download all immediately with default quality
        if len(urls) > 1:
            preset_batch = self.settings.default_quality or "best"
            for batch_url in urls:
                await self._execute_download(
                    bot=context.bot,
                    chat_id=chat.id,
                    url=batch_url,
                    preset=preset_batch,
                    title_hint="در حال دریافت لینک گروهی...",
                    is_private=True,
                    reply_to_message_id=msg.message_id,
                    message_thread_id=None,
                    silent_on_unsupported=False,
                    delete_status_on_done=False,
                )
            return

        norm_url = normalize_media_url(url)
        probe_data = {
            "status": "scanning",
            "title": "در حال دریافت لیست کیفیت‌ها و فرمت‌های موجود...",
            "detail": "لطفاً چند لحظه صبر کنید تا گزینه‌های انتخاب کیفیت آماده شوند.",
        }
        probe_handle = await self.widgets.send(
            context.bot,
            chat.id,
            PROBE_WIDGET_HTML,
            probe_data,
            render_probe_fallback_html(probe_data),
            allow_widget=True,
            reply_to_message_id=msg.message_id,
        )

        try:
            info = await self.extractor.probe(norm_url)
        except Exception as exc:
            logger.warning("Probe failed for %s: %s", norm_url, exc)
            err_data = {
                "status": "error",
                "title": "عدم امکان دریافت مشخصات لینک",
                "detail": sanitize_user_error(exc),
            }
            await self.widgets.update(
                context.bot,
                probe_handle,
                err_data,
                render_probe_fallback_html(err_data),
                force=True,
            )
            return

        self._prune_runtime_caches()
        req_id = uuid.uuid4().hex[:10]
        dur_text = format_duration_persian(info.duration)
        res_text = "فقط صوت" if info.is_audio_only else format_resolution_persian(info.max_height)
        views_text = format_compact_count_persian(info.view_count)
        likes_text = format_compact_count_persian(info.like_count)
        est_size_text = format_bytes_human(info.est_size_bytes) if info.est_size_bytes > 0 else ""

        keyboard = self._build_quality_keyboard(req_id, info)

        meta_summary = views_text or est_size_text or "آماده دریافت"
        preview_data = {
            "title": info.title,
            "platform": info.platform,
            "emoji": platform_emoji(info.platform),
            "uploader": info.uploader,
            "duration": dur_text,
            "resolution": res_text,
            "views": views_text,
            "likes": likes_text,
            "upload_date": info.upload_date,
            "est_size": est_size_text,
            "meta": meta_summary,
        }
        await self.widgets.delete(context.bot, probe_handle)
        preview_handle = await self.widgets.send(
            context.bot,
            chat.id,
            MEDIA_PREVIEW_WIDGET_HTML,
            preview_data,
            render_media_preview_fallback_html(preview_data),
            allow_widget=True,
            reply_markup=keyboard,
            reply_to_message_id=msg.message_id,
        )
        self.pending[req_id] = PendingRequest(
            url=norm_url,
            user_id=user.id,
            title=info.title,
            platform=info.platform,
            preview_handle=preview_handle,
        )

    async def _refresh_admin_message(self, query, bot, chat_id: int, *, is_private: bool) -> None:
        data = self._stats_payload()
        if query.message:
            try:
                await query.edit_message_text(
                    text=render_stats_fallback_html(data),
                    parse_mode=ParseMode.HTML,
                    reply_markup=self._admin_keyboard(),
                )
                return
            except TelegramError:
                pass
        await self._send_admin_panel(bot, chat_id, is_private=is_private)

    async def handle_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        query = update.callback_query
        if not query or not query.data or not query.from_user:
            return

        if query.data == "ui:help" and query.message:
            await query.answer()
            await self._send_help_card(
                context.bot,
                query.message.chat_id,
                query.from_user.id,
                is_private=query.message.chat.type == ChatType.PRIVATE,
            )
            return

        if query.data == "ui:admin" or query.data.startswith("adm:"):
            if not self._is_admin(query.from_user.id):
                await query.answer("این بخش فقط برای ادمین فعال است.", show_alert=True)
                return
            chat_id = query.message.chat_id if query.message else query.from_user.id
            is_private = (query.message.chat.type == ChatType.PRIVATE) if query.message else True
            if query.data == "ui:admin":
                await query.answer()
                await self._send_admin_panel(context.bot, chat_id, is_private=is_private)
            elif query.data == "adm:toggle_group":
                self.settings.group_auto_download = not self.settings.group_auto_download
                self._save_state()
                await query.answer("وضعیت دانلود گروه تغییر کرد.")
                await self._refresh_admin_message(query, context.bot, chat_id, is_private=is_private)
            elif query.data == "adm:toggle_access":
                self.settings.access_policy = "whitelist" if self.settings.access_policy != "whitelist" else "public"
                self._save_state()
                await query.answer("سطح دسترسی بات بروزرسانی شد.")
                await self._refresh_admin_message(query, context.bot, chat_id, is_private=is_private)
            elif query.data == "adm:clean":
                removed = self.extractor.purge_stale_downloads(max_age_seconds=300)
                self._prune_runtime_caches()
                await query.answer(f"پاک‌سازی انجام شد ({to_persian_digits(removed)} مورد موقت حذف شد).")
                await self._refresh_admin_message(query, context.bot, chat_id, is_private=is_private)
            elif query.data == "adm:refresh":
                await query.answer("آمار بروزرسانی شد.")
                await self._refresh_admin_message(query, context.bot, chat_id, is_private=is_private)
            elif query.data == "adm:update_core":
                await query.answer()
                await self._run_core_update(context.bot, chat_id)
            return

        parts = query.data.split(":")
        action = parts[0]
        req_id = parts[1] if len(parts) > 1 else ""
        req = self.pending.get(req_id)
        chat_id = query.message.chat_id if query.message else query.from_user.id

        if not req:
            await query.answer()
            await context.bot.send_message(
                chat_id=chat_id,
                text="این درخواست منقضی شده است؛ لطفاً لینک را دوباره ارسال کنید.",
            )
            return
        if req.user_id != query.from_user.id and not self._is_admin(query.from_user.id):
            await query.answer("فقط فرستنده لینک می‌تواند کیفیت را انتخاب کند.", show_alert=True)
            return

        await query.answer()
        if action == "cancel":
            self.pending.pop(req_id, None)
            if req.preview_handle:
                await self.widgets.delete(context.bot, req.preview_handle)
            return

        preset = parts[2] if len(parts) > 2 else self.settings.default_quality
        self.pending.pop(req_id, None)
        if req.preview_handle:
            await self.widgets.delete(context.bot, req.preview_handle)

        is_private = (query.message.chat.type == ChatType.PRIVATE) if query.message else True
        await self._execute_download(
            bot=context.bot,
            chat_id=chat_id,
            url=req.url,
            preset=preset,
            title_hint=req.title,
            is_private=is_private,
            reply_to_message_id=None,
            message_thread_id=None,
            silent_on_unsupported=False,
            delete_status_on_done=False,
        )

    async def _send_via_ptb(self, bot, media_obj: Any, result, common_send: dict[str, Any], *, send_as_audio: bool, send_as_photo: bool, send_as_video: bool) -> None:
        if send_as_audio:
            await bot.send_audio(
                audio=media_obj,
                title=result.title,
                performer=result.uploader if result.uploader != "نامشخص" else None,
                duration=result.duration or None,
                **common_send,
            )
        elif send_as_photo:
            await bot.send_photo(photo=media_obj, **common_send)
        elif send_as_video:
            await bot.send_video(
                video=media_obj,
                duration=result.duration or None,
                width=result.width,
                height=result.height,
                supports_streaming=True,
                **common_send,
            )
        else:
            await bot.send_document(document=media_obj, **common_send)

    async def _curl_upload_media(
        self,
        result,
        common_send: dict[str, Any],
        *,
        send_as_audio: bool,
        send_as_photo: bool,
        send_as_video: bool,
    ) -> bool:
        """High-throughput native C libcurl streaming upload (zero full-file RAM copy, zero Python GIL)."""
        curl_bin = shutil.which("curl")
        if not curl_bin:
            return False

        if send_as_audio:
            method, field = "sendAudio", "audio"
        elif send_as_photo:
            method, field = "sendPhoto", "photo"
        elif send_as_video:
            method, field = "sendVideo", "video"
        else:
            method, field = "sendDocument", "document"

        if self._local_api_active and self._local_api_base:
            endpoint = f"{self._local_api_base}{self.settings.bot_token}/{method}"
        else:
            endpoint = f"https://api.telegram.org/bot{self.settings.bot_token}/{method}"

        upload_path = result.file_path
        if any(ch in str(upload_path) for ch in ('"', ";", ",")):
            clean_path = upload_path.with_name(f"upload{upload_path.suffix}")
            try:
                upload_path.rename(clean_path)
                upload_path = clean_path
                result.file_path = clean_path
            except OSError:
                return False

        ascii_stem = re.sub(r"[^A-Za-z0-9._-]", "_", upload_path.stem).strip("_")[:40] or "stardown_media"
        safe_filename = f"{ascii_stem}{upload_path.suffix or '.mp4'}"

        cmd = [
            curl_bin,
            "-sS",
            "--http1.1",
            "--tcp-nodelay",
            "--connect-timeout",
            "20",
            "--speed-time",
            "45",
            "--speed-limit",
            "1024",
            "--max-time",
            "600",
            "-H",
            "Expect:",
        ]
        if self._local_api_active:
            cmd.extend(["--noproxy", "*"])
        else:
            cmd.append("--ipv4")
            if self.settings.proxy_url:
                proxy = self.settings.proxy_url
                if proxy.lower().startswith("socks5://"):
                    proxy = "socks5h://" + proxy[9:]
                cmd.extend(["-x", proxy])

        cmd.extend(["--form-string", f"chat_id={common_send['chat_id']}"])
        if common_send.get("caption"):
            cmd.extend(["--form-string", f"caption={common_send['caption']}"])
            cmd.extend(["--form-string", "parse_mode=HTML"])
        if common_send.get("reply_to_message_id") is not None:
            cmd.extend(["--form-string", f"reply_to_message_id={common_send['reply_to_message_id']}"])
        if common_send.get("message_thread_id") is not None:
            cmd.extend(["--form-string", f"message_thread_id={common_send['message_thread_id']}"])

        if send_as_video:
            cmd.extend(["--form-string", "supports_streaming=true"])
            if result.duration:
                cmd.extend(["--form-string", f"duration={int(result.duration)}"])
            if result.width:
                cmd.extend(["--form-string", f"width={int(result.width)}"])
            if result.height:
                cmd.extend(["--form-string", f"height={int(result.height)}"])
        elif send_as_audio:
            if result.title:
                cmd.extend(["--form-string", f"title={result.title}"])
            if result.uploader and result.uploader != "نامشخص":
                cmd.extend(["--form-string", f"performer={result.uploader}"])
            if result.duration:
                cmd.extend(["--form-string", f"duration={int(result.duration)}"])

        cmd.extend(["-F", f"{field}=@{upload_path};filename={safe_filename}", endpoint])

        for attempt in range(2):
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            stdout, stderr = await proc.communicate()

            if stdout:
                try:
                    data = json.loads(stdout.decode("utf-8", errors="ignore"))
                    if isinstance(data, dict):
                        if data.get("ok") is True:
                            return True
                        desc = str(data.get("description") or "Telegram API error")
                        code = int(data.get("error_code") or 0)
                        if code == 429:
                            params = data.get("parameters") or {}
                            retry_s = int(params.get("retry_after") or 3)
                            if attempt == 0 and retry_s <= 25:
                                await asyncio.sleep(retry_s + 0.5)
                                continue
                            raise RetryAfter(retry_s)
                        if code == 400:
                            raise BadRequest(desc)
                        raise TelegramError(desc)
                except json.JSONDecodeError:
                    pass

            if proc.returncode == 28:
                raise TimedOut("Upload timed out")
            logger.debug("Fast curl upload fallback (rc=%s): %s", proc.returncode, stderr.decode("utf-8", errors="ignore")[:200])
            return False
        return False

    async def _send_media_file(self, bot, result, common_send: dict[str, Any]) -> None:
        ext = result.file_path.suffix.lower()
        send_as_audio = result.is_audio or ext in _AUDIO_EXTS
        send_as_photo = (not send_as_audio) and ext in _PHOTO_EXTS
        send_as_video = (not send_as_audio) and (not send_as_photo) and ext in _VIDEO_EXTS

        # Tier 1: Zero-copy local file:// handoff in Local Bot API mode (instant, 0MB RAM/HTTP overhead)
        if self._local_api_active and self._local_uri_ok:
            try:
                os.chmod(result.work_dir, 0o755)
                os.chmod(result.file_path, 0o644)
            except OSError:
                pass
            try:
                await self._send_via_ptb(
                    bot,
                    result.file_path.resolve(),
                    result,
                    common_send,
                    send_as_audio=send_as_audio,
                    send_as_photo=send_as_photo,
                    send_as_video=send_as_video,
                )
                return
            except BadRequest as exc:
                low = str(exc).lower()
                if "reply" in low or "thread" in low:
                    raise
                # Local Bot API container likely doesn't mount host downloads dir -> fall through to curl streaming
                self._local_uri_ok = False
                logger.info("Local Bot API file:// unavailable (%s); switching to fast native streaming upload", exc)

        # Tier 2: Native C libcurl streaming upload (5x-15x faster than pure-Python httpx multipart)
        if await self._curl_upload_media(
            result,
            common_send,
            send_as_audio=send_as_audio,
            send_as_photo=send_as_photo,
            send_as_video=send_as_video,
        ):
            return

        # Tier 3: Standard python-telegram-bot fallback
        with result.file_path.open("rb") as media_fp:
            await self._send_via_ptb(
                bot,
                media_fp,
                result,
                common_send,
                send_as_audio=send_as_audio,
                send_as_photo=send_as_photo,
                send_as_video=send_as_video,
            )

    async def _execute_download(
        self,
        *,
        bot,
        chat_id: int,
        url: str,
        preset: str,
        title_hint: str,
        is_private: bool,
        reply_to_message_id: int | None,
        message_thread_id: int | None,
        silent_on_unsupported: bool,
        delete_status_on_done: bool,
    ) -> None:
        quality_label = QUALITY_LABELS.get(preset, "بهترین کیفیت")
        if preset == "audio":
            quality_label = AUDIO_LABELS.get(self.settings.audio_format, "فقط فایل صوتی")

        current_title = title_hint
        current_platform = ""
        init_data = {
            "stage": "downloading",
            "title": current_title,
            "platform": current_platform,
            "quality": quality_label,
            "pct": 4,
            "speed": "در حال اتصال...",
            "eta": "در حال محاسبه...",
            "size": "—",
            "downloaded": "—",
            "detail": "در حال دانلود با حداکثر سرعت...",
        }
        status_handle: WidgetHandle | None = None
        try:
            status_handle = await self.widgets.send(
                bot,
                chat_id,
                PROGRESS_WIDGET_HTML,
                init_data,
                render_progress_fallback_html(init_data),
                allow_widget=is_private,
                reply_to_message_id=reply_to_message_id,
                message_thread_id=message_thread_id,
            )
        except TelegramError as exc:
            logger.warning("Cannot send status message in chat=%s: %s", chat_id, exc)
            return

        progress_busy = False
        download_done = False

        async def _on_progress(upd: ProgressUpdate) -> None:
            nonlocal progress_busy, current_title, current_platform
            if download_done or status_handle is None:
                return
            if upd.title:
                current_title = upd.title
            if upd.platform:
                current_platform = upd.platform
            if progress_busy and upd.stage == "downloading":
                return
            progress_busy = True
            try:
                payload = {
                    "stage": upd.stage,
                    "title": current_title,
                    "platform": current_platform,
                    "quality": quality_label,
                    "pct": upd.pct,
                    "speed": upd.speed,
                    "eta": upd.eta,
                    "size": upd.size_text,
                    "downloaded": upd.downloaded_text,
                    "detail": upd.detail,
                }
                await self.widgets.update(
                    bot,
                    status_handle,
                    payload,
                    render_progress_fallback_html(payload),
                    force=(upd.stage != "downloading"),
                )
            except TelegramError:
                pass
            finally:
                progress_busy = False

        result = None
        try:
            min_interval = 1.2 if is_private else 2.2
            result = await self.extractor.download(
                url,
                preset,
                on_progress=_on_progress,
                min_progress_interval=min_interval,
            )
            download_done = True
            size_mb = result.file_size_bytes / (1024 * 1024)
            size_text = format_bytes_human(result.file_size_bytes)
            elapsed_text = format_elapsed_persian(result.elapsed_seconds)

            if size_mb > self.settings.max_file_size_mb:
                err_data = {
                    "stage": "error",
                    "title": result.title,
                    "quality": quality_label,
                    "pct": 100,
                    "speed": "—",
                    "eta": "—",
                    "size": size_text,
                    "detail": (
                        f"حجم فایل ({size_text}) از سقف مجاز ({self._limit_label()}) بیشتر است. "
                        "لطفاً کیفیت پایین‌تری انتخاب کنید."
                    ),
                }
                await self.widgets.update(
                    bot,
                    status_handle,
                    err_data,
                    render_progress_fallback_html(err_data),
                    force=True,
                )
                return

            upload_data = {
                "stage": "uploading",
                "title": result.title,
                "platform": result.platform,
                "quality": quality_label,
                "pct": 100,
                "speed": "—",
                "eta": "چند ثانیه",
                "size": size_text,
                "detail": "فایل آماده شد؛ در حال ارسال پرسرعت به تلگرام...",
            }
            # Launch status card update in parallel so file upload starts immediately at 0ms
            upload_ui_task = asyncio.create_task(
                self.widgets.update(
                    bot,
                    status_handle,
                    upload_data,
                    render_progress_fallback_html(upload_data),
                    force=True,
                )
            )

            ext = result.file_path.suffix.lower()
            is_audio_file = result.is_audio or ext in _AUDIO_EXTS
            is_photo_file = (not is_audio_file) and ext in _PHOTO_EXTS
            action_kwargs: dict[str, Any] = {
                "chat_id": chat_id,
                "action": (
                    ChatAction.UPLOAD_AUDIO
                    if is_audio_file
                    else (ChatAction.UPLOAD_PHOTO if is_photo_file else ChatAction.UPLOAD_VIDEO)
                ),
                "connect_timeout": 5,
                "read_timeout": 5,
            }
            if message_thread_id is not None:
                action_kwargs["message_thread_id"] = message_thread_id

            async def _upload_heartbeat() -> None:
                while True:
                    try:
                        await bot.send_chat_action(**action_kwargs)
                    except RetryAfter:
                        return
                    except TelegramError:
                        pass
                    await asyncio.sleep(8.5)

            bot_tag = await self._get_bot_mention(bot)
            res_tag = format_resolution_persian(result.height, result.width) or quality_label
            caption = render_media_caption_html(
                title=result.title,
                platform=result.platform,
                emoji=platform_emoji(result.platform),
                uploader=result.uploader,
                quality_label=quality_label if (is_audio_file or is_photo_file) else res_tag,
                duration_text="" if is_photo_file else format_duration_persian(result.duration),
                size_text=size_text,
                elapsed_text=elapsed_text,
                bot_tag=bot_tag,
                is_audio=is_audio_file,
                is_photo=is_photo_file,
            )

            common_send: dict[str, Any] = {
                "chat_id": chat_id,
                "caption": caption,
                "parse_mode": ParseMode.HTML,
                "read_timeout": 600,
                "write_timeout": 600,
                "connect_timeout": 60,
                "pool_timeout": 60,
            }
            if reply_to_message_id is not None:
                common_send["reply_to_message_id"] = reply_to_message_id
            if message_thread_id is not None:
                common_send["message_thread_id"] = message_thread_id

            upload_timed_out = False
            hb_task = asyncio.create_task(_upload_heartbeat())
            try:
                await self._send_media_file(bot, result, common_send)
            except BadRequest as exc:
                low_err = str(exc).lower()
                if "reply" in low_err or "thread" in low_err:
                    common_send.pop("reply_to_message_id", None)
                    if "thread" in low_err:
                        common_send.pop("message_thread_id", None)
                    await self._send_media_file(bot, result, common_send)
                else:
                    raise
            except (TimedOut, TimeoutError):
                upload_timed_out = True
                logger.info(
                    "Telegram upload response timed out for %s (size=%s); media likely delivered",
                    url,
                    size_text,
                )
            finally:
                hb_task.cancel()
                if not upload_ui_task.done():
                    upload_ui_task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await upload_ui_task

            self.extractor.cleanup(result.work_dir, result.file_path)

            self.total_downloads += 1
            self._save_state()
            if delete_status_on_done:
                await self.widgets.delete(bot, status_handle)
            else:
                done_detail = (
                    "فایل به تلگرام ارسال شد؛ ممکن است نمایش آن چند لحظه زمان ببرد."
                    if upload_timed_out
                    else ""
                )
                done_data = {
                    "stage": "done",
                    "title": result.title,
                    "platform": result.platform,
                    "quality": quality_label,
                    "pct": 100,
                    "speed": "—",
                    "eta": "۰ ثانیه",
                    "size": size_text,
                    "elapsed": elapsed_text,
                    "detail": done_detail,
                }
                await self.widgets.update(
                    bot,
                    status_handle,
                    done_data,
                    render_progress_fallback_html(done_data),
                    force=True,
                )
        except Exception as exc:
            download_done = True
            if silent_on_unsupported and is_unsupported_media_error(exc):
                await self.widgets.delete(bot, status_handle)
                return
            logger.warning("Download/upload error for %s: %s", url, exc)
            err_data = {
                "stage": "error",
                "title": current_title,
                "quality": quality_label,
                "pct": 100,
                "speed": "—",
                "eta": "—",
                "size": "—",
                "detail": sanitize_user_error(exc),
            }
            await self.widgets.update(
                bot,
                status_handle,
                err_data,
                render_progress_fallback_html(err_data),
                force=True,
            )
        finally:
            if result is not None:
                self.extractor.cleanup(result.work_dir, result.file_path)

    @staticmethod
    def _is_endpoint_reachable(url: str, timeout: float = 2.5) -> bool:
        try:
            parsed = urlparse(url)
            host = parsed.hostname
            if not host:
                return False
            port = parsed.port or (443 if parsed.scheme == "https" else 80)
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            return False

    @staticmethod
    def _normalize_local_api_urls(raw_url: str) -> tuple[str, str]:
        base = raw_url.strip().rstrip("/")
        # Avoid IPv6 ::1 localhost lookup delays on Linux
        base = re.sub(r"^(https?://)localhost(?=[:/]|$)", r"\\g<1>127.0.0.1", base, flags=re.IGNORECASE)
        if not base.endswith("/bot"):
            base = f"{base}/bot"
        file_base = f"{base[:-4]}/file/bot"
        return base, file_base

    def build_application(self) -> Application:
        builder = (
            Application.builder()
            .token(self.settings.bot_token)
            .concurrent_updates(True)
            .connection_pool_size(32)
            .connect_timeout(30)
            .pool_timeout(60)
            .read_timeout(300)
            .write_timeout(300)
            .media_write_timeout(600)
            .post_init(self._post_init)
            .post_shutdown(self._post_shutdown)
        )
        if self.settings.bot_api_mode == "local_api" and self.settings.local_bot_api_url:
            base, file_base = self._normalize_local_api_urls(self.settings.local_bot_api_url)
            if self._is_endpoint_reachable(base):
                self._local_api_active = True
                self._local_api_base = base
                builder = builder.base_url(base).base_file_url(file_base).local_mode(True)
            else:
                logger.warning(
                    "Local Bot API at %s is unreachable (connection refused). "
                    "Falling back to Standard Telegram Bot API (50MB). "
                    "Start telegram-bot-api on port 8081 or run: stardown mode standard",
                    base,
                )
                self._local_api_active = False
                self._local_api_base = ""
                self.settings.bot_api_mode = "standard"
                self.settings.max_file_size_mb = min(self.settings.max_file_size_mb, 50)
                if self.settings.proxy_url:
                    builder = builder.proxy(self.settings.proxy_url).get_updates_proxy(self.settings.proxy_url)
        elif self.settings.proxy_url:
            builder = builder.proxy(self.settings.proxy_url).get_updates_proxy(self.settings.proxy_url)

        app = builder.build()
        app.add_handler(CommandHandler("start", self.cmd_start))
        app.add_handler(CommandHandler("help", self.cmd_help))
        app.add_handler(CommandHandler(["dl", "download"], self.cmd_dl))
        app.add_handler(CommandHandler("stats", self.cmd_stats))
        app.add_handler(CommandHandler("group", self.cmd_group))
        app.add_handler(CommandHandler("allow", self.cmd_allow))
        app.add_handler(CommandHandler(["revoke", "disallow"], self.cmd_revoke))
        app.add_handler(CommandHandler("update_core", self.cmd_update_core))
        app.add_handler(CommandHandler("update_ytdlp", self.cmd_update_core))
        chat_member_cls = getattr(tg_ext, "ChatMemberHandler", None)
        if chat_member_cls is not None:
            app.add_handler(chat_member_cls(self.handle_my_chat_member, chat_member_cls.MY_CHAT_MEMBER))
        msg_filter = (
            (filters.UpdateType.MESSAGE | filters.UpdateType.EDITED_MESSAGE) & ~filters.COMMAND
            if hasattr(filters, "UpdateType")
            else filters.ALL
        )
        app.add_handler(MessageHandler(msg_filter, self.handle_message))
        app.add_handler(CallbackQueryHandler(self.handle_callback))
        return app


def main() -> None:
    if sys.platform != "win32":
        with suppress(ImportError):
            import uvloop  # type: ignore[import-not-found]

            uvloop.install()
            logger.info("uvloop high-speed event loop enabled")

    settings = Settings.from_env()
    bot = StardownBot(settings)
    app = bot.build_application()
    logger.info(
        "Stardown bot is running (mode=%s, max=%dMB, group_auto=%s)",
        settings.bot_api_mode,
        settings.max_file_size_mb,
        settings.group_auto_download,
    )
    app.run_polling(
        drop_pending_updates=True,
        bootstrap_retries=-1,
        allowed_updates=getattr(Update, "ALL_TYPES", None),
    )


if __name__ == "__main__":
    main()
`;
}
