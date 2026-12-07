import {
  StardownConfig,
  buildGitHubRepoUrl,
  buildInstallCommand,
  getMaxFileSizeMb,
  sanitizeSlug,
} from './stardownConfig';

export interface GeneratedRepoFile {
  path: string;
  language: 'bash' | 'python' | 'yaml' | 'dockerfile' | 'markdown' | 'dotenv' | 'text';
  summary: string;
  executable?: boolean;
  content: string;
}

function escapeDoubleQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`');
}

function generateInstallSh(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'your-username');
  const repo = sanitizeSlug(config.repoName, 'stardown');
  const branch = config.branch.trim() || 'main';
  const maxMb = getMaxFileSizeMb(config.botApiMode);

  return `#!/usr/bin/env bash
# ==============================================================================
# Stardown — One-Command GitHub Installer for yt-dlp Telegram Downloader Bot
# Repository: https://github.com/${user}/${repo}
# Engine:     https://github.com/yt-dlp/yt-dlp
# ==============================================================================
set -Eeuo pipefail

APP_NAME="stardown"
INSTALL_DIR="/opt/stardown"
REPO_USER="\${STARDOWN_GITHUB_USER:-${user}}"
REPO_NAME="\${STARDOWN_GITHUB_REPO:-${repo}}"
REPO_BRANCH="\${STARDOWN_GITHUB_BRANCH:-${branch}}"
REPO_URL="https://github.com/\${REPO_USER}/\${REPO_NAME}.git"
SERVICE_FILE="/etc/systemd/system/stardown.service"
CLI_BIN="/usr/local/bin/stardown"

RED='\\033[0;31m'
GREEN='\\033[0;32m'
YELLOW='\\033[1;33m'
BLUE='\\033[0;34m'
CYAN='\\033[0;36m'
BOLD='\\033[1m'
NC='\\033[0m'

info()  { echo -e "\${BLUE}[stardown]\${NC} $*"; }
ok()    { echo -e "\${GREEN}[OK]\${NC} $*"; }
warn()  { echo -e "\${YELLOW}[WARN]\${NC} $*"; }
err()   { echo -e "\${RED}[ERROR]\${NC} $*" >&2; }

require_root() {
  if [[ "\${EUID}" -ne 0 ]]; then
    if command -v sudo >/dev/null 2>&1; then
      warn "نصاب به دسترسی root نیاز دارد؛ اجرای مجدد با sudo..."
      exec sudo -E bash "$0" "$@"
    else
      err "لطفاً این دستور را با کاربر root یا sudo اجرا کنید."
      exit 1
    fi
  fi
}

print_banner() {
  echo -e "\${CYAN}\${BOLD}"
  echo "  ███████╗████████╗ █████╗ ██████╗ ██████╗  ██████╗ ██╗    ██╗███╗   ██╗"
  echo "  ██╔════╝╚══██╔══╝██╔══██╗██╔══██╗██╔══██╗██╔═══██╗██║    ██║████╗  ██║"
  echo "  ███████╗   ██║   ███████║██████╔╝██║  ██║██║   ██║██║ █╗ ██║██╔██╗ ██║"
  echo "  ╚════██║   ██║   ██╔══██║██╔══██╗██║  ██║██║   ██║██║███╗██║██║╚██╗██║"
  echo "  ███████║   ██║   ██║  ██║██║  ██║██████╔╝╚██████╔╝╚███╔███╔╝██║ ╚████║"
  echo "  ╚══════╝   ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝╚═════╝  ╚═════╝  ╚══╝╚══╝ ╚═╝  ╚═══╝"
  echo -e "\${NC}"
  echo "  Stardown Telegram Downloader Bot (Powered by yt-dlp)"
  echo "  ----------------------------------------------------------------------"
}

install_system_dependencies() {
  info "در حال بررسی و نصب پیش‌نیازهای سیستم (python3, venv, ffmpeg, git, curl)..."
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y -qq
    apt-get install -y -qq python3 python3-pip python3-venv ffmpeg git curl ca-certificates jq
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q python3 python3-pip ffmpeg git curl ca-certificates jq
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q epel-release || true
    yum install -y -q python3 python3-pip ffmpeg git curl ca-certificates jq
  elif command -v pacman >/dev/null 2>&1; then
    pacman -Sy --noconfirm python python-pip ffmpeg git curl ca-certificates jq
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache python3 py3-pip ffmpeg git curl ca-certificates jq bash
  else
    err "پکیج‌منیجر سیستم پشتیبانی نشد. لطفاً python3، ffmpeg و git را دستی نصب کنید."
    exit 1
  fi
  ok "پیش‌نیازهای سیستمی با موفقیت نصب شدند (Python: $(python3 --version), FFmpeg آماده)."
}

