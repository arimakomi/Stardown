"""Modern Telegram Bot API Widgets (sendWidget / editMessageWidgetData) & Rich Persian Message Cards.

Reference: https://core.telegram.org/bots/api#widget
All widget cards are RTL, self-contained HTML/CSS/JS documents themed dynamically per stage,
kept well below Telegram's 32KB uncompressed / 4KB compressed limits.
"""

from __future__ import annotations

import asyncio
import html as html_lib
import json
import logging
import time
from dataclasses import dataclass
from typing import Any

from telegram import Bot, InlineKeyboardMarkup
from telegram.constants import ParseMode
from telegram.error import BadRequest, RetryAfter, TelegramError

logger = logging.getLogger("stardown.widgets")

_PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def fa_num(value: str | int | float) -> str:
    return str(value).translate(_PERSIAN_DIGITS)


_SHARED_CSS = (
    "*{box-sizing:border-box}"
    "body{margin:0;padding:10px;direction:rtl;"
    "font-family:'Vazirmatn',-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,sans-serif;"
    "color:var(--tg-theme-text-color,#0f172a);background:transparent;line-height:1.5}"
    ".shell{--ac:var(--tg-theme-button-color,#0ea5e9);--ac2:#38bdf8;"
    "position:relative;overflow:hidden;border-radius:18px;padding:15px 14px 13px;"
    "background:linear-gradient(155deg,color-mix(in srgb,var(--ac) 14%,var(--tg-theme-bg-color,#fff)),"
    "var(--tg-theme-bg-color,#fff) 60%);"
    "border:1px solid color-mix(in srgb,var(--ac) 30%,transparent);"
    "box-shadow:0 6px 20px color-mix(in srgb,var(--ac) 10%,transparent);"
    "display:flex;flex-direction:column;gap:11px}"
    ".shell::before{content:'';position:absolute;top:0;left:0;right:0;height:3px;"
    "background:linear-gradient(90deg,var(--ac),var(--ac2))}"
    ".shell[data-st=probing]{--ac:#6366f1;--ac2:#818cf8}"
    ".shell[data-st=downloading]{--ac:#0ea5e9;--ac2:#22d3ee}"
    ".shell[data-st=processing]{--ac:#f59e0b;--ac2:#fb923c}"
    ".shell[data-st=uploading]{--ac:#8b5cf6;--ac2:#ec4899}"
    ".shell[data-st=done]{--ac:#10b981;--ac2:#34d399}"
    ".shell[data-st=error]{--ac:#ef4444;--ac2:#f87171}"
    ".head{display:flex;align-items:center;justify-content:space-between;gap:8px}"
    ".brand{display:flex;align-items:center;gap:9px;font-size:14px;font-weight:800}"
    ".ico{width:32px;height:32px;border-radius:11px;display:flex;align-items:center;justify-content:center;"
    "background:linear-gradient(135deg,var(--ac),var(--ac2));color:#fff;flex-shrink:0;"
    "box-shadow:0 4px 12px color-mix(in srgb,var(--ac) 35%,transparent)}"
    ".pill{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;"
    "background:color-mix(in srgb,var(--ac) 15%,transparent);color:var(--ac)}"
    ".pulse{width:6px;height:6px;border-radius:99px;background:currentColor;animation:pu 1.3s infinite}"
    "@keyframes pu{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.3;transform:scale(.7)}}"
    ".ttl{font-size:13.5px;font-weight:800;margin:0;word-break:break-word}"
    ".sub{font-size:11.8px;color:var(--tg-theme-hint-color,#64748b);margin:0}"
    ".grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
    ".g3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}"
    ".tile{background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12));"
    "border:1px solid color-mix(in srgb,var(--ac) 16%,transparent);"
    "border-radius:12px;padding:8px 10px}"
    ".k{font-size:10px;color:var(--tg-theme-hint-color,#64748b);font-weight:600}"
    ".v{font-size:12.5px;font-weight:800;margin-top:2px;font-variant-numeric:tabular-nums}"
    ".steps{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}"
    ".st{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 3px;border-radius:10px;"
    "font-size:10px;font-weight:700;color:var(--tg-theme-hint-color,#64748b);"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.12))}"
    ".st b{width:18px;height:18px;border-radius:99px;display:flex;align-items:center;justify-content:center;"
    "font-size:10px;background:rgba(148,163,184,.22)}"
    ".st.act{background:color-mix(in srgb,var(--ac) 17%,transparent);color:var(--ac);"
    "box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ac) 48%,transparent)}"
    ".st.act b{background:var(--ac);color:#fff}"
    ".st.ok{background:rgba(16,185,129,.14);color:#10b981}"
    ".st.ok b{background:#10b981;color:#fff}"
    ".track{width:100%;height:11px;border-radius:99px;overflow:hidden;"
    "background:var(--tg-theme-secondary-bg-color,rgba(148,163,184,.2))}"
    ".bar{height:100%;width:0%;border-radius:99px;"
    "background:linear-gradient(90deg,var(--ac),var(--ac2),var(--ac));"
    "background-size:200% 100%;animation:sh 1.6s linear infinite;transition:width .35s ease}"
    ".shell[data-st=processing] .bar{background:repeating-linear-gradient(-45deg,var(--ac) 0 10px,var(--ac2) 10px 20px);"
    "background-size:28px 28px;animation:sp .8s linear infinite}"
    ".shell[data-st=done] .bar,.shell[data-st=error] .bar{background:linear-gradient(90deg,var(--ac),var(--ac2));animation:none}"
    "@keyframes sh{0%{background-position:200% 0}100%{background-position:-200% 0}}"
    "@keyframes sp{0%{background-position:0 0}100%{background-position:28px 0}}"
    ".row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px}"
    ".pct{font-size:14px;font-weight:900;font-variant-numeric:tabular-nums;color:var(--ac)}"
    ".foot{font-size:11px;color:var(--tg-theme-hint-color,#64748b);"
    "border-top:1px dashed color-mix(in srgb,var(--tg-theme-hint-color,#94a3b8) 25%,transparent);padding-top:8px}"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='downloading'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_BOLT}</span><span>دانلودر هوشمند اِستارداون</span></div>"
    "<span class='pill'><span class='pulse'></span><span id='mode'>آماده دریافت</span></span></div>"
    "<p class='sub'>دریافت فوق‌سریع ویدئو، ریلز، استوری و موزیک از بیش از ۱۰۰۰ شبکه اجتماعی و وب‌سایت.</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سقف حجم فایل</div><div class='v' id='lim'>۵۰ مگابایت</div></div>"
    "<div class='tile'><div class='k'>دانلود خودکار گروه</div><div class='v' id='grp'>فعال</div></div>"
    "<div class='tile'><div class='k'>حداکثر کیفیت</div><div class='v'>تا ۴کی الترا</div></div>"
    "<div class='tile'><div class='k'>فرمت صوتی</div><div class='v' id='aud'>صوت باکیفیت</div></div>"
    "</div>"
    "<div class='foot'>کافیست لینک بفرستید یا بات را به گروه اضافه کنید تا لینک‌ها خودکار دانلود شوند.</div>"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='probing'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_MEDIA}</span><span>مشخصات رسانه</span></div>"
    "<span class='pill' id='plat'>رسانه آنلاین</span></div>"
    "<p class='ttl' id='ttl'>...</p>"
    "<div class='grid'>"
    "<div class='tile'><div class='k'>سازنده / کانال</div><div class='v' id='up'>—</div></div>"
    "<div class='tile'><div class='k'>مدت زمان</div><div class='v' id='dur'>—</div></div>"
    "<div class='tile'><div class='k'>بالاترین کیفیت</div><div class='v' id='res'>خودکار</div></div>"
    "<div class='tile'><div class='k'>بازدید / حجم تقریبی</div><div class='v' id='meta'>—</div></div>"
    "</div>"
    "<div class='foot'>کیفیت یا فرمت دلخواهت رو از دکمه‌های زیر انتخاب کن:</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();"
    "document.getElementById('ttl').textContent=d.title||'رسانه آماده دانلود';"
    "document.getElementById('plat').textContent=d.platform||'رسانه آنلاین';"
    "document.getElementById('up').textContent=d.uploader||'نامشخص';"
    "document.getElementById('dur').textContent=d.duration||'نامشخص';"
    "document.getElementById('res').textContent=d.resolution||'بهترین کیفیت';"
    "document.getElementById('meta').textContent=d.meta||d.est_size||'آماده دریافت';});"
    "</script></body></html>"
)

