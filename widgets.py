"""Telegram Bot API Widget builders (sendWidget / editMessageWidgetData) with rich HTML fallback.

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
    return "\n".join(lines)


def render_welcome_fallback_html(data: dict[str, Any]) -> str:
    limit = esc(str(data.get("limit", "50 MB")))
    grp = esc(str(data.get("group", "فعال")))
    aud = esc(str(data.get("audio", "MP3")))
    return (
        "✨ <b>به بات دانلودر Stardown خوش آمدید</b>\n\n"
        "<blockquote>دانلود سریع ویدئو، ریلز، استوری و موزیک از یوتیوب، اینستاگرام، تیک‌تاک، ایکس، آپارات، ساندکلود و بیش از ۱۰۰۰ سایت دیگر.\n\n"
        f"• سقف حجم فایل: <code>{limit}</code>\n"
        f"• دانلود خودکار در گروه‌ها: <b>{grp}</b>\n"
        f"• فرمت استخراج صدا: <code>{aud}</code></blockquote>\n"
        "لینک خود را مستقیم ارسال کنید یا Stardown را به گروه خود اضافه نمایید."
    )


def render_media_preview_fallback_html(data: dict[str, Any]) -> str:
    title = esc(str(data.get("title", "رسانه")))
    platform = esc(str(data.get("platform", "Media")))
    uploader = esc(str(data.get("uploader", "نامشخص")))
    duration = esc(str(data.get("duration", "نامشخص")))
    return (
        f"🎬 <b>{title}</b>\n"
        f"<blockquote>منبع: <code>{platform}</code> · سازنده: <b>{uploader}</b>\n"
        f"مدت زمان: <code>{duration}</code></blockquote>\n"
        "کیفیت یا فرمت مورد نظر خود را انتخاب کنید:"
    )


def render_stats_fallback_html(data: dict[str, Any]) -> str:
    return (
        "📊 <b>پنل وضعیت Stardown</b>\n"
        f"<blockquote>• دانلودهای موفق این نشست: <b>{esc(str(data.get('downloads', 0)))}</b>\n"
        f"• حالت API تلگرام: <code>{esc(str(data.get('mode', 'standard')))}</code> (سقف <code>{esc(str(data.get('limit', '50 MB')))}</code>)\n"
        f"• دانلود خودکار در گروه: <b>{esc(str(data.get('group', 'فعال')))}</b>\n"
        f"• حداکثر دانلود همزمان: <code>{esc(str(data.get('concurrency', 3)))}</code>\n"
        f"• پروکسی تلگرام: <b>{esc(str(data.get('tg_proxy', 'مستقیم')))}</b>\n"
        f"• پروکسی دانلودر: <b>{esc(str(data.get('dl_proxy', 'مستقیم')))}</b></blockquote>"
    )


def render_help_fallback_html(data: dict[str, Any]) -> str:
    admin_hint = esc(str(data.get("admin_hint", "")))
    text = (
        "📘 <b>راهنمای استفاده از Stardown</b>\n\n"
        "<blockquote><b>۱. در چت خصوصی:</b>\n"
        "لینک هر ویدئو یا فایل صوتی را بفرستید و کیفیت دلخواه را انتخاب کنید.\n\n"
        "<b>۲. در گروه‌ها (دانلود خودکار):</b>\n"
        "بات را به گروه اضافه کنید تا هر لینکی که در گروه ارسال می‌شود به‌صورت خودکار با بهترین کیفیت دانلود و ارسال شود.</blockquote>"
    )
    if admin_hint:
        text += f"\n{admin_hint}"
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
