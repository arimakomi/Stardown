<div align="center">

# Stardown

**بات تلگرام دانلودر همه‌کاره مبتنی بر [yt-dlp](https://github.com/yt-dlp/yt-dlp) با نصب تک‌دستوره، سرویس systemd و ابزار CLI حرفه‌ای**

*Universal Telegram Media Downloader Bot powered by `yt-dlp` with one-command Linux installer & full CLI manager.*

[![Engine: yt-dlp](https://img.shields.io/badge/Engine-yt--dlp-0284c7?style=flat-square)](https://github.com/yt-dlp/yt-dlp)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-3776ab?style=flat-square)](https://www.python.org/)
[![Telegram Bot API](https://img.shields.io/badge/Telegram-Bot%20API%20%7C%202GB%20Local-26A5E4?style=flat-square)](https://core.telegram.org/bots/api)
[![Linux & Docker](https://img.shields.io/badge/Deploy-Linux%20systemd%20%7C%20Docker-0f172a?style=flat-square)](#-نصب-تکدستوره-از-گیتهاب-لینوکس)

</div>

---

## قابلیت‌های کلیدی (Features)

| قابلیت | توضیحات فنی |
| :--- | :--- |
| **پشتیبانی از ۱۰۰۰+ سایت** | دانلود از یوتیوب (4K/Shorts)، اینستاگرام (ریلز/پست/استوری)، تیک‌تاک (بدون واترمارک)، ایکس/توییتر، آپارات، ساندکلود، ردیت، پینترست، ویمیو، فیسبوک، توییچ و لینک‌های مستقیم/HLS |
| **دانلود خودکار و سریع در گروه** | با عضویت بات در گروه‌ها و سوپرگروه‌ها، هر لینک رسانه به‌صورت خودکار با **بهترین کیفیت** در یک مرحله (تک‌پاس) دانلود و ریپلای می‌شود؛ پیام وضعیت پس از ارسال پاک شده و پیام‌های معمولی نادیده گرفته می‌شوند |
| **رابط کاربری Widget تلگرام** | پشتیبانی از **Telegram Bot API Native Widgets** (`sendWidget` / `editMessageWidgetData`) برای نمایش کارت خوش‌آمدگویی، پیش‌نمایش رسانه، آمار و نوار پیشرفت ۴ مرحله‌ای زنده، همراه با Fallback خودکار HTML برای گروه‌ها و کلاینت‌های قدیمی |
| **سرعت بالا و همزمانی واقعی** | کش هوشمند استخراج لینک (شروع دانلود در کمتر از ۲۰ میلی‌ثانیه بدون استخراج مجدد)، دانلود موازی ۱۶ کاناله صدا و تصویر با `aria2c`، شتاب‌دهنده `uvloop` در لینوکس و آپلود استریم مستقیم با `libcurl` |
| **حالت استاندارد و ۲ گیگابایتی** | پشتیبانی از API استاندارد تلگرام (تا ۵۰ مگابایت) و حالت `Local Bot API` (تا ۲ گیگابایت) با Fallback خودکار در صورت خاموش بودن پورت ۸۰۸۱ |
| **نصاب تک‌دستوره و آپدیتر سریع** | نصب خودکار تمام پیش‌نیازها و سرویس `systemd`، به‌علاوه لینک آپدیت سریع `update.sh` با بکاپ خودکار و مهاجرت تنظیمات |
| **ابزار خط فرمان `stardown`** | منوی تعاملی، عیب‌یابی ۹ موردی (`doctor`)، پروکسی اختصاصی `yt-dlp` و تلگرام، مدیریت حالت گروه (`group`)، کوکی، پشتیبان‌گیری و بروزرسانی تک‌دستوره |

---

## نصب تک‌دستوره از گیت‌هاب (لینوکس)

روی هر سرور لینوکس (**Ubuntu / Debian / CentOS / Rocky / Fedora / Arch / Alpine**) کافیست یکی از دستورات زیر را اجرا کنید:

**با `curl` (پیشنهادی):**

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/install.sh)
```

**با `wget`:**

```bash
bash <(wget -qO- https://raw.githubusercontent.com/arimakomi/Stardown/main/install.sh)
```

### نصاب دقیقاً چه کارهایی انجام می‌دهد؟

1. بررسی دسترسی `root/sudo` و نصب خودکار پیش‌نیازهای سیستم (`python3`، `python3-venv`، `ffmpeg`، `git`، `curl`، `jq`).
2. کلون مخزن **arimakomi/Stardown** (شاخه `main`) در مسیر `/opt/stardown` با پشتیبانی از مخازن Public و Private.
3. ساخت محیط ایزوله پایتون (`.venv`) و نصب مستقیم آخرین نسخه **yt-dlp** از `https://github.com/yt-dlp/yt-dlp.git`.
4. دریافت تعاملی پیش‌نیازهای تلگرام (پروکسی اختیاری، `BOT_TOKEN` با تست زنده `getMe`، آیدی عددی ادمین‌ها، کانال عضویت اجباری و حالت 50MB) و ذخیره امن در `/opt/stardown/.env` با سطح دسترسی `chmod 600`.
5. ساخت و فعال‌سازی سرویس دائمی `stardown.service`، تنظیم Cron روزانه آپدیت `yt-dlp` و نصب ابزار CLI در `/usr/local/bin/stardown`.

---

## آپدیت سریع نسخه‌های قدیمی (Quick Updater)

اگر نسخه قدیمی Stardown روی سرور شما نصب است (حتی اگر ابزار CLI جدید را نداشته باشد یا بدون git نصب شده باشد)، با یک دستور به‌صورت ایمن به آخرین نسخه ارتقا دهید:

**با `curl` (پیشنهادی):**

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh)
```

**با `wget`:**

```bash
bash <(wget -qO- https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh)
```

**سوییچ‌های کاربردی `update.sh`:**
- پیش‌نمایش بدون تغییر فایل‌ها: `bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh) --dry-run`
- آپدیت سریع فقط `yt-dlp`: `bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh) --ytdlp-only`
- مسیر نصب سفارشی: `bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh) --dir /custom/path`

> آپدیتر پیش از هر تغییر، بکاپ امن (`chmod 600`) از `.env` و `cookies.txt` در `/var/backups/stardown/` می‌گیرد، متغیرهای جدید `.env` را بدون پاک کردن توکن فعلی اضافه می‌کند، `yt-dlp` و ابزار `stardown` CLI را بروزرسانی کرده و سرویس را ری‌استارت می‌کند.

---

## پیش‌نیازهای تلگرام و گیت‌هاب (Prerequisites)

پیش از اجرای دستور نصب، موارد زیر را آماده داشته باشید:

1. **توکن بات تلگرام (`BOT_TOKEN`)**: به [@BotFather](https://t.me/BotFather) پیام دهید، دستور `/newbot` را بزنید، نام **Stardown** را انتخاب کرده و توکن دریافتی را ذخیره کنید.
2. **آیدی عددی ادمین (`ADMIN_IDS`)**: به [@userinfobot](https://t.me/userinfobot) پیام دهید تا آیدی عددی خود را برای دسترسی به دستورات مدیریتی دریافت کنید.
3. **اختیاری — حالت فایل تا ۲ گیگابایت**: برای ارسال فایل‌های حجیم‌تر از ۵۰ مگابایت، `API_ID` و `API_HASH` خود را از [my.telegram.org](https://my.telegram.org) بگیرید و از بخش Docker زیر استفاده کنید.
4. **اختیاری — کوکی مرورگر (`cookies.txt`)**: برای دانلود استوری اینستاگرام یا رفع محدودیت «Sign in to confirm you're not a bot» در یوتیوب، کوکی‌ها را با فرمت Netscape خروجی گرفته و با `stardown cookies import` وارد کنید.

---

## مرجع کامل ابزار خط فرمان (Stardown CLI)

پس از نصب، با اجرای دستور `stardown` بدون آرگومان **منوی تعاملی مدیریت سرور** باز می‌شود. همچنین تمام دستورات زیر به‌صورت مستقیم قابل اجرا هستند:

| دستور CLI | عملکرد |
| :--- | :--- |
| `stardown` یا `stardown menu` | باز کردن منوی تعاملی مدیریت سرور و زیرمنوی کامل تنظیمات |
| `stardown settings` | نمایش کامل تنظیمات فعال سرور (با مخفی‌سازی امن توکن) |
| `stardown doctor` | بررسی سلامت ۹ بخش: سرویس، پایتون، `yt-dlp`، `FFmpeg`، امنیت `.env`، کوکی‌ها، دیسک، پروکسی `yt-dlp` و API تلگرام |
| `stardown test <URL>` | تست استخراج و بررسی لینک با موتور `yt-dlp` و پروکسی اختصاصی/کوکی فعلی |
| `stardown status` | نمایش وضعیت سرویس `stardown.service` و مصرف حافظه |
| `stardown logs [N\|errors]` | مشاهده زنده لاگ‌ها (یا فقط خطاها با `stardown logs errors`) |
| `stardown start \| stop \| restart` | شروع، توقف یا راه‌اندازی مجدد سرویس بات |
| `stardown mode [standard\|local\|status]` | جابه‌جایی سریع بین API استاندارد (۵۰ مگابایت) و Local Bot API (۲ گیگابایت با داکر) |
| `stardown proxy [show\|set <url>\|off]` | تنظیم یا غیرفعال‌سازی پروکسی عمومی/تلگرام |
| `stardown proxy ytdlp <url\|direct\|off>` | اتصال پروکسی اختصاصی فقط برای `yt-dlp` (مثلاً `socks5://127.0.0.1:40000`) یا حالت `direct` |
| `stardown proxy telegram <url\|off>` | تنظیم پروکسی اختصاصی فقط برای اتصال تلگرام |
| `stardown proxy test` | تست زنده اتصال هر دو پروکسی تلگرام و `yt-dlp` |
| `stardown quality <best\|1080\|720\|480>` | تغییر کیفیت پیش‌فرض دانلود ویدئو |
| `stardown audio <mp3\|m4a\|opus>` | تغییر فرمت پیش‌فرض استخراج صوت |
| `stardown concurrency <1-12>` | تنظیم حداکثر تعداد دانلود همزمان |
| `stardown access <public\|whitelist>` | تغییر سیاست دسترسی کاربران بات |
| `stardown group [on\|off\|status]` | فعال یا غیرفعال‌سازی دانلود خودکار بهترین کیفیت در گروه‌های تلگرام |
| `stardown channel <@username\|off>` | تنظیم یا حذف کانال عضویت اجباری |
| `stardown admins [show\|add <id>\|remove <id>]` | افزودن یا حذف آیدی عددی ادمین‌ها بدون نیاز به ویرایش دستی |
| `stardown set-token` | تغییر توکن بات تلگرام، اعتبارسنجی آنلاین با `getMe` و ری‌استارت خودکار |
| `stardown set <KEY> <VALUE>` | تغییر مستقیم هر متغیر داخل `.env` با ری‌استارت خودکار |
| `stardown cookies [status\|import <file>\|edit\|clear]` | مدیریت و واردسازی امن فایل `cookies.txt` |
| `stardown update [all\|bot\|ytdlp]` | بروزرسانی سورس Stardown از گیت‌هاب، ابزار CLI و آخرین نسخه `yt-dlp` |
| `stardown backup [dir]` | تهیه نسخه پشتیبان فشرده (`chmod 600`) از `.env` و `cookies.txt` |
| `stardown clean` | پاک‌سازی فایل‌های موقت دانلود و آزادسازی فضای دیسک |
| `stardown config [show\|edit]` | نمایش تنظیمات یا ویرایش مستقیم فایل `.env` |
| `stardown version` | نمایش نسخه Stardown، پایتون، `yt-dlp` و `FFmpeg` |
| `stardown uninstall [--yes]` | حذف کامل سرویس، Cron، ابزار CLI و پوشه `/opt/stardown` |

---

## دستورات داخل بات تلگرام

| دستور | دسترسی | توضیح |
| :--- | :--- | :--- |
| `/start` | همه کاربران | کارت خوش‌آمدگویی تعاملی (Widget) و نمایش سقف حجم فایل و قابلیت گروه |
| `/dl <url>` | همه کاربران | دانلود مستقیم لینک یا ریپلای روی پیام حاوی لینک در چت خصوصی و گروه (تا ۴ لینک همزمان) |
| `/help` | همه کاربران | راهنمای ارسال لینک در پیوی و دانلود خودکار در گروه |
| `/stats` | فقط ادمین | نمایش کارت آمار دانلودها، حالت API، همزمانی، وضعیت گروه، سیاست دسترسی و پروکسی‌ها |
| `/group [on\|off]` | فقط ادمین | روشن یا خاموش کردن دانلود خودکار بهترین کیفیت در گروه‌ها (با ذخیره دائمی) |
| `/update_core` | فقط ادمین | بروزرسانی فوری هسته دانلودر بدون نیاز به SSH |
| `/allow <user_id>` | فقط ادمین | افزودن دائمی کاربر جدید به لیست مجاز (در حالت `whitelist`) |
| `/revoke <user_id>` | فقط ادمین | لغو مجوز و حذف کاربر از لیست مجاز |

---

## اجرا با Docker و پشتیبانی ۲ گیگابایتی (Local Bot API)

```bash
git clone https://github.com/arimakomi/Stardown.git
cd Stardown
cp .env.example .env
nano .env
docker compose up -d --build
```

برای فعال‌سازی ارسال فایل تا **۲ گیگابایت**، در فایل `.env` مقدار `BOT_API_MODE=local_api`، `TELEGRAM_API_ID` و `TELEGRAM_API_HASH` را تنظیم کرده و سرویس `telegram-bot-api` را اجرا کنید.

---

## مرجع متغیرهای محیطی (`.env`)

| متغیر | مقدار پیش‌فرض | توضیح |
| :--- | :--- | :--- |
| `BOT_TOKEN` | *(الزامی)* | توکن دریافتی از `@BotFather` |
| `ADMIN_IDS` | *(اختیاری)* | آیدی عددی ادمین‌ها جداشده با کاما (`123456,789012`) |
| `ACCESS_POLICY` | `public` | `public` (همه کاربران) یا `whitelist` (فقط ادمین و کاربران مجاز) |
| `FORCE_JOIN_CHANNEL` | *(خالی)* | آیدی کانال عضویت اجباری (مثلاً `@mychannel`) |
| `GROUP_AUTO_DOWNLOAD` | `true` | دانلود خودکار بهترین کیفیت هنگام ارسال لینک در گروه‌ها و سوپرگروه‌ها |
| `BOT_API_MODE` | `standard` | `standard` (۵۰ مگابایت) یا `local_api` (۲ گیگابایت) |
| `LOCAL_BOT_API_URL` | *(خالی)* | آدرس سرور Local Bot API (مثلاً `http://127.0.0.1:8081/bot`) |
| `MAX_FILE_SIZE_MB` | `50` | سقف حجم مجاز هر فایل دانلودی به مگابایت |
| `DEFAULT_QUALITY` | `1080` | کیفیت پیش‌فرض (`best` / `1080` / `720` / `480`) |
| `AUDIO_FORMAT` | `mp3` | فرمت استخراج صوت (`mp3` / `m4a` / `opus`) |
| `MAX_CONCURRENT_DOWNLOADS` | `3` | حداکثر تعداد دانلود همزمان برای جلوگیری از فشار روی رم/CPU |
| `PROXY_URL` | *(خالی)* | پروکسی HTTP/SOCKS5 برای تلگرام (و پیش‌فرض دانلود در صورت خالی بودن `YTDLP_PROXY_URL`) |
| `YTDLP_PROXY_URL` | *(خالی)* | پروکسی اختصاصی فقط برای `yt-dlp` (مقدار `direct` برای دانلود مستقیم و دور زدن `PROXY_URL`) |
| `COOKIES_FILE` | `data/cookies.txt` | مسیر فایل کوکی برای پلتفرم‌های نیازمند احراز هویت |

---

## ساختار فایل‌های پروژه

```text
Stardown/
├── install.sh           # نصاب تک‌دستوره تعاملی لینوکس
├── update.sh            # آپدیتر تک‌دستوره و ایمن برای نسخه‌های قدیمی و جدید
├── stardown-cli.sh      # ابزار CLI مدیریت سرور (/usr/local/bin/stardown)
├── publish-github.sh    # اسکریپت ساخت و انتشار خودکار مخزن روی گیت‌هاب
├── bot.py               # هسته بات تلگرام، دانلود خودکار در گروه، کیبورد کیفیت و پنل ادمین
├── widgets.py           # کارت‌ها و ویجت‌های بومی Telegram Bot API (#widget) با Fallback خودکار HTML
├── downloader.py        # موتور دانلود پرسرعت ۸ تکه‌ای با مدیریت خطای تمیز و پروکسی
├── config.py            # بارگذاری و اعتبارسنجی تنظیمات از .env
├── requirements.txt     # وابستگی‌های پایتون
├── Dockerfile           # ایمیج Docker با Python 3.12 و FFmpeg
├── docker-compose.yml   # پیکربندی اجرای داکری (پشتیبانی از Local Bot API)
└── .env.example         # الگوی متغیرهای محیطی
```

---

## عیب‌یابی سریع (Troubleshooting)

- **خطای اتصال به تلگرام یا Timeout روی سرورهای محدود**:
  پروکسی خود را با یک دستور تنظیم کرده و سلامت اتصال را چک کنید:
  ```bash
  stardown proxy socks5://127.0.0.1:1080
  stardown doctor
  ```
- **خطای یوتیوب (`Sign in to confirm you're not a bot`) یا استوری اینستاگرام**:
  ابتدا `yt-dlp` را آپدیت کنید و فایل `cookies.txt` مرورگر را وارد نمایید:
  ```bash
  stardown update ytdlp
  stardown cookies import ~/cookies.txt
  stardown test "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  ```
- **بررسی سریع خطاهای اخیر بات**:
  ```bash
  stardown logs errors
  ```

---

<div align="center">

Repository: [https://github.com/arimakomi/Stardown](https://github.com/arimakomi/Stardown) · Powered by [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp)

</div>
