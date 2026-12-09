"""Stardown — Fast Universal Telegram Media Downloader Bot with Native Widgets & Group Auto-Download."""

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

URL_REGEX: Final[re.Pattern[str]] = re.compile(r"""https?://[^\s<>"']+""", re.IGNORECASE)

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
                "✅ هسته دانلود استارداون با موفقیت به آخرین نسخه بروزرسانی شد.\n"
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
            caption = f"{icon} <b>{esc(result.title[:220])}</b>\n\n📥 {esc(bot_tag)}"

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
