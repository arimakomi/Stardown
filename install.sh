#!/usr/bin/env bash
# ==============================================================================
# Stardown - One-Command GitHub Installer for yt-dlp Telegram Downloader Bot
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
      warn "Installer requires root privileges; re-running with sudo..."
      exec sudo -E bash "$0" "$@"
    else
      err "Please run this installer as root or with sudo."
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
  info "Checking and installing system prerequisites (python3, venv, ffmpeg, aria2, git, curl, jq)..."
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y -qq
    apt-get install -y -qq python3 python3-pip python3-venv ffmpeg aria2 git curl ca-certificates jq
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q python3 python3-pip ffmpeg aria2 git curl ca-certificates jq
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q epel-release || true
    yum install -y -q python3 python3-pip ffmpeg aria2 git curl ca-certificates jq
  elif command -v pacman >/dev/null 2>&1; then
    pacman -Sy --noconfirm python python-pip ffmpeg aria2 git curl ca-certificates jq
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache python3 py3-pip ffmpeg aria2 git curl ca-certificates jq bash
  else
    err "Unsupported package manager. Please install python3, ffmpeg, aria2, git, curl, and jq manually."
    exit 1
  fi
  ok "System prerequisites ready ($(python3 --version), FFmpeg & aria2 installed)."
}

clone_or_update_repo() {
  echo ""
  info "Step 1/4 - GitHub Repository Prerequisites"
  read -r -p "GitHub username [${REPO_USER}]: " input_user </dev/tty || true
  [[ -n "${input_user:-}" ]] && REPO_USER="${input_user}"

  read -r -p "Repository name [${REPO_NAME}]: " input_repo </dev/tty || true
  [[ -n "${input_repo:-}" ]] && REPO_NAME="${input_repo}"

  read -r -p "Git branch [${REPO_BRANCH}]: " input_branch </dev/tty || true
  [[ -n "${input_branch:-}" ]] && REPO_BRANCH="${input_branch}"

  read -r -s -p "GitHub Personal Access Token (private repos only, press Enter to skip): " gh_pat </dev/tty || true
  echo ""

  if [[ -n "${gh_pat:-}" ]]; then
    CLONE_URL="https://${gh_pat}@github.com/${REPO_USER}/${REPO_NAME}.git"
  else
    CLONE_URL="https://github.com/${REPO_USER}/${REPO_NAME}.git"
  fi

  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    info "Existing Stardown repository found; pulling latest changes..."
    git -C "${INSTALL_DIR}" fetch --all --quiet
    git -C "${INSTALL_DIR}" checkout "${REPO_BRANCH}" --quiet
    git -C "${INSTALL_DIR}" pull --ff-only origin "${REPO_BRANCH}" --quiet
  else
    rm -rf "${INSTALL_DIR}"
    info "Cloning https://github.com/${REPO_USER}/${REPO_NAME} (${REPO_BRANCH})..."
    git clone --depth 1 --branch "${REPO_BRANCH}" "${CLONE_URL}" "${INSTALL_DIR}"
  fi

  # Remove token from git remote after clone for security
  git -C "${INSTALL_DIR}" remote set-url origin "https://github.com/${REPO_USER}/${REPO_NAME}.git"
  ok "Stardown source files ready in ${INSTALL_DIR}."
}

setup_python_env() {
  echo ""
  info "Step 2/4 - Creating Python virtualenv & installing yt-dlp from GitHub"
  python3 -m venv "${INSTALL_DIR}/.venv"
  "${INSTALL_DIR}/.venv/bin/pip" install --upgrade pip wheel --quiet
  "${INSTALL_DIR}/.venv/bin/pip" install -r "${INSTALL_DIR}/requirements.txt" --quiet
  # Ensure latest yt-dlp directly from https://github.com/yt-dlp/yt-dlp
  "${INSTALL_DIR}/.venv/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \
    "${INSTALL_DIR}/.venv/bin/pip" install --upgrade yt-dlp --quiet
  YTDLP_VER=$("${INSTALL_DIR}/.venv/bin/yt-dlp" --version || echo "latest")
  ok "Python virtualenv & yt-dlp (${YTDLP_VER}) installed."
}

