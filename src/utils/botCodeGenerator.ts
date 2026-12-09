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
            download_dir=download_dir,
        )
`;
}

export function generateDownloaderPy(config: StardownConfig): string {
  return `"""High-speed asynchronous media downloader for Stardown."""

from __future__ import annotations

import asyncio
import shutil
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Coroutine

import yt_dlp

from config import Settings

# (stage, pct, speed, eta, size_text)
ProgressCallback = Callable[[str, float, str, str, str], Coroutine[Any, Any, None]]

_PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")

_PLATFORM_FA_MAP: dict[str, str] = {
    "youtube": "یوتیوب",
    "youtubetab": "یوتیوب",
    "instagram": "اینستاگرام",
    "tiktok": "تیک‌تاک",
    "twitter": "ایکس (توییتر)",
    "x": "ایکس (توییتر)",
    "aparat": "آپارات",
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
    "generic": "لینک مستقیم",
}


def to_persian_digits(value: str | int | float) -> str:
    return str(value).translate(_PERSIAN_DIGITS)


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


@dataclass(slots=True)
class MediaInfo:
    url: str
    title: str
    uploader: str
    platform: str
    duration: int
    thumbnail: str | None
    is_playlist: bool


@dataclass(slots=True)
class DownloadResult:
    file_path: Path
    title: str
    platform: str
    duration: int
    width: int | None
    height: int | None
    is_audio: bool
    file_size_bytes: int
    work_dir: Path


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


def sanitize_user_error(exc: Exception) -> str:
    """Convert raw extraction errors into 100% Persian messages without naming internal tools."""
    raw = str(exc) or ""
    low = raw.lower()
    if "unsupported url" in low or "is not a valid url" in low or "no video formats" in low:
        return "این لینک شامل رسانه قابل دانلود نیست یا پشتیبانی نمی‌شود."
    if "sign in to confirm" in low or "login required" in low or "cookies" in low or "private" in low or "account" in low:
        return "این محتوا خصوصی است یا نیاز به احراز هویت دارد. ادمین می‌تواند فایل کوکی سرور را تنظیم کند."
    if "video unavailable" in low or "not available" in low or "removed" in low or "404" in low:
        return "این رسانه حذف شده یا در دسترس نیست."
    if "file is larger than max-filesize" in low or "max_filesize" in low or "too large" in low:
        return "حجم فایل از سقف مجاز فعلی سرور بیشتر است. لطفاً کیفیت پایین‌تری انتخاب کنید."
    if "timed out" in low or "timeout" in low or "connection" in low or "proxy" in low or "network" in low:
        return "ارتباط با سرور مبدأ با وقفه مواجه شد. لطفاً چند لحظه بعد دوباره تلاش کنید."
    if "age" in low and "restrict" in low:
        return "این محتوا دارای محدودیت سنی است و نیاز به تنظیم کوکی دارد."
    if "copyright" in low or "blocked" in low or "geo" in low:
        return "این رسانه به دلیل محدودیت منطقه‌ای یا حق نشر قابل دریافت نیست."
    return "دریافت این لینک با خطا مواجه شد. لطفاً از سالم بودن لینک اطمینان حاصل کرده و دوباره تلاش کنید."


def is_unsupported_media_error(exc: Exception) -> bool:
    low = str(exc).lower()
    return any(
        token in low
        for token in (
            "unsupported url",
            "no video formats found",
            "is not a valid url",
            "unable to extract",
            "هیچ رسانه‌ای",
        )
    )