clone_or_update_repo() {
  echo ""
  info "گام ۱ از ۴ — تنظیمات مخزن گیت‌هاب (GitHub Prerequisites)"
  read -r -p "نام کاربری گیت‌هاب [\${REPO_USER}]: " input_user </dev/tty || true
  [[ -n "\${input_user:-}" ]] && REPO_USER="\${input_user}"

  read -r -p "نام مخزن گیت‌هاب [\${REPO_NAME}]: " input_repo </dev/tty || true
  [[ -n "\${input_repo:-}" ]] && REPO_NAME="\${input_repo}"

  read -r -p "شاخه (Branch) [\${REPO_BRANCH}]: " input_branch </dev/tty || true
  [[ -n "\${input_branch:-}" ]] && REPO_BRANCH="\${input_branch}"

  read -r -s -p "توکن گیت‌هاب (فقط اگر مخزن Private است، وگرنه Enter بزنید): " gh_pat </dev/tty || true
  echo ""

  if [[ -n "\${gh_pat:-}" ]]; then
    CLONE_URL="https://\${gh_pat}@github.com/\${REPO_USER}/\${REPO_NAME}.git"
  else
    CLONE_URL="https://github.com/\${REPO_USER}/\${REPO_NAME}.git"
  fi

  if [[ -d "\${INSTALL_DIR}/.git" ]]; then
    info "مخزن Stardown از قبل وجود دارد؛ در حال دریافت آخرین تغییرات..."
    git -C "\${INSTALL_DIR}" fetch --all --quiet
    git -C "\${INSTALL_DIR}" checkout "\${REPO_BRANCH}" --quiet
    git -C "\${INSTALL_DIR}" pull --ff-only origin "\${REPO_BRANCH}" --quiet
  else
    rm -rf "\${INSTALL_DIR}"
    info "در حال کلون کردن مخزن از https://github.com/\${REPO_USER}/\${REPO_NAME}..."
    git clone --depth 1 --branch "\${REPO_BRANCH}" "\${CLONE_URL}" "\${INSTALL_DIR}"
  fi

  # Remove token from git remote after clone for security
  git -C "\${INSTALL_DIR}" remote set-url origin "https://github.com/\${REPO_USER}/\${REPO_NAME}.git"
  ok "فایل‌های Stardown در \${INSTALL_DIR} آماده شدند."
}

setup_python_env() {
  echo ""
  info "گام ۲ از ۴ — ساخت محیط ایزوله پایتون و نصب yt-dlp از گیت‌هاب رسمی"
  python3 -m venv "\${INSTALL_DIR}/.venv"
  "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade pip wheel --quiet
  "\${INSTALL_DIR}/.venv/bin/pip" install -r "\${INSTALL_DIR}/requirements.txt" --quiet
  # Ensure latest yt-dlp directly from https://github.com/yt-dlp/yt-dlp
  "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \\
    "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade yt-dlp --quiet
  YTDLP_VER=$("\${INSTALL_DIR}/.venv/bin/yt-dlp" --version || echo "latest")
  ok "محیط پایتون و yt-dlp (نسخه \${YTDLP_VER}) با موفقیت نصب شد."
}