PROBE_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' id='sh' data-st='probing'>"
    "<div class='head'><div class='brand'><span class='ico'>"
    "<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/></svg>"
    "</span><span id='hdr'>در حال شناسایی کیفیت‌ها...</span></div>"
    "<span class='pill'><span class='pulse' id='dot'></span><span id='badge'>اسکن لینک</span></span></div>"
    "<p class='ttl' id='ttl'>در حال دریافت لیست کیفیت‌ها و فرمت‌های موجود...</p>"
    "<div class='foot' id='det'>لطفاً چند لحظه صبر کنید تا گزینه‌های انتخاب کیفیت آماده شوند.</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();var err=d.status==='error';"
    "document.getElementById('sh').setAttribute('data-st',err?'error':'probing');"
    "document.getElementById('hdr').textContent=err?'عدم شناسایی کیفیت‌ها':'در حال شناسایی کیفیت‌ها...';"
    "document.getElementById('badge').textContent=err?'ناموفق':'اسکن لینک';"
    "document.getElementById('dot').style.display=err?'none':'inline-block';"
    "if(d.title)document.getElementById('ttl').textContent=d.title;"
    "if(d.detail)document.getElementById('det').textContent=d.detail;});"
    "</script></body></html>"
)

PROGRESS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' id='sh' data-st='probing'>"
    f"<div class='head'><div class='brand'><span class='ico' id='ic'>{_SVG_DL}</span><span id='hdr'>تحلیل لینک</span></div>"
    "<span class='pill'><span class='pulse' id='dot'></span><span id='qual'>بهترین کیفیت</span></span></div>"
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
    "<div class='tile'><div class='k' id='k1'>سرعت دریافت</div><div class='v' id='v1'>—</div></div>"
    "<div class='tile'><div class='k' id='k2'>زمان باقی‌مانده</div><div class='v' id='v2'>—</div></div>"
    "</div>"
    "<div class='foot' id='ft'>حجم فایل: —</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "var ORD={probing:0,downloading:1,processing:2,uploading:3,done:4,error:-1};"
    "var LBL={probing:'اسکن و تحلیل لینک',downloading:'در حال دانلود پرسرعت',processing:'پردازش و بهینه‌سازی',"
    "uploading:'در حال ارسال به تلگرام',done:'ارسال با موفقیت تکمیل شد',error:'خطا در عملیات'};"
    "var ICO={"
    "probing:\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><circle cx='11' cy='11' r='7'/><path d='m20 20-3.5-3.5'/></svg>\","
    "downloading:\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><path d='M12 3v12m0 0-4-4m4 4 4-4M4 19h16'/></svg>\","
    "processing:\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2'><circle cx='12' cy='12' r='3'/><path d='M12 2v3m0 14v3M4.9 4.9l2.1 2.1m10 10 2.1 2.1M2 12h3m14 0h3M4.9 19.1 7 17m10-10 2.1-2.1'/></svg>\","
    "uploading:\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><path d='M12 21V9m0 0-4 4m4-4 4 4M4 5h16'/></svg>\","
    "done:\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.5'><path d='m5 13 4 4L19 7'/></svg>\","
    "error:\"<svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.3'><circle cx='12' cy='12' r='9'/><path d='M12 8v5m0 3h.01'/></svg>\"};"
    "bind(function(){var d=readData();var st=d.stage||'probing';var idx=ORD[st];if(idx===undefined)idx=0;"
    "document.getElementById('sh').setAttribute('data-st',st);"
    "document.getElementById('ic').innerHTML=ICO[st]||ICO.downloading;"
    "document.getElementById('hdr').textContent=LBL[st]||'در حال پردازش';"
    "document.getElementById('ttl').textContent=d.title||'در حال بررسی لینک...';"
    "document.getElementById('qual').textContent=d.quality||'بهترین کیفیت';"
    "document.getElementById('det').textContent=d.detail||'';"
    "var p=Math.max(0,Math.min(100,Number(d.pct||0)));"
    "document.getElementById('pct').textContent=fa(Math.round(p))+'٪';"
    "document.getElementById('bar').style.width=p+'%';"
    "document.getElementById('dot').style.display=(st==='done'||st==='error')?'none':'inline-block';"
    "var k1='سرعت دریافت',v1=d.speed||'—',k2='زمان باقی‌مانده',v2=d.eta||'—',ft='حجم فایل: '+(d.size||'—');"
    "if(st==='probing'){k1='عملیات';v1='استخراج کیفیت‌ها';k2='مرحله';v2='۱ از ۴';ft='در حال بررسی ساختار رسانه...';}"
    "else if(st==='downloading'&&d.downloaded&&d.downloaded!=='—'){ft='حجم دریافت‌شده: '+d.downloaded+(d.size&&d.size!=='—'?' از '+d.size:'');}"
    "else if(st==='processing'){k1='عملیات';v1='ادغام صدا و تصویر';k2='حجم فایل';v2=d.size||'—';ft='بهینه‌سازی برای پخش فوری در تلگرام';}"
    "else if(st==='uploading'){k1='مقصد ارسال';v1='سرور تلگرام';k2='حجم ارسالی';v2=d.size||'—';ft='در حال انتقال امن فایل به چت شما...';}"
    "else if(st==='done'){k1='حجم نهایی';v1=d.size||'—';k2='زمان کل';v2=d.elapsed||'پاک‌سازی شد';ft='فایل ارسال و نسخه موقت سرور پاک‌سازی شد.';}"
    "else if(st==='error'){k1='وضعیت';v1='متوقف شد';k2='کیفیت';v2=d.quality||'—';ft='لطفاً لینک را بررسی کرده و دوباره تلاش کنید.';}"
    "document.getElementById('k1').textContent=k1;document.getElementById('v1').textContent=v1;"
    "document.getElementById('k2').textContent=k2;document.getElementById('v2').textContent=v2;"
    "document.getElementById('ft').textContent=ft;"
    "for(var i=0;i<4;i++){var el=document.getElementById('s'+i);"
    "el.className='st'+(st==='done'||i<idx?' ok':(i===idx?' act':''));}});"
    "</script></body></html>"
)

