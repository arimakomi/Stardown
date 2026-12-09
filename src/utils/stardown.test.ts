import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_STARDOWN_CONFIG,
  buildInstallCommand,
  buildUpdateCommand,
  buildWgetInstallCommand,
  buildWgetUpdateCommand,
  getMaxFileSizeMb,
  validateStardownConfig,
} from './stardownConfig';
import { generateStardownRepository } from './repoGenerator';
import { buildZipArchive, computeCrc32 } from './zipBuilder';
import { SUPPORTED_PLATFORMS, filterPlatforms, parseLinkForBotPreview } from './linkParser';

test('validateStardownConfig accepts default config and flags invalid formats', () => {
  const valid = validateStardownConfig(DEFAULT_STARDOWN_CONFIG);
  assert.equal(valid.isValid, true);
  assert.equal(Object.keys(valid.errors).length, 0);

  const invalid = validateStardownConfig({
    ...DEFAULT_STARDOWN_CONFIG,
    githubUsername: 'bad user!',
    botToken: 'not-a-token',
    adminIds: 'abc,123',
    forceJoinChannel: 'no_at_sign',
    proxyUrl: 'ftp://invalid-proxy',
    ytdlpProxyUrl: 'ftp://invalid-ytdlp',
    botApiMode: 'local_api',
    telegramApiId: 'xyz',
    telegramApiHash: 'short',
  });
  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.githubUsername);
  assert.ok(invalid.errors.botToken);
  assert.ok(invalid.errors.adminIds);
  assert.ok(invalid.errors.forceJoinChannel);
  assert.ok(invalid.errors.proxyUrl);
  assert.ok(invalid.errors.ytdlpProxyUrl);
  assert.ok(invalid.errors.telegramApiId);
  assert.ok(invalid.errors.telegramApiHash);

  const directYtdlp = validateStardownConfig({
    ...DEFAULT_STARDOWN_CONFIG,
    proxyUrl: 'socks5://127.0.0.1:1080',
    ytdlpProxyUrl: 'direct',
  });
  assert.equal(directYtdlp.isValid, true);
});

test('install command builders reflect custom GitHub username, repo, and branch', () => {
  const cfg = {
    ...DEFAULT_STARDOWN_CONFIG,
    githubUsername: 'artindev',
    repoName: 'stardown',
    branch: 'release',
  };
  assert.equal(
    buildInstallCommand(cfg),
    'bash <(curl -fsSL https://raw.githubusercontent.com/artindev/stardown/release/install.sh)'
  );
  assert.equal(
    buildWgetInstallCommand(cfg),
    'bash <(wget -qO- https://raw.githubusercontent.com/artindev/stardown/release/install.sh)'
  );
  assert.equal(
    buildUpdateCommand(cfg),
    'bash <(curl -fsSL https://raw.githubusercontent.com/artindev/stardown/release/update.sh)'
  );
  assert.equal(
    buildWgetUpdateCommand(cfg),
    'bash <(wget -qO- https://raw.githubusercontent.com/artindev/stardown/release/update.sh)'
  );
  assert.equal(getMaxFileSizeMb('standard'), 50);
  assert.equal(getMaxFileSizeMb('local_api'), 2000);
});

test('generateStardownRepository produces complete repo reflecting yt-dlp and config', () => {
  const cfg = {
    ...DEFAULT_STARDOWN_CONFIG,
    githubUsername: 'artindev',
    botToken: '1234567890:AAH1234567890123456789012345678901234',
    botApiMode: 'local_api' as const,
    includeSecretsInEnv: false,
  };
  const files = generateStardownRepository(cfg);
  assert.equal(files.length, 14);

  const byPath = new Map(files.map((f) => [f.path, f]));
  const cliSh = byPath.get('stardown-cli.sh');
  assert.ok(cliSh);
  assert.equal(cliSh.executable, true);
  assert.match(cliSh.content, /cmd_doctor/);
  assert.match(cliSh.content, /cmd_menu/);

  const updateSh = byPath.get('update.sh');
  assert.ok(updateSh);
  assert.equal(updateSh.executable, true);
  assert.match(updateSh.content, /migrate_env_schema/);
  assert.match(updateSh.content, /create_pre_update_backup/);
  assert.match(updateSh.content, /artindev/);

  const installSh = byPath.get('install.sh');
  assert.ok(installSh);
  assert.equal(installSh.executable, true);
  assert.match(installSh.content, /https:\/\/github\.com\/yt-dlp\/yt-dlp/);
  assert.match(installSh.content, /artindev/);

  const compose = byPath.get('docker-compose.yml');
  assert.ok(compose);
  assert.match(compose.content, /telegram-bot-api/);
  assert.match(compose.content, /\.\/downloads:\/app\/downloads:ro/);

  const envExample = byPath.get('.env.example');
  assert.ok(envExample);
  assert.doesNotMatch(envExample.content, /AAH1234567890123456789012345678901234/);
});