class StardownExtractor:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._semaphore = asyncio.Semaphore(settings.max_concurrent_downloads)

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
            "concurrent_fragment_downloads": 4,
            "http_chunk_size": 4 * 1024 * 1024,
            "throttledratelimit": 100_000,
            "buffersize": 65536,
            "socket_timeout": 15,
            "nocheckcertificate": False,
        }
        if self.settings.effective_ytdlp_proxy:
            opts["proxy"] = self.settings.effective_ytdlp_proxy
        if ${config.enableCookies ? 'True' : 'False'} and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
            opts["cookiefile"] = str(self.settings.cookies_file)
        return opts

    async def probe(self, url: str) -> MediaInfo:
        loop = asyncio.get_running_loop()

        def _extract() -> dict[str, Any]:
            opts = {
                **self._base_options(),
                "skip_download": True,
                "socket_timeout": 15,
            }
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(url, download=False)

        raw = await asyncio.wait_for(loop.run_in_executor(None, _extract), timeout=45)
        if not raw:
            raise ValueError("هیچ رسانه‌ای در این لینک پیدا نشد.")

        is_playlist = raw.get("_type") == "playlist"
        entry = raw["entries"][0] if is_playlist and raw.get("entries") else raw

        return MediaInfo(
            url=url,
            title=(entry.get("title") or "رسانه بدون عنوان")[:160],
            uploader=str(entry.get("uploader") or entry.get("channel") or "نامشخص")[:60],
            platform=localize_platform(entry.get("extractor_key")),
            duration=int(entry.get("duration") or 0),
            thumbnail=entry.get("thumbnail"),
            is_playlist=is_playlist,
        )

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
                f"b[ext=mp4][filesize<{cap}]/b[filesize<{cap}]/"
                "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/best",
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

    async def download(
        self,
        url: str,
        preset: str,
        on_progress: ProgressCallback | None = None,
    ) -> DownloadResult:
        async with self._semaphore:
            loop = asyncio.get_running_loop()
            work_dir = self.settings.download_dir / uuid.uuid4().hex[:12]
            work_dir.mkdir(parents=True, exist_ok=True)
            fmt_selector, postprocessors, is_audio = self._format_selector(preset)
            last_emit_ts = 0.0
            last_pct = -15.0

            def _emit(stage: str, pct: float, speed: str, eta: str, size_text: str) -> None:
                if on_progress:
                    asyncio.run_coroutine_threadsafe(
                        on_progress(stage, pct, speed, eta, size_text),
                        loop,
                    )

            def _progress_hook(status: dict[str, Any]) -> None:
                nonlocal last_emit_ts, last_pct
                st = status.get("status")
                if st == "downloading":
                    total = status.get("total_bytes") or status.get("total_bytes_estimate") or 0
                    downloaded = status.get("downloaded_bytes") or 0
                    pct = min(99.0, (downloaded / total * 100.0)) if total else 0.0
                    now = time.monotonic()
                    if (now - last_emit_ts >= 2.0 and pct - last_pct >= 5.0) or (pct - last_pct >= 18.0):
                        last_emit_ts = now
                        last_pct = pct
                        speed = format_speed_persian(status.get("speed"))
                        eta = format_eta_persian(status.get("eta"))
                        size_text = format_bytes_human(total or downloaded)
                        _emit("downloading", pct, speed, eta, size_text)
                elif st == "finished":
                    total = status.get("total_bytes") or status.get("downloaded_bytes") or 0
                    _emit("processing", 100.0, "—", "چند لحظه", format_bytes_human(total))

            def _post_hook(status: dict[str, Any]) -> None:
                if status.get("status") == "started":
                    _emit("processing", 100.0, "—", "چند لحظه", "—")

            def _run() -> DownloadResult:
                opts: dict[str, Any] = {
                    **self._base_options(),
                    "format": fmt_selector,
                    "outtmpl": str(work_dir / "%(title).70s.%(ext)s"),
                    "merge_output_format": None if is_audio else "mp4",
                    "postprocessors": postprocessors,
                    "postprocessor_args": {} if is_audio else {"merger": ["-movflags", "+faststart"]},
                    "progress_hooks": [_progress_hook],
                    "postprocessor_hooks": [_post_hook],
                    "max_filesize": self.settings.max_file_size_mb * 1024 * 1024,
                }
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(url, download=True)
                    if not info:
                        raise RuntimeError("دانلود فایل ناموفق بود.")
                    if info.get("_type") == "playlist" and info.get("entries"):
                        info = info["entries"][0]

                candidates = sorted(
                    (p for p in work_dir.iterdir() if p.is_file() and not p.name.endswith(".part")),
                    key=lambda p: p.stat().st_size,
                    reverse=True,
                )
                if not candidates:
                    raise FileNotFoundError("فایل خروجی پس از دانلود یافت نشد.")

                out_file = candidates[0]
                return DownloadResult(
                    file_path=out_file,
                    title=str(info.get("title") or out_file.stem)[:180],
                    platform=localize_platform(info.get("extractor_key")),
                    duration=int(info.get("duration") or 0),
                    width=info.get("width"),
                    height=info.get("height"),
                    is_audio=is_audio,
                    file_size_bytes=out_file.stat().st_size,
                    work_dir=work_dir,
                )

            try:
                return await asyncio.wait_for(loop.run_in_executor(None, _run), timeout=480)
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
  return `"""Modern Telegram Bot API Widgets (sendWidget / editMessageWidgetData) with 100% Persian UI & HTML fallback.

Reference: https://core.telegram.org/bots/api#widget
All widget cards are sleek, RTL, self-contained HTML/CSS/JS documents themed dynamically via
--tg-theme-* variables, kept well below Telegram's 32KB uncompressed / 4KB compressed limits.
"""

from __future__ import annotations

import html as html_lib
import json
import logging
from dataclasses import dataclass
from typing import Any

from telegram import Bot, InlineKeyboardMarkup
from telegram.constants import ParseMode
from telegram.error import BadRequest, TelegramError

logger = logging.getLogger("stardown.widgets")

_PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def fa_num(value: str | int | float) -> str:
    return str(value).translate(_PERSIAN_DIGITS)


_SHARED_CSS = (
    "*{box-sizing:border-box}"
    "body{margin:0;padding:10px;direction:rtl;"
    "font-family:'Vazirmatn',-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,sans-serif;"
    "color:var(--tg-theme-text-color,#0f172a);background:transparent;line-height:1.5}"
    ".shell{position:relative;overflow:hidden;border-radius:16px;padding:14px;"
    "background:linear-gradient(155deg,color-mix(in srgb,var(--tg-theme-button-color,#0ea5e9) 9%,var(--tg-theme-bg-color,#fff)),"
    "var(--tg-theme-bg-color,#fff) 55%);"
    "border:1px solid color-mix(in srgb,var(--tg-theme-hint-color,#94a3b8) 20%,transparent);"
    "display:flex;flex-direction:column;gap:11px}"
    ".head{display:flex;align-items:center;justify-content:space-between;gap:8px}"
    ".brand{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:800}"
    ".ico{width:28px;height:28px;border-radius:9px;display:flex;align-items:center;justify-content:center;"
    "background:linear-gradient(135deg,var(--tg-theme-button-color,#0ea5e9),#38bdf8);color:#fff;flex-shrink:0}"
    ".ico.ok{background:linear-gradient(135deg,#10b981,#34d399)}"
    ".ico.err{background:linear-gradient(135deg,#ef4444,#f87171)}"
    ".pill{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;"
    "background:color-mix(in srgb,var(--tg-theme-button-color,#0ea5e9) 14%,transparent);"
    "color:var(--tg-theme-accent-text-color,var(--tg-theme-button-color,#0284c7))}"
    ".pill.ok{background:rgba(16,185,129,.16);color:#10b981}"
    ".pill.err{background:rgba(239,68,68,.16);color:#ef4444}"
    ".pulse{width:6px;height:6px;border-radius:99px;background:currentColor;animation:pu 1.4s infinite}"
    "@keyframes pu{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.75)}}"
    ".ttl{font-size:13.5px;font-weight:700;margin:0;word-break:break-word}"
    ".sub{font-size:12px;color:var(--tg-theme-hint-color,#64748b);margin:0}"
    ".grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
    ".tile{background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12));"
    "border:1px solid color-mix(in srgb,var(--tg-theme-hint-color,#94a3b8) 12%,transparent);"
    "border-radius:12px;padding:9px 11px}"
    ".k{font-size:10.5px;color:var(--tg-theme-hint-color,#64748b);font-weight:600}"
    ".v{font-size:13px;font-weight:800;margin-top:2px;font-variant-numeric:tabular-nums}"
    ".steps{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}"
    ".st{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 3px;border-radius:10px;"
    "font-size:10px;font-weight:700;color:var(--tg-theme-hint-color,#64748b);"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12));transition:all .25s}"
    ".st b{width:18px;height:18px;border-radius:99px;display:flex;align-items:center;justify-content:center;"
    "font-size:10px;background:rgba(148,163,184,.22)}"
    ".st.act{background:color-mix(in srgb,var(--tg-theme-button-color,#0ea5e9) 16%,transparent);"
    "color:var(--tg-theme-accent-text-color,var(--tg-theme-button-color,#0284c7));"
    "box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tg-theme-button-color,#0ea5e9) 45%,transparent)}"
    ".st.act b{background:var(--tg-theme-button-color,#0ea5e9);color:#fff}"
    ".st.ok{background:rgba(16,185,129,.14);color:#10b981}"
    ".st.ok b{background:#10b981;color:#fff}"
    ".track{width:100%;height:10px;border-radius:99px;overflow:hidden;"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.2))}"
    ".bar{height:100%;width:0%;border-radius:99px;position:relative;"
    "background:linear-gradient(90deg,var(--tg-theme-button-color,#0ea5e9),#38bdf8,#60a5fa);"
    "background-size:200% 100%;animation:sh 1.8s linear infinite;transition:width .35s ease}"
    ".bar.done{background:linear-gradient(90deg,#10b981,#34d399);animation:none}"
    ".bar.err{background:linear-gradient(90deg,#ef4444,#f87171);animation:none}"
    "@keyframes sh{0%{background-position:200% 0}100%{background-position:-200% 0}}"
    ".row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px}"
    ".pct{font-size:13px;font-weight:800;font-variant-numeric:tabular-nums;"
    "color:var(--tg-theme-accent-text-color,var(--tg-theme-button-color,#0284c7))}"
    ".foot{font-size:11px;color:var(--tg-theme-hint-color,#64748b);"
    "border-top:1px solid color-mix(in srgb,var(--tg-theme-hint-color,#94a3b8) 18%,transparent);padding-top:8px}"
)

_DATA_HELPER_JS = (
    "function fa(s){return String(s).replace(/\\d/g,function(d){return '۰۱۲۳۴۵۶۷۸۹'[d];});}"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_BOLT}</span><span>دانلودر هوشمند استارداون</span></div>"
    "<span class='pill'><span class='pulse'></span><span id='mode'>آماده دریافت</span></span></div>"
    "<p class='sub'>دانلود فوق‌سریع ویدئو، ریلز، استوری و فایل صوتی از بیش از ۱۰۰۰ شبکه اجتماعی و وب‌سایت.</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سقف حجم فایل</div><div class='v' id='lim'>۵۰ مگابایت</div></div>"
    "<div class='tile'><div class='k'>دانلود خودکار گروه</div><div class='v' id='grp'>فعال</div></div>"
    "<div class='tile'><div class='k'>کیفیت تصویر</div><div class='v'>تا کیفیت ۴کی</div></div>"
    "<div class='tile'><div class='k'>استخراج صدا</div><div class='v' id='aud'>صوت باکیفیت</div></div>"
    "</div>"
    "<div class='foot'>لینک خود را مستقیم بفرستید یا بات را به گروه اضافه کنید تا لینک‌ها خودکار با بهترین کیفیت ارسال شوند.</div>"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_MEDIA}</span><span>رسانه آماده دانلود</span></div>"
    "<span class='pill' id='plat'>رسانه آنلاین</span></div>"
    "<p class='ttl' id='ttl'>...</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سازنده یا کانال</div><div class='v' id='up'>—</div></div>"
    "<div class='tile'><div class='k'>مدت زمان</div><div class='v' id='dur'>—</div></div>"
    "</div>"
    "<div class='foot'>کیفیت یا فرمت دلخواه خود را از دکمه‌های زیر انتخاب کنید:</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "document.getElementById('ttl').textContent=d.title||'رسانه آماده دانلود';"
    "document.getElementById('plat').textContent=d.platform||'رسانه آنلاین';"
    "document.getElementById('up').textContent=d.uploader||'نامشخص';"
    "document.getElementById('dur').textContent=d.duration||'نامشخص';});"
    "</script></body></html>"
)

PROGRESS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell'>"
    f"<div class='head'><div class='brand'><span class='ico' id='ic'>{_SVG_DL}</span><span id='hdr'>در حال پردازش</span></div>"
    "<span class='pill' id='pl'><span class='pulse' id='dot'></span><span id='qual'>بهترین کیفیت</span></span></div>"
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
    "<div class='tile'><div class='k'>سرعت دریافت</div><div class='v' id='spd'>—</div></div>"
    "<div class='tile'><div class='k'>زمان باقی‌مانده</div><div class='v' id='eta'>—</div></div>"
    "</div>"
    "<div class='foot' id='sz'>حجم فایل: —</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "var ORD={probing:0,downloading:1,processing:2,uploading:3,done:4,error:-1};"
    "var LBL={probing:'بررسی لینک',downloading:'در حال دریافت فایل',processing:'آماده‌سازی نهایی',"
    "uploading:'در حال ارسال به تلگرام',done:'ارسال تکمیل شد',error:'خطا در عملیات'};"
    "bind(function(){var d=readData();var st=d.stage||'probing';var idx=ORD[st];if(idx===undefined)idx=0;"
    "document.getElementById('hdr').textContent=LBL[st]||'در حال پردازش';"
    "document.getElementById('ttl').textContent=d.title||'در حال بررسی لینک...';"
    "document.getElementById('qual').textContent=d.quality||'بهترین کیفیت';"
    "document.getElementById('det').textContent=d.detail||'';"
    "var p=Math.max(0,Math.min(100,Number(d.pct||0)));"
    "document.getElementById('pct').textContent=fa(Math.round(p))+'٪';"
    "var b=document.getElementById('bar');b.style.width=p+'%';"
    "b.className='bar'+(st==='done'?' done':(st==='error'?' err':''));"
    "document.getElementById('ic').className='ico'+(st==='done'?' ok':(st==='error'?' err':''));"
    "document.getElementById('pl').className='pill'+(st==='done'?' ok':(st==='error'?' err':''));"
    "document.getElementById('dot').style.display=(st==='done'||st==='error')?'none':'inline-block';"
    "document.getElementById('spd').textContent=d.speed||'—';"
    "document.getElementById('eta').textContent=d.eta||'—';"
    "document.getElementById('sz').textContent='حجم فایل: '+(d.size||'—');"
    "for(var i=0;i<4;i++){var el=document.getElementById('s'+i);"
    "el.className='st'+(st==='done'||i<idx?' ok':(i===idx?' act':''));}});"
    "</script></body></html>"
)

STATS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_STAT}</span><span>پنل وضعیت استارداون</span></div>"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_HELP}</span><span>راهنمای سریع استارداون</span></div>"
    "<span class='pill'>چت خصوصی و گروه</span></div>"
    "<div class='tile'><div class='k'>۱. دانلود در گفتگوی خصوصی</div>"
    "<div class='sub'>لینک هر ویدئو یا فایل صوتی را بفرستید و کیفیت دلخواه (از کم‌حجم تا بهترین کیفیت یا فقط صدا) را انتخاب کنید.</div></div>"
    "<div class='tile'><div class='k'>۲. دانلود خودکار در گروه‌ها</div>"
    "<div class='sub'>بات را به گروه اضافه کنید و دسترسی خواندن پیام‌ها را فعال نمایید. هر زمان لینکی ارسال شود، بهترین کیفیت خودکار دانلود و ارسال می‌شود.</div></div>"
    "<div class='foot' id='adm'>برای شروع کافیست یک لینک ارسال کنید.</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();if(d.admin_hint)document.getElementById('adm').textContent=d.admin_hint;});"
    "</script></body></html>"
)


def esc(text: str) -> str:
    return html_lib.escape(text or "", quote=True)


def render_progress_fallback_html(data: dict[str, Any]) -> str:
    stage = str(data.get("stage", "probing"))
    pct = max(0.0, min(100.0, float(data.get("pct", 0))))
    filled = int(round(pct / 10.0))
    bar = "▰" * filled + "▱" * (10 - filled)
    stage_labels = {
        "probing": "🔍 در حال بررسی لینک...",
        "downloading": "⬇️ در حال دریافت فایل...",
        "processing": "⚙️ بهینه‌سازی و آماده‌سازی نهایی...",
        "uploading": "🚀 در حال ارسال به تلگرام...",
        "done": "✅ دانلود و ارسال تکمیل شد",
        "error": "⚠️ خطا در انجام عملیات",
    }
    header = stage_labels.get(stage, "⏳ در حال پردازش...")
    title = esc(str(data.get("title", "رسانه")))
    quality = esc(str(data.get("quality", "بهترین کیفیت")))
    speed = esc(str(data.get("speed", "—")))
    eta = esc(str(data.get("eta", "—")))
    size = esc(str(data.get("size", "—")))
    detail = esc(str(data.get("detail", "")))
    pct_fa = fa_num(f"{pct:.0f}")

    lines = [
        f"<b>{header}</b>",
        f"<blockquote><b>{title}</b>",
        f"کیفیت: <code>{quality}</code> · حجم: <code>{size}</code>",
        f"<code>{bar}</code> <b>{pct_fa}٪</b>",
        f"سرعت: <code>{speed}</code> · باقی‌مانده: <code>{eta}</code></blockquote>",
    ]
    if detail:
        lines.append(f"<i>{detail}</i>")
    return "\\n".join(lines)


def render_welcome_fallback_html(data: dict[str, Any]) -> str:
    limit = esc(str(data.get("limit", "۵۰ مگابایت")))
    grp = esc(str(data.get("group", "فعال")))
    aud = esc(str(data.get("audio", "صوت باکیفیت")))
    return (
        "✨ <b>به دانلودر هوشمند استارداون خوش آمدید</b>\\n\\n"
        "<blockquote>دانلود فوق‌سریع ویدئو، ریلز، استوری و موزیک از یوتیوب، اینستاگرام، تیک‌تاک، ایکس، آپارات، ساندکلود و بیش از ۱۰۰۰ سایت دیگر.\\n\\n"
        f"• سقف حجم فایل: <b>{limit}</b>\\n"
        f"• دانلود خودکار در گروه‌ها: <b>{grp}</b>\\n"
        f"• فرمت استخراج صدا: <b>{aud}</b></blockquote>\\n"
        "لینک خود را مستقیم ارسال کنید یا بات را به گروه خود اضافه نمایید."
    )


def render_media_preview_fallback_html(data: dict[str, Any]) -> str:
    title = esc(str(data.get("title", "رسانه")))
    platform = esc(str(data.get("platform", "رسانه آنلاین")))
    uploader = esc(str(data.get("uploader", "نامشخص")))
    duration = esc(str(data.get("duration", "نامشخص")))
    return (
        f"🎬 <b>{title}</b>\\n"
        f"<blockquote>منبع: <b>{platform}</b> · سازنده: <b>{uploader}</b>\\n"
        f"مدت زمان: <b>{duration}</b></blockquote>\\n"
        "کیفیت یا فرمت مورد نظر خود را انتخاب کنید:"
    )


def render_stats_fallback_html(data: dict[str, Any]) -> str:
    return (
        "📊 <b>پنل وضعیت استارداون</b>\\n"
        f"<blockquote>• دانلودهای موفق این نشست: <b>{esc(fa_num(data.get('downloads', 0)))}</b>\\n"
        f"• حالت اتصال تلگرام: <b>{esc(str(data.get('mode', 'استاندارد')))}</b> (سقف <b>{esc(str(data.get('limit', '۵۰ مگابایت')))}</b>)\\n"
        f"• دانلود خودکار در گروه: <b>{esc(str(data.get('group', 'فعال')))}</b>\\n"
        f"• حداکثر دانلود همزمان: <b>{esc(fa_num(data.get('concurrency', 3)))}</b>\\n"
        f"• اتصال تلگرام: <b>{esc(str(data.get('tg_proxy', 'مستقیم')))}</b>\\n"
        f"• اتصال دانلودر: <b>{esc(str(data.get('dl_proxy', 'مستقیم')))}</b></blockquote>"
    )


def render_help_fallback_html(data: dict[str, Any]) -> str:
    admin_hint = esc(str(data.get("admin_hint", "")))
    text = (
        "📘 <b>راهنمای استفاده از استارداون</b>\\n\\n"
        "<blockquote><b>۱. در گفتگوی خصوصی:</b>\\n"
        "لینک هر ویدئو یا فایل صوتی را بفرستید و کیفیت دلخواه را انتخاب کنید.\\n\\n"
        "<b>۲. در گروه‌ها (دانلود خودکار):</b>\\n"
        "بات را به گروه اضافه کنید تا هر لینکی که در گروه ارسال می‌شود به‌صورت خودکار با بهترین کیفیت دانلود و ارسال شود.</blockquote>"
    )
    if admin_hint:
        text += f"\\n{admin_hint}"
    return text


@dataclass(slots=True)
class WidgetHandle:
    chat_id: int
    message_id: int
    is_widget: bool


class WidgetMessenger:
    """Sends & updates Telegram Bot API Widgets with seamless HTML fallback."""

    def __init__(self) -> None:
        self._widget_supported: bool | None = None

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
    ) -> WidgetHandle:
        if allow_widget and self._widget_supported is not False:
            payload: dict[str, Any] = {
                "chat_id": chat_id,
                "html": widget_html,
                "chat_data": json.dumps(data, ensure_ascii=False),
            }
            if reply_markup is not None:
                payload["reply_markup"] = reply_markup.to_dict()
            if reply_to_message_id is not None:
                payload["reply_parameters"] = {"message_id": reply_to_message_id}

            try:
                resp = await bot.do_api_request("sendWidget", api_kwargs=payload)
                if isinstance(resp, dict) and resp.get("message_id"):
                    self._widget_supported = True
                    return WidgetHandle(
                        chat_id=chat_id,
                        message_id=int(resp["message_id"]),
                        is_widget=True,
                    )
            except TelegramError as exc:
                low = str(exc).lower()
                if "method not found" in low or "unknown method" in low or "not supported" in low:
                    self._widget_supported = False
                logger.debug("sendWidget fallback to HTML card: %s", exc)
            except Exception as exc:
                logger.debug("sendWidget fallback to HTML card: %s", exc)

        msg = await bot.send_message(
            chat_id=chat_id,
            text=fallback_html,
            parse_mode=ParseMode.HTML,
            reply_markup=reply_markup,
            reply_to_message_id=reply_to_message_id,
            disable_web_page_preview=True,
        )
        return WidgetHandle(chat_id=chat_id, message_id=msg.message_id, is_widget=False)

    async def update(
        self,
        bot: Bot,
        handle: WidgetHandle,
        data: dict[str, Any],
        fallback_html: str,
        *,
        reply_markup: InlineKeyboardMarkup | None = None,
    ) -> None:
        if handle.is_widget:
            payload: dict[str, Any] = {
                "chat_id": handle.chat_id,
                "message_id": handle.message_id,
                "chat_data": json.dumps(data, ensure_ascii=False),
            }
            try:
                await bot.do_api_request("editMessageWidgetData", api_kwargs=payload)
                return
            except TelegramError as exc:
                logger.debug("editMessageWidgetData skipped: %s", exc)
                return

        try:
            await bot.edit_message_text(
                chat_id=handle.chat_id,
                message_id=handle.message_id,
                text=fallback_html,
                parse_mode=ParseMode.HTML,
                reply_markup=reply_markup,
                disable_web_page_preview=True,
            )
        except BadRequest:
            pass

    @staticmethod
    async def delete(bot: Bot, handle: WidgetHandle) -> None:
        try:
            await bot.delete_message(chat_id=handle.chat_id, message_id=handle.message_id)
        except TelegramError:
            pass
`;
}