STATS_WIDGET_HTML = (
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>"
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='uploading'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_STAT}</span><span>پنل مدیریت اِستارداون</span></div>"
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
    f"<style>{_SHARED_CSS}</style></head><body><div class='shell' data-st='done'>"
    f"<div class='head'><div class='brand'><span class='ico'>{_SVG_HELP}</span><span>راهنمای سریع اِستارداون</span></div>"
    "<span class='pill'>چت خصوصی و گروه</span></div>"
    "<div class='tile'><div class='k'>۱. دانلود در گفتگوی خصوصی</div>"
    "<div class='sub'>لینک هر ویدئو یا فایل صوتی را بفرستید و کیفیت دلخواه (از کم‌حجم تا بهترین کیفیت یا فقط صدا) را انتخاب کنید.</div></div>"
    "<div class='tile'><div class='k'>۲. دانلود در گروه‌ها</div>"
    "<div class='sub'>بات را به گروه اضافه و ادمین کنید تا هر لینک خودکار دانلود شود، یا با دستور /dl لینک مورد نظر را دانلود کنید.</div></div>"
    "<div class='foot' id='adm'>برای شروع کافیست یک لینک ارسال کنید.</div>"
    "</div><script>"
    f"{_DATA_HELPER_JS}"
    "bind(function(){var d=readData();if(d.admin_hint)document.getElementById('adm').textContent=d.admin_hint;});"
    "</script></body></html>"
)


