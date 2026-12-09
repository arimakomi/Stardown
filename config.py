"""Typed configuration loader for Stardown Telegram Bot."""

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
    access_policy: str = "public"
    force_join_channel: str = ""
    group_auto_download: bool = True
    bot_api_mode: str = "standard"
    local_bot_api_url: str = ""
    max_file_size_mb: int = 50
    default_quality: str = "1080"
    audio_format: str = "mp3"
    max_concurrent_downloads: int = 3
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
            access_policy=os.getenv("ACCESS_POLICY", "public").strip().lower(),
            force_join_channel=os.getenv("FORCE_JOIN_CHANNEL", "").strip(),
            group_auto_download=_parse_bool(os.getenv("GROUP_AUTO_DOWNLOAD", "true"), default=True),
            bot_api_mode=os.getenv("BOT_API_MODE", "standard").strip().lower(),
            local_bot_api_url=os.getenv("LOCAL_BOT_API_URL", "").strip(),
            max_file_size_mb=int(os.getenv("MAX_FILE_SIZE_MB", "50")),
            default_quality=os.getenv("DEFAULT_QUALITY", "1080").strip(),
            audio_format=os.getenv("AUDIO_FORMAT", "mp3").strip().lower(),
            max_concurrent_downloads=max(1, int(os.getenv("MAX_CONCURRENT_DOWNLOADS", "3"))),
            proxy_url=os.getenv("PROXY_URL", "").strip(),
            ytdlp_proxy_url=os.getenv("YTDLP_PROXY_URL", "").strip(),
            cookies_file=cookies_file,
            state_file=state_file,
            download_dir=download_dir,
        )
