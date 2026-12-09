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
    cleaned = re.sub(r"https?://\\S+", "", cleaned)
    cleaned = re.sub(r"\\s+", " ", cleaned).strip(" :.-")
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
`;
}

export function generateWidgetsPy(): string {
  return `"""Telegram Bot API Widget builders (sendWidget / editMessageWidgetData) with rich HTML fallback.

Reference: https://core.telegram.org/bots/api#widget
All widget cards are self-contained HTML/CSS/JS documents themed dynamically via --tg-theme-*
variables, kept well below Telegram's 32KB uncompressed / 4KB compressed limits, and paired with
clean Telegram HTML fallback cards for group chats and older clients.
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

_SHARED_CSS = (
    "*{box-sizing:border-box}"
    "body{margin:0;padding:12px 14px;direction:rtl;"
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,sans-serif;"
    "color:var(--tg-theme-text-color,#0f172a);background:transparent;line-height:1.45}"
    ".card{display:flex;flex-direction:column;gap:10px}"
    ".head{display:flex;align-items:center;justify-content:space-between;gap:8px}"
    ".brand{font-size:15px;font-weight:700;display:flex;align-items:center;gap:6px}"
    ".dot{width:8px;height:8px;border-radius:99px;background:var(--tg-theme-button-color,#0284c7);display:inline-block}"
    ".badge{font-size:11px;font-weight:600;padding:3px 8px;border-radius:99px;"
    "background:var(--tg-theme-secondary-bg-color,rgba(2,132,199,.12));"
    "color:var(--tg-theme-accent-text-color,var(--tg-theme-button-color,#0284c7))}"
    ".title{font-size:14px;font-weight:700;word-break:break-word;margin:0}"
    ".sub{font-size:12px;color:var(--tg-theme-hint-color,#64748b);margin:0}"
    ".grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
    ".tile{background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12));"
    "border-radius:10px;padding:8px 10px}"
    ".k{font-size:11px;color:var(--tg-theme-hint-color,#64748b)}"
    ".v{font-size:13px;font-weight:700;margin-top:2px}"
    ".steps{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}"
    ".st{text-align:center;font-size:10px;padding:5px 2px;border-radius:8px;"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.14));"
    "color:var(--tg-theme-hint-color,#64748b);font-weight:600;transition:all .25s}"
    ".st.act{background:var(--tg-theme-button-color,#0284c7);color:var(--tg-theme-button-text-color,#fff)}"
    ".st.ok{background:rgba(16,185,129,.18);color:#10b981}"
    ".bar-wrap{width:100%;height:9px;border-radius:99px;overflow:hidden;"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.22))}"
    ".bar{height:100%;width:0%;border-radius:99px;"
    "background:linear-gradient(90deg,var(--tg-theme-button-color,#0284c7),#38bdf8);"
    "transition:width .35s ease}"
    ".bar.done{background:linear-gradient(90deg,#10b981,#34d399)}"
    ".bar.err{background:#ef4444}"
    ".row{display:flex;justify-content:space-between;align-items:center;font-size:12px}"
    ".foot{font-size:11px;color:var(--tg-theme-hint-color,#64748b);border-top:1px solid rgba(148,163,184,.2);padding-top:8px}"
)

_DATA_HELPER_JS = (
    "function readData(){"
    "var raw=(window.TelegramWidget&&window.TelegramWidget.chatData)||'{}';"
    "if(typeof raw==='string'){try{return JSON.parse(raw);}catch(e){return {};}}"
    "return raw||{};}"
    "function bind(fn){fn();if(window.TelegramWidget&&window.TelegramWidget.onEvent){"
    "window.TelegramWidget.onEvent('chatDataChanged',fn);}}"
)

WELCOME_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='card'>"
    "<div class='head'><div class='brand'><span class='dot'></span><span>Stardown</span></div>"
    "<span class='badge' id='mode'>آماده دریافت</span></div>"
    "<p class='sub'>دانلودر هوشمند و پرسرعت ویدئو، ریلز، استوری و موزیک از بیش از ۱۰۰۰ شبکه و سایت.</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سقف حجم فایل</div><div class='v' id='lim'>50 MB</div></div>"
    "<div class='tile'><div class='k'>دانلود خودکار گروه</div><div class='v' id='grp'>فعال</div></div>"
    "<div class='tile'><div class='k'>کیفیت تصویر</div><div class='v'>تا 4K MP4</div></div>"
    "<div class='tile'><div class='k'>استخراج صدا</div><div class='v' id='aud'>MP3 320k</div></div>"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='card'>"
    "<div class='head'><div class='brand'><span class='dot'></span><span>رسانه آماده دانلود</span></div>"
    "<span class='badge' id='plat'>Media</span></div>"
    "<p class='title' id='ttl'>...</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سازنده</div><div class='v' id='up'>—</div></div>"
    "<div class='tile'><div class='k'>مدت زمان</div><div class='v' id='dur'>—</div></div>"
    "</div>"
    "<div class='foot'>کیفیت یا فرمت دلخواه خود را از دکمه‌های زیر انتخاب کنید:</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "document.getElementById('ttl').textContent=d.title||'رسانه آماده دانلود';"
    "document.getElementById('plat').textContent=d.platform||'Media';"
    "document.getElementById('up').textContent=d.uploader||'نامشخص';"
    "document.getElementById('dur').textContent=d.duration||'نامشخص';});"
    "</script></body></html>"
)

PROGRESS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='card'>"
    "<div class='head'><div class='brand'><span class='dot'></span><span id='hdr'>در حال پردازش</span></div>"
    "<span class='badge' id='qual'>بهترین کیفیت</span></div>"
    "<p class='title' id='ttl'>در حال بررسی لینک...</p>"
    "<div class='steps'>"
    "<div class='st' id='s0'>۱. بررسی</div>"
    "<div class='st' id='s1'>۲. دانلود</div>"
    "<div class='st' id='s2'>۳. پردازش</div>"
    "<div class='st' id='s3'>۴. ارسال</div>"
    "</div>"
    "<div class='bar-wrap'><div class='bar' id='bar'></div></div>"
    "<div class='row'><span class='sub' id='det'>لطفاً چند لحظه صبر کنید...</span><strong id='pct'>0%</strong></div>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سرعت</div><div class='v' id='spd'>—</div></div>"
    "<div class='tile'><div class='k'>زمان باقی‌مانده</div><div class='v' id='eta'>—</div></div>"
    "</div>"
    "<div class='foot' id='sz'>حجم فایل: —</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "var ORD={probing:0,downloading:1,processing:2,uploading:3,done:4,error:-1};"
    "var LBL={probing:'در حال بررسی لینک',downloading:'در حال دریافت فایل',processing:'بهینه‌سازی نهایی',"
    "uploading:'در حال ارسال به تلگرام',done:'تکمیل شد',error:'خطا در عملیات'};"
    "bind(function(){var d=readData();var st=d.stage||'probing';var idx=ORD[st];if(idx===undefined)idx=0;"
    "document.getElementById('hdr').textContent=LBL[st]||'در حال پردازش';"
    "document.getElementById('ttl').textContent=d.title||'در حال بررسی لینک...';"
    "document.getElementById('qual').textContent=d.quality||'بهترین کیفیت';"
    "document.getElementById('det').textContent=d.detail||'';"
    "var p=Math.max(0,Math.min(100,Number(d.pct||0)));"
    "document.getElementById('pct').textContent=Math.round(p)+'%';"
    "var b=document.getElementById('bar');b.style.width=p+'%';"
    "b.className='bar'+(st==='done'?' done':(st==='error'?' err':''));"
    "document.getElementById('spd').textContent=d.speed||'—';"
    "document.getElementById('eta').textContent=d.eta||'—';"
    "document.getElementById('sz').textContent='حجم فایل: '+(d.size||'—');"
    "for(var i=0;i<4;i++){var el=document.getElementById('s'+i);"
    "el.className='st'+(st==='done'||i<idx?' ok':(i===idx?' act':''));}});"
    "</script></body></html>"
)

STATS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='card'>"
    "<div class='head'><div class='brand'><span class='dot'></span><span>پنل وضعیت Stardown</span></div>"
    "<span class='badge' id='mode'>استاندارد</span></div>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>دانلودهای موفق</div><div class='v' id='cnt'>0</div></div>"
    "<div class='tile'><div class='k'>سقف حجم</div><div class='v' id='lim'>50 MB</div></div>"
    "<div class='tile'><div class='k'>دانلود خودکار گروه</div><div class='v' id='grp'>فعال</div></div>"
    "<div class='tile'><div class='k'>همزمانی مجاز</div><div class='v' id='con'>3</div></div>"
    "<div class='tile'><div class='k'>پروکسی تلگرام</div><div class='v' id='tgp'>مستقیم</div></div>"
    "<div class='tile'><div class='k'>پروکسی دانلودر</div><div class='v' id='dlp'>مستقیم</div></div>"
    "</div></div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "var map={mode:'mode',cnt:'downloads',lim:'limit',grp:'group',con:'concurrency',tgp:'tg_proxy',dlp:'dl_proxy'};"
    "for(var k in map){if(d[map[k]]!==undefined)document.getElementById(k).textContent=String(d[map[k]]);}});"
    "</script></body></html>"
)

HELP_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='card'>"
    "<div class='head'><div class='brand'><span class='dot'></span><span>راهنمای سریع Stardown</span></div>"
    "<span class='badge'>چت و گروه</span></div>"
    "<div class='tile'><div class='k'>۱. دانلود در چت خصوصی</div>"
    "<div class='sub'>لینک هر ویدئو یا موزیک را بفرستید و کیفیت دلخواه (تا 4K یا فایل صوتی) را انتخاب کنید.</div></div>"
    "<div class='tile'><div class='k'>۲. دانلود خودکار در گروه‌ها</div>"
    "<div class='sub'>بات را به گروه اضافه کنید (و دسترسی خواندن پیام بدهید). هر زمان لینکی در گروه ارسال شود، بهترین کیفیت به‌صورت خودکار دانلود و ارسال می‌شود.</div></div>"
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
        "processing": "⚙️ بهینه‌سازی و آماده‌سازی...",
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

    lines = [
        f"<b>{header}</b>",
        f"<blockquote><b>{title}</b>",
        f"کیفیت: <code>{quality}</code> · حجم: <code>{size}</code>",
        f"<code>{bar}</code> <b>{pct:.0f}%</b>",
        f"سرعت: <code>{speed}</code> · باقی‌مانده: <code>{eta}</code></blockquote>",
    ]
    if detail:
        lines.append(f"<i>{detail}</i>")
    return "\\n".join(lines)


def render_welcome_fallback_html(data: dict[str, Any]) -> str:
    limit = esc(str(data.get("limit", "50 MB")))
    grp = esc(str(data.get("group", "فعال")))
    aud = esc(str(data.get("audio", "MP3")))
    return (
        "✨ <b>به بات دانلودر Stardown خوش آمدید</b>\\n\\n"
        "<blockquote>دانلود سریع ویدئو، ریلز، استوری و موزیک از یوتیوب، اینستاگرام، تیک‌تاک، ایکس، آپارات، ساندکلود و بیش از ۱۰۰۰ سایت دیگر.\\n\\n"
        f"• سقف حجم فایل: <code>{limit}</code>\\n"
        f"• دانلود خودکار در گروه‌ها: <b>{grp}</b>\\n"
        f"• فرمت استخراج صدا: <code>{aud}</code></blockquote>\\n"
        "لینک خود را مستقیم ارسال کنید یا Stardown را به گروه خود اضافه نمایید."
    )


def render_media_preview_fallback_html(data: dict[str, Any]) -> str:
    title = esc(str(data.get("title", "رسانه")))
    platform = esc(str(data.get("platform", "Media")))
    uploader = esc(str(data.get("uploader", "نامشخص")))
    duration = esc(str(data.get("duration", "نامشخص")))
    return (
        f"🎬 <b>{title}</b>\\n"
        f"<blockquote>منبع: <code>{platform}</code> · سازنده: <b>{uploader}</b>\\n"
        f"مدت زمان: <code>{duration}</code></blockquote>\\n"
        "کیفیت یا فرمت مورد نظر خود را انتخاب کنید:"
    )


def render_stats_fallback_html(data: dict[str, Any]) -> str:
    return (
        "📊 <b>پنل وضعیت Stardown</b>\\n"
        f"<blockquote>• دانلودهای موفق این نشست: <b>{esc(str(data.get('downloads', 0)))}</b>\\n"
        f"• حالت API تلگرام: <code>{esc(str(data.get('mode', 'standard')))}</code> (سقف <code>{esc(str(data.get('limit', '50 MB')))}</code>)\\n"
        f"• دانلود خودکار در گروه: <b>{esc(str(data.get('group', 'فعال')))}</b>\\n"
        f"• حداکثر دانلود همزمان: <code>{esc(str(data.get('concurrency', 3)))}</code>\\n"
        f"• پروکسی تلگرام: <b>{esc(str(data.get('tg_proxy', 'مستقیم')))}</b>\\n"
        f"• پروکسی دانلودر: <b>{esc(str(data.get('dl_proxy', 'مستقیم')))}</b></blockquote>"
    )


def render_help_fallback_html(data: dict[str, Any]) -> str:
    admin_hint = esc(str(data.get("admin_hint", "")))
    text = (
        "📘 <b>راهنمای استفاده از Stardown</b>\\n\\n"
        "<blockquote><b>۱. در چت خصوصی:</b>\\n"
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
from telegram.error import BadRequest, Forbidden, TelegramError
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
    is_unsupported_media_error,
    sanitize_user_error,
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
    "1080": "1080p Full HD",
    "720": "720p HD",
    "480": "480p کم‌حجم",
    "audio": "فقط صدا",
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

    def _is_admin(self, user_id: int) -> bool:
        return user_id in self.settings.admin_ids

    def _is_authorized(self, user_id: int) -> bool:
        if self.settings.access_policy != "whitelist":
            return True
        return user_id in self.settings.admin_ids or user_id in self.settings.allowed_ids

    async def _post_init(self, app: Application) -> None:
        try:
            me = await app.bot.get_me()
            self.bot_username = me.username or ""
            await app.bot.set_my_commands(
                [
                    BotCommand("start", "شروع و معرفی Stardown"),
                    BotCommand("help", "راهنمای استفاده در چت خصوصی و گروه"),
                    BotCommand("stats", "آمار و وضعیت سرور (ادمین)"),
                ]
            )
        except TelegramError as exc:
            logger.debug("post_init skipped: %s", exc)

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
                f"برای استفاده از <b>Stardown</b> ابتدا در کانال {esc(channel)} عضو شوید و سپس لینک خود را دوباره بفرستید.",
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

        data = {
            "limit": f"{self.settings.max_file_size_mb} MB",
            "group": "فعال" if self.settings.group_auto_download else "غیرفعال",
            "audio": f"{self.settings.audio_format.upper()}",
            "mode": "۲ گیگابایتی" if self.settings.bot_api_mode == "local_api" else "سریع",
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
            admin_hint = "دستورات ادمین: /stats · /group · /allow <id> · /update_core"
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
            "mode": "Local 2GB" if self.settings.bot_api_mode == "local_api" else "Standard",
            "limit": f"{self.settings.max_file_size_mb} MB",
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
        if arg in {"on", "enable", "true"}:
            self.settings.group_auto_download = True
        elif arg in {"off", "disable", "false"}:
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
            await update.effective_message.reply_text("فرمت صحیح: <code>/allow 123456789</code>", parse_mode=ParseMode.HTML)
            return
        uid = int(context.args[0])
        self.settings.allowed_ids.add(uid)
        await update.effective_message.reply_text(
            f"کاربر <code>{uid}</code> به لیست مجاز اضافه شد.",
            parse_mode=ParseMode.HTML,
        )

    async def cmd_update_core(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            await update.effective_message.reply_text("این دستور فقط برای ادمین بات فعال است.")
            return
        status_msg = await update.effective_message.reply_text("⏳ در حال بروزرسانی هسته دانلود Stardown...")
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
            await status_msg.edit_text("✅ هسته دانلود Stardown با موفقیت به آخرین نسخه بروزرسانی شد.")
        else:
            err_tail = stderr.decode("utf-8", errors="ignore")[-200:]
            await status_msg.edit_text(f"⚠️ بروزرسانی با خطا مواجه شد:\\n{esc(err_tail)}", parse_mode=ParseMode.HTML)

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
            await msg.reply_text(
                "لطفاً یک لینک معتبر که با <code>https://</code> شروع شود ارسال کنید.",
                parse_mode=ParseMode.HTML,
            )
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
        mins, secs = divmod(info.duration, 60)
        dur_text = f"{mins:02d}:{secs:02d}" if info.duration else "نامشخص"

        keyboard = InlineKeyboardMarkup(
            [
                [InlineKeyboardButton("⚡ دانلود فوری (بهترین کیفیت)", callback_data=f"dl:{req_id}:best")],
                [
                    InlineKeyboardButton("🎬 1080p Full HD", callback_data=f"dl:{req_id}:1080"),
                    InlineKeyboardButton("🎬 720p HD", callback_data=f"dl:{req_id}:720"),
                ],
                [
                    InlineKeyboardButton("📱 480p کم‌حجم", callback_data=f"dl:{req_id}:480"),
                    InlineKeyboardButton(
                        f"🎵 فقط صدا ({self.settings.audio_format.upper()})",
                        callback_data=f"dl:{req_id}:audio",
                    ),
                ],
                [InlineKeyboardButton("✖️ لغو", callback_data=f"cancel:{req_id}")],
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
        quality_label = QUALITY_LABELS.get(preset, preset)
        if preset == "audio":
            quality_label = f"صدا ({self.settings.audio_format.upper()})"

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

        async def _on_progress(stage: str, pct: float, speed: str, eta: str, size_text: str) -> None:
            detail = (
                "در حال دریافت فایل از سرور مبدأ..."
                if stage == "downloading"
                else "در حال ادغام و بهینه‌سازی فایل..."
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
                        f"حجم فایل ({size_text}) از سقف مجاز ({self.settings.max_file_size_mb} MB) بیشتر است. "
                        "کیفیت پایین‌تری انتخاب کنید."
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

            await bot.send_chat_action(
                chat_id=chat_id,
                action=ChatAction.UPLOAD_AUDIO if result.is_audio else ChatAction.UPLOAD_VIDEO,
            )

            caption = f"✨ <b>{esc(result.title)}</b>\\n\\n⚡ <b>Stardown</b>"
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
                    )

            self.total_downloads += 1
            if delete_status_on_done:
                await self.widgets.delete(bot, status_handle)
            else:
                done_data = {
                    "stage": "done",
                    "title": result.title,
                    "quality": quality_label,
                    "pct": 100,
                    "speed": "—",
                    "eta": "00:00",
                    "size": size_text,
                    "detail": "فایل با موفقیت ارسال شد.",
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
            if result:
                self.extractor.cleanup(result.work_dir)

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
            .pool_timeout(30)
            .read_timeout(120)
            .write_timeout(120)
            .post_init(self._post_init)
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