def esc(text: str) -> str:
    return html_lib.escape(text or "", quote=True)


def render_probe_fallback_html(data: dict[str, Any]) -> str:
    """Dedicated quality-scanning message with ZERO download progress UI."""
    if data.get("status") == "error":
        detail = esc(str(data.get("detail", "دریافت اطلاعات لینک با خطا مواجه شد.")))
        return (
            "❌ <b>عدم امکان شناسایی کیفیت‌ها</b>\n\n"
            f"<blockquote>╭ <b>خطا در بررسی لینک</b>\n"
            f"╰ ⚠️ علت: <i>{detail}</i></blockquote>"
        )
    return (
        "🔍 <b>در حال شناسایی کیفیت‌ها...</b>\n\n"
        "<blockquote>╭ <b>بررسی لینک ارسالی</b>\n"
        "├ 🎞 در حال دریافت لیست کیفیت‌ها و فرمت‌های موجود...\n"
        "╰ ⏳ لطفاً چند لحظه صبر کنید...</blockquote>"
    )


def render_progress_fallback_html(data: dict[str, Any]) -> str:
    """Render sleek, modern, stage-unique Persian progress cards with live metrics & step rail."""
    stage = str(data.get("stage", "probing"))
    pct = max(0.0, min(100.0, float(data.get("pct", 0))))
    filled = int(round(pct / 100.0 * 12))
    title = esc(str(data.get("title", "رسانه")))
    quality = esc(str(data.get("quality", "بهترین کیفیت")))
    platform = esc(str(data.get("platform", "")))
    speed = esc(str(data.get("speed", "—")))
    eta = esc(str(data.get("eta", "—")))
    size = esc(str(data.get("size", "—")))
    downloaded = esc(str(data.get("downloaded", "—")))
    elapsed = esc(str(data.get("elapsed", "")))
    detail = esc(str(data.get("detail", "")))
    pct_fa = fa_num(f"{pct:.0f}")

    if stage == "probing":
        lines = [
            "🛰 <b>در حال اسکن و تحلیل لینک...</b>",
            "<code>●━━━○━━━○━━━○</code>  <b>مرحله ۱ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            "├ 🔍 عملیات: <i>استخراج کیفیت‌ها و مشخصات رسانه...</i>",
            f"╰ ⚡️ وضعیت: <code>{pct_fa}٪</code></blockquote>",
        ]
    elif stage == "downloading":
        bar = "█" * filled + "░" * (12 - filled)
        vol = f"{downloaded} از {size}" if downloaded != "—" and size != "—" else size
        head_tag = f"  ·  <code>{platform}</code>" if platform else ""
        lines = [
            f"⚡️ <b>در حال دانلود پرسرعت...</b>{head_tag}",
            "<code>✓━━━●━━━○━━━○</code>  <b>مرحله ۲ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎯 کیفیت: <code>{quality}</code>",
            f"├ 📊 پیشرفت: <code>{bar}</code> <b>{pct_fa}٪</b>",
            f"├ 📦 حجم: <code>{vol}</code>",
            f"├ 🚀 سرعت: <code>{speed}</code>",
            f"╰ ⏳ باقی‌مانده: <code>{eta}</code></blockquote>",
        ]
    elif stage == "processing":
        lines = [
            "🎛 <b>در حال پردازش و بهینه‌سازی نهایی...</b>",
            "<code>✓━━━✓━━━●━━━○</code>  <b>مرحله ۳ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎞 کیفیت: <code>{quality}</code>  ·  📦 <code>{size}</code>",
            "├ ⚙️ عملیات: <i>ادغام صدا و تصویر + بهینه‌سازی پخش فوری</i>",
            "╰ <code>▓▓▓▓▓▓▓▓▓▓▓▓</code> <b>۱۰۰٪</b></blockquote>",
        ]
    elif stage == "uploading":
        lines = [
            "🚀 <b>در حال ارسال فایل به تلگرام...</b>",
            "<code>✓━━━✓━━━✓━━━●</code>  <b>مرحله ۴ از ۴</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎞 کیفیت: <code>{quality}</code>  ·  📦 <code>{size}</code>",
            "├ 📡 وضعیت: <i>انتقال امن فایل به گفتگوی شما...</i>",
            "╰ <code>▲▲▲▲▲▲▲▲▲▲▲▲</code> <b>در حال آپلود</b></blockquote>",
        ]
    elif stage == "done":
        time_line = f"├ ⚡️ زمان کل: <code>{elapsed}</code>" if elapsed else ""
        lines = [
            "✨ <b>دانلود و ارسال با موفقیت تکمیل شد!</b>",
            "<code>✓━━━✓━━━✓━━━✓</code>  <b>تکمیل شد</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎯 کیفیت: <code>{quality}</code>  ·  📦 <code>{size}</code>",
        ]
        if time_line:
            lines.append(time_line)
        lines.append("╰ 🧹 حافظه سرور: <i>پاک‌سازی خودکار انجام شد</i></blockquote>")
    else:
        lines = [
            "❌ <b>عملیات دانلود متوقف شد</b>",
            "",
            f"<blockquote>╭ <b>{title}</b>",
            f"├ 🎯 کیفیت: <code>{quality}</code>",
            f"╰ ⚠️ علت: <i>{detail or 'خطای نامشخص در دریافت لینک'}</i></blockquote>",
        ]

    if detail and stage not in {"downloading", "error"}:
        lines.append(f"<i>{detail}</i>")
    return "\n".join(lines)