collect_telegram_prerequisites() {
  echo ""
  info "گام ۳ از ۴ — دریافت پیش‌نیازهای تلگرام (Telegram Prerequisites)"
  echo "  راهنما: توکن بات را از @BotFather و آیدی عددی خود را از @userinfobot بگیرید."

  read -r -p "پروکسی HTTP/SOCKS5 (اختیاری، مثلاً socks5://127.0.0.1:1080 - خالی بگذارید اگر نیاز نیست): " proxy_url </dev/tty || true
  local curl_proxy_args=()
  if [[ -n "\${proxy_url:-}" ]]; then
    curl_proxy_args=(--proxy "\${proxy_url}")
  fi

  local bot_token=""
  while true; do
    read -r -p "توکن بات تلگرام (BOT_TOKEN): " bot_token </dev/tty
    if [[ "\${bot_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
      info "در حال اعتبارسنجی توکن با API تلگرام..."
      local verify_json
      verify_json=$(curl -fsSL --max-time 12 "\${curl_proxy_args[@]}" "https://api.telegram.org/bot\${bot_token}/getMe" 2>/dev/null || true)
      if echo "\${verify_json}" | grep -q '"ok":true'; then
        local bot_username
        bot_username=$(echo "\${verify_json}" | jq -r '.result.username // "stardown_bot"')
        ok "توکن تأیید شد! نام کاربری بات: @\${bot_username}"
        break
      else
        warn "امکان تأیید آنلاین توکن نبود (ممکن است سرور نیاز به پروکسی داشته باشد). ادامه با این توکن؟ (y/n)"
        read -r -p "> " keep_tok </dev/tty
        [[ "\${keep_tok}" =~ ^[Yy]$ ]] && break
      fi
    else
      err "فرمت توکن نادرست است! نمونه معتبر: 1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    fi
  done

  read -r -p "آیدی عددی ادمین‌ها (با کاما جدا کنید، مثلاً 123456789): " admin_ids </dev/tty || true
  read -r -p "کانال عضویت اجباری (اختیاری، مثلاً @mychannel - خالی بگذارید اگر نمی‌خواهید): " force_channel </dev/tty || true

  local api_mode="${config.botApiMode}"
  local local_api_url=""
  local tg_api_id=""
  local tg_api_hash=""
  local max_file_mb="${maxMb}"

  read -r -p "آیا می‌خواهید حالت فایل تا ۲ گیگابایت (Local Bot API) را فعال کنید؟ (y/N): " enable_local </dev/tty || true
  if [[ "\${enable_local:-n}" =~ ^[Yy]$ ]]; then
    api_mode="local_api"
    max_file_mb="2000"
    read -r -p "TELEGRAM_API_ID (از my.telegram.org): " tg_api_id </dev/tty || true
    read -r -p "TELEGRAM_API_HASH (از my.telegram.org): " tg_api_hash </dev/tty || true
    read -r -p "آدرس سرور Local Bot API [http://127.0.0.1:8081/bot]: " local_api_url </dev/tty || true
    [[ -z "\${local_api_url}" ]] && local_api_url="http://127.0.0.1:8081/bot"
  fi

  mkdir -p "\${INSTALL_DIR}/downloads" "\${INSTALL_DIR}/data"
  touch "\${INSTALL_DIR}/data/cookies.txt"

  cat > "\${INSTALL_DIR}/.env" <<EOF
# Generated automatically by Stardown Installer
BOT_NAME=stardown
BOT_TOKEN=\${bot_token}
ADMIN_IDS=\${admin_ids}
ACCESS_POLICY=${config.accessPolicy}
FORCE_JOIN_CHANNEL=\${force_channel}
BOT_API_MODE=\${api_mode}
LOCAL_BOT_API_URL=\${local_api_url}
TELEGRAM_API_ID=\${tg_api_id}
TELEGRAM_API_HASH=\${tg_api_hash}
MAX_FILE_SIZE_MB=\${max_file_mb}
DEFAULT_QUALITY=${config.defaultQuality}
AUDIO_FORMAT=${config.audioFormat}
MAX_CONCURRENT_DOWNLOADS=${config.maxConcurrentDownloads}
PROXY_URL=\${proxy_url}
COOKIES_FILE=\${INSTALL_DIR}/data/cookies.txt
DOWNLOAD_DIR=\${INSTALL_DIR}/downloads
GITHUB_REPO=\${REPO_USER}/\${REPO_NAME}
GITHUB_BRANCH=\${REPO_BRANCH}
EOF

  chmod 600 "\${INSTALL_DIR}/.env"
  ok "فایل پیکربندی \${INSTALL_DIR}/.env با دسترسی امن (600) ساخته شد."
}

create_systemd_service_and_cli() {
  echo ""
  info "گام ۴ از ۴ — ساخت سرویس systemd و دستور مدیریتی stardown"

  cat > "\${SERVICE_FILE}" <<EOF
[Unit]
Description=Stardown Telegram yt-dlp Downloader Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=\${INSTALL_DIR}
EnvironmentFile=\${INSTALL_DIR}/.env
ExecStart=\${INSTALL_DIR}/.venv/bin/python \${INSTALL_DIR}/bot.py
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
    systemctl enable --now stardown.service
    ok "سرویس stardown.service فعال و اجرا شد."
  else
    warn "systemd روی این سیستم موجود نیست؛ می‌توانید بات را دستی با دستور 'stardown run' اجرا کنید."
  fi

  # Weekly auto-update timer for yt-dlp
  if [[ "${config.autoUpdateYtDlp ? 'true' : 'false'}" == "true" ]] && [[ -d /etc/cron.daily ]]; then
    cat > /etc/cron.daily/stardown-ytdlp-update <<'CRONEOF'
#!/usr/bin/env bash
/opt/stardown/.venv/bin/pip install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet >/dev/null 2>&1 || true
systemctl restart stardown.service >/dev/null 2>&1 || true
CRONEOF
    chmod +x /etc/cron.daily/stardown-ytdlp-update
    ok "آپدیت خودکار روزانه yt-dlp تنظیم شد."
  fi

  # Install global CLI helper: stardown
  cat > "\${CLI_BIN}" <<'CLIEOF'
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="/opt/stardown"

case "\${1:-help}" in
  start)     systemctl start stardown.service && echo "Stardown started." ;;
  stop)      systemctl stop stardown.service && echo "Stardown stopped." ;;
  restart)   systemctl restart stardown.service && echo "Stardown restarted." ;;
  status)    systemctl status stardown.service --no-pager ;;
  logs)      journalctl -u stardown.service -f -n 80 ;;
  run)       cd "\${INSTALL_DIR}" && exec "\${INSTALL_DIR}/.venv/bin/python" bot.py ;;
  config)    \${EDITOR:-nano} "\${INSTALL_DIR}/.env" && systemctl restart stardown.service ;;
  cookies)   \${EDITOR:-nano} "\${INSTALL_DIR}/data/cookies.txt" ;;
  update)
    echo "Updating Stardown repository and yt-dlp..."
    git -C "\${INSTALL_DIR}" pull --ff-only
    "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade -r "\${INSTALL_DIR}/requirements.txt" --quiet
    "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || true
    systemctl restart stardown.service
    echo "Update complete."
    ;;
  uninstall)
    systemctl disable --now stardown.service || true
    rm -f /etc/systemd/system/stardown.service /etc/cron.daily/stardown-ytdlp-update /usr/local/bin/stardown
    systemctl daemon-reload || true
    rm -rf "\${INSTALL_DIR}"
    echo "Stardown completely removed."
    ;;
  *)
    echo "Stardown CLI — Telegram yt-dlp Bot Manager"
    echo "Usage: stardown {start|stop|restart|status|logs|update|config|cookies|run|uninstall}"
    ;;
esac
CLIEOF

  chmod +x "\${CLI_BIN}"
  ok "دستور مدیریتی 'stardown' نصب شد."
}

