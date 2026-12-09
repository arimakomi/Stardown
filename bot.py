"""Stardown — Universal Telegram Downloader Bot powered by yt-dlp."""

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

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ChatAction
from telegram.error import BadRequest, Forbidden
from telegram.ext import (
    Application,
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

from config import Settings
from downloader import StardownExtractor

logging.basicConfig(
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    level=logging.INFO,
)
logger = logging.getLogger("stardown")

URL_REGEX: Final[re.Pattern[str]] = re.compile(r"""https?://[^\s<>"']+""", re.IGNORECASE)


@dataclass(slots=True)
class PendingRequest:
    url: str
    user_id: int
    title: str


class StardownBot:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.extractor = StardownExtractor(settings)
        self.pending: dict[str, PendingRequest] = {}
        self.total_downloads = 0

    def _is_admin(self, user_id: int) -> bool:
        return user_id in self.settings.admin_ids

    def _is_authorized(self, user_id: int) -> bool:
        if self.settings.access_policy != "whitelist":
            return True
        return user_id in self.settings.admin_ids or user_id in self.settings.allowed_ids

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
            [[InlineKeyboardButton("عضویت در کانال", url=f"https://t.me/{channel.lstrip('@')}")]]
        )
        if update.effective_message:
            await update.effective_message.reply_text(
                f"برای استفاده از بات Stardown ابتدا در کانال {channel} عضو شوید و سپس لینک خود را دوباره بفرستید.",
                reply_markup=keyboard,
            )
        return False

    async def cmd_start(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_authorized(update.effective_user.id):
            await update.effective_message.reply_text("دسترسی شما به این بات محدود شده است.")
            return

        limit_text = f"{self.settings.max_file_size_mb} مگابایت"
        await update.effective_message.reply_text(
            "به بات دانلودر Stardown خوش آمدید.\n\n"
            "کافیست لینک هر ویدئو یا فایل صوتی از یوتیوب، اینستاگرام، تیک‌تاک، ایکس، آپارات، ساندکلود و بیش از ۱۰۰۰ سایت دیگر را بفرستید تا کیفیت مورد نظرتان را دانلود کنم.\n\n"
            f"سقف حجم ارسال فایل: {limit_text}\n"
            "دستور /help برای مشاهده راهنما و دستورات ادمین."
        )

    async def cmd_help(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        lines = [
            "راهنمای Stardown:",
            "1. لینک مستقیم صفحه ویدئو یا موزیک را ارسال کنید.",
            "2. کیفیت دلخواه (1080p، 720p، 480p، بهترین کیفیت یا فقط صدا) را انتخاب کنید.",
            "3. منتظر بمانید تا فایل توسط yt-dlp پردازش و ارسال شود.",
        ]
        if self._is_admin(update.effective_user.id):
            lines.extend([
                "",
                "دستورات مدیریتی ادمین:",
                "/stats — آمار دانلودها و وضعیت تنظیمات",
                "/update_ytdlp — بروزرسانی فوری yt-dlp از مخزن رسمی گیت‌هاب",
                "/allow <user_id> — افزودن کاربر به لیست مجاز",
            ])
        await update.effective_message.reply_text("\n".join(lines))

    async def cmd_stats(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            await update.effective_message.reply_text("این دستور فقط برای ادمین بات فعال است.")
            return
        await update.effective_message.reply_text(
            f"وضعیت Stardown:\n"
            f"• مجموع دانلودهای موفق این نشست: {self.total_downloads}\n"
            f"• حالت API تلگرام: {self.settings.bot_api_mode} (سقف {self.settings.max_file_size_mb} MB)\n"
            f"• دانلود همزمان مجاز: {self.settings.max_concurrent_downloads}\n"
            f"• پروکسی تلگرام: {'فعال' if self.settings.proxy_url else 'مستقیم'}\n"
            f"• پروکسی yt-dlp: {'فعال' if self.settings.effective_ytdlp_proxy else 'مستقیم'}"
        )

    async def cmd_allow(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            return
        if not context.args or not context.args[0].isdigit():
            await update.effective_message.reply_text("فرمت صحیح: /allow 123456789")
            return
        uid = int(context.args[0])
        self.settings.allowed_ids.add(uid)
        await update.effective_message.reply_text(f"کاربر {uid} به لیست مجاز Stardown اضافه شد.")

    async def cmd_update_ytdlp(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            await update.effective_message.reply_text("فقط ادمین می‌تواند yt-dlp را آپدیت کند.")
            return
        status_msg = await update.effective_message.reply_text(
            "در حال بروزرسانی yt-dlp از مخزن https://github.com/yt-dlp/yt-dlp ..."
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
            await status_msg.edit_text("موتور yt-dlp با موفقیت به آخرین نسخه گیت‌هاب بروزرسانی شد.")
        else:
            err_tail = stderr.decode("utf-8", errors="ignore")[-300:]
            await status_msg.edit_text(f"خطا در بروزرسانی yt-dlp:\n{err_tail}")

    async def handle_link(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user or not update.effective_message.text:
            return
        if not self._is_authorized(update.effective_user.id):
            await update.effective_message.reply_text("دسترسی شما به این بات محدود شده است.")
            return
        if not await self._check_force_join(update, context):
            return

        match = URL_REGEX.search(update.effective_message.text)
        if not match:
            await update.effective_message.reply_text("لطفاً یک لینک معتبر که با http:// یا https:// شروع شود ارسال کنید.")
            return

        url = match.group(0)
        wait_msg = await update.effective_message.reply_text("در حال بررسی لینک با yt-dlp...")

        try:
            info = await self.extractor.probe(url)
        except Exception as exc:
            logger.warning("Probe failed for %s: %s", url, exc)
            await wait_msg.edit_text(
                f"امکان استخراج این لینک وجود نداشت.\nجزئیات: {str(exc)[:220]}"
            )
            return

        req_id = uuid.uuid4().hex[:10]
        self.pending[req_id] = PendingRequest(url=url, user_id=update.effective_user.id, title=info.title)

        keyboard = InlineKeyboardMarkup([
            [
                InlineKeyboardButton("بهترین کیفیت (Auto)", callback_data=f"dl:{req_id}:best"),
                InlineKeyboardButton("1080p MP4", callback_data=f"dl:{req_id}:1080"),
            ],
            [
                InlineKeyboardButton("720p MP4", callback_data=f"dl:{req_id}:720"),
                InlineKeyboardButton("480p MP4", callback_data=f"dl:{req_id}:480"),
            ],
            [
                InlineKeyboardButton(f"فقط صدا ({self.settings.audio_format.upper()})", callback_data=f"dl:{req_id}:audio"),
                InlineKeyboardButton("لغو", callback_data=f"cancel:{req_id}"),
            ],
        ])

        mins, secs = divmod(info.duration, 60)
        dur_text = f"{mins:02d}:{secs:02d}" if info.duration else "نامشخص"
        await wait_msg.edit_text(
            f"عنوان: {info.title}\n"
            f"منبع: {info.extractor} · سازنده: {info.uploader}\n"
            f"مدت زمان: {dur_text}\n\n"
            "لطفاً فرمت و کیفیت مورد نظر را انتخاب کنید:",
            reply_markup=keyboard,
        )

    async def handle_callback(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        query = update.callback_query
        if not query or not query.data or not query.from_user:
            return
        await query.answer()

        parts = query.data.split(":")
        action = parts[0]
        req_id = parts[1] if len(parts) > 1 else ""
        req = self.pending.get(req_id)

        if not req:
            await query.edit_message_text("این درخواست منقضی شده است؛ لطفاً لینک را مجدداً ارسال کنید.")
            return
        if req.user_id != query.from_user.id and not self._is_admin(query.from_user.id):
            await query.answer("فقط فرستنده لینک می‌تواند کیفیت را انتخاب کند.", show_alert=True)
            return

        if action == "cancel":
            self.pending.pop(req_id, None)
            await query.edit_message_text("درخواست دانلود لغو شد.")
            return

        preset = parts[2] if len(parts) > 2 else self.settings.default_quality
        self.pending.pop(req_id, None)
        await query.edit_message_text(f"در حال دانلود «{req.title}» با کیفیت {preset}...")

        async def _progress(pct: float, speed: str, eta: str) -> None:
            filled = int(pct // 10)
            bar = "█" * filled + "░" * (10 - filled)
            try:
                await query.edit_message_text(
                    f"در حال دانلود: {req.title}\n"
                    f"[{bar}] {pct:.0f}%\n"
                    f"سرعت: {speed} · زمان باقی‌مانده: {eta}"
                )
            except BadRequest:
                pass

        result = None
        try:
            result = await self.extractor.download(req.url, preset, on_progress=_progress)
            size_mb = result.file_size_bytes / (1024 * 1024)
            if size_mb > self.settings.max_file_size_mb:
                await query.edit_message_text(
                    f"حجم فایل ({size_mb:.1f} MB) از سقف مجاز ({self.settings.max_file_size_mb} MB) بیشتر است. "
                    "کیفیت پایین‌تری انتخاب کنید یا حالت Local Bot API (۲ گیگابایت) را فعال نمایید."
                )
                return

            await query.edit_message_text(f"دانلود کامل شد ({size_mb:.1f} MB). در حال آپلود به تلگرام...")
            chat_id = query.message.chat_id if query.message else query.from_user.id
            await context.bot.send_chat_action(
                chat_id=chat_id,
                action=ChatAction.UPLOAD_AUDIO if result.is_audio else ChatAction.UPLOAD_VIDEO,
            )

            with result.file_path.open("rb") as media_fp:
                caption = f"{result.title}\nدانلود شده با Stardown"
                if result.is_audio:
                    await context.bot.send_audio(
                        chat_id=chat_id,
                        audio=media_fp,
                        title=result.title,
                        duration=result.duration or None,
                        caption=caption,
                    )
                else:
                    await context.bot.send_video(
                        chat_id=chat_id,
                        video=media_fp,
                        duration=result.duration or None,
                        width=result.width,
                        height=result.height,
                        supports_streaming=True,
                        caption=caption,
                    )

            self.total_downloads += 1
            await query.edit_message_text(f"فایل «{result.title}» با موفقیت ارسال شد.")
        except Exception as exc:
            logger.exception("Download/upload error for %s", req.url)
            await query.edit_message_text(f"خطا در دانلود یا ارسال فایل:\n{str(exc)[:260]}")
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
        builder = Application.builder().token(self.settings.bot_token)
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
        app.add_handler(CommandHandler("allow", self.cmd_allow))
        app.add_handler(CommandHandler("update_ytdlp", self.cmd_update_ytdlp))
        app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, self.handle_link))
        app.add_handler(CallbackQueryHandler(self.handle_callback))
        return app


def main() -> None:
    settings = Settings.from_env()
    bot = StardownBot(settings)
    app = bot.build_application()
    logger.info("Stardown bot is running (mode=%s, max=%dMB)", settings.bot_api_mode, settings.max_file_size_mb)
    app.run_polling(drop_pending_updates=True, bootstrap_retries=-1)


if __name__ == "__main__":
    main()