def render_welcome_fallback_html(data: dict[str, Any]) -> str:
    limit = esc(str(data.get("limit", "۵۰ مگابایت")))
    grp = esc(str(data.get("group", "فعال")))
    aud = esc(str(data.get("audio", "صوت باکیفیت")))
    return (
        "⚡️ <b>اِستارداون · دانلودر فوق‌سریع هوشمند</b>\n"
        "<i>دریافت آنی ویدئو، ریلز، استوری و موزیک با حداکثر سرعت</i>\n\n"
        "<blockquote>╭ <b>امکانات فعال شما</b>\n"
        "├ 🚀 موتور دریافت: <b>پرسرعت چندکاناله</b>\n"
        f"├ 📦 سقف حجم فایل: <b>{limit}</b>\n"
        f"├ 👥 دانلود خودکار گروه: <b>{grp}</b>\n"
        "├ 🎬 حداکثر کیفیت: <b>تا 4K UHD</b>\n"
        f"╰ 🎧 فرمت صوتی: <b>{aud}</b></blockquote>\n\n"
        "<blockquote>🌐 <b>پشتیبانی از بیش از ۱۰۰۰ پلتفرم</b>\n"
        "یوتیوب · اینستاگرام · تیک‌تاک · ایکس · آپارات · ساندکلود · پینترست · ردیت · فیسبوک · لینک مستقیم</blockquote>\n\n"
        "👇 <b>کافیه همین الان لینک بفرستی</b> یا بات رو به گروهت اضافه کنی!"
    )


