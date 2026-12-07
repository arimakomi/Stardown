#!/usr/bin/env bash
# ==============================================================================
# Stardown — One-Command GitHub Installer for yt-dlp Telegram Downloader Bot
# Repository: https://github.com/arimakomi/Stardown
# Engine:     https://github.com/yt-dlp/yt-dlp
# ==============================================================================
set -Eeuo pipefail

APP_NAME="stardown"
INSTALL_DIR="/opt/stardown"
REPO_USER="${STARDOWN_GITHUB_USER:-arimakomi}"
REPO_NAME="${STARDOWN_GITHUB_REPO:-Stardown}"
REPO_BRANCH="${STARDOWN_GITHUB_BRANCH:-main}"
REPO_URL="https://github.com/${REPO_USER}/${REPO_NAME}.git"
SERVICE_FILE="/etc/systemd/system/stardown.service"
CLI_BIN="/usr/local/bin/stardown"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

info()  { echo -e "${BLUE}[stardown]${NC} $*"; }
ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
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
  echo -e "${CYAN}${BOLD}"
  echo "  ███████╗████████╗ █████╗ ██████╗ ██████╗  ██████╗ ██╗    ██╗███╗   ██╗"
  echo "  ██╔════╝╚══██╔══╝██╔══██╗██╔══██╗██╔══██╗██╔═══██╗██║    ██║████╗  ██║"
  echo "  ███████╗   ██║   ███████║██████╔╝██║  ██║██║   ██║██║ █╗ ██║██╔██╗ ██║"
  echo "  ╚════██║   ██║   ██╔══██║██╔══██╗██║  ██║██║   ██║██║███╗██║██║╚██╗██║"
  echo "  ███████║   ██║   ██║  ██║██║  ██║██████╔╝╚██████╔╝╚███╔███╔╝██║ ╚████║"
  echo "  ╚══════╝   ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝╚═════╝  ╚═════╝  ╚══╝╚══╝ ╚═╝  ╚═══╝"
  echo -e "${NC}"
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
  read -r -p "نام کاربری گیت‌هاب [${REPO_USER}]: " input_user </dev/tty || true
  [[ -n "${input_user:-}" ]] && REPO_USER="${input_user}"

  read -r -p "نام مخزن گیت‌هاب [${REPO_NAME}]: " input_repo </dev/tty || true
  [[ -n "${input_repo:-}" ]] && REPO_NAME="${input_repo}"

  read -r -p "شاخه (Branch) [${REPO_BRANCH}]: " input_branch </dev/tty || true
  [[ -n "${input_branch:-}" ]] && REPO_BRANCH="${input_branch}"

  read -r -s -p "توکن گیت‌هاب (فقط اگر مخزن Private است، وگرنه Enter بزنید): " gh_pat </dev/tty || true
  echo ""

  if [[ -n "${gh_pat:-}" ]]; then
    CLONE_URL="https://${gh_pat}@github.com/${REPO_USER}/${REPO_NAME}.git"
  else
    CLONE_URL="https://github.com/${REPO_USER}/${REPO_NAME}.git"
  fi

  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    info "مخزن Stardown از قبل وجود دارد؛ در حال دریافت آخرین تغییرات..."
    git -C "${INSTALL_DIR}" fetch --all --quiet
    git -C "${INSTALL_DIR}" checkout "${REPO_BRANCH}" --quiet
    git -C "${INSTALL_DIR}" pull --ff-only origin "${REPO_BRANCH}" --quiet
  else
    rm -rf "${INSTALL_DIR}"
    info "در حال کلون کردن مخزن از https://github.com/${REPO_USER}/${REPO_NAME}..."
    git clone --depth 1 --branch "${REPO_BRANCH}" "${CLONE_URL}" "${INSTALL_DIR}"
  fi

  # Remove token from git remote after clone for security
  git -C "${INSTALL_DIR}" remote set-url origin "https://github.com/${REPO_USER}/${REPO_NAME}.git"
  ok "فایل‌های Stardown در ${INSTALL_DIR} آماده شدند."
}