collect_telegram_prerequisites() {
  echo ""
  info "Step 3/4 - Telegram Bot Prerequisites"
  echo "  Hint: Get BOT_TOKEN from @BotFather and your numeric ID from @userinfobot."

  read -r -p "Telegram/Global proxy URL (optional, e.g. socks5://127.0.0.1:1080, Enter to skip): " proxy_url </dev/tty || true
  read -r -p "Dedicated yt-dlp proxy URL (optional, e.g. socks5://127.0.0.1:40000, 'direct', or Enter to inherit): " ytdlp_proxy_url </dev/tty || true
  local curl_proxy_args=()
  if [[ -n "${proxy_url:-}" ]]; then
    curl_proxy_args=(--proxy "${proxy_url}")
  fi

  local bot_token=""
  while true; do
    read -r -p "Telegram Bot Token (BOT_TOKEN): " bot_token </dev/tty
    if [[ "${bot_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
      info "Verifying token against Telegram Bot API (getMe)..."
      local verify_json
      verify_json=$(curl -fsSL --max-time 12 "${curl_proxy_args[@]}" "https://api.telegram.org/bot${bot_token}/getMe" 2>/dev/null || true)
      if echo "${verify_json}" | grep -q '"ok":true'; then
        local bot_username
        bot_username=$(echo "${verify_json}" | jq -r '.result.username // "stardown_bot"')
        ok "Token verified! Bot username: @${bot_username}"
        break
      else
        warn "Could not verify token online (network may require a proxy). Continue anyway? (y/n)"
        read -r -p "> " keep_tok </dev/tty
        [[ "${keep_tok}" =~ ^[Yy]$ ]] && break
      fi
    else
      err "Invalid token format. Expected format: 1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    fi
  done

  read -r -p "Admin numeric Telegram IDs (comma-separated, e.g. 123456789): " admin_ids </dev/tty || true
  read -r -p "Force-join channel username (optional, e.g. @mychannel, Enter to skip): " force_channel </dev/tty || true

  local api_mode="standard"
  local local_api_url=""
  local tg_api_id=""
  local tg_api_hash=""
  local max_file_mb="50"

  read -r -p "Enable 2GB upload mode via Local Telegram Bot API? (y/N): " enable_local </dev/tty || true
  if [[ "${enable_local:-n}" =~ ^[Yy]$ ]]; then
    api_mode="local_api"
    max_file_mb="2000"
    read -r -p "TELEGRAM_API_ID (from my.telegram.org): " tg_api_id </dev/tty || true
    read -r -p "TELEGRAM_API_HASH (from my.telegram.org): " tg_api_hash </dev/tty || true
    read -r -p "Local Bot API URL [http://127.0.0.1:8081/bot]: " local_api_url </dev/tty || true
    [[ -z "${local_api_url}" ]] && local_api_url="http://127.0.0.1:8081/bot"
    local_api_url="${local_api_url%/}"

    if ! curl -fsS --max-time 3 "${local_api_url}${bot_token}/getMe" >/dev/null 2>&1; then
      if command -v docker >/dev/null 2>&1 && [[ -n "${tg_api_id}" ]] && [[ -n "${tg_api_hash}" ]]; then
        info "Starting Local Telegram Bot API Docker container on 127.0.0.1:8081..."
        mkdir -p "${INSTALL_DIR}/downloads"
        docker rm -f stardown-telegram-api >/dev/null 2>&1 || true
        if docker run -d --name stardown-telegram-api --restart unless-stopped \
          -p 127.0.0.1:8081:8081 \
          -v "${INSTALL_DIR}/downloads:${INSTALL_DIR}/downloads:ro" \
          -e TELEGRAM_API_ID="${tg_api_id}" \
          -e TELEGRAM_API_HASH="${tg_api_hash}" \
          -e TELEGRAM_LOCAL=1 \
          aiogram/telegram-bot-api:latest >/dev/null 2>&1; then
          sleep 2
          ok "Local Telegram Bot API container started on 127.0.0.1:8081."
        else
          warn "Failed to start Docker container for Local Bot API; bot will fall back to Standard API (50MB) until port 8081 is running."
        fi
      else
        warn "Local Bot API server is not running at ${local_api_url} (and Docker/API credentials are not ready)."
        read -r -p "Switch to Standard Telegram API (50MB) now so the bot works immediately? (Y/n): " fallback_std </dev/tty || true
        if [[ ! "${fallback_std:-y}" =~ ^[Nn]$ ]]; then
          api_mode="standard"
          max_file_mb="50"
          local_api_url=""
          ok "Switched to Standard Telegram Bot API (50MB). Enable 2GB later anytime via: stardown mode local"
        fi
      fi
    fi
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
GROUP_AUTO_DOWNLOAD=true
BOT_API_MODE=${api_mode}
LOCAL_BOT_API_URL=${local_api_url}
TELEGRAM_API_ID=${tg_api_id}
TELEGRAM_API_HASH=${tg_api_hash}
MAX_FILE_SIZE_MB=${max_file_mb}
DEFAULT_QUALITY=1080
AUDIO_FORMAT=mp3
MAX_CONCURRENT_DOWNLOADS=3
PROXY_URL=${proxy_url}
YTDLP_PROXY_URL=${ytdlp_proxy_url}
COOKIES_FILE=${INSTALL_DIR}/data/cookies.txt
DOWNLOAD_DIR=${INSTALL_DIR}/downloads
GITHUB_REPO=${REPO_USER}/${REPO_NAME}
GITHUB_BRANCH=${REPO_BRANCH}
EOF

  chmod 600 "${INSTALL_DIR}/.env"
  ok "Created secure configuration file ${INSTALL_DIR}/.env (chmod 600)."
}

create_systemd_service_and_cli() {
  echo ""
  info "Step 4/4 - Configuring systemd service & Stardown CLI"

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
RestartSec=3
TimeoutStopSec=10
KillMode=mixed
LimitNOFILE=65536
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
    systemctl enable --now stardown.service
    ok "systemd service stardown.service enabled and running."
  else
    warn "systemd not detected; start the bot manually using: stardown run"
  fi

  # Daily auto-update job for yt-dlp
  if [[ "true" == "true" ]] && [[ -d /etc/cron.daily ]]; then
    cat > /etc/cron.daily/stardown-ytdlp-update <<'CRONEOF'
#!/usr/bin/env bash
/opt/stardown/.venv/bin/pip install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet >/dev/null 2>&1 || true
systemctl restart stardown.service >/dev/null 2>&1 || true
CRONEOF
    chmod +x /etc/cron.daily/stardown-ytdlp-update
    ok "Scheduled daily yt-dlp auto-updater in /etc/cron.daily/stardown-ytdlp-update."
  fi

  # Install global CLI manager: /usr/local/bin/stardown
  if [[ -f "${INSTALL_DIR}/stardown-cli.sh" ]]; then
    install -m 755 "${INSTALL_DIR}/stardown-cli.sh" "${CLI_BIN}"
  else
    err "stardown-cli.sh was not found in ${INSTALL_DIR}."
    exit 1
  fi
  ok "Installed Stardown CLI at ${CLI_BIN}."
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
  echo -e "${GREEN}${BOLD}Stardown installation completed successfully!${NC}"
  echo "  Interactive CLI menu :  stardown"
  echo "  Health diagnostics   :  stardown doctor"
  echo "  Test any URL         :  stardown test <URL>"
  echo "  Service & logs       :  stardown status | stardown logs"
  echo "  Proxy & cookies      :  stardown proxy | stardown cookies"
  echo "  Update & backup      :  stardown update | stardown backup"
}

main "$@"