def render_media_preview_fallback_html(data: dict[str, Any]) -> str:
    title = esc(str(data.get("title", "رسانه")))
    platform = esc(str(data.get("platform", "رسانه آنلاین")))
    emoji = esc(str(data.get("emoji", "🌐")))
    uploader = esc(str(data.get("uploader", "نامشخص")))
    duration = esc(str(data.get("duration", "نامشخص")))
    resolution = esc(str(data.get("resolution", "")))
    views = esc(str(data.get("views", "")))
    likes = esc(str(data.get("likes", "")))
    upload_date = esc(str(data.get("upload_date", "")))
    est_size = esc(str(data.get("est_size", "")))

    meta_rows = [
        "╭ <b>مشخصات رسانه</b>",
        f"├ 👤 سازنده: <b>{uploader}</b>",
        f"├ ⏱ مدت زمان: <code>{duration}</code>",
    ]
    if resolution:
        meta_rows.append(f"├ 🎞 بالاترین کیفیت: <code>{resolution}</code>")
    stats_bits: list[str] = []
    if views:
        stats_bits.append(f"👁 بازدید: <code>{views}</code>")
    if likes:
        stats_bits.append(f"❤️ لایک: <code>{likes}</code>")
    if stats_bits:
        meta_rows.append("├ " + "  ·  ".join(stats_bits))
    extra_bits: list[str] = []
    if upload_date:
        extra_bits.append(f"📅 انتشار: <code>{upload_date}</code>")
    if est_size and est_size != "—":
        extra_bits.append(f"📦 تخمین حجم: <code>{est_size}</code>")
    if extra_bits:
        meta_rows.append("╰ " + "  ·  ".join(extra_bits))
    else:
        meta_rows[-1] = "╰" + meta_rows[-1][1:]

    block = "\n".join(meta_rows)
    return (
        f"{emoji} <b>{platform}</b>  •  <code>آماده دانلود</code>\n\n"
        f"🎬 <b>{title}</b>\n\n"
        f"<blockquote>{block}</blockquote>\n\n"
        "👇 <b>کیفیت یا فرمت دلخواهت رو انتخاب کن:</b>"
    )


def render_media_caption_html(
    *,
    title: str,
    platform: str,
    emoji: str,
    uploader: str,
    quality_label: str,
    duration_text: str,
    size_text: str,
    elapsed_text: str,
    bot_tag: str,
    is_audio: bool,
    is_photo: bool = False,
) -> str:
    icon = "🎵" if is_audio else ("🖼" if is_photo else "🎬")
    rows = [
        "╭ <b>جزئیات فایل دریافت‌شده</b>",
        f"├ {emoji} منبع: <b>{esc(platform)}</b>" + (f"  ·  👤 <b>{esc(uploader)}</b>" if uploader and uploader != "نامشخص" else ""),
    ]
    specs: list[str] = []
    if quality_label:
        specs.append(f"🎯 <code>{esc(quality_label)}</code>")
    if duration_text and duration_text != "نامشخص":
        specs.append(f"⏱ <code>{esc(duration_text)}</code>")
    if size_text and size_text != "—":
        specs.append(f"📦 <code>{esc(size_text)}</code>")
    if specs:
        rows.append("├ " + "  ·  ".join(specs))
    rows.append(f"╰ ⚡️ زمان دریافت: <code>{esc(elapsed_text)}</code>")
    block = "\n".join(rows)
    return f"{icon} <b>{esc(title[:200])}</b>\n\n<blockquote>{block}</blockquote>\n\n📥 {esc(bot_tag)}"


