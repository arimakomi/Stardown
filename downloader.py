"""High-speed asynchronous media downloader for Stardown."""

from __future__ import annotations

import asyncio
import re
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


def format_bytes_human(num_bytes: int | float) -> str:
    if not num_bytes or num_bytes <= 0:
        return "—"
    mb = num_bytes / (1024 * 1024)
    if mb >= 1024:
        return f"{mb / 1024:.2f} GB"
    if mb >= 1:
        return f"{mb:.1f} MB"
    return f"{num_bytes / 1024:.0f} KB"


def sanitize_user_error(exc: Exception) -> str:
    """Convert raw extraction errors into clean Persian messages without naming internal tools."""
    raw = str(exc) or ""
    low = raw.lower()
    if "unsupported url" in low or "is not a valid url" in low:
        return "این لینک شامل رسانه قابل دانلود نیست یا پشتیبانی نمی‌شود."
    if "sign in to confirm" in low or "login required" in low or "cookies" in low or "private" in low:
        return "این محتوا خصوصی است یا نیاز به احراز هویت دارد. ادمین می‌تواند فایل کوکی سرور را تنظیم کند."
    if "video unavailable" in low or "not available" in low or "removed" in low:
        return "این ویدئو حذف شده یا در دسترس نیست."
    if "file is larger than max-filesize" in low or "max_filesize" in low:
        return "حجم فایل از سقف مجاز فعلی سرور بیشتر است. لطفاً کیفیت پایین‌تری انتخاب کنید."
    if "timed out" in low or "connection" in low or "proxy" in low:
        return "ارتباط با سرور مبدأ با وقفه مواجه شد. لطفاً چند لحظه بعد دوباره تلاش کنید."
    cleaned = re.sub(r"(?i)(yt[-_]?dlp|youtube[-_]?dl|ffmpeg|ffprobe|error:|warning:)", "", raw)
    cleaned = re.sub(r"https?://\S+", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" :.-")
    return cleaned[:180] if cleaned else "دریافت این لینک با خطا مواجه شد. لطفاً دوباره امتحان کنید."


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
            "retries": 3,
            "fragment_retries": 3,
            "extractor_retries": 2,
            "file_access_retries": 2,
            "concurrent_fragment_downloads": 8,
            "http_chunk_size": 10 * 1024 * 1024,
            "buffersize": 65536,
            "socket_timeout": 20,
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

        raw = await loop.run_in_executor(None, _extract)
        if not raw:
            raise ValueError("هیچ رسانه‌ای در این لینک پیدا نشد.")

        is_playlist = raw.get("_type") == "playlist"
        entry = raw["entries"][0] if is_playlist and raw.get("entries") else raw

        return MediaInfo(
            url=url,
            title=(entry.get("title") or "رسانه بدون عنوان")[:160],
            uploader=str(entry.get("uploader") or entry.get("channel") or "نامشخص")[:60],
            platform=str(entry.get("extractor_key") or "Web")[:40],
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
                f"bv*[height<=1080][ext=mp4][filesize<{cap}]+ba[ext=m4a]/"
                f"bv*[height<=720][ext=mp4][filesize<{cap}]+ba[ext=m4a]/"
                f"b[ext=mp4][filesize<{cap}]/b[filesize<{cap}]/"
                "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/best",
                [],
                False,
            )

        height_map = {
            "1080": "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/best",
            "720": "bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/best",
            "480": "bv*[height<=480][ext=mp4]+ba[ext=m4a]/bv*[height<=480]+ba/b[height<=480]/best",
            "best": "bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/best",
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
                    if (now - last_emit_ts >= 1.1 and pct - last_pct >= 4.0) or (pct - last_pct >= 14.0):
                        last_emit_ts = now
                        last_pct = pct
                        speed = (status.get("_speed_str") or "").strip() or "—"
                        eta = (status.get("_eta_str") or "").strip() or "—"
                        size_text = format_bytes_human(total or downloaded)
                        _emit("downloading", pct, speed, eta, size_text)
                elif st == "finished":
                    total = status.get("total_bytes") or status.get("downloaded_bytes") or 0
                    _emit("processing", 100.0, "—", "00:00", format_bytes_human(total))

            def _post_hook(status: dict[str, Any]) -> None:
                if status.get("status") == "started":
                    _emit("processing", 100.0, "—", "00:00", "—")

            def _run() -> DownloadResult:
                opts: dict[str, Any] = {
                    **self._base_options(),
                    "format": fmt_selector,
                    "outtmpl": str(work_dir / "%(title).70s.%(ext)s"),
                    "merge_output_format": None if is_audio else "mp4",
                    "postprocessors": postprocessors,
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
                    platform=str(info.get("extractor_key") or "Media")[:40],
                    duration=int(info.get("duration") or 0),
                    width=info.get("width"),
                    height=info.get("height"),
                    is_audio=is_audio,
                    file_size_bytes=out_file.stat().st_size,
                    work_dir=work_dir,
                )

            try:
                return await loop.run_in_executor(None, _run)
            except Exception:
                shutil.rmtree(work_dir, ignore_errors=True)
                raise

    @staticmethod
    def cleanup(work_dir: Path) -> None:
        shutil.rmtree(work_dir, ignore_errors=True)