setup_python_env() {
  echo ""
  info "گام ۲ از ۴ — ساخت محیط ایزوله پایتون و نصب yt-dlp از گیت‌هاب رسمی"
  python3 -m venv "${INSTALL_DIR}/.venv"
  "${INSTALL_DIR}/.venv/bin/pip" install --upgrade pip wheel --quiet
  "${INSTALL_DIR}/.venv/bin/pip" install -r "${INSTALL_DIR}/requirements.txt" --quiet
  # Ensure latest yt-dlp directly from https://github.com/yt-dlp/yt-dlp
  "${INSTALL_DIR}/.venv/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \
    "${INSTALL_DIR}/.venv/bin/pip" install --upgrade yt-dlp --quiet
  YTDLP_VER=$("${INSTALL_DIR}/.venv/bin/yt-dlp" --version || echo "latest")
  ok "محیط پایتون و yt-dlp (نسخه ${YTDLP_VER}) با موفقیت نصب شد."
}

collect_telegram_prerequisites() {
  echo ""
  info "گام ۳ از ۴ — دریافت پیش‌نیازهای تلگرام (Telegram Prerequisites)"
  echo "  راهنما: توکن بات را از @BotFather و آیدی عددی خود را از @userinfobot بگیرید."

  read -r -p "پروکسی HTTP/SOCKS5 (اختیاری، مثلاً socks5://127.0.0.1:1080 - خالی بگذارید اگر نیاز نیست): " proxy_url </dev/tty || true
  local curl_proxy_args=()
  if [[ -n "${proxy_url:-}" ]]; then
    curl_proxy_args=(--proxy "${proxy_url}")
  fi

  local bot_token=""
  while true; do
    read -r -p "توکن بات تلگرام (BOT_TOKEN): " bot_token </dev/tty
    if [[ "${bot_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
      info "در حال اعتبارسنجی توکن با API تلگرام..."
      local verify_json
      verify_json=$(curl -fsSL --max-time 12 "${curl_proxy_args[@]}" "https://api.telegram.org/bot${bot_token}/getMe" 2>/dev/null || true)
      if echo "${verify_json}" | grep -q '"ok":true'; then
        local bot_username
        bot_username=$(echo "${verify_json}" | jq -r '.result.username // "stardown_bot"')
        ok "توکن تأیید شد! نام کاربری بات: @${bot_username}"
        break
      else
        warn "امکان تأیید آنلاین توکن نبود (ممکن است سرور نیاز به پروکسی داشته باشد). ادامه با این توکن؟ (y/n)"
        read -r -p "> " keep_tok </dev/tty
        [[ "${keep_tok}" =~ ^[Yy]$ ]] && break
      fi
    else
      err "فرمت توکن نادرست است! نمونه معتبر: 1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    fi
  done

  read -r -p "آیدی عددی ادمین‌ها (با کاما جدا کنید، مثلاً 123456789): " admin_ids </dev/tty || true
  read -r -p "کانال عضویت اجباری (اختیاری، مثلاً @mychannel - خالی بگذارید اگر نمی‌خواهید): " force_channel </dev/tty || true

  local api_mode="standard"
  local local_api_url=""
  local tg_api_id=""
  local tg_api_hash=""
  local max_file_mb="50"

  read -r -p "آیا می‌خواهید حالت فایل تا ۲ گیگابایت (Local Bot API) را فعال کنید؟ (y/N): " enable_local </dev/tty || true
  if [[ "${enable_local:-n}" =~ ^[Yy]$ ]]; then
    api_mode="local_api"
    max_file_mb="2000"
    read -r -p "TELEGRAM_API_ID (از my.telegram.org): " tg_api_id </dev/tty || true
    read -r -p "TELEGRAM_API_HASH (از my.telegram.org): " tg_api_hash </dev/tty || true
    read -r -p "آدرس سرور Local Bot API [http://127.0.0.1:8081/bot]: " local_api_url </dev/tty || true
    [[ -z "${local_api_url}" ]] && local_api_url="http://127.0.0.1:8081/bot"
  fi

  mkdir -p "${INSTALL_DIR}/downloads" "${INSTALL_DIR}/data"
  touch "${INSTALL_DIR}/data/cookies.txt"

  cat > "${INSTALL_DIR}/.env" <<EOF
# Generated automatically by Stardown Installer
BOT_NAME=stardown
BOT_TOKEN=${bot_token}
ADMIN_IDS=${admin_ids}
ACCESS_POLICY=public
FORCE_JOIN_CHANNEL=${force_channel}
BOT_API_MODE=${api_mode}
LOCAL_BOT_API_URL=${local_api_url}
TELEGRAM_API_ID=${tg_api_id}
TELEGRAM_API_HASH=${tg_api_hash}
MAX_FILE_SIZE_MB=${max_file_mb}
DEFAULT_QUALITY=1080
AUDIO_FORMAT=mp3
MAX_CONCURRENT_DOWNLOADS=3
PROXY_URL=${proxy_url}
COOKIES_FILE=${INSTALL_DIR}/data/cookies.txt
DOWNLOAD_DIR=${INSTALL_DIR}/downloads
GITHUB_REPO=${REPO_USER}/${REPO_NAME}
GITHUB_BRANCH=${REPO_BRANCH}
EOF

  chmod 600 "${INSTALL_DIR}/.env"
  ok "فایل پیکربندی ${INSTALL_DIR}/.env با دسترسی امن (600) ساخته شد."
}

create_systemd_service_and_cli() {
  echo ""
  info "گام ۴ از ۴ — ساخت سرویس systemd و دستور مدیریتی stardown"

  cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=Stardown Telegram yt-dlp Downloader Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${INSTALL_DIR}/.env
ExecStart=${INSTALL_DIR}/.venv/bin/python ${INSTALL_DIR}/bot.py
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
  if [[ "true" == "true" ]] && [[ -d /etc/cron.daily ]]; then
    cat > /etc/cron.daily/stardown-ytdlp-update <<'CRONEOF'
#!/usr/bin/env bash
/opt/stardown/.venv/bin/pip install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet >/dev/null 2>&1 || true
systemctl restart stardown.service >/dev/null 2>&1 || true
CRONEOF
    chmod +x /etc/cron.daily/stardown-ytdlp-update
    ok "آپدیت خودکار روزانه yt-dlp تنظیم شد."
  fi

  # Install global CLI helper: stardown
  cat > "${CLI_BIN}" <<'CLIEOF'
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="/opt/stardown"

case "${1:-help}" in
  start)     systemctl start stardown.service && echo "Stardown started." ;;
  stop)      systemctl stop stardown.service && echo "Stardown stopped." ;;
  restart)   systemctl restart stardown.service && echo "Stardown restarted." ;;
  status)    systemctl status stardown.service --no-pager ;;
  logs)      journalctl -u stardown.service -f -n 80 ;;
  run)       cd "${INSTALL_DIR}" && exec "${INSTALL_DIR}/.venv/bin/python" bot.py ;;
  config)    ${EDITOR:-nano} "${INSTALL_DIR}/.env" && systemctl restart stardown.service ;;
  cookies)   ${EDITOR:-nano} "${INSTALL_DIR}/data/cookies.txt" ;;
  update)
    echo "Updating Stardown repository and yt-dlp..."
    git -C "${INSTALL_DIR}" pull --ff-only
    "${INSTALL_DIR}/.venv/bin/pip" install --upgrade -r "${INSTALL_DIR}/requirements.txt" --quiet
    "${INSTALL_DIR}/.venv/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || true
    systemctl restart stardown.service
    echo "Update complete."
    ;;
  uninstall)
    systemctl disable --now stardown.service || true
    rm -f /etc/systemd/system/stardown.service /etc/cron.daily/stardown-ytdlp-update /usr/local/bin/stardown
    systemctl daemon-reload || true
    rm -rf "${INSTALL_DIR}"
    echo "Stardown completely removed."
    ;;
  *)
    echo "Stardown CLI — Telegram yt-dlp Bot Manager"
    echo "Usage: stardown {start|stop|restart|status|logs|update|config|cookies|run|uninstall}"
    ;;
esac
CLIEOF

  chmod +x "${CLI_BIN}"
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
  echo -e "${GREEN}${BOLD}نصب بات Stardown با موفقیت کامل شد!${NC}"
  echo "  مشاهده وضعیت:    stardown status"
  echo "  مشاهده لاگ‌ها:    stardown logs"
  echo "  آپدیت yt-dlp:    stardown update"
  echo "  ویرایش تنظیمات:  stardown config"
  echo "  تنظیم کوکی‌ها:   stardown cookies"
}

main "$@"