def render_stats_fallback_html(data: dict[str, Any]) -> str:
    access_line = ""
    if data.get("access"):
        access_line = f"├ 🔐 سطح دسترسی: <b>{esc(str(data['access']))}</b>\n"
    return (
        "⚙️ <b>پنل مدیریت اِستارداون (ویژه ادمین)</b>\n\n"
        "<blockquote>╭ <b>وضعیت لحظه‌ای سرور</b>\n"
        f"├ ✅ کل دانلودهای موفق: <b>{esc(fa_num(data.get('downloads', 0)))}</b>\n"
        f"├ 📡 حالت اتصال تلگرام: <b>{esc(str(data.get('mode', 'استاندارد')))}</b> (سقف <b>{esc(str(data.get('limit', '۵۰ مگابایت')))}</b>)\n"
        f"├ 👥 دانلود خودکار در گروه: <b>{esc(str(data.get('group', 'فعال')))}</b>\n"
        f"{access_line}"
        f"├ ⚡️ حداکثر دانلود همزمان: <b>{esc(fa_num(data.get('concurrency', 3)))}</b>\n"
        f"├ 🌐 اتصال تلگرام: <b>{esc(str(data.get('tg_proxy', 'مستقیم')))}</b>\n"
        f"╰ 🔀 اتصال دانلودر: <b>{esc(str(data.get('dl_proxy', 'مستقیم')))}</b></blockquote>"
    )


def render_help_fallback_html(data: dict[str, Any]) -> str:
    admin_hint = esc(str(data.get("admin_hint", "")))
    text = (
        "📘 <b>راهنمای استفاده از اِستارداون</b>\n\n"
        "<blockquote>╭ <b>۱. دانلود در گفتگوی خصوصی</b>\n"
        "├ لینک هر ویدئو، ریلز، استوری یا موزیک را بفرستید و کیفیت دلخواه را انتخاب کنید.\n"
        "╰ همچنین می‌توانید تا ۴ لینک را همزمان در یک پیام بفرستید تا یک‌جا دانلود شوند.</blockquote>\n\n"
        "<blockquote>╭ <b>۲. دانلود در گروه‌ها</b>\n"
        "├ بات را به گروه اضافه و ادمین کنید تا هر لینک خودکار با بهترین کیفیت دانلود شود.\n"
        "╰ همچنین می‌توانید با دستور <code>/dl لینک</code> یا ریپلای <code>/dl</code> روی هر پیام لینک‌دار، فایل را دریافت کنید.</blockquote>"
    )
    if admin_hint:
        text += f"\n\n<blockquote>🔐 {admin_hint}</blockquote>"
    return text


@dataclass(slots=True)
class WidgetHandle:
    chat_id: int
    message_id: int
    is_widget: bool


