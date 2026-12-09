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
  assert.match(botContent, /WidgetMessenger/);
  assert.match(botContent, /_get_bot_mention/);
  assert.match(botContent, /except \(TimedOut, TimeoutError\):/);
  assert.match(botContent, /read_timeout=600/);
  assert.match(botContent, /write_timeout=600/);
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
  assert.match(widgetsContent, /<svg/);
  assert.doesNotMatch(widgetsContent, /yt-dlp|yt_dlp|ffmpeg/i);

  const downloaderContent = fs.readFileSync('downloader.py', 'utf8');
  assert.match(downloaderContent, /effective_ytdlp_proxy/);
  assert.match(downloaderContent, /"source_address": "0\.0\.0\.0"/);
  assert.match(downloaderContent, /"concurrent_fragment_downloads": 4/);
  assert.match(downloaderContent, /"http_chunk_size": 4 \* 1024 \* 1024/);
  assert.match(downloaderContent, /"throttledratelimit": 100_000/);
  assert.match(downloaderContent, /"continuedl": True/);
  assert.match(downloaderContent, /purge_stale_downloads/);
  assert.match(downloaderContent, /sanitize_user_error/);

  const envExampleContent = fs.readFileSync('.env.example', 'utf8');
  assert.match(envExampleContent, /YTDLP_PROXY_URL=/);
  assert.match(envExampleContent, /GROUP_AUTO_DOWNLOAD=true/);

  // Verify Settings, widgets.py (Bot API #widget templates + fallback), and downloader Persian helpers/cleanup in real Python
  execFileSync('python3', [
    '-c',
    `
import gzip, pathlib, sys, tempfile, types

dotenv_stub = types.ModuleType("dotenv")
dotenv_stub.load_dotenv = lambda: None
sys.modules["dotenv"] = dotenv_stub

# Stub telegram & yt_dlp so widgets.py and downloader.py can be unit-tested without pip deps
tg_mod = types.ModuleType("telegram")
tg_mod.Bot = object
tg_mod.InlineKeyboardMarkup = object
tg_mod.Message = object
tg_mod.ReplyParameters = object
tg_const = types.ModuleType("telegram.constants")
tg_const.ParseMode = type("ParseMode", (), {"HTML": "HTML"})
tg_err = types.ModuleType("telegram.error")
tg_err.BadRequest = type("BadRequest", (Exception,), {})
tg_err.TelegramError = type("TelegramError", (Exception,), {})
tg_err.TimedOut = type("TimedOut", (Exception,), {})
sys.modules["telegram"] = tg_mod
sys.modules["telegram.constants"] = tg_const
sys.modules["telegram.error"] = tg_err

ytdlp_stub = types.ModuleType("yt_dlp")
sys.modules["yt_dlp"] = ytdlp_stub

import config
assert config.Settings(proxy_url="socks5://127.0.0.1:1080", ytdlp_proxy_url="socks5://127.0.0.1:40000").effective_ytdlp_proxy == "socks5://127.0.0.1:40000"
assert config.Settings(proxy_url="socks5://127.0.0.1:1080", ytdlp_proxy_url="").effective_ytdlp_proxy == "socks5://127.0.0.1:1080"
assert config.Settings(proxy_url="socks5://127.0.0.1:1080", ytdlp_proxy_url="direct").effective_ytdlp_proxy == ""
assert config.Settings().group_auto_download is True

import widgets
for name in ("WELCOME_WIDGET_HTML", "MEDIA_PREVIEW_WIDGET_HTML", "PROGRESS_WIDGET_HTML", "STATS_WIDGET_HTML", "HELP_WIDGET_HTML"):
    tpl = getattr(widgets, name)
    raw_bytes = tpl.encode("utf-8")
    gz_bytes = gzip.compress(raw_bytes)
    assert len(raw_bytes) < 32768, f"Widget {name} exceeds 32KB raw limit: {len(raw_bytes)}"
    assert len(gz_bytes) < 4096, f"Widget {name} exceeds 4KB compressed limit: {len(gz_bytes)}"
    assert "TelegramWidget" in tpl and "chatDataChanged" in tpl and "--tg-theme-" in tpl and "<svg" in tpl
    assert "yt-dlp" not in tpl.lower() and "ffmpeg" not in tpl.lower()

prog_html = widgets.render_progress_fallback_html({
    "stage": "downloading",
    "title": "ویدئو نمونه",
    "quality": "کیفیت ۱۰۸۰ (فول اچ‌دی)",
    "pct": 65,
    "speed": "۴.۲ مگابایت/ثانیه",
    "eta": "۵ ثانیه",
    "size": "۱۸.۴ مگابایت",
})
assert "۶۵٪" in prog_html and "ویدئو نمونه" in prog_html and "yt-dlp" not in prog_html.lower()

welcome_html = widgets.render_welcome_fallback_html({"limit": "۵۰ مگابایت", "group": "فعال", "audio": "صوت باکیفیت"})
assert "استارداون" in welcome_html and "۵۰ مگابایت" in welcome_html and "yt-dlp" not in welcome_html.lower()

preview_html = widgets.render_media_preview_fallback_html({"title": "کلیپ", "platform": "یوتیوب", "uploader": "کانال", "duration": "۰۱:۲۰"})
assert "کلیپ" in preview_html and "یوتیوب" in preview_html and "yt-dlp" not in preview_html.lower()

stats_html = widgets.render_stats_fallback_html({"downloads": 12, "mode": "استاندارد", "limit": "۵۰ مگابایت", "group": "فعال", "concurrency": 3})
assert "۱۲" in stats_html and "استاندارد" in stats_html and "yt-dlp" not in stats_html.lower()

help_html = widgets.render_help_fallback_html({"admin_hint": ""})
assert "گروه" in help_html and "yt-dlp" not in help_html.lower()

import downloader
cleaned = downloader.sanitize_user_error(RuntimeError("ERROR: [youtube] yt-dlp failed: Sign in to confirm you're not a bot"))
assert "yt-dlp" not in cleaned.lower() and "کوکی" in cleaned
unknown_cleaned = downloader.sanitize_user_error(RuntimeError("Weird raw English exception xyz"))
assert "English" not in unknown_cleaned and "خطا" in unknown_cleaned
assert downloader.localize_platform("Youtube") == "یوتیوب"
assert downloader.localize_platform("Instagram") == "اینستاگرام"
assert "مگابایت" in downloader.format_bytes_human(15 * 1024 * 1024)
assert "مگابایت/ثانیه" in downloader.format_speed_persian(3.5 * 1024 * 1024)
assert downloader.is_unsupported_media_error(RuntimeError("ERROR: Unsupported URL: https://example.com")) is True
assert downloader.is_unsupported_media_error(RuntimeError("HTTP Error 403: Forbidden")) is False

# Verify immediate cleanup removes both media file and temp work directory
tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix="stardown-test-"))
tmp_file = tmp_dir / "video.mp4"
tmp_file.write_bytes(b"test")
downloader.StardownExtractor.cleanup(tmp_dir, tmp_file)
assert not tmp_file.exists() and not tmp_dir.exists()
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
});