main() {
  require_root "$@"
  print_banner
  install_system_dependencies
  clone_or_update_repo
  setup_python_env
  collect_telegram_prerequisites
  create_systemd_service_and_cli

  echo ""
  echo -e "\${GREEN}\${BOLD}نصب بات Stardown با موفقیت کامل شد!\${NC}"
  echo "  مشاهده وضعیت:    stardown status"
  echo "  مشاهده لاگ‌ها:    stardown logs"
  echo "  آپدیت yt-dlp:    stardown update"
  echo "  ویرایش تنظیمات:  stardown config"
  echo "  تنظیم کوکی‌ها:   stardown cookies"
}

main "$@"
`;
}

function generatePublishGithubSh(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'your-username');
  const repo = sanitizeSlug(config.repoName, 'stardown');
  const branch = config.branch.trim() || 'main';
  const isPrivate = config.repoVisibility === 'private';

  return `#!/usr/bin/env bash
# ==============================================================================
# Stardown — Automated GitHub Repository Creator & Publisher
# Creates https://github.com/${user}/${repo} and pushes all Stardown files
# ==============================================================================
set -Eeuo pipefail

DEFAULT_USER="${user}"
DEFAULT_REPO="${repo}"
DEFAULT_BRANCH="${branch}"
DEFAULT_PRIVATE="${isPrivate ? 'true' : 'false'}"

echo "=== انتشار خودکار پروژه Stardown روی گیت‌هاب ==="
read -r -p "نام کاربری گیت‌هاب [\${DEFAULT_USER}]: " GH_USER
GH_USER="\${GH_USER:-\${DEFAULT_USER}}"

read -r -p "نام مخزن [\${DEFAULT_REPO}]: " GH_REPO
GH_REPO="\${GH_REPO:-\${DEFAULT_REPO}}"

read -r -p "شاخه پیش‌فرض [\${DEFAULT_BRANCH}]: " GH_BRANCH
GH_BRANCH="\${GH_BRANCH:-\${DEFAULT_BRANCH}}"

if ! command -v git >/dev/null 2>&1; then
  echo "خطا: git نصب نیست. لطفاً ابتدا git را نصب کنید."
  exit 1
fi

# Update placeholder username in install.sh and README.md if changed
if [[ "\${GH_USER}" != "${user}" ]] || [[ "\${GH_REPO}" != "${repo}" ]]; then
  sed -i.bak "s|${user}/${repo}|\${GH_USER}/\${GH_REPO}|g" install.sh README.md && rm -f install.sh.bak README.md.bak
fi

if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  echo "ابزار GitHub CLI (gh) متصل است؛ ساخت مخزن و Push خودکار..."
  VIS_FLAG="--public"
  [[ "\${DEFAULT_PRIVATE}" == "true" ]] && VIS_FLAG="--private"
  git init -b "\${GH_BRANCH}"
  git add .
  git commit -m "feat: initial stardown telegram yt-dlp bot & one-command installer" || true
  gh repo create "\${GH_USER}/\${GH_REPO}" "\${VIS_FLAG}" --source=. --remote=origin --push
else
  echo "برای ساخت خودکار مخزن بدون gh، یک Personal Access Token (دارای دسترسی repo) وارد کنید:"
  echo "لینک ساخت سریع توکن: https://github.com/settings/tokens/new?scopes=repo&description=stardown-deploy"
  read -r -s -p "GitHub Personal Access Token: " GH_TOKEN
  echo ""
  if [[ -z "\${GH_TOKEN}" ]]; then
    echo "توکن وارد نشد. لغو عملیات."
    exit 1
  fi

  curl -fsSL -X POST \\
    -H "Authorization: Bearer \${GH_TOKEN}" \\
    -H "Accept: application/vnd.github+json" \\
    https://api.github.com/user/repos \\
    -d "{\\"name\\":\\"\${GH_REPO}\\",\\"description\\":\\"Stardown Telegram yt-dlp Downloader Bot with One-Command Installer\\",\\"private\\":\${DEFAULT_PRIVATE}}" >/dev/null || true

  git init -b "\${GH_BRANCH}"
  git add .
  git commit -m "feat: initial stardown telegram yt-dlp bot & one-command installer" || true
  git remote remove origin >/dev/null 2>&1 || true
  git remote add origin "https://\${GH_TOKEN}@github.com/\${GH_USER}/\${GH_REPO}.git"
  git push -u origin "\${GH_BRANCH}"
  # Clean token from local .git/config
  git remote set-url origin "https://github.com/\${GH_USER}/\${GH_REPO}.git"
fi