test('buildZipArchive produces valid PKZIP binary with accurate entry count and CRC32', () => {
  const sample = new TextEncoder().encode('123456789');
  assert.equal(computeCrc32(sample), 0xcbf43926);

  const files = generateStardownRepository(DEFAULT_STARDOWN_CONFIG).map((f) => ({
    path: `stardown/${f.path}`,
    content: f.content,
    executable: f.executable,
  }));
  const zip = buildZipArchive(files);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

  // Local file header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // End of Central Directory signature PK\x05\x06 at last 22 bytes
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  // Total entries count matches
  assert.equal(view.getUint16(zip.length - 12, true), files.length);
});

test('parseLinkForBotPreview and filterPlatforms handle valid, invalid, and Persian queries', () => {
  const invalid = parseLinkForBotPreview('not a url');
  assert.equal(invalid.valid, false);
  assert.ok(invalid.error);

  const yt = parseLinkForBotPreview('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt.valid, true);
  assert.equal(yt.platform.id, 'youtube');
  assert.ok(yt.formats.length >= 3);

  const sc = parseLinkForBotPreview('https://soundcloud.com/artist/track');
  assert.equal(sc.valid, true);
  assert.equal(sc.platform.id, 'soundcloud');
  assert.equal(sc.formats[0].container, 'MP3');

  const iranianOnly = filterPlatforms(SUPPORTED_PLATFORMS, '', 'iranian');
  assert.ok(iranianOnly.some((p) => p.id === 'aparat'));
  assert.equal(filterPlatforms(SUPPORTED_PLATFORMS, 'آپارات', 'all').length, 1);
  assert.equal(filterPlatforms(SUPPORTED_PLATFORMS, 'zzznomatchzzz', 'all').length, 0);
});

test('all generated bash scripts and python modules pass real syntax validation', async () => {
  const { execFileSync } = await import('node:child_process');
  const files = generateStardownRepository({
    ...DEFAULT_STARDOWN_CONFIG,
    githubUsername: 'artindev',
    botApiMode: 'local_api',
  });

  for (const file of files) {
    if (file.path.endsWith('.sh')) {
      execFileSync('bash', ['-n'], { input: file.content });
      assert.doesNotMatch(
        file.content,
        /[\u0600-\u06FF]/,
        `Generated shell script ${file.path} must be 100% English`
      );
    }
    if (file.path.endsWith('.py')) {
      execFileSync('python3', ['-c', 'import ast, sys; ast.parse(sys.stdin.read())'], {
        input: file.content,
      });
    }
  }
});

test('workspace root contains ready-to-push Stardown files for arimakomi/Stardown', async () => {
  const fs = await import('node:fs');
  assert.equal(
    buildInstallCommand(DEFAULT_STARDOWN_CONFIG),
    'bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/install.sh)'
  );

  assert.equal(
    buildUpdateCommand(DEFAULT_STARDOWN_CONFIG),
    'bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh)'
  );

  const requiredRootFiles = [
    'install.sh',
    'update.sh',
    'stardown-cli.sh',
    'publish-github.sh',
    'bot.py',
    'widgets.py',
    'downloader.py',
    'config.py',
    'requirements.txt',
    '.env.example',
    'Dockerfile',
    'docker-compose.yml',
    'README.md',
  ];

  for (const file of requiredRootFiles) {
    assert.equal(fs.existsSync(file), true, `Missing root file: ${file}`);
  }

  for (const shFile of ['install.sh', 'update.sh', 'stardown-cli.sh', 'publish-github.sh']) {
    const shContent = fs.readFileSync(shFile, 'utf8');
    assert.doesNotMatch(
      shContent,
      /[\u0600-\u06FF]/,
      `Root shell script ${shFile} must be 100% English`
    );
  }

  const { execFileSync } = await import('node:child_process');
  const cliHelp = execFileSync('bash', ['stardown-cli.sh', '--help'], { encoding: 'utf8' });
  assert.doesNotMatch(cliHelp, /[\u0600-\u06FF]/);
  assert.match(cliHelp, /Usage:/);
  assert.match(cliHelp, /doctor/);
  assert.match(cliHelp, /settings/);
  assert.match(cliHelp, /set-token/);
  assert.match(cliHelp, /mode \[standard\|local\|status\]/);
  assert.match(cliHelp, /proxy ytdlp/);
  assert.match(cliHelp, /group \[on\|off\|status\]/);
  assert.match(cliHelp, /quality <best\|1080\|720\|480>/);
  assert.match(cliHelp, /audio <mp3\|m4a\|opus>/);
  assert.match(cliHelp, /concurrency <1-12>/);
  assert.match(cliHelp, /admins/);
  assert.match(cliHelp, /backup/);
  assert.match(cliHelp, /\$EDITOR/);

  const cliContent = fs.readFileSync('stardown-cli.sh', 'utf8');
  assert.match(cliContent, /safe\.directory=/);
  assert.match(cliContent, /fetch --depth 1 origin/);
  assert.match(cliContent, /checkout -B/);
  assert.match(cliContent, /ensure_systemd_unit/);
  assert.match(cliContent, /TimeoutStopSec=10/);
  assert.match(cliContent, /systemctl reset-failed/);
  assert.doesNotMatch(cliContent, /git -C "\$\{INSTALL_DIR\}" pull --ff-only/);
  assert.doesNotMatch(cliContent, /list-unit-files \| grep -q/);

  const updateContent = fs.readFileSync('update.sh', 'utf8');
  assert.match(updateContent, /TimeoutStopSec=10/);
  assert.match(updateContent, /systemctl reset-failed/);
  assert.doesNotMatch(updateContent, /list-unit-files \| grep -q/);

  const botContent = fs.readFileSync('bot.py', 'utf8');
  assert.match(botContent, /_is_endpoint_reachable/);
  assert.match(botContent, /_normalize_local_api_urls/);
  assert.match(botContent, /bootstrap_retries=-1/);
  assert.match(botContent, /concurrent_updates\(True\)/);
  assert.match(botContent, /connection_pool_size\(32\)/);
  assert.match(botContent, /ChatType\.GROUP/);
  assert.match(botContent, /ChatType\.SUPERGROUP/);
  assert.match(botContent, /BotCommandScopeDefault/);
  assert.match(botContent, /BotCommandScopeChat/);
  assert.match(botContent, /extract_first_url/);
  assert.match(botContent, /is_likely_media_url/);
  assert.match(botContent, /CommandHandler\(\["dl", "download"\], self\.cmd_dl\)/);
  assert.match(botContent, /_send_media_file/);
  assert.match(botContent, /download_done/);
  assert.match(botContent, /message_thread_id/);
  assert.match(botContent, /WidgetMessenger/);
  assert.match(botContent, /PROBE_WIDGET_HTML/);
  assert.match(botContent, /render_probe_fallback_html/);
  assert.match(botContent, /_upload_heartbeat/);
  assert.match(botContent, /_curl_upload_media/);
  assert.match(botContent, /--tcp-nodelay/);
  assert.match(botContent, /--noproxy/);
  assert.match(botContent, /media_write_timeout\(600\)/);
  assert.match(botContent, /upload_ui_task/);
  assert.match(botContent, /_local_uri_ok/);
  assert.match(botContent, /_get_bot_mention/);
  assert.match(botContent, /except \(TimedOut, TimeoutError\):/);
  assert.match(botContent, /"read_timeout": 600/);
  assert.match(botContent, /"write_timeout": 600/);
  assert.match(botContent, /_periodic_cleanup_loop/);
  assert.match(botContent, /self\.extractor\.cleanup\(result\.work_dir, result\.file_path\)/);
  assert.match(botContent, /progress_busy/);
  assert.doesNotMatch(botContent, /builder\.base_url\(f"\{base\}\/"\)/);

  const widgetsContent = fs.readFileSync('widgets.py', 'utf8');
  assert.match(widgetsContent, /sendWidget/);
  assert.match(widgetsContent, /editMessageWidgetData/);
  assert.match(widgetsContent, /TelegramWidget/);
  assert.match(widgetsContent, /chatDataChanged/);
  assert.match(widgetsContent, /--tg-theme-/);
  assert.match(widgetsContent, /PROBE_WIDGET_HTML/);
  assert.match(widgetsContent, /render_probe_fallback_html/);
  assert.match(widgetsContent, /data-st=probing/);
  assert.match(widgetsContent, /data-st=processing/);
  assert.match(widgetsContent, /data-st=uploading/);
  assert.match(widgetsContent, /render_media_caption_html/);
  assert.match(widgetsContent, /RetryAfter/);
  assert.match(widgetsContent, /<svg/);
  assert.doesNotMatch(widgetsContent, /yt-dlp|yt_dlp|ffmpeg/i);

  const downloaderContent = fs.readFileSync('downloader.py', 'utf8');
  assert.match(downloaderContent, /effective_ytdlp_proxy/);
  assert.match(downloaderContent, /"source_address": "0\.0\.0\.0"/);
  assert.match(downloaderContent, /"concurrent_fragment_downloads": 16/);
  assert.match(downloaderContent, /"http_chunk_size": 10 \* 1024 \* 1024/);
  assert.match(downloaderContent, /"buffersize": 262144/);
  assert.match(downloaderContent, /"throttledratelimit": 100_000/);
  assert.match(downloaderContent, /"continuedl": True/);
  assert.match(downloaderContent, /--lowest-speed-limit=25K/);
  assert.match(downloaderContent, /--stream-piece-selector=geom/);
  assert.match(downloaderContent, /-nostdin/);
  assert.match(downloaderContent, /"-threads", "0"/);
  assert.match(downloaderContent, /needs_ffmpeg/);
  assert.match(downloaderContent, /LiveProgressTracker/);
  assert.match(downloaderContent, /parse_aria2_progress/);
  assert.match(downloaderContent, /_aria2_fetch_stream/);
  assert.match(downloaderContent, /is_likely_media_url/);
  assert.match(downloaderContent, /purge_stale_downloads/);
  assert.match(downloaderContent, /sanitize_user_error/);

  const envExampleContent = fs.readFileSync('.env.example', 'utf8');
  assert.match(envExampleContent, /YTDLP_PROXY_URL=/);
  assert.match(envExampleContent, /GROUP_AUTO_DOWNLOAD=true/);

  // Verify Settings, widgets.py (Bot API #widget templates + rich Persian cards & captions), downloader live speed/ETA & aria2 parser, and bot.py admin/group logic in real Python
  execFileSync('python3', [
    '-c',
    `
import gzip, pathlib, sys, tempfile, types

dotenv_stub = types.ModuleType("dotenv")
dotenv_stub.load_dotenv = lambda: None
sys.modules["dotenv"] = dotenv_stub

# Stub telegram & yt_dlp so widgets.py, downloader.py, and bot.py can be unit-tested without pip deps
tg_mod = types.ModuleType("telegram")
tg_mod.Bot = object
tg_mod.BotCommand = lambda c, d: (c, d)
tg_mod.BotCommandScopeChat = lambda chat_id: ("chat", chat_id)
tg_mod.BotCommandScopeDefault = lambda: ("default",)
class _Btn:
    def __init__(self, text, **kw):
        self.text = text
        self.kw = kw
class _Markup:
    def __init__(self, inline_keyboard):
        self.inline_keyboard = inline_keyboard
tg_mod.InlineKeyboardButton = _Btn
tg_mod.InlineKeyboardMarkup = _Markup
tg_mod.Update = object
tg_mod.Message = object
tg_mod.ReplyParameters = object

tg_const = types.ModuleType("telegram.constants")
tg_const.ParseMode = type("ParseMode", (), {"HTML": "HTML"})
tg_const.ChatAction = type("ChatAction", (), {"UPLOAD_VIDEO": "uv", "UPLOAD_AUDIO": "ua", "UPLOAD_PHOTO": "up"})
tg_const.ChatType = type("ChatType", (), {"PRIVATE": "private", "GROUP": "group", "SUPERGROUP": "supergroup"})
tg_const.MessageEntityType = type("MessageEntityType", (), {"URL": "url", "TEXT_LINK": "text_link"})

tg_err = types.ModuleType("telegram.error")
tg_err.TelegramError = type("TelegramError", (Exception,), {})
tg_err.BadRequest = type("BadRequest", (tg_err.TelegramError,), {})
tg_err.Forbidden = type("Forbidden", (tg_err.TelegramError,), {})
tg_err.TimedOut = type("TimedOut", (tg_err.TelegramError,), {})
tg_err.RetryAfter = type("RetryAfter", (tg_err.TelegramError,), {"retry_after": 1})

tg_ext = types.ModuleType("telegram.ext")
tg_ext.Application = object
tg_ext.CallbackQueryHandler = object
tg_ext.CommandHandler = object
tg_ext.ContextTypes = type("ContextTypes", (), {"DEFAULT_TYPE": object})
tg_ext.MessageHandler = object
tg_ext.filters = object

sys.modules["telegram"] = tg_mod
sys.modules["telegram.constants"] = tg_const
sys.modules["telegram.error"] = tg_err
sys.modules["telegram.ext"] = tg_ext

ytdlp_stub = types.ModuleType("yt_dlp")
sys.modules["yt_dlp"] = ytdlp_stub

import config
assert config.Settings(proxy_url="socks5://127.0.0.1:1080", ytdlp_proxy_url="socks5://127.0.0.1:40000").effective_ytdlp_proxy == "socks5://127.0.0.1:40000"
assert config.Settings(proxy_url="socks5://127.0.0.1:1080", ytdlp_proxy_url="").effective_ytdlp_proxy == "socks5://127.0.0.1:1080"
assert config.Settings(proxy_url="socks5://127.0.0.1:1080", ytdlp_proxy_url="direct").effective_ytdlp_proxy == ""
assert config.Settings().group_auto_download is True

import widgets
for name in ("WELCOME_WIDGET_HTML", "PROBE_WIDGET_HTML", "MEDIA_PREVIEW_WIDGET_HTML", "PROGRESS_WIDGET_HTML", "STATS_WIDGET_HTML", "HELP_WIDGET_HTML"):
    tpl = getattr(widgets, name)
    raw_bytes = tpl.encode("utf-8")
    gz_bytes = gzip.compress(raw_bytes)
    assert len(raw_bytes) < 32768, f"Widget {name} exceeds 32KB raw limit: {len(raw_bytes)}"
    assert len(gz_bytes) < 4096, f"Widget {name} exceeds 4KB compressed limit: {len(gz_bytes)}"
    assert "TelegramWidget" in tpl and "chatDataChanged" in tpl and "--tg-theme-" in tpl and "<svg" in tpl
    assert "yt-dlp" not in tpl.lower() and "ffmpeg" not in tpl.lower()

# Verify dedicated quality-scanning widget & fallback show ZERO download progress/steps UI
assert "در حال شناسایی کیفیت‌ها" in widgets.PROBE_WIDGET_HTML
assert "مرحله" not in widgets.PROBE_WIDGET_HTML and "سرعت" not in widgets.PROBE_WIDGET_HTML
scan_html = widgets.render_probe_fallback_html({"status": "scanning"})
assert "در حال شناسایی کیفیت‌ها" in scan_html
assert "در حال دانلود" not in scan_html and "مرحله" not in scan_html and "سرعت" not in scan_html and "٪" not in scan_html
scan_err_html = widgets.render_probe_fallback_html({"status": "error", "detail": "لینک خصوصی است"})
assert "عدم امکان شناسایی کیفیت‌ها" in scan_err_html and "لینک خصوصی است" in scan_err_html

# Verify each progress stage renders a distinct rich card with step rail & stage-appropriate metrics
probe_html = widgets.render_progress_fallback_html({"stage": "probing", "title": "کلیپ", "pct": 20})
dl_html = widgets.render_progress_fallback_html({
    "stage": "downloading",
    "title": "ویدئو نمونه",
    "platform": "یوتیوب",
    "quality": "کیفیت ۱۰۸۰ (فول اچ‌دی)",
    "pct": 65,
    "speed": "۴.۲ مگابایت/ثانیه",
    "eta": "۵ ثانیه",
    "size": "۱۸.۴ مگابایت",
    "downloaded": "۱۲.۰ مگابایت",
})
proc_html = widgets.render_progress_fallback_html({"stage": "processing", "title": "ویدئو نمونه", "quality": "بهترین کیفیت", "size": "۱۸.۴ مگابایت", "pct": 100})
up_html = widgets.render_progress_fallback_html({"stage": "uploading", "title": "ویدئو نمونه", "quality": "بهترین کیفیت", "size": "۱۸.۴ مگابایت", "pct": 100})
done_html = widgets.render_progress_fallback_html({"stage": "done", "title": "ویدئو نمونه", "quality": "بهترین کیفیت", "size": "۱۸.۴ مگابایت", "elapsed": "۳.۲ ثانیه", "pct": 100})

assert "مرحله ۱ از ۴" in probe_html and "سرعت" not in probe_html
assert "مرحله ۲ از ۴" in dl_html and "۶۵٪" in dl_html and "۴.۲ مگابایت/ثانیه" in dl_html and "۵ ثانیه" in dl_html and "۱۲.۰ مگابایت از ۱۸.۴ مگابایت" in dl_html
assert "مرحله ۳ از ۴" in proc_html and "سرعت" not in proc_html
assert "مرحله ۴ از ۴" in up_html and "سرعت" not in up_html
assert "پاک‌سازی خودکار" in done_html and "۳.۲ ثانیه" in done_html and "سرعت" not in done_html

welcome_html = widgets.render_welcome_fallback_html({"limit": "۵۰ مگابایت", "group": "فعال ✅", "audio": "صوت باکیفیت"})
assert "اِستارداون" in welcome_html and "۵۰ مگابایت" in welcome_html and "yt-dlp" not in welcome_html.lower()

preview_html = widgets.render_media_preview_fallback_html({
    "title": "کلیپ",
    "platform": "یوتیوب",
    "emoji": "▶️",
    "uploader": "کانال",
    "duration": "۰۱:۲۰",
    "resolution": "فول اچ‌دی (۱۰۸۰p)",
    "views": "۱.۴ میلیون",
    "likes": "۹۲ هزار",
    "upload_date": "۲۰۲۵/۱۱/۱۸",
    "est_size": "۲۸.۵ مگابایت",
})
assert "کلیپ" in preview_html and "۱.۴ میلیون" in preview_html and "۲۸.۵ مگابایت" in preview_html and "yt-dlp" not in preview_html.lower()

caption_html = widgets.render_media_caption_html(
    title="ویدئو عالی",
    platform="اینستاگرام",
    emoji="📸",
    uploader="پیج نمونه",
    quality_label="فول اچ‌دی (۱۰۸۰p)",
    duration_text="۰۰:۴۵",
    size_text="۱۲.۳ مگابایت",
    elapsed_text="۲.۸ ثانیه",
    bot_tag="@stardown_bot",
    is_audio=False,
)
assert "جزئیات فایل دریافت‌شده" in caption_html and "۱۲.۳ مگابایت" in caption_html and "@stardown_bot" in caption_html and "۲.۸ ثانیه" in caption_html

stats_html = widgets.render_stats_fallback_html({"downloads": 12, "mode": "استاندارد", "limit": "۵۰ مگابایت", "group": "فعال", "concurrency": 3})
assert "۱۲" in stats_html and "استاندارد" in stats_html and "yt-dlp" not in stats_html.lower()

help_html = widgets.render_help_fallback_html({"admin_hint": ""})
assert "/dl" in help_html and "yt-dlp" not in help_html.lower()

import downloader
cleaned = downloader.sanitize_user_error(RuntimeError("ERROR: [youtube] yt-dlp failed: Sign in to confirm you're not a bot"))
assert "yt-dlp" not in cleaned.lower() and "احراز هویت" in cleaned
unknown_cleaned = downloader.sanitize_user_error(RuntimeError("Weird raw English exception xyz"))
assert "English" not in unknown_cleaned and "خطا" in unknown_cleaned
assert downloader.localize_platform("Youtube") == "یوتیوب"
assert downloader.localize_platform("Instagram") == "اینستاگرام"
assert "مگابایت" in downloader.format_bytes_human(15 * 1024 * 1024)
assert "مگابایت/ثانیه" in downloader.format_speed_persian(3.5 * 1024 * 1024)
assert downloader.is_unsupported_media_error(RuntimeError("ERROR: Unsupported URL: https://example.com")) is True
assert downloader.is_unsupported_media_error(RuntimeError("ERROR: [instagram] Unable to extract webpage video data")) is False
assert downloader.is_unsupported_media_error(RuntimeError("HTTP Error 403: Forbidden")) is False
assert downloader.is_likely_media_url("https://www.instagram.com/reel/abc123/") is True
assert downloader.is_likely_media_url("https://youtu.be/dQw4w9WgXcQ") is True
assert downloader.is_likely_media_url("https://cdn.example.com/clip.mp4") is True
assert downloader.is_likely_media_url("https://google.com/search?q=test") is False
assert "میلیون" in downloader.format_compact_count_persian(1_450_000)
assert downloader.format_upload_date_persian("20251118") == "۲۰۲۵/۱۱/۱۸"

# Verify LiveProgressTracker computes accurate speed & ETA even when yt-dlp omits them
tracker = downloader.LiveProgressTracker(min_interval=1.0)
tracker.compute({"filename": "v.mp4", "downloaded_bytes": 1_000_000, "total_bytes": 20_000_000, "speed": None, "eta": None}, now=10.0)
upd = tracker.compute({"filename": "v.mp4", "downloaded_bytes": 6_000_000, "total_bytes": 20_000_000, "speed": None, "eta": None}, now=11.0, title="تست", platform="یوتیوب")
assert upd is not None and upd.speed != "—" and upd.eta != "—" and "مگابایت/ثانیه" in upd.speed and "ثانیه" in upd.eta
assert round(upd.pct) == 30 and upd.platform == "یوتیوب"

# Verify fragment-only stream progress & ETA
tracker_frag = downloader.LiveProgressTracker(min_interval=1.0)
upd_frag = tracker_frag.compute({"filename": "hls.ts", "downloaded_bytes": 2_000_000, "fragment_index": 5, "fragment_count": 20, "elapsed": 2.5}, now=20.0, force=True)
assert upd_frag is not None and round(upd_frag.pct) == 25 and upd_frag.eta != "—"

# Verify aria2c live progress line parser
parsed = downloader.parse_aria2_progress("[#a1b2c3 18.5MiB/50.0MiB(37%) CN:16 DL:14.2MiB ETA:2s]")
assert parsed is not None
dl_b, tot_b, pct, spd_bps, eta_sec = parsed
assert pct == 37.0 and eta_sec == 2 and spd_bps > 14_000_000 and tot_b > 50_000_000

# Verify bot.py admin-only start buttons & group URL entity extraction
import bot as stardown_bot
s = config.Settings(bot_token="123:abc", admin_ids={999})
b = stardown_bot.StardownBot(s)
user_buttons = [btn.text for row in b._build_start_markup(111).inline_keyboard for btn in row]
admin_buttons = [btn.text for row in b._build_start_markup(999).inline_keyboard for btn in row]
assert not any("مدیریت" in t for t in user_buttons), f"Non-admin saw admin button: {user_buttons}"
assert any("مدیریت" in t for t in admin_buttons), f"Admin missing admin button: {admin_buttons}"

fake_ent_bare = types.SimpleNamespace(type="url", offset=5, length=24)
fake_msg_bare = types.SimpleNamespace(text="ببین instagram.com/reel/abc12 اینجا", caption=None, entities=[fake_ent_bare], caption_entities=None)
assert stardown_bot.extract_first_url(fake_msg_bare) == "https://instagram.com/reel/abc12"

fake_ent_link = types.SimpleNamespace(type="text_link", url="https://youtu.be/dQw4w9WgXcQ")
fake_msg_link = types.SimpleNamespace(text="اینجا کلیک کن", caption=None, entities=[fake_ent_link], caption_entities=None)
assert stardown_bot.extract_first_url(fake_msg_link) == "https://youtu.be/dQw4w9WgXcQ"

# Verify localhost normalization to 127.0.0.1 avoids IPv6 ::1 stalls
assert stardown_bot.StardownBot._normalize_local_api_urls("http://localhost:8081") == (
    "http://127.0.0.1:8081/bot",
    "http://127.0.0.1:8081/file/bot",
)

# Verify Tier 1 zero-copy Path handoff in local_api mode and auto-fallback when container lacks mount
import asyncio as _aio
_tmp_up = pathlib.Path(tempfile.mkdtemp(prefix="stardown-up-"))
_tmp_vid = _tmp_up / "clip.mp4"
_tmp_vid.write_bytes(b"mp4bytes")
_fake_res = types.SimpleNamespace(
    file_path=_tmp_vid, work_dir=_tmp_up, is_audio=False,
    title="t", uploader="u", duration=10, width=1280, height=720,
)
_seen_videos = []
class _FakeBot:
    async def send_video(self, video, **kw):
        _seen_videos.append(video)
        if isinstance(video, pathlib.Path):
            raise tg_err.BadRequest("Wrong file identifier/HTTP URL specified")

b._local_api_active = True
b._local_api_base = "http://127.0.0.1:8081/bot"
b._local_uri_ok = True
_curl_called = []
async def _fake_curl(res, cs, **kw):
    _curl_called.append(res.file_path)
    return True
b._curl_upload_media = _fake_curl
_aio.run(b._send_media_file(_FakeBot(), _fake_res, {"chat_id": 1, "caption": "hi"}))
assert len(_seen_videos) == 1 and isinstance(_seen_videos[0], pathlib.Path)
assert b._local_uri_ok is False and _curl_called == [_tmp_vid]
downloader.StardownExtractor.cleanup(_tmp_up, _tmp_vid)

# Verify immediate cleanup removes both media file and temp work directory
tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix="stardown-test-"))
tmp_file = tmp_dir / "video.mp4"
tmp_file.write_bytes(b"test")
downloader.StardownExtractor.cleanup(tmp_dir, tmp_file)
assert not tmp_file.exists() and not tmp_dir.exists()

# Verify URL normalization rewrites fxtwitter/ddinstagram/vxtiktok & strips tracking params
assert downloader.normalize_media_url("https://fxtwitter.com/user/status/12345?utm_source=tg&s=20") == "https://x.com/user/status/12345?s=20"
assert downloader.normalize_media_url("https://ddinstagram.com/reel/ABC123/?igsh=xyz987") == "https://www.instagram.com/reel/ABC123/"
assert downloader.normalize_media_url("https://youtu.be/dQw4w9WgXcQ?si=track123&t=42") == "https://youtu.be/dQw4w9WgXcQ?t=42"
assert downloader.is_likely_media_url("https://fixupx.com/someone/status/999") is True
assert downloader.is_likely_media_url("https://ddinstagram.com/p/xyz/") is True

# Verify TTL Probe Cache, per-quality size estimation, and <1ms zero-reprobe stream selection
ext_inst = downloader.StardownExtractor(s)
sample_entry = {
    "title": "Sample 4K Clip",
    "uploader": "TechChannel",
    "extractor_key": "Youtube",
    "duration": 100,
    "thumbnail": "https://i.ytimg.com/vi/abc/maxresdefault.jpg",
    "formats": [
        {"format_id": "140", "url": "https://cdn.example.com/a.m4a", "protocol": "https", "ext": "m4a", "vcodec": "none", "acodec": "mp4a.40.2", "abr": 128, "filesize": 1_600_000},
        {"format_id": "136", "url": "https://cdn.example.com/v720.mp4", "protocol": "https", "ext": "mp4", "vcodec": "avc1.4d401f", "acodec": "none", "height": 720, "width": 1280, "filesize": 12_000_000},
        {"format_id": "137", "url": "https://cdn.example.com/v1080.mp4", "protocol": "https", "ext": "mp4", "vcodec": "avc1.640028", "acodec": "none", "height": 1080, "width": 1920, "filesize": 24_000_000},
    ],
}
norm_sample_url = downloader.normalize_media_url("https://youtu.be/sample123?si=abc")
ext_inst._put_cached_info(norm_sample_url, sample_entry)
probed_cached = _aio.run(ext_inst.probe("https://youtu.be/sample123?si=different_tracking"))
assert probed_cached.title == "Sample 4K Clip"
assert probed_cached.max_height == 1080
assert probed_cached.quality_sizes["1080"] == 25_600_000
assert probed_cached.quality_sizes["720"] == 13_600_000
assert probed_cached.quality_sizes["audio"] == 1_600_000
picked_720 = ext_inst._select_cached_streams(sample_entry, "720", has_ffmpeg=True)
assert picked_720 is not None and len(picked_720) == 2 and picked_720[0]["height"] == 720
picked_aud = ext_inst._select_cached_streams(sample_entry, "audio", has_ffmpeg=True)
assert picked_aud is not None and len(picked_aud) == 1 and picked_aud[0]["ext"] == "m4a"

# Verify multi-URL extraction, UTF-16 emoji offset safety, bare links, inline buttons, and t.me post filtering
multi_msg = types.SimpleNamespace(
    text="اول https://youtu.be/aaa111 دوم https://www.instagram.com/reel/bbb222/ تکرار https://youtu.be/aaa111",
    caption=None,
    entities=None,
    caption_entities=None,
)
assert stardown_bot.extract_all_urls(multi_msg) == ["https://youtu.be/aaa111", "https://www.instagram.com/reel/bbb222/"]

# Emoji before URL shifts UTF-16 offset by +2 per astral emoji compared to Python str index!
emoji_txt = "😂🔥 ببین instagram.com/reel/abc12 عالیه"
emoji_u16_off = len("😂🔥 ببین ".encode("utf-16-le")) // 2
emoji_u16_len = len("instagram.com/reel/abc12".encode("utf-16-le")) // 2
emoji_ent = types.SimpleNamespace(type="url", offset=emoji_u16_off, length=emoji_u16_len)
emoji_msg = types.SimpleNamespace(text=emoji_txt, caption=None, entities=[emoji_ent], caption_entities=None)
assert stardown_bot.extract_first_url(emoji_msg) == "https://instagram.com/reel/abc12"

# Bare domain & direct video file without http:// or entities + inline button URL
bare_and_btn_msg = types.SimpleNamespace(
    text="کلیپ aparat.com/v/z9x8c7 و فایل dl3.moviesite.ir/files/trailer.mp4",
    caption=None,
    entities=None,
    caption_entities=None,
    reply_markup=types.SimpleNamespace(
        inline_keyboard=[[types.SimpleNamespace(url="https://anyblog.org/embed/video123")]]
    ),
)
assert stardown_bot.extract_all_urls(bare_and_btn_msg) == [
    "https://aparat.com/v/z9x8c7",
    "https://dl3.moviesite.ir/files/trailer.mp4",
    "https://anyblog.org/embed/video123",
]

assert downloader.is_non_media_telegram_link("https://t.me/my_channel") is True
assert downloader.is_non_media_telegram_link("https://t.me/my_channel/542") is False
assert downloader.is_likely_media_url("https://t.me/my_channel/542") is True
assert downloader.is_likely_media_url("https://t.me/my_channel") is False

b.bot_username = "stardown_test_bot"
assert "admin=post_messages+delete_messages" in b._group_invite_url()
kb = b._build_quality_keyboard("req1", probed_cached)
kb_texts = [btn.text for row in kb.inline_keyboard for btn in row]
assert any("۱۰۸۰p" in t and "مگابایت" in t for t in kb_texts), f"Missing size on 1080p button: {kb_texts}"
assert any("کاور" in t for t in kb_texts), f"Missing cover button: {kb_texts}"

state_dir = pathlib.Path(tempfile.mkdtemp(prefix="stardown-state-"))
state_path = state_dir / "state.json"
s_p1 = config.Settings(bot_token="123:abc", admin_ids={999}, state_file=state_path)
b_p1 = stardown_bot.StardownBot(s_p1)
b_p1.total_downloads = 42
b_p1.settings.allowed_ids.add(777888)
b_p1.settings.access_policy = "whitelist"
b_p1._save_state()

s_p2 = config.Settings(bot_token="123:abc", admin_ids={999}, state_file=state_path)
b_p2 = stardown_bot.StardownBot(s_p2)
assert b_p2.total_downloads == 42
assert 777888 in b_p2.settings.allowed_ids
assert b_p2._is_authorized(777888) is True
assert b_p2._is_authorized(111222) is False
ext_inst.shutdown()
b_p1.extractor.shutdown()
b_p2.extractor.shutdown()
b.extractor.shutdown()
downloader.StardownExtractor.cleanup(state_dir)
`,
  ]);

  const updateHelp = execFileSync('bash', ['update.sh', '--help'], { encoding: 'utf8' });
  assert.doesNotMatch(updateHelp, /[\u0600-\u06FF]/);
  assert.match(updateHelp, /Stardown Quick Updater/);
  assert.match(updateHelp, /--dry-run/);
  assert.match(updateHelp, /--ytdlp-only/);
  assert.match(
    updateHelp,
    /https:\/\/raw\.githubusercontent\.com\/arimakomi\/Stardown\/main\/update\.sh/
  );

  const updateDryRun = execFileSync('bash', ['update.sh', '--dry-run', '--dir', '.'], {
    encoding: 'utf8',
  });
  assert.doesNotMatch(updateDryRun, /[\u0600-\u06FF]/);
  assert.match(updateDryRun, /Dry run complete/);

  const installContent = fs.readFileSync('install.sh', 'utf8');
  assert.match(installContent, /arimakomi/);
  assert.match(installContent, /Stardown/);
  assert.match(installContent, /aria2/);
  assert.match(installContent, /stardown-cli\.sh/);
  assert.match(installContent, /https:\/\/github\.com\/yt-dlp\/yt-dlp/);

  const readmeContent = fs.readFileSync('README.md', 'utf8');
  assert.match(
    readmeContent,
    /https:\/\/raw\.githubusercontent\.com\/arimakomi\/Stardown\/main\/install\.sh/
  );
  assert.match(
    readmeContent,
    /https:\/\/raw\.githubusercontent\.com\/arimakomi\/Stardown\/main\/update\.sh/
  );
  assert.match(readmeContent, /stardown doctor/);
  assert.match(readmeContent, /stardown test/);
  assert.match(readmeContent, /stardown proxy/);

  // Ensure every generated repo file in root stays 100% synced with generateStardownRepository(DEFAULT_STARDOWN_CONFIG)
  for (const gen of generateStardownRepository(DEFAULT_STARDOWN_CONFIG)) {
    if (gen.path === '.gitignore') continue;
    const diskContent = fs.readFileSync(gen.path, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(
      diskContent,
      gen.content.replace(/\r\n/g, '\n'),
      `Root file ${gen.path} is out of sync with generateStardownRepository`
    );
  }
});
