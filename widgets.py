"""Modern Telegram Bot API Widgets (sendWidget / editMessageWidgetData) with 100% Persian UI & HTML fallback.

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
    "function fa(s){return String(s).replace(/\d/g,function(d){return '۰۱۲۳۴۵۶۷۸۹'[d];});}"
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
    return "\n".join(lines)


def render_welcome_fallback_html(data: dict[str, Any]) -> str:
    limit = esc(str(data.get("limit", "۵۰ مگابایت")))
    grp = esc(str(data.get("group", "فعال")))
    aud = esc(str(data.get("audio", "صوت باکیفیت")))
    return (
        "✨ <b>به دانلودر هوشمند استارداون خوش آمدید</b>\n\n"
        "<blockquote>دانلود فوق‌سریع ویدئو، ریلز، استوری و موزیک از یوتیوب، اینستاگرام، تیک‌تاک، ایکس، آپارات، ساندکلود و بیش از ۱۰۰۰ سایت دیگر.\n\n"
        f"• سقف حجم فایل: <b>{limit}</b>\n"
        f"• دانلود خودکار در گروه‌ها: <b>{grp}</b>\n"
        f"• فرمت استخراج صدا: <b>{aud}</b></blockquote>\n"
        "لینک خود را مستقیم ارسال کنید یا بات را به گروه خود اضافه نمایید."
    )


def render_media_preview_fallback_html(data: dict[str, Any]) -> str:
    title = esc(str(data.get("title", "رسانه")))
    platform = esc(str(data.get("platform", "رسانه آنلاین")))
    uploader = esc(str(data.get("uploader", "نامشخص")))
    duration = esc(str(data.get("duration", "نامشخص")))
    return (
        f"🎬 <b>{title}</b>\n"
        f"<blockquote>منبع: <b>{platform}</b> · سازنده: <b>{uploader}</b>\n"
        f"مدت زمان: <b>{duration}</b></blockquote>\n"
        "کیفیت یا فرمت مورد نظر خود را انتخاب کنید:"
    )


def render_stats_fallback_html(data: dict[str, Any]) -> str:
    return (
        "📊 <b>پنل وضعیت استارداون</b>\n"
        f"<blockquote>• دانلودهای موفق این نشست: <b>{esc(fa_num(data.get('downloads', 0)))}</b>\n"
        f"• حالت اتصال تلگرام: <b>{esc(str(data.get('mode', 'استاندارد')))}</b> (سقف <b>{esc(str(data.get('limit', '۵۰ مگابایت')))}</b>)\n"
        f"• دانلود خودکار در گروه: <b>{esc(str(data.get('group', 'فعال')))}</b>\n"
        f"• حداکثر دانلود همزمان: <b>{esc(fa_num(data.get('concurrency', 3)))}</b>\n"
        f"• اتصال تلگرام: <b>{esc(str(data.get('tg_proxy', 'مستقیم')))}</b>\n"
        f"• اتصال دانلودر: <b>{esc(str(data.get('dl_proxy', 'مستقیم')))}</b></blockquote>"
    )


def render_help_fallback_html(data: dict[str, Any]) -> str:
    admin_hint = esc(str(data.get("admin_hint", "")))
    text = (
        "📘 <b>راهنمای استفاده از استارداون</b>\n\n"
        "<blockquote><b>۱. در گفتگوی خصوصی:</b>\n"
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
