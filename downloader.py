"""High-speed multi-connection asynchronous media downloader for Stardown."""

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

_TG_PUBLIC_POST_RE = re.compile(r"^/(?:s/)?[A-Za-z][A-Za-z0-9_]{3,}/\d+(?:/|$)")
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
    r"\[#\S+\s+(?P<dl>[\d.]+)(?P<dl_u>[KMG]?i?B)/(?P<tot>[\d.]+)(?P<tot_u>[KMG]?i?B)"
    r"\((?P<pct>\d+)%\)(?:[^\]]*?DL:(?P<spd>[\d.]+)(?P<spd_u>[KMG]?i?B))?"
    r"(?:[^\]]*?ETA:(?P<eta>[\dhms]+))?",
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
    cleaned = re.sub(r"\D", "", str(raw_date))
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
    for val, unit in re.findall(r"(\d+)([hms])", raw.lower()):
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
        if True and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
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
                    "\n__FINAL_URL__:%{url_effective}\n__CT__:%{content_type}",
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
        if True and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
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
                    idx_r = buf.find(b"\r")
                    idx_n = buf.find(b"\n")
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