export function generateBotPy(): string {
  return `"""Stardown — Fast Universal Telegram Media Downloader Bot with Native Widgets & Group Auto-Download."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import socket
import subprocess
import sys
import uuid
from dataclasses import dataclass
from typing import Final
from urllib.parse import urlparse

from telegram import BotCommand, InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ChatAction, ChatType, ParseMode
from telegram.error import BadRequest, Forbidden, TelegramError, TimedOut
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
    StardownExtractor,
    format_bytes_human,
    format_duration_persian,
    is_unsupported_media_error,
    sanitize_user_error,
    to_persian_digits,
)
from widgets import (
    HELP_WIDGET_HTML,
    MEDIA_PREVIEW_WIDGET_HTML,
    PROGRESS_WIDGET_HTML,
    STATS_WIDGET_HTML,
    WELCOME_WIDGET_HTML,
    WidgetHandle,
    WidgetMessenger,
    esc,
    render_help_fallback_html,
    render_media_preview_fallback_html,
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

QUALITY_LABELS: Final[dict[str, str]] = {
    "best": "بهترین کیفیت",
    "1080": "کیفیت ۱۰۸۰ (فول اچ‌دی)",
    "720": "کیفیت ۷۲۰ (اچ‌دی)",
    "480": "کیفیت ۴۸۰ (کم‌حجم)",
    "audio": "فقط صدا",
}

AUDIO_LABELS: Final[dict[str, str]] = {
    "mp3": "صوت باکیفیت (ام‌پی‌تری)",
    "m4a": "صوت فشرده (ام‌فور‌ای)",
    "opus": "صوت کم‌حجم (اوپوس)",
}


@dataclass(slots=True)
class PendingRequest:
    url: str
    user_id: int
    title: str
    platform: str
    preview_handle: WidgetHandle | None = None


class StardownBot:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.extractor = StardownExtractor(settings)
        self.widgets = WidgetMessenger()
        self.pending: dict[str, PendingRequest] = {}
        self.total_downloads = 0
        self.bot_username = ""
        self._cleanup_task: asyncio.Task[None] | None = None

    def _is_admin(self, user_id: int) -> bool:
        return user_id in self.settings.admin_ids

    def _is_authorized(self, user_id: int) -> bool:
        if self.settings.access_policy != "whitelist":
            return True
        return user_id in self.settings.admin_ids or user_id in self.settings.allowed_ids

    async def _get_bot_mention(self, bot) -> str:
        if not self.bot_username:
            try:
                me = await bot.get_me()
                self.bot_username = me.username or ""
            except TelegramError:
                pass
        return f"@{self.bot_username}" if self.bot_username else "استارداون"

    def _limit_label(self) -> str:
        if self.settings.max_file_size_mb >= 1024:
            gb = self.settings.max_file_size_mb / 1000
            return f"{to_persian_digits(f'{gb:.0f}')} گیگابایت"
        return f"{to_persian_digits(self.settings.max_file_size_mb)} مگابایت"

    async def _periodic_cleanup_loop(self) -> None:
        while True:
            await asyncio.sleep(900)
            removed = self.extractor.purge_stale_downloads(max_age_seconds=1800)
            if removed:
                logger.info("Auto-cleaned %d stale temporary item(s) from downloads dir", removed)

    async def _post_init(self, app: Application) -> None:
        # Clean any leftover files from previous interrupted runs immediately on boot
        removed = self.extractor.purge_stale_downloads(max_age_seconds=0)
        if removed:
            logger.info("Cleaned %d leftover item(s) on startup", removed)
        self._cleanup_task = asyncio.create_task(self._periodic_cleanup_loop())

        try:
            me = await app.bot.get_me()
            self.bot_username = me.username or ""
            await app.bot.set_my_commands(
                [
                    BotCommand("start", "شروع و معرفی بات دانلودر"),
                    BotCommand("help", "راهنمای استفاده در چت خصوصی و گروه"),
                    BotCommand("stats", "آمار و وضعیت سرور (ادمین)"),
                ]
            )
        except TelegramError as exc:
            logger.debug("post_init skipped: %s", exc)

    async def _post_shutdown(self, app: Application) -> None:
        if self._cleanup_task and not self._cleanup_task.done():
            self._cleanup_task.cancel()
        self.extractor.purge_stale_downloads(max_age_seconds=0)

    async def _check_force_join(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> bool:
        channel = self.settings.force_join_channel
        if not channel or not update.effective_user:
            return True
        try:
            member = await context.bot.get_chat_member(channel, update.effective_user.id)
            if member.status in {"member", "administrator", "creator"}:
                return True
        except (BadRequest, Forbidden):
            return True

        keyboard = InlineKeyboardMarkup(
            [[InlineKeyboardButton("📢 عضویت در کانال", url=f"https://t.me/{channel.lstrip('@')}")]]
        )
        if update.effective_message:
            await update.effective_message.reply_text(
                f"برای استفاده از <b>استارداون</b> ابتدا در کانال {esc(channel)} عضو شوید و سپس لینک خود را دوباره بفرستید.",
                parse_mode=ParseMode.HTML,
                reply_markup=keyboard,
            )
        return False

    async def cmd_start(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_chat:
            return
        if not self._is_authorized(update.effective_user.id):
            await update.effective_message.reply_text("دسترسی شما به این بات محدود شده است.")
            return

        await self._get_bot_mention(context.bot)
        data = {
            "limit": self._limit_label(),
            "group": "فعال" if self.settings.group_auto_download else "غیرفعال",
            "audio": AUDIO_LABELS.get(self.settings.audio_format, "صوت باکیفیت"),
            "mode": "حالت ۲ گیگابایتی" if self.settings.bot_api_mode == "local_api" else "آماده دریافت",
        }
        buttons: list[list[InlineKeyboardButton]] = []
        if self.bot_username:
            buttons.append(
                [
                    InlineKeyboardButton(
                        "➕ افزودن به گروه (دانلود خودکار)",
                        url=f"https://t.me/{self.bot_username}?startgroup=true",
                    )
                ]
            )
        buttons.append([InlineKeyboardButton("📘 راهنمای استفاده", callback_data="ui:help")])
        markup = InlineKeyboardMarkup(buttons)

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
        if self._is_admin(user_id):
            admin_hint = "دستورات مدیریتی: آمار /stats · گروه /group · مجوز /allow · بروزرسانی /update_core"
        data = {"admin_hint": admin_hint}
        await self.widgets.send(
            bot,
            chat_id,
            HELP_WIDGET_HTML,
            data,
            render_help_fallback_html(data),
            allow_widget=is_private,
        )

    async def cmd_stats(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_chat:
            return
        if not self._is_admin(update.effective_user.id):
            await update.effective_message.reply_text("این دستور فقط برای ادمین بات فعال است.")
            return
        data = {
            "downloads": self.total_downloads,
            "mode": "سرور محلی (۲ گیگابایت)" if self.settings.bot_api_mode == "local_api" else "استاندارد",
            "limit": self._limit_label(),
            "group": "فعال" if self.settings.group_auto_download else "غیرفعال",
            "concurrency": self.settings.max_concurrent_downloads,
            "tg_proxy": "فعال" if self.settings.proxy_url else "مستقیم",
            "dl_proxy": "فعال" if self.settings.effective_ytdlp_proxy else "مستقیم",
        }
        await self.widgets.send(
            context.bot,
            update.effective_chat.id,
            STATS_WIDGET_HTML,
            data,
            render_stats_fallback_html(data),
            allow_widget=update.effective_chat.type == ChatType.PRIVATE,
        )

    async def cmd_group(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            return
        arg = context.args[0].lower() if context.args else ""
        if arg in {"on", "enable", "true", "فعال", "روشن"}:
            self.settings.group_auto_download = True
        elif arg in {"off", "disable", "false", "غیرفعال", "خاموش"}:
            self.settings.group_auto_download = False
        state = "فعال ✅" if self.settings.group_auto_download else "غیرفعال ⏸"
        await update.effective_message.reply_text(
            f"دانلود خودکار لینک‌ها در گروه‌ها: <b>{state}</b>",
            parse_mode=ParseMode.HTML,
        )

    async def cmd_allow(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            return
        if not context.args or not context.args[0].isdigit():
            await update.effective_message.reply_text(
                "فرمت صحیح: <code>/allow 123456789</code>",
                parse_mode=ParseMode.HTML,
            )
            return
        uid = int(context.args[0])
        self.settings.allowed_ids.add(uid)
        await update.effective_message.reply_text(
            f"کاربر با شناسه <code>{to_persian_digits(uid)}</code> به لیست مجاز اضافه شد.",
            parse_mode=ParseMode.HTML,
        )

    async def cmd_update_core(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            await update.effective_message.reply_text("این دستور فقط برای ادمین بات فعال است.")
            return
        status_msg = await update.effective_message.reply_text("⏳ در حال بروزرسانی هسته دانلود استارداون...")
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
                "✅ هسته دانلود استارداون با موفقیت به آخرین نسخه بروزرسانی شد.\\n"
                "🔄 بات به‌صورت خودکار در حال راه‌اندازی مجدد است..."
            )
            async def _delayed_restart() -> None:
                await asyncio.sleep(1.5)
                os._exit(0)
            asyncio.create_task(_delayed_restart())
        else:
            logger.warning("Core update failed: %s", stderr.decode("utf-8", errors="ignore")[-300:])
            await status_msg.edit_text("⚠️ بروزرسانی هسته با خطا مواجه شد. لطفاً اتصال اینترنت سرور را بررسی کنید.")

    async def handle_message(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        msg = update.effective_message
        chat = update.effective_chat
        user = update.effective_user
        if not msg or not chat or not user:
            return

        text = msg.text or msg.caption or ""
        if not text:
            return

        is_group = chat.type in {ChatType.GROUP, ChatType.SUPERGROUP}
        match = URL_REGEX.search(text)

        if is_group:
            if not match or not self.settings.group_auto_download:
                return
            if not self._is_authorized(user.id):
                return
            await self._execute_download(
                bot=context.bot,
                chat_id=chat.id,
                url=match.group(0),
                preset="best",
                title_hint="در حال دریافت بهترین کیفیت...",
                is_private=False,
                reply_to_message_id=msg.message_id,
                silent_on_unsupported=True,
                delete_status_on_done=True,
            )
            return

        # Private chat flow
        if not self._is_authorized(user.id):
            await msg.reply_text("دسترسی شما به این بات محدود شده است.")
            return
        if not await self._check_force_join(update, context):
            return
        if not match:
            await msg.reply_text("لطفاً یک لینک معتبر و کامل ارسال کنید تا دانلود آن شروع شود.")
            return

        url = match.group(0)
        probe_data = {
            "stage": "probing",
            "title": "در حال بررسی لینک...",
            "quality": "خودکار",
            "pct": 12,
            "speed": "—",
            "eta": "—",
            "size": "—",
            "detail": "در حال دریافت اطلاعات رسانه...",
        }
        probe_handle = await self.widgets.send(
            context.bot,
            chat.id,
            PROGRESS_WIDGET_HTML,
            probe_data,
            render_progress_fallback_html(probe_data),
            allow_widget=True,
            reply_to_message_id=msg.message_id,
        )

        try:
            info = await self.extractor.probe(url)
        except Exception as exc:
            logger.warning("Probe failed for %s: %s", url, exc)
            err_data = {
                "stage": "error",
                "title": "عدم امکان دریافت لینک",
                "quality": "—",
                "pct": 100,
                "speed": "—",
                "eta": "—",
                "size": "—",
                "detail": sanitize_user_error(exc),
            }
            await self.widgets.update(
                context.bot,
                probe_handle,
                err_data,
                render_progress_fallback_html(err_data),
            )
            return

        req_id = uuid.uuid4().hex[:10]
        dur_text = format_duration_persian(info.duration)

        keyboard = InlineKeyboardMarkup(
            [
                [InlineKeyboardButton("⚡ دانلود فوری (بهترین کیفیت)", callback_data=f"dl:{req_id}:best")],
                [
                    InlineKeyboardButton("🎬 کیفیت ۱۰۸۰ (فول اچ‌دی)", callback_data=f"dl:{req_id}:1080"),
                    InlineKeyboardButton("🎬 کیفیت ۷۲۰ (اچ‌دی)", callback_data=f"dl:{req_id}:720"),
                ],
                [
                    InlineKeyboardButton("📱 کیفیت ۴۸۰ (کم‌حجم)", callback_data=f"dl:{req_id}:480"),
                    InlineKeyboardButton("🎵 فقط فایل صوتی", callback_data=f"dl:{req_id}:audio"),
                ],
                [InlineKeyboardButton("✖️ انصراف", callback_data=f"cancel:{req_id}")],
            ]
        )

        preview_data = {
            "title": info.title,
            "platform": info.platform,
            "uploader": info.uploader,
            "duration": dur_text,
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
            url=url,
            user_id=user.id,
            title=info.title,
            platform=info.platform,
            preview_handle=preview_handle,
        )

    async def handle_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        query = update.callback_query
        if not query or not query.data or not query.from_user:
            return
        await query.answer()

        if query.data == "ui:help" and query.message:
            await self._send_help_card(
                context.bot,
                query.message.chat_id,
                query.from_user.id,
                is_private=query.message.chat.type == ChatType.PRIVATE,
            )
            return

        parts = query.data.split(":")
        action = parts[0]
        req_id = parts[1] if len(parts) > 1 else ""
        req = self.pending.get(req_id)
        chat_id = query.message.chat_id if query.message else query.from_user.id

        if not req:
            await context.bot.send_message(
                chat_id=chat_id,
                text="این درخواست منقضی شده است؛ لطفاً لینک را دوباره ارسال کنید.",
            )
            return
        if req.user_id != query.from_user.id and not self._is_admin(query.from_user.id):
            await query.answer("فقط فرستنده لینک می‌تواند کیفیت را انتخاب کند.", show_alert=True)
            return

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
            silent_on_unsupported=False,
            delete_status_on_done=False,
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
        silent_on_unsupported: bool,
        delete_status_on_done: bool,
    ) -> None:
        quality_label = QUALITY_LABELS.get(preset, "بهترین کیفیت")
        if preset == "audio":
            quality_label = AUDIO_LABELS.get(self.settings.audio_format, "فقط فایل صوتی")

        init_data = {
            "stage": "downloading",
            "title": title_hint,
            "quality": quality_label,
            "pct": 5,
            "speed": "—",
            "eta": "—",
            "size": "—",
            "detail": "شروع دریافت فایل با حداکثر سرعت...",
        }
        status_handle = await self.widgets.send(
            bot,
            chat_id,
            PROGRESS_WIDGET_HTML,
            init_data,
            render_progress_fallback_html(init_data),
            allow_widget=is_private,
            reply_to_message_id=reply_to_message_id,
        )

        progress_busy = False

        async def _on_progress(stage: str, pct: float, speed: str, eta: str, size_text: str) -> None:
            nonlocal progress_busy
            if progress_busy:
                return
            progress_busy = True
            try:
                detail = (
                    "در حال دریافت فایل از سرور مبدأ..."
                    if stage == "downloading"
                    else "در حال ادغام و بهینه‌سازی نهایی..."
                )
                payload = {
                    "stage": stage,
                    "title": title_hint,
                    "quality": quality_label,
                    "pct": pct,
                    "speed": speed,
                    "eta": eta,
                    "size": size_text,
                    "detail": detail,
                }
                await self.widgets.update(
                    bot,
                    status_handle,
                    payload,
                    render_progress_fallback_html(payload),
                )
            except TelegramError:
                pass
            finally:
                progress_busy = False

        result = None
        try:
            result = await self.extractor.download(url, preset, on_progress=_on_progress)
            size_mb = result.file_size_bytes / (1024 * 1024)
            size_text = format_bytes_human(result.file_size_bytes)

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
                )
                return

            upload_data = {
                "stage": "uploading",
                "title": result.title,
                "quality": quality_label,
                "pct": 100,
                "speed": "—",
                "eta": "چند ثانیه",
                "size": size_text,
                "detail": "فایل آماده شد؛ در حال ارسال به تلگرام...",
            }
            await self.widgets.update(
                bot,
                status_handle,
                upload_data,
                render_progress_fallback_html(upload_data),
            )

            try:
                await bot.send_chat_action(
                    chat_id=chat_id,
                    action=ChatAction.UPLOAD_AUDIO if result.is_audio else ChatAction.UPLOAD_VIDEO,
                )
            except TelegramError:
                pass

            bot_tag = await self._get_bot_mention(bot)
            icon = "🎵" if result.is_audio else "🎬"
            caption = f"{icon} <b>{esc(result.title[:220])}</b>\\n\\n📥 {esc(bot_tag)}"

            upload_timed_out = False
            try:
                with result.file_path.open("rb") as media_fp:
                    if result.is_audio:
                        await bot.send_audio(
                            chat_id=chat_id,
                            audio=media_fp,
                            title=result.title,
                            duration=result.duration or None,
                            caption=caption,
                            parse_mode=ParseMode.HTML,
                            reply_to_message_id=reply_to_message_id,
                            read_timeout=600,
                            write_timeout=600,
                            connect_timeout=60,
                            pool_timeout=60,
                        )
                    else:
                        await bot.send_video(
                            chat_id=chat_id,
                            video=media_fp,
                            duration=result.duration or None,
                            width=result.width,
                            height=result.height,
                            supports_streaming=True,
                            caption=caption,
                            parse_mode=ParseMode.HTML,
                            reply_to_message_id=reply_to_message_id,
                            read_timeout=600,
                            write_timeout=600,
                            connect_timeout=60,
                            pool_timeout=60,
                        )
            except (TimedOut, TimeoutError):
                # Large uploads often finish on Telegram servers before the HTTP response returns;
                # never show a false error card when the media is already being delivered.
                upload_timed_out = True
                logger.info(
                    "Telegram upload response timed out for %s (size=%s); media likely delivered",
                    url,
                    size_text,
                )

            # Immediately purge downloaded file from server disk right after upload completes
            self.extractor.cleanup(result.work_dir, result.file_path)

            self.total_downloads += 1
            if delete_status_on_done:
                await self.widgets.delete(bot, status_handle)
            else:
                done_detail = (
                    "فایل به تلگرام ارسال شد؛ ممکن است نمایش آن چند لحظه زمان ببرد."
                    if upload_timed_out
                    else "فایل با موفقیت ارسال و از حافظه سرور پاک‌سازی شد."
                )
                done_data = {
                    "stage": "done",
                    "title": result.title,
                    "quality": quality_label,
                    "pct": 100,
                    "speed": "—",
                    "eta": "۰ ثانیه",
                    "size": size_text,
                    "detail": done_detail,
                }
                await self.widgets.update(
                    bot,
                    status_handle,
                    done_data,
                    render_progress_fallback_html(done_data),
                )
        except Exception as exc:
            if silent_on_unsupported and is_unsupported_media_error(exc):
                await self.widgets.delete(bot, status_handle)
                return
            logger.warning("Download/upload error for %s: %s", url, exc)
            err_data = {
                "stage": "error",
                "title": title_hint,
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
        # python-telegram-bot concatenates base_url + token directly (no trailing slash)
        base = raw_url.strip().rstrip("/")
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
            .post_init(self._post_init)
            .post_shutdown(self._post_shutdown)
        )
        if self.settings.bot_api_mode == "local_api" and self.settings.local_bot_api_url:
            base, file_base = self._normalize_local_api_urls(self.settings.local_bot_api_url)
            if self._is_endpoint_reachable(base):
                builder = builder.base_url(base).base_file_url(file_base).local_mode(True)
            else:
                logger.warning(
                    "Local Bot API at %s is unreachable (connection refused). "
                    "Falling back to Standard Telegram Bot API (50MB). "
                    "Start telegram-bot-api on port 8081 or run: stardown mode standard",
                    base,
                )
                self.settings.bot_api_mode = "standard"
                self.settings.max_file_size_mb = min(self.settings.max_file_size_mb, 50)
                if self.settings.proxy_url:
                    builder = builder.proxy(self.settings.proxy_url).get_updates_proxy(self.settings.proxy_url)
        elif self.settings.proxy_url:
            builder = builder.proxy(self.settings.proxy_url).get_updates_proxy(self.settings.proxy_url)

        app = builder.build()
        app.add_handler(CommandHandler("start", self.cmd_start))
        app.add_handler(CommandHandler("help", self.cmd_help))
        app.add_handler(CommandHandler("stats", self.cmd_stats))
        app.add_handler(CommandHandler("group", self.cmd_group))
        app.add_handler(CommandHandler("allow", self.cmd_allow))
        app.add_handler(CommandHandler("update_core", self.cmd_update_core))
        app.add_handler(CommandHandler("update_ytdlp", self.cmd_update_core))
        app.add_handler(
            MessageHandler((filters.TEXT | filters.CAPTION) & ~filters.COMMAND, self.handle_message)
        )
        app.add_handler(CallbackQueryHandler(self.handle_callback))
        return app


def main() -> None:
    settings = Settings.from_env()
    bot = StardownBot(settings)
    app = bot.build_application()
    logger.info(
        "Stardown bot is running (mode=%s, max=%dMB, group_auto=%s)",
        settings.bot_api_mode,
        settings.max_file_size_mb,
        settings.group_auto_download,
    )
    app.run_polling(drop_pending_updates=True, bootstrap_retries=-1)


if __name__ == "__main__":
    main()
`;
}
