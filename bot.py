"""Stardown — Fast Universal Telegram Media Downloader Bot with Rich Persian Cards, Widgets & Group Auto-Download."""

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

URL_REGEX: Final[re.Pattern[str]] = re.compile(r"""https?://[^\s<>"']+""", re.IGNORECASE)
BARE_MEDIA_URL_REGEX: Final[re.Pattern[str]] = re.compile(
    r"""(?<![A-Za-z0-9@/._])(?:www\.)?(?:youtube\.com|youtu\.be|instagram\.com|instagr\.am|ddinstagram\.com|tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com|x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com|aparat\.com|namasha\.com|telewebion\.com|tamasha\.com|dalfak\.com|ifilo\.net|mp4\.ir|soundcloud\.com|on\.soundcloud\.com|reddit\.com|redd\.it|v\.redd\.it|pinterest\.com|pin\.it|facebook\.com|fb\.watch|vimeo\.com|twitch\.tv|clips\.twitch\.tv|dailymotion\.com|dai\.ly|threads\.net|threads\.com|bsky\.app|streamable\.com|rutube\.ru|odysee\.com|rumble\.com|kick\.com|bilibili\.com|b23\.tv|vk\.com)/[^\s<>"']+""",
    re.IGNORECASE,
)
BARE_DIRECT_FILE_REGEX: Final[re.Pattern[str]] = re.compile(
    r"""(?<![A-Za-z0-9@/._])(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,12}/[^\s<>"']+\.(?:mp4|mkv|webm|mov|m4v|avi|flv|mp3|m4a|ogg|opus|flac|wav|m3u8|mpd)(?:\?[^\s<>"']*)?""",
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
        cleaned = (raw_url or "").strip().strip("<>").rstrip(".,);!؟،'\"]")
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
                            "✅ <b>دانلود خودکار اِستارداون در گروه فعال شد!</b>\n\n"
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
                    "⚠️ <b>یک قدم تا فعال‌سازی دانلود خودکار بدون دستور <code>/dl</code>:</b>\n\n"
                    "در حال حاضر به دلیل محدودیت حریم خصوصی تلگرام برای بات‌های غیر ادمین، پیام‌های عادی گروه برای بات ارسال نمی‌شود.\n\n"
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
                        "\n\n⚠️ <b>توجه:</b> بات هنوز در این گروه <b>ادمین نیست</b> و Group Privacy روشن است؛ "
                        "تلگرام لینک‌های عادی را بدون ادمین بودن بات ارسال نمی‌کند. بات را در گروه <b>Admin</b> کنید تا بدون <code>/dl</code> خودکار دانلود کند."
                    )
                else:
                    privacy_note = "\n✅ دسترسی خواندن تمام لینک‌های گروه برقرار است (بدون نیاز به <code>/dl</code>)."
            except TelegramError:
                pass
        elif not self.can_read_all_group_messages:
            privacy_note = (
                "\n💡 نکته: برای دریافت خودکار لینک‌ها بدون <code>/dl</code>، بات را در گروه <b>ادمین</b> کنید "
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
                f"فرمت صحیح: <code>/allow 123456789</code>\nکاربران مجاز فعلی: {allowed_list}",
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
                "✅ هسته دانلود اِستارداون با موفقیت به آخرین نسخه بروزرسانی شد.\n"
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
        base = re.sub(r"^(https?://)localhost(?=[:/]|$)", r"\g<1>127.0.0.1", base, flags=re.IGNORECASE)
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