echo ""
echo "پروژه Stardown با موفقیت روی گیت‌هاب منتشر شد!"
echo "دستور نصب تک‌خطی روی هر سرور لینوکس:"
echo ""
echo "  bash <(curl -fsSL https://raw.githubusercontent.com/\${GH_USER}/\${GH_REPO}/\${GH_BRANCH}/install.sh)"
echo ""
`;
}

function generateConfigPy(config: StardownConfig): string {
  const maxMb = getMaxFileSizeMb(config.botApiMode);
  return `"""Typed configuration loader for Stardown Telegram Bot."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()


def _parse_int_set(raw: str) -> set[int]:
    result: set[int] = set()
    for part in raw.split(","):
        cleaned = part.strip()
        if cleaned.isdigit():
            result.add(int(cleaned))
    return result


@dataclass(slots=True)
class Settings:
    bot_name: str = "stardown"
    bot_token: str = ""
    admin_ids: set[int] = field(default_factory=set)
    allowed_ids: set[int] = field(default_factory=set)
    access_policy: str = "${config.accessPolicy}"
    force_join_channel: str = ""
    bot_api_mode: str = "${config.botApiMode}"
    local_bot_api_url: str = ""
    max_file_size_mb: int = ${maxMb}
    default_quality: str = "${config.defaultQuality}"
    audio_format: str = "${config.audioFormat}"
    max_concurrent_downloads: int = ${config.maxConcurrentDownloads}
    proxy_url: str = ""
    cookies_file: Path = Path("data/cookies.txt")
    download_dir: Path = Path("downloads")

    @classmethod
    def from_env(cls) -> "Settings":
        token = os.getenv("BOT_TOKEN", "").strip()
        if not token:
            raise RuntimeError("BOT_TOKEN is required. Run 'stardown config' or set .env.")

        download_dir = Path(os.getenv("DOWNLOAD_DIR", "downloads")).resolve()
        download_dir.mkdir(parents=True, exist_ok=True)

        cookies_file = Path(os.getenv("COOKIES_FILE", "data/cookies.txt")).resolve()
        cookies_file.parent.mkdir(parents=True, exist_ok=True)

        return cls(
            bot_name=os.getenv("BOT_NAME", "stardown").strip() or "stardown",
            bot_token=token,
            admin_ids=_parse_int_set(os.getenv("ADMIN_IDS", "")),
            allowed_ids=_parse_int_set(os.getenv("ALLOWED_IDS", "")),
            access_policy=os.getenv("ACCESS_POLICY", "${config.accessPolicy}").strip().lower(),
            force_join_channel=os.getenv("FORCE_JOIN_CHANNEL", "").strip(),
            bot_api_mode=os.getenv("BOT_API_MODE", "${config.botApiMode}").strip().lower(),
            local_bot_api_url=os.getenv("LOCAL_BOT_API_URL", "").strip(),
            max_file_size_mb=int(os.getenv("MAX_FILE_SIZE_MB", "${maxMb}")),
            default_quality=os.getenv("DEFAULT_QUALITY", "${config.defaultQuality}").strip(),
            audio_format=os.getenv("AUDIO_FORMAT", "${config.audioFormat}").strip().lower(),
            max_concurrent_downloads=max(1, int(os.getenv("MAX_CONCURRENT_DOWNLOADS", "${config.maxConcurrentDownloads}"))),
            proxy_url=os.getenv("PROXY_URL", "").strip(),
            cookies_file=cookies_file,
            download_dir=download_dir,
        )
`;
}

function generateDownloaderPy(config: StardownConfig): string {
  return `"""yt-dlp asynchronous wrapper for Stardown."""

from __future__ import annotations

import asyncio
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Coroutine

import yt_dlp

from config import Settings

ProgressCallback = Callable[[float, str, str], Coroutine[Any, Any, None]]


@dataclass(slots=True)
class MediaInfo:
    url: str
    title: str
    uploader: str
    extractor: str
    duration: int
    thumbnail: str | None
    is_playlist: bool


@dataclass(slots=True)
class DownloadResult:
    file_path: Path
    title: str
    duration: int
    width: int | None
    height: int | None
    is_audio: bool
    file_size_bytes: int
    work_dir: Path


class StardownExtractor:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._semaphore = asyncio.Semaphore(settings.max_concurrent_downloads)

    def _base_options(self) -> dict[str, Any]:
        opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "geo_bypass": True,
            "retries": 5,
            "fragment_retries": 5,
            "concurrent_fragment_downloads": 4,
            "socket_timeout": 30,
        }
        if self.settings.proxy_url:
            opts["proxy"] = self.settings.proxy_url
        if ${config.enableCookies ? 'True' : 'False'} and self.settings.cookies_file.exists() and self.settings.cookies_file.stat().st_size > 16:
            opts["cookiefile"] = str(self.settings.cookies_file)
        return opts

    async def probe(self, url: str) -> MediaInfo:
        loop = asyncio.get_running_loop()

        def _extract() -> dict[str, Any]:
            opts = {**self._base_options(), "skip_download": True}
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(url, download=False)

        raw = await loop.run_in_executor(None, _extract)
        if not raw:
            raise ValueError("هیچ رسانه‌ای در این لینک پیدا نشد.")

        is_playlist = raw.get("_type") == "playlist"
        entry = raw["entries"][0] if is_playlist and raw.get("entries") else raw

        return MediaInfo(
            url=url,
            title=(entry.get("title") or "Untitled Media")[:160],
            uploader=str(entry.get("uploader") or entry.get("channel") or "Unknown"),
            extractor=str(entry.get("extractor_key") or "Generic"),
            duration=int(entry.get("duration") or 0),
            thumbnail=entry.get("thumbnail"),
            is_playlist=is_playlist,
        )

    def _format_selector(self, preset: str) -> tuple[str, list[dict[str, Any]], bool]:
        if preset == "audio":
            audio_fmt = self.settings.audio_format
            return (
                "bestaudio/best",
                [
                    {
                        "key": "FFmpegExtractAudio",
                        "preferredcodec": audio_fmt,
                        "preferredquality": "320" if audio_fmt == "mp3" else "192",
                    },
                    {"key": "FFmpegMetadata"},
                ],
                True,
            )

        height_map = {
            "1080": "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/best",
            "720": "bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/best",
            "480": "bv*[height<=480][ext=mp4]+ba[ext=m4a]/bv*[height<=480]+ba/b[height<=480]/best",
            "best": "bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/best",
        }
        selector = height_map.get(preset, height_map["best"])
        return selector, [], False

    async def download(
        self,
        url: str,
        preset: str,
        on_progress: ProgressCallback | None = None,
    ) -> DownloadResult:
        async with self._semaphore:
            loop = asyncio.get_running_loop()
            work_dir = self.settings.download_dir / uuid.uuid4().hex[:12]
            work_dir.mkdir(parents=True, exist_ok=True)
            fmt_selector, postprocessors, is_audio = self._format_selector(preset)
            last_pct = -10.0

            def _hook(status: dict[str, Any]) -> None:
                nonlocal last_pct
                if not on_progress or status.get("status") != "downloading":
                    return
                total = status.get("total_bytes") or status.get("total_bytes_estimate") or 0
                downloaded = status.get("downloaded_bytes") or 0
                pct = (downloaded / total * 100.0) if total else 0.0
                if pct - last_pct >= 12.0 or pct >= 99.0:
                    last_pct = pct
                    speed = status.get("_speed_str", "").strip() or "—"
                    eta = status.get("_eta_str", "").strip() or "—"
                    asyncio.run_coroutine_threadsafe(on_progress(pct, speed, eta), loop)

            def _run() -> DownloadResult:
                opts: dict[str, Any] = {
                    **self._base_options(),
                    "format": fmt_selector,
                    "outtmpl": str(work_dir / "%(title).70s.%(ext)s"),
                    "merge_output_format": None if is_audio else "mp4",
                    "postprocessors": postprocessors,
                    "progress_hooks": [_hook],
                    "max_filesize": self.settings.max_file_size_mb * 1024 * 1024,
                }
                with yt_dlp.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(url, download=True)
                    if not info:
                        raise RuntimeError("دانلود فایل ناموفق بود.")
                    if info.get("_type") == "playlist" and info.get("entries"):
                        info = info["entries"][0]

                candidates = sorted(
                    (p for p in work_dir.iterdir() if p.is_file() and not p.name.endswith(".part")),
                    key=lambda p: p.stat().st_size,
                    reverse=True,
                )
                if not candidates:
                    raise FileNotFoundError("فایل خروجی پس از دانلود یافت نشد.")

                out_file = candidates[0]
                return DownloadResult(
                    file_path=out_file,
                    title=str(info.get("title") or out_file.stem)[:180],
                    duration=int(info.get("duration") or 0),
                    width=info.get("width"),
                    height=info.get("height"),
                    is_audio=is_audio,
                    file_size_bytes=out_file.stat().st_size,
                    work_dir=work_dir,
                )

            try:
                return await loop.run_in_executor(None, _run)
            except Exception:
                shutil.rmtree(work_dir, ignore_errors=True)
                raise

    @staticmethod
    def cleanup(work_dir: Path) -> None:
        shutil.rmtree(work_dir, ignore_errors=True)
`;
}

function generateBotPy(config: StardownConfig): string {
  return `"""Stardown — Universal Telegram Downloader Bot powered by yt-dlp."""

from __future__ import annotations

import asyncio
import logging
import re
import subprocess
import sys
import uuid
from dataclasses import dataclass
from typing import Final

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

URL_REGEX: Final[re.Pattern[str]] = re.compile(r"""https?://[^\\s<>"']+""", re.IGNORECASE)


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
            "به بات دانلودر Stardown خوش آمدید.\\n\\n"
            "کافیست لینک هر ویدئو یا فایل صوتی از یوتیوب، اینستاگرام، تیک‌تاک، ایکس، آپارات، ساندکلود و بیش از ۱۰۰۰ سایت دیگر را بفرستید تا کیفیت مورد نظرتان را دانلود کنم.\\n\\n"
            f"سقف حجم ارسال فایل: {limit_text}\\n"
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
        await update.effective_message.reply_text("\\n".join(lines))

    async def cmd_stats(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not update.effective_message or not update.effective_user:
            return
        if not self._is_admin(update.effective_user.id):
            await update.effective_message.reply_text("این دستور فقط برای ادمین بات فعال است.")
            return
        await update.effective_message.reply_text(
            f"وضعیت Stardown:\\n"
            f"• مجموع دانلودهای موفق این نشست: {self.total_downloads}\\n"
            f"• حالت API تلگرام: {self.settings.bot_api_mode} (سقف {self.settings.max_file_size_mb} MB)\\n"
            f"• دانلود همزمان مجاز: {self.settings.max_concurrent_downloads}\\n"
            f"• وضعیت پروکسی: {'فعال' if self.settings.proxy_url else 'غیرفعال'}"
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
            await status_msg.edit_text(f"خطا در بروزرسانی yt-dlp:\\n{err_tail}")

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
                f"امکان استخراج این لینک وجود نداشت.\\nجزئیات: {str(exc)[:220]}"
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
            f"عنوان: {info.title}\\n"
            f"منبع: {info.extractor} · سازنده: {info.uploader}\\n"
            f"مدت زمان: {dur_text}\\n\\n"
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
                    f"در حال دانلود: {req.title}\\n"
                    f"[{bar}] {pct:.0f}%\\n"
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
                caption = f"{result.title}\\nدانلود شده با Stardown"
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
            await query.edit_message_text(f"خطا در دانلود یا ارسال فایل:\\n{str(exc)[:260]}")
        finally:
            if result:
                self.extractor.cleanup(result.work_dir)

    def build_application(self) -> Application:
        builder = Application.builder().token(self.settings.bot_token)
        if self.settings.bot_api_mode == "local_api" and self.settings.local_bot_api_url:
            base = self.settings.local_bot_api_url.rstrip("/")
            builder = builder.base_url(f"{base}/").local_mode(True)
        if self.settings.proxy_url:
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
    app.run_polling(drop_pending_updates=True)


if __name__ == "__main__":
    main()
`;
}

function generateRequirementsTxt(): string {
  return `# Stardown Python Dependencies
python-telegram-bot>=21.6,<23.0
python-dotenv>=1.0.1
yt-dlp @ git+https://github.com/yt-dlp/yt-dlp.git
`;
}

function generateEnvExample(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'your-username');
  const repo = sanitizeSlug(config.repoName, 'stardown');
  const maxMb = getMaxFileSizeMb(config.botApiMode);
  const tokenVal = config.includeSecretsInEnv && config.botToken.trim()
    ? config.botToken.trim()
    : '1234567890:REPLACE_WITH_BOTFATHER_TOKEN';
  const apiIdVal = config.includeSecretsInEnv && config.telegramApiId.trim()
    ? config.telegramApiId.trim()
    : '';
  const apiHashVal = config.includeSecretsInEnv && config.telegramApiHash.trim()
    ? config.telegramApiHash.trim()
    : '';

  return `# ============================================================
# Stardown Environment Configuration
# Copy to .env or let install.sh generate it interactively
# ============================================================
BOT_NAME=stardown
BOT_TOKEN=${tokenVal}
ADMIN_IDS=${config.adminIds.trim() || '123456789'}
ACCESS_POLICY=${config.accessPolicy}
FORCE_JOIN_CHANNEL=${config.forceJoinChannel.trim()}

# Telegram Bot API Mode: standard (50MB) or local_api (2000MB)
BOT_API_MODE=${config.botApiMode}
LOCAL_BOT_API_URL=${config.botApiMode === 'local_api' ? 'http://telegram-bot-api:8081/bot' : ''}
TELEGRAM_API_ID=${apiIdVal}
TELEGRAM_API_HASH=${apiHashVal}
MAX_FILE_SIZE_MB=${maxMb}

# yt-dlp Downloader Settings
DEFAULT_QUALITY=${config.defaultQuality}
AUDIO_FORMAT=${config.audioFormat}
MAX_CONCURRENT_DOWNLOADS=${config.maxConcurrentDownloads}
PROXY_URL=${config.proxyUrl.trim()}
COOKIES_FILE=data/cookies.txt
DOWNLOAD_DIR=downloads

# GitHub Repository Metadata
GITHUB_REPO=${user}/${repo}
GITHUB_BRANCH=${config.branch.trim() || 'main'}
`;
}

function generateDockerfile(): string {
  return `FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \\
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \\
    ffmpeg \\
    git \\
    curl \\
    ca-certificates \\
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip \\
 && pip install --no-cache-dir -r requirements.txt

COPY config.py downloader.py bot.py ./
RUN mkdir -p /app/downloads /app/data

CMD ["python", "bot.py"]
`;
}

function generateDockerCompose(config: StardownConfig): string {
  const localApiService =
    config.botApiMode === 'local_api'
      ? `
  telegram-bot-api:
    image: aiogram/telegram-bot-api:latest
    container_name: stardown-telegram-api
    restart: unless-stopped
    environment:
      TELEGRAM_API_ID: "\${TELEGRAM_API_ID}"
      TELEGRAM_API_HASH: "\${TELEGRAM_API_HASH}"
      TELEGRAM_LOCAL: "1"
    volumes:
      - telegram_api_data:/var/lib/telegram-bot-api
    ports:
      - "127.0.0.1:8081:8081"
`
      : '';

  const dependsBlock =
    config.botApiMode === 'local_api'
      ? `    depends_on:
      - telegram-bot-api
`
      : '';

  const volumesBlock =
    config.botApiMode === 'local_api'
      ? `
volumes:
  telegram_api_data:
`
      : '';

  return `services:
  stardown:
    build: .
    container_name: stardown-bot
    restart: unless-stopped
    env_file:
      - .env
${dependsBlock}    volumes:
      - ./data:/app/data
      - ./downloads:/app/downloads
${localApiService}${volumesBlock}`;
}

function generateReadme(config: StardownConfig): string {
  const installCmd = buildInstallCommand(config);
  const repoUrl = buildGitHubRepoUrl(config);
  const maxMb = getMaxFileSizeMb(config.botApiMode);

  return `# Stardown — بات دانلودر همه‌کاره تلگرام (مبتنی بر yt-dlp)

**Stardown** یک بات تلگرام سریع و متن‌باز مبتنی بر مخزن رسمی [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp) است که امکان دانلود ویدئو و صوت از بیش از ۱۰۰۰ سایت (یوتیوب، اینستاگرام، تیک‌تاک، ایکس/توییتر، آپارات، ساندکلود، ردیت، پینترست و لینک‌های مستقیم) را با انتخاب کیفیت و نوار پیشرفت زنده فراهم می‌کند.

## نصب تک‌دستوره از گیت‌هاب (لینوکس)

\`\`\`bash
${installCmd}
\`\`\`

نصاب تعاملی به‌صورت خودکار تمام موارد زیر را بررسی، دریافت و پیکربندی می‌کند:
1. نصب پیش‌نیازهای سیستم (\`python3\`، \`ffmpeg\`، \`git\`، \`curl\`)
2. دریافت آخرین نسخه سورس **Stardown** از گیت‌هاب (${repoUrl}) و نصب آخرین نسخه **yt-dlp**
3. دریافت و اعتبارسنجی پیش‌نیازهای تلگرام (\`BOT_TOKEN\` از \`@BotFather\`، آیدی ادمین، کانال عضویت اجباری، پروکسی و حالت ${maxMb}MB)
4. ساخت سرویس دائمی \`systemd\` (\`stardown.service\`) و ابزار خط فرمان \`stardown\`

## انتشار سریع مخزن روی گیت‌هاب خودتان

اگر هنوز فایل‌ها را روی گیت‌هاب قرار نداده‌اید، اسکریپت \`publish-github.sh\` را اجرا کنید تا مخزن را بسازد و پوش کند:

\`\`\`bash
chmod +x publish-github.sh
./publish-github.sh
\`\`\`

## دستورات مدیریتی روی سرور

\`\`\`bash
stardown status     # مشاهده وضعیت اجرای بات
stardown logs       # نمایش زنده لاگ‌ها
stardown restart    # راه‌اندازی مجدد بات
stardown update     # بروزرسانی سورس و آخرین نسخه yt-dlp
stardown config     # ویرایش فایل .env
stardown cookies    # قرار دادن cookies.txt برای اینستاگرام و یوتیوب
stardown uninstall  # حذف کامل بات و سرویس
\`\`\`

## اجرای داکری (اختیاری)

\`\`\`bash
cp .env.example .env
docker compose up -d --build
\`\`\`

---
Repository: ${escapeDoubleQuoted(repoUrl)}
Engine: https://github.com/yt-dlp/yt-dlp
`;
}

function generateGitignore(): string {
  return `.env
.venv/
__pycache__/
*.pyc
downloads/
data/cookies.txt
*.part
.DS_Store
`;
}

export function generateStardownRepository(config: StardownConfig): GeneratedRepoFile[] {
  return [
    {
      path: 'install.sh',
      language: 'bash',
      summary: 'نصاب تک‌دستوره تعاملی لینوکس (نصب پیش‌نیازها، کلون گیت‌هاب، دریافت توکن تلگرام و ساخت سرویس systemd)',
      executable: true,
      content: generateInstallSh(config),
    },
    {
      path: 'publish-github.sh',
      language: 'bash',
      summary: 'اسکریپت ساخت خودکار مخزن گیت‌هاب و Push تمام فایل‌های Stardown',
      executable: true,
      content: generatePublishGithubSh(config),
    },
    {
      path: 'bot.py',
      language: 'python',
      summary: 'هسته اصلی بات تلگرام Stardown با کیبورد انتخاب کیفیت، نوار پیشرفت و پنل ادمین',
      content: generateBotPy(config),
    },
    {
      path: 'downloader.py',
      language: 'python',
      summary: 'موتور دانلود ناهمگام مبتنی بر yt-dlp با پشتیبانی از FFmpeg، پروکسی و کوکی',
      content: generateDownloaderPy(config),
    },
    {
      path: 'config.py',
      language: 'python',
      summary: 'ماژول خواندن و اعتبارسنجی تنظیمات از فایل .env',
      content: generateConfigPy(config),
    },
    {
      path: 'requirements.txt',
      language: 'text',
      summary: 'پکیج‌های پایتون شامل python-telegram-bot و مخزن رسمی yt-dlp',
      content: generateRequirementsTxt(),
    },
    {
      path: '.env.example',
      language: 'dotenv',
      summary: 'قالب فایل متغیرهای محیطی تلگرام، گیت‌هاب و دانلودر',
      content: generateEnvExample(config),
    },
    {
      path: 'Dockerfile',
      language: 'dockerfile',
      summary: 'ایمیج آماده Docker همراه با Python 3.12 و FFmpeg',
      content: generateDockerfile(),
    },
    {
      path: 'docker-compose.yml',
      language: 'yaml',
      summary:
        config.botApiMode === 'local_api'
          ? 'راه‌اندازی بات همراه با کانتینر Local Telegram Bot API (سقف ۲ گیگابایت)'
          : 'پیکربندی Docker Compose برای اجرای سریع بات Stardown',
      content: generateDockerCompose(config),
    },
    {
      path: 'README.md',
      language: 'markdown',
      summary: 'مستندات کامل مخزن گیت‌هاب با دستور نصب تک‌خطی و راهنمای مدیریت',
      content: generateReadme(config),
    },
    {
      path: '.gitignore',
      language: 'text',
      summary: 'جلوگیری از انتشار تصادفی .env، کوکی‌ها و فایل‌های موقت دانلود در گیت‌هاب',
      content: generateGitignore(),
    },
  ];
}
