# Stardown — بات دانلودر همه‌کاره تلگرام (مبتنی بر yt-dlp)

**Stardown** یک بات تلگرام سریع و متن‌باز مبتنی بر مخزن رسمی [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp) است که امکان دانلود ویدئو و صوت از بیش از ۱۰۰۰ سایت (یوتیوب، اینستاگرام، تیک‌تاک، ایکس/توییتر، آپارات، ساندکلود، ردیت، پینترست و لینک‌های مستقیم) را با انتخاب کیفیت و نوار پیشرفت زنده فراهم می‌کند.

## نصب تک‌دستوره از گیت‌هاب (لینوکس)

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/install.sh)
```

نصاب تعاملی به‌صورت خودکار تمام موارد زیر را بررسی، دریافت و پیکربندی می‌کند:
1. نصب پیش‌نیازهای سیستم (`python3`، `ffmpeg`، `git`، `curl`)
2. دریافت آخرین نسخه سورس **Stardown** از گیت‌هاب (https://github.com/arimakomi/Stardown) و نصب آخرین نسخه **yt-dlp**
3. دریافت و اعتبارسنجی پیش‌نیازهای تلگرام (`BOT_TOKEN` از `@BotFather`، آیدی ادمین، کانال عضویت اجباری، پروکسی و حالت 50MB)
4. ساخت سرویس دائمی `systemd` (`stardown.service`) و ابزار خط فرمان `stardown`

## انتشار سریع مخزن روی گیت‌هاب خودتان

اگر هنوز فایل‌ها را روی گیت‌هاب قرار نداده‌اید، اسکریپت `publish-github.sh` را اجرا کنید تا مخزن را بسازد و پوش کند:

```bash
chmod +x publish-github.sh
./publish-github.sh
```

## دستورات مدیریتی روی سرور

```bash
stardown status     # مشاهده وضعیت اجرای بات
stardown logs       # نمایش زنده لاگ‌ها
stardown restart    # راه‌اندازی مجدد بات
stardown update     # بروزرسانی سورس و آخرین نسخه yt-dlp
stardown config     # ویرایش فایل .env
stardown cookies    # قرار دادن cookies.txt برای اینستاگرام و یوتیوب
stardown uninstall  # حذف کامل بات و سرویس
```

## اجرای داکری (اختیاری)

```bash
cp .env.example .env
docker compose up -d --build
```

---
Repository: https://github.com/arimakomi/Stardown
Engine: https://github.com/yt-dlp/yt-dlp