class WidgetMessenger:
    """Sends & updates Telegram Bot API Widgets with resilient HTML fallback and FloodWait protection."""

    def __init__(self) -> None:
        self._widget_supported: bool | None = None
        self._chat_cooldown_until: dict[int, float] = {}
        self._last_payload_hash: dict[tuple[int, int], int] = {}

    def prune_state(self) -> None:
        now = time.monotonic()
        expired = [cid for cid, until in self._chat_cooldown_until.items() if until <= now]
        for cid in expired:
            self._chat_cooldown_until.pop(cid, None)
        if len(self._last_payload_hash) > 1024:
            self._last_payload_hash.clear()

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
        message_thread_id: int | None = None,
    ) -> WidgetHandle:
        if allow_widget and self._widget_supported is not False:
            raw_json = json.dumps(data, ensure_ascii=False)
            payload: dict[str, Any] = {
                "chat_id": chat_id,
                "html": widget_html,
                "chat_data": raw_json,
            }
            if reply_markup is not None:
                payload["reply_markup"] = reply_markup.to_dict()
            if reply_to_message_id is not None:
                payload["reply_parameters"] = {"message_id": reply_to_message_id}
            if message_thread_id is not None:
                payload["message_thread_id"] = message_thread_id

            try:
                resp = await bot.do_api_request("sendWidget", api_kwargs=payload)
                if isinstance(resp, dict) and resp.get("message_id"):
                    self._widget_supported = True
                    mid = int(resp["message_id"])
                    self._last_payload_hash[(chat_id, mid)] = hash(raw_json)
                    return WidgetHandle(
                        chat_id=chat_id,
                        message_id=mid,
                        is_widget=True,
                    )
            except TelegramError as exc:
                low = str(exc).lower()
                if "method not found" in low or "unknown method" in low or "not supported" in low:
                    self._widget_supported = False
                logger.debug("sendWidget fallback to HTML card: %s", exc)
            except Exception as exc:
                logger.debug("sendWidget fallback to HTML card: %s", exc)

        send_kwargs: dict[str, Any] = {
            "chat_id": chat_id,
            "text": fallback_html,
            "parse_mode": ParseMode.HTML,
            "reply_markup": reply_markup,
            "disable_web_page_preview": True,
        }
        if reply_to_message_id is not None:
            send_kwargs["reply_to_message_id"] = reply_to_message_id
        if message_thread_id is not None:
            send_kwargs["message_thread_id"] = message_thread_id

        try:
            msg = await bot.send_message(**send_kwargs)
        except BadRequest:
            send_kwargs.pop("reply_to_message_id", None)
            try:
                msg = await bot.send_message(**send_kwargs)
            except BadRequest:
                send_kwargs.pop("message_thread_id", None)
                msg = await bot.send_message(**send_kwargs)

        self._last_payload_hash[(chat_id, msg.message_id)] = hash(fallback_html)
        return WidgetHandle(chat_id=chat_id, message_id=msg.message_id, is_widget=False)

    async def update(
        self,
        bot: Bot,
        handle: WidgetHandle,
        data: dict[str, Any],
        fallback_html: str,
        *,
        reply_markup: InlineKeyboardMarkup | None = None,
        force: bool = False,
    ) -> None:
        now = time.monotonic()
        if not force and now < self._chat_cooldown_until.get(handle.chat_id, 0.0):
            return

        key = (handle.chat_id, handle.message_id)
        if handle.is_widget:
            raw_json = json.dumps(data, ensure_ascii=False)
            h_val = hash(raw_json)
            if self._last_payload_hash.get(key) == h_val and reply_markup is None:
                return
            payload: dict[str, Any] = {
                "chat_id": handle.chat_id,
                "message_id": handle.message_id,
                "chat_data": raw_json,
            }
            for attempt in range(2 if force else 1):
                try:
                    await bot.do_api_request("editMessageWidgetData", api_kwargs=payload)
                    self._last_payload_hash[key] = h_val
                    return
                except RetryAfter as exc:
                    wait_s = float(exc.retry_after)
                    self._chat_cooldown_until[handle.chat_id] = time.monotonic() + wait_s + 0.5
                    if force and attempt == 0 and wait_s <= 2.0:
                        await asyncio.sleep(wait_s + 0.15)
                        continue
                    return
                except TelegramError as exc:
                    logger.debug("editMessageWidgetData skipped: %s", exc)
                    return

        h_val = hash(fallback_html)
        if self._last_payload_hash.get(key) == h_val and reply_markup is None:
            return
        for attempt in range(2 if force else 1):
            try:
                await bot.edit_message_text(
                    chat_id=handle.chat_id,
                    message_id=handle.message_id,
                    text=fallback_html,
                    parse_mode=ParseMode.HTML,
                    reply_markup=reply_markup,
                    disable_web_page_preview=True,
                )
                self._last_payload_hash[key] = h_val
                return
            except RetryAfter as exc:
                wait_s = float(exc.retry_after)
                self._chat_cooldown_until[handle.chat_id] = time.monotonic() + wait_s + 0.5
                if force and attempt == 0 and wait_s <= 2.0:
                    await asyncio.sleep(wait_s + 0.15)
                    continue
                return
            except TelegramError as exc:
                logger.debug("edit_message_text skipped: %s", exc)
                return

    async def delete(self, bot: Bot, handle: WidgetHandle) -> None:
        self._last_payload_hash.pop((handle.chat_id, handle.message_id), None)
        try:
            await bot.delete_message(chat_id=handle.chat_id, message_id=handle.message_id)
        except TelegramError:
            pass
