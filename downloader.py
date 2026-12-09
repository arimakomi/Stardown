"""High-speed asynchronous media downloader for Stardown."""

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
        if True and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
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
