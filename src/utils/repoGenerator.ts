import {
  StardownConfig,
  buildGitHubRepoUrl,
  buildInstallCommand,
  buildUpdateCommand,
  buildWgetInstallCommand,
  buildWgetUpdateCommand,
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
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  const maxMb = getMaxFileSizeMb(config.botApiMode);

  return `#!/usr/bin/env bash
# ==============================================================================
# Stardown - One-Command GitHub Installer for yt-dlp Telegram Downloader Bot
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
      warn "Installer requires root privileges; re-running with sudo..."
      exec sudo -E bash "$0" "$@"
    else
      err "Please run this installer as root or with sudo."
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
  info "Checking and installing system prerequisites (python3, venv, ffmpeg, git, curl, jq)..."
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
    err "Unsupported package manager. Please install python3, ffmpeg, git, curl, and jq manually."
    exit 1
  fi
  ok "System prerequisites ready ($(python3 --version), FFmpeg installed)."
}

clone_or_update_repo() {
  echo ""
  info "Step 1/4 - GitHub Repository Prerequisites"
  read -r -p "GitHub username [\${REPO_USER}]: " input_user </dev/tty || true
  [[ -n "\${input_user:-}" ]] && REPO_USER="\${input_user}"

  read -r -p "Repository name [\${REPO_NAME}]: " input_repo </dev/tty || true
  [[ -n "\${input_repo:-}" ]] && REPO_NAME="\${input_repo}"

  read -r -p "Git branch [\${REPO_BRANCH}]: " input_branch </dev/tty || true
  [[ -n "\${input_branch:-}" ]] && REPO_BRANCH="\${input_branch}"

  read -r -s -p "GitHub Personal Access Token (private repos only, press Enter to skip): " gh_pat </dev/tty || true
  echo ""

  if [[ -n "\${gh_pat:-}" ]]; then
    CLONE_URL="https://\${gh_pat}@github.com/\${REPO_USER}/\${REPO_NAME}.git"
  else
    CLONE_URL="https://github.com/\${REPO_USER}/\${REPO_NAME}.git"
  fi

  if [[ -d "\${INSTALL_DIR}/.git" ]]; then
    info "Existing Stardown repository found; pulling latest changes..."
    git -C "\${INSTALL_DIR}" fetch --all --quiet
    git -C "\${INSTALL_DIR}" checkout "\${REPO_BRANCH}" --quiet
    git -C "\${INSTALL_DIR}" pull --ff-only origin "\${REPO_BRANCH}" --quiet
  else
    rm -rf "\${INSTALL_DIR}"
    info "Cloning https://github.com/\${REPO_USER}/\${REPO_NAME} (\${REPO_BRANCH})..."
    git clone --depth 1 --branch "\${REPO_BRANCH}" "\${CLONE_URL}" "\${INSTALL_DIR}"
  fi

  # Remove token from git remote after clone for security
  git -C "\${INSTALL_DIR}" remote set-url origin "https://github.com/\${REPO_USER}/\${REPO_NAME}.git"
  ok "Stardown source files ready in \${INSTALL_DIR}."
}

setup_python_env() {
  echo ""
  info "Step 2/4 - Creating Python virtualenv & installing yt-dlp from GitHub"
  python3 -m venv "\${INSTALL_DIR}/.venv"
  "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade pip wheel --quiet
  "\${INSTALL_DIR}/.venv/bin/pip" install -r "\${INSTALL_DIR}/requirements.txt" --quiet
  # Ensure latest yt-dlp directly from https://github.com/yt-dlp/yt-dlp
  "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \\
    "\${INSTALL_DIR}/.venv/bin/pip" install --upgrade yt-dlp --quiet
  YTDLP_VER=$("\${INSTALL_DIR}/.venv/bin/yt-dlp" --version || echo "latest")
  ok "Python virtualenv & yt-dlp (\${YTDLP_VER}) installed."
}

collect_telegram_prerequisites() {
  echo ""
  info "Step 3/4 - Telegram Bot Prerequisites"
  echo "  Hint: Get BOT_TOKEN from @BotFather and your numeric ID from @userinfobot."

  read -r -p "Telegram/Global proxy URL (optional, e.g. socks5://127.0.0.1:1080, Enter to skip): " proxy_url </dev/tty || true
  read -r -p "Dedicated yt-dlp proxy URL (optional, e.g. socks5://127.0.0.1:40000, 'direct', or Enter to inherit): " ytdlp_proxy_url </dev/tty || true
  local curl_proxy_args=()
  if [[ -n "\${proxy_url:-}" ]]; then
    curl_proxy_args=(--proxy "\${proxy_url}")
  fi

  local bot_token=""
  while true; do
    read -r -p "Telegram Bot Token (BOT_TOKEN): " bot_token </dev/tty
    if [[ "\${bot_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
      info "Verifying token against Telegram Bot API (getMe)..."
      local verify_json
      verify_json=$(curl -fsSL --max-time 12 "\${curl_proxy_args[@]}" "https://api.telegram.org/bot\${bot_token}/getMe" 2>/dev/null || true)
      if echo "\${verify_json}" | grep -q '"ok":true'; then
        local bot_username
        bot_username=$(echo "\${verify_json}" | jq -r '.result.username // "stardown_bot"')
        ok "Token verified! Bot username: @\${bot_username}"
        break
      else
        warn "Could not verify token online (network may require a proxy). Continue anyway? (y/n)"
        read -r -p "> " keep_tok </dev/tty
        [[ "\${keep_tok}" =~ ^[Yy]$ ]] && break
      fi
    else
      err "Invalid token format. Expected format: 1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
    fi
  done

  read -r -p "Admin numeric Telegram IDs (comma-separated, e.g. 123456789): " admin_ids </dev/tty || true
  read -r -p "Force-join channel username (optional, e.g. @mychannel, Enter to skip): " force_channel </dev/tty || true

  local api_mode="${config.botApiMode}"
  local local_api_url=""
  local tg_api_id=""
  local tg_api_hash=""
  local max_file_mb="${maxMb}"

  read -r -p "Enable 2GB upload mode via Local Telegram Bot API? (y/N): " enable_local </dev/tty || true
  if [[ "\${enable_local:-n}" =~ ^[Yy]$ ]]; then
    api_mode="local_api"
    max_file_mb="2000"
    read -r -p "TELEGRAM_API_ID (from my.telegram.org): " tg_api_id </dev/tty || true
    read -r -p "TELEGRAM_API_HASH (from my.telegram.org): " tg_api_hash </dev/tty || true
    read -r -p "Local Bot API URL [http://127.0.0.1:8081/bot]: " local_api_url </dev/tty || true
    [[ -z "\${local_api_url}" ]] && local_api_url="http://127.0.0.1:8081/bot"
    local_api_url="\${local_api_url%/}"

    if ! curl -fsS --max-time 3 "\${local_api_url}\${bot_token}/getMe" >/dev/null 2>&1; then
      if command -v docker >/dev/null 2>&1 && [[ -n "\${tg_api_id}" ]] && [[ -n "\${tg_api_hash}" ]]; then
        info "Starting Local Telegram Bot API Docker container on 127.0.0.1:8081..."
        docker rm -f stardown-telegram-api >/dev/null 2>&1 || true
        if docker run -d --name stardown-telegram-api --restart unless-stopped \\
          -p 127.0.0.1:8081:8081 \\
          -e TELEGRAM_API_ID="\${tg_api_id}" \\
          -e TELEGRAM_API_HASH="\${tg_api_hash}" \\
          -e TELEGRAM_LOCAL=1 \\
          aiogram/telegram-bot-api:latest >/dev/null 2>&1; then
          sleep 2
          ok "Local Telegram Bot API container started on 127.0.0.1:8081."
        else
          warn "Failed to start Docker container for Local Bot API; bot will fall back to Standard API (50MB) until port 8081 is running."
        fi
      else
        warn "Local Bot API server is not running at \${local_api_url} (and Docker/API credentials are not ready)."
        read -r -p "Switch to Standard Telegram API (50MB) now so the bot works immediately? (Y/n): " fallback_std </dev/tty || true
        if [[ ! "\${fallback_std:-y}" =~ ^[Nn]$ ]]; then
          api_mode="standard"
          max_file_mb="50"
          local_api_url=""
          ok "Switched to Standard Telegram Bot API (50MB). Enable 2GB later anytime via: stardown mode local"
        fi
      fi
    fi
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
YTDLP_PROXY_URL=\${ytdlp_proxy_url}
COOKIES_FILE=\${INSTALL_DIR}/data/cookies.txt
DOWNLOAD_DIR=\${INSTALL_DIR}/downloads
GITHUB_REPO=\${REPO_USER}/\${REPO_NAME}
GITHUB_BRANCH=\${REPO_BRANCH}
EOF

  chmod 600 "\${INSTALL_DIR}/.env"
  ok "Created secure configuration file \${INSTALL_DIR}/.env (chmod 600)."
}

create_systemd_service_and_cli() {
  echo ""
  info "Step 4/4 - Configuring systemd service & Stardown CLI"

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
    ok "systemd service stardown.service enabled and running."
  else
    warn "systemd not detected; start the bot manually using: stardown run"
  fi

  # Daily auto-update job for yt-dlp
  if [[ "${config.autoUpdateYtDlp ? 'true' : 'false'}" == "true" ]] && [[ -d /etc/cron.daily ]]; then
    cat > /etc/cron.daily/stardown-ytdlp-update <<'CRONEOF'
#!/usr/bin/env bash
/opt/stardown/.venv/bin/pip install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet >/dev/null 2>&1 || true
systemctl restart stardown.service >/dev/null 2>&1 || true
CRONEOF
    chmod +x /etc/cron.daily/stardown-ytdlp-update
    ok "Scheduled daily yt-dlp auto-updater in /etc/cron.daily/stardown-ytdlp-update."
  fi

  # Install global CLI manager: /usr/local/bin/stardown
  if [[ -f "\${INSTALL_DIR}/stardown-cli.sh" ]]; then
    install -m 755 "\${INSTALL_DIR}/stardown-cli.sh" "\${CLI_BIN}"
  else
    err "stardown-cli.sh was not found in \${INSTALL_DIR}."
    exit 1
  fi
  ok "Installed Stardown CLI at \${CLI_BIN}."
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
  echo -e "\${GREEN}\${BOLD}Stardown installation completed successfully!\${NC}"
  echo "  Interactive CLI menu :  stardown"
  echo "  Health diagnostics   :  stardown doctor"
  echo "  Test any URL         :  stardown test <URL>"
  echo "  Service & logs       :  stardown status | stardown logs"
  echo "  Proxy & cookies      :  stardown proxy | stardown cookies"
  echo "  Update & backup      :  stardown update | stardown backup"
}

main "$@"
`;
}

function generateStardownCliSh(config: StardownConfig): string {
  const repoUrl = buildGitHubRepoUrl(config);
  return `#!/usr/bin/env bash
# ==============================================================================
# Stardown CLI - Interactive & Scriptable Server Manager for Stardown Bot
# Repository: ${repoUrl}
# Engine:     https://github.com/yt-dlp/yt-dlp
# ==============================================================================
set -Eeuo pipefail

INSTALL_DIR="\${STARDOWN_DIR:-/opt/stardown}"
ENV_FILE="\${INSTALL_DIR}/.env"
COOKIES_FILE="\${INSTALL_DIR}/data/cookies.txt"
DOWNLOAD_DIR="\${INSTALL_DIR}/downloads"
VENV_DIR="\${INSTALL_DIR}/.venv"
SERVICE_NAME="stardown.service"
CLI_BIN="/usr/local/bin/stardown"

RED='\\033[0;31m'
GREEN='\\033[0;32m'
YELLOW='\\033[1;33m'
BLUE='\\033[0;34m'
CYAN='\\033[0;36m'
BOLD='\\033[1m'
DIM='\\033[2m'
NC='\\033[0m'

info() { echo -e "\${BLUE}[stardown]\${NC} $*"; }
ok()   { echo -e "\${GREEN}[OK]\${NC} $*"; }
warn() { echo -e "\${YELLOW}[WARN]\${NC} $*"; }
err()  { echo -e "\${RED}[ERROR]\${NC} $*" >&2; }

require_root_if_needed() {
  if [[ "\${EUID}" -ne 0 ]]; then
    if command -v sudo >/dev/null 2>&1; then
      exec sudo -E "\$0" "\$@"
    else
      err "This command requires root privileges or sudo."
      exit 1
    fi
  fi
}

get_env_val() {
  local key="\$1"
  [[ -f "\${ENV_FILE}" ]] || return 0
  awk -F= -v k="\${key}" '\$1 == k { sub(/^[^=]*=/, ""); print; exit }' "\${ENV_FILE}"
}

set_env_val() {
  local key="\$1"
  local value="\$2"
  mkdir -p "\$(dirname "\${ENV_FILE}")"
  touch "\${ENV_FILE}"
  local tmp_file
  tmp_file="\$(mktemp)"
  awk -F= -v k="\${key}" -v v="\${value}" '
    BEGIN { updated = 0 }
    \$1 == k { print k "=" v; updated = 1; next }
    { print }
    END { if (!updated) print k "=" v }
  ' "\${ENV_FILE}" > "\${tmp_file}"
  mv "\${tmp_file}" "\${ENV_FILE}"
  chmod 600 "\${ENV_FILE}"
}

restart_service_quiet() {
  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q "^\${SERVICE_NAME}"; then
    systemctl restart "\${SERVICE_NAME}"
    ok "Service \${SERVICE_NAME} restarted."
  else
    warn "systemd is not active; restart the bot manually if running in foreground."
  fi
}

get_effective_ytdlp_proxy() {
  local ytdlp_p global_p
  ytdlp_p="\$(get_env_val YTDLP_PROXY_URL)"
  global_p="\$(get_env_val PROXY_URL)"
  case "\${ytdlp_p,,}" in
    direct|none|off) echo "" ;;
    "")              echo "\${global_p}" ;;
    *)               echo "\${ytdlp_p}" ;;
  esac
}

mask_secret() {
  local val="\${1:-}"
  if [[ -z "\${val}" ]]; then
    echo "(empty)"
  elif [[ \${#val} -le 10 ]]; then
    echo "********"
  else
    echo "\${val:0:6}...***...\${val: -4}"
  fi
}

cmd_help() {
  echo -e "\${CYAN}\${BOLD}Stardown CLI\${NC} - Telegram yt-dlp Bot Server Manager"
  echo ""
  echo -e "\${BOLD}Usage:\${NC} stardown <command> [options]"
  echo ""
  echo -e "\${BOLD}Service Control:\${NC}"
  echo "  menu                                Open interactive management menu (default on TTY)"
  echo "  start | stop | restart              Start, stop, or restart stardown.service"
  echo "  status                              Show systemd service status and memory usage"
  echo "  logs [N|errors]                     Follow live logs (e.g. stardown logs 120 | stardown logs errors)"
  echo "  run                                 Run bot in foreground for direct debugging"
  echo ""
  echo -e "\${BOLD}Diagnostics & Testing:\${NC}"
  echo "  doctor                              Run 9-point health check (service, yt-dlp, FFmpeg, proxies, Telegram API)"
  echo "  test <URL>                          Test URL extraction using Stardown yt-dlp, yt-dlp proxy, and cookies"
  echo "  version                             Show Stardown commit, Python, yt-dlp, and FFmpeg versions"
  echo ""
  echo -e "\${BOLD}Configuration & Settings:\${NC}"
  echo "  settings                            Display all current settings (secrets masked)"
  echo '  config [show|edit]                  Show settings or edit raw .env in $EDITOR and restart'
  echo "  set <KEY> <VALUE>                   Set any .env key safely (chmod 600) and restart"
  echo "  set-token                           Update BOT_TOKEN with live Telegram getMe verification"
  echo "  mode [standard|local|status]        Switch between Standard API (50MB) & Local Bot API (2GB)"
  echo "  proxy [show|set <url>|off]          Show, set, or disable Telegram/global proxy"
  echo "  proxy ytdlp <url|off|direct>        Set dedicated proxy ONLY for yt-dlp (or 'direct' to bypass global)"
  echo "  proxy telegram <url|off>            Set or disable proxy ONLY for Telegram Bot API"
  echo "  proxy test                          Test live connectivity for both Telegram & yt-dlp proxies"
  echo "  quality <best|1080|720|480>         Set default video quality"
  echo "  audio <mp3|m4a|opus>                Set audio extraction format"
  echo "  concurrency <1-12>                  Set maximum concurrent downloads"
  echo "  access <public|whitelist>           Set user access policy"
  echo "  channel <@username|off>             Set or disable force-join Telegram channel"
  echo "  admins [show|add <id>|remove <id>]  Manage admin Telegram user IDs"
  echo "  cookies [status|import|edit|clear]  Manage cookies.txt for Instagram/YouTube"
  echo ""
  echo -e "\${BOLD}Maintenance:\${NC}"
  echo "  update [all|bot|ytdlp]              Update GitHub repo, CLI binary, and latest yt-dlp"
  echo "  backup [dir]                        Create secure (chmod 600) tar.gz backup of .env & cookies.txt"
  echo "  clean                               Purge temporary download files and reclaim disk space"
  echo "  uninstall [--yes]                   Completely remove Stardown, systemd unit, and CLI"
}

cmd_version() {
  local commit="unknown"
  local commit_date=""
  if [[ -d "\${INSTALL_DIR}/.git" ]]; then
    commit="\$(git -C "\${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
    commit_date="\$(git -C "\${INSTALL_DIR}" log -1 --format=%cs 2>/dev/null || true)"
  fi
  local py_ver="missing"
  [[ -x "\${VENV_DIR}/bin/python" ]] && py_ver="\$("\${VENV_DIR}/bin/python" --version 2>&1)"
  local ytdlp_ver="missing"
  [[ -x "\${VENV_DIR}/bin/yt-dlp" ]] && ytdlp_ver="\$("\${VENV_DIR}/bin/yt-dlp" --version 2>&1)"
  local ff_ver="missing"
  command -v ffmpeg >/dev/null 2>&1 && ff_ver="\$(ffmpeg -version 2>/dev/null | head -n 1 | awk '{print \$3}')"
  local api_mode="\$(get_env_val BOT_API_MODE)"

  echo -e "\${CYAN}\${BOLD}Stardown Version Info\${NC}"
  echo "  Stardown commit : \${commit} \${commit_date:+(\${commit_date})}"
  echo "  Python          : \${py_ver}"
  echo "  yt-dlp          : \${ytdlp_ver}"
  echo "  FFmpeg          : \${ff_ver}"
  echo "  Telegram Mode   : \${api_mode:-standard}"
  echo "  Install Dir     : \${INSTALL_DIR}"
}

cmd_doctor() {
  echo -e "\${CYAN}\${BOLD}=== Stardown Health Diagnostics (doctor) ===\${NC}"
  local issues=0

  # 1. systemd service
  if command -v systemctl >/dev/null 2>&1; then
    if systemctl is-active --quiet "\${SERVICE_NAME}"; then
      ok "Service \${SERVICE_NAME} is active (running)."
    else
      warn "Service \${SERVICE_NAME} is not running (run: stardown start)."
      issues=\$((issues + 1))
    fi
  else
    warn "systemd is not installed on this host."
  fi

  # 2. Python virtualenv
  if [[ -x "\${VENV_DIR}/bin/python" ]]; then
    ok "Python virtualenv healthy (\$("\${VENV_DIR}/bin/python" --version 2>&1))."
  else
    err "Python virtualenv missing at \${VENV_DIR}."
    issues=\$((issues + 1))
  fi

  # 3. yt-dlp
  if [[ -x "\${VENV_DIR}/bin/yt-dlp" ]]; then
    ok "yt-dlp binary ready (version \$("\${VENV_DIR}/bin/yt-dlp" --version))."
  else
    err "yt-dlp binary missing (run: stardown update ytdlp)."
    issues=\$((issues + 1))
  fi

  # 4. FFmpeg
  if command -v ffmpeg >/dev/null 2>&1; then
    ok "FFmpeg installed (\$(ffmpeg -version | head -n 1 | awk '{print \$3}'))."
  else
    err "FFmpeg not found; 1080p muxing and MP3 extraction will fail."
    issues=\$((issues + 1))
  fi

  # 5. .env & permissions
  if [[ -f "\${ENV_FILE}" ]]; then
    local perms
    perms="\$(stat -c '%a' "\${ENV_FILE}" 2>/dev/null || stat -f '%Lp' "\${ENV_FILE}" 2>/dev/null || echo 'unknown')"
    if [[ "\${perms}" == "600" ]]; then
      ok ".env file exists with secure permissions (600)."
    else
      warn ".env permissions are \${perms}; recommended: chmod 600 \${ENV_FILE}."
    fi
  else
    err ".env file is missing."
    issues=\$((issues + 1))
  fi

  # 6. cookies.txt
  if [[ -f "\${COOKIES_FILE}" ]] && [[ -s "\${COOKIES_FILE}" ]]; then
    local cookie_lines
    cookie_lines="\$(grep -cvE '^(#|\$)' "\${COOKIES_FILE}" || true)"
    ok "cookies.txt active (\${cookie_lines} entries)."
  else
    info "cookies.txt is empty (optional; useful for Instagram Stories & YouTube anti-bot)."
  fi

  # 7. Disk space
  mkdir -p "\${DOWNLOAD_DIR}"
  local free_human
  free_human="\$(df -h "\${DOWNLOAD_DIR}" | awk 'NR==2 {print \$4 " free of " \$2 " (" \$5 " used)"}')"
  ok "Download storage: \${free_human}"

  # 8. Telegram API getMe check (respects standard vs local_api mode)
  local token proxy api_mode local_url
  token="\$(get_env_val BOT_TOKEN)"
  proxy="\$(get_env_val PROXY_URL)"
  api_mode="\$(get_env_val BOT_API_MODE)"
  local_url="\$(get_env_val LOCAL_BOT_API_URL)"
  if [[ -z "\${token}" ]]; then
    err "BOT_TOKEN is empty in .env (run: stardown set-token)."
    issues=\$((issues + 1))
  else
    local curl_args=(-fsSL --max-time 10)
    local api_endpoint="https://api.telegram.org/bot\${token}/getMe"
    if [[ "\${api_mode}" == "local_api" ]] && [[ -n "\${local_url}" ]]; then
      api_endpoint="\${local_url%/}\${token}/getMe"
    else
      [[ -n "\${proxy}" ]] && curl_args+=(--proxy "\${proxy}")
    fi

    local resp
    resp="\$(curl "\${curl_args[@]}" "\${api_endpoint}" 2>/dev/null || true)"
    if echo "\${resp}" | grep -q '"ok":true'; then
      local uname
      uname="\$(echo "\${resp}" | jq -r '.result.username // "stardown_bot"' 2>/dev/null || echo 'verified')"
      ok "Telegram Bot API reachable (@\${uname}, mode=\${api_mode:-standard})\${proxy:+ via proxy}."
    elif [[ "\${api_mode}" == "local_api" ]]; then
      err "Local Bot API at \${local_url:-http://127.0.0.1:8081/bot} is NOT reachable! Start telegram-bot-api or run: stardown mode standard"
      issues=\$((issues + 1))
    else
      err "Cannot reach api.telegram.org! Configure a proxy if needed: stardown proxy socks5://..."
      issues=\$((issues + 1))
    fi
  fi

  # 9. yt-dlp proxy connectivity check
  local eff_ytdlp_proxy
  eff_ytdlp_proxy="\$(get_effective_ytdlp_proxy)"
  if [[ -n "\${eff_ytdlp_proxy}" ]]; then
    if curl -fsSL --max-time 10 --proxy "\${eff_ytdlp_proxy}" "https://www.youtube.com/robots.txt" >/dev/null 2>&1; then
      ok "yt-dlp proxy reachable (\${eff_ytdlp_proxy})."
    else
      err "yt-dlp proxy (\${eff_ytdlp_proxy}) failed connectivity test! Update with: stardown proxy ytdlp <url|off>"
      issues=\$((issues + 1))
    fi
  else
    info "yt-dlp proxy: direct (no proxy). Set one anytime with: stardown proxy ytdlp socks5://..."
  fi

  echo ""
  if [[ "\${issues}" -eq 0 ]]; then
    echo -e "\${GREEN}\${BOLD}Result: All Stardown checks passed (0 issues).\${NC}"
  else
    echo -e "\${YELLOW}\${BOLD}Result: \${issues} issue(s) need attention.\${NC}"
    return 1
  fi
}

cmd_test() {
  local url="\${1:-}"
  if [[ -z "\${url}" ]]; then
    err "Please provide a URL. Example: stardown test https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    exit 1
  fi
  if [[ ! -x "\${VENV_DIR}/bin/yt-dlp" ]]; then
    err "yt-dlp is not installed."
    exit 1
  fi

  local ytdlp_proxy
  ytdlp_proxy="\$(get_effective_ytdlp_proxy)"
  local args=(--no-playlist --skip-download --print "Extractor: %(extractor_key)s | Title: %(title)s | Uploader: %(uploader)s | Duration: %(duration_string)s")
  [[ -n "\${ytdlp_proxy}" ]] && args+=(--proxy "\${ytdlp_proxy}")
  [[ -f "\${COOKIES_FILE}" && -s "\${COOKIES_FILE}" ]] && args+=(--cookies "\${COOKIES_FILE}")

  info "Probing URL with Stardown yt-dlp (proxy=\${ytdlp_proxy:-direct})..."
  "\${VENV_DIR}/bin/yt-dlp" "\${args[@]}" "\${url}"
  ok "URL probe succeeded."
}

cmd_set_token() {
  require_root_if_needed "set-token"
  local new_token=""
  read -r -p "New Telegram Bot Token (BOT_TOKEN): " new_token
  if [[ ! "\${new_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
    err "Invalid token format."
    exit 1
  fi

  local proxy curl_args=(-fsSL --max-time 10)
  proxy="\$(get_env_val PROXY_URL)"
  [[ -n "\${proxy}" ]] && curl_args+=(--proxy "\${proxy}")
  local resp
  resp="\$(curl "\${curl_args[@]}" "https://api.telegram.org/bot\${new_token}/getMe" 2>/dev/null || true)"
  if echo "\${resp}" | grep -q '"ok":true'; then
    ok "Token verified (@\$(echo "\${resp}" | jq -r '.result.username // "bot"' 2>/dev/null || echo 'bot'))."
  else
    warn "Online verification failed; saving token anyway. Check connectivity with: stardown doctor"
  fi

  set_env_val "BOT_TOKEN" "\${new_token}"
  ok "Saved BOT_TOKEN to \${ENV_FILE}."
  restart_service_quiet
}

cmd_mode() {
  local action="\${1:-status}"
  local current_mode current_url current_max
  current_mode="\$(get_env_val BOT_API_MODE)"
  current_url="\$(get_env_val LOCAL_BOT_API_URL)"
  current_max="\$(get_env_val MAX_FILE_SIZE_MB)"

  case "\${action}" in
    status|show)
      info "Telegram API Mode : \${current_mode:-standard}"
      info "Max File Size     : \${current_max:-50} MB"
      [[ -n "\${current_url}" ]] && info "Local Bot API URL : \${current_url}"
      if [[ "\${current_mode}" == "local_api" ]]; then
        local token
        token="\$(get_env_val BOT_TOKEN)"
        if curl -fsS --max-time 4 "\${current_url%/}\${token}/getMe" >/dev/null 2>&1; then
          ok "Local Bot API server is reachable."
        else
          warn "Local Bot API server is NOT reachable. Run 'stardown mode standard' or start telegram-bot-api."
        fi
      fi
      ;;
    standard|std)
      require_root_if_needed "mode" "standard"
      set_env_val BOT_API_MODE "standard"
      set_env_val MAX_FILE_SIZE_MB "50"
      set_env_val LOCAL_BOT_API_URL ""
      ok "Switched to Standard Telegram Bot API (50MB limit)."
      restart_service_quiet
      ;;
    local|local_api|2gb)
      require_root_if_needed "mode" "local"
      local api_id api_hash local_url
      api_id="\$(get_env_val TELEGRAM_API_ID)"
      api_hash="\$(get_env_val TELEGRAM_API_HASH)"
      local_url="\${current_url:-http://127.0.0.1:8081/bot}"
      local_url="\${local_url%/}"

      if [[ -z "\${api_id}" ]]; then
        read -r -p "TELEGRAM_API_ID (from my.telegram.org): " api_id
      fi
      if [[ -z "\${api_hash}" ]]; then
        read -r -p "TELEGRAM_API_HASH (from my.telegram.org): " api_hash
      fi
      if [[ -z "\${api_id}" || -z "\${api_hash}" ]]; then
        err "TELEGRAM_API_ID and TELEGRAM_API_HASH are required for Local Bot API (2GB) mode."
        exit 1
      fi

      set_env_val TELEGRAM_API_ID "\${api_id}"
      set_env_val TELEGRAM_API_HASH "\${api_hash}"

      if command -v docker >/dev/null 2>&1; then
        info "Starting aiogram/telegram-bot-api Docker container on 127.0.0.1:8081..."
        docker rm -f stardown-telegram-api >/dev/null 2>&1 || true
        docker run -d --name stardown-telegram-api --restart unless-stopped \\
          -p 127.0.0.1:8081:8081 \\
          -e TELEGRAM_API_ID="\${api_id}" \\
          -e TELEGRAM_API_HASH="\${api_hash}" \\
          -e TELEGRAM_LOCAL=1 \\
          aiogram/telegram-bot-api:latest >/dev/null
        sleep 2
        ok "Container stardown-telegram-api is running on 127.0.0.1:8081."
      else
        warn "Docker is not installed. Make sure telegram-bot-api is running at \${local_url}."
      fi

      set_env_val BOT_API_MODE "local_api"
      set_env_val MAX_FILE_SIZE_MB "2000"
      set_env_val LOCAL_BOT_API_URL "\${local_url}"
      ok "Switched to Local Bot API mode (2000MB limit, URL: \${local_url})."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown mode [standard|local|status]"
      exit 1
      ;;
  esac
}

validate_proxy_url() {
  local url="\${1:-}"
  [[ "\${url}" =~ ^(https?|socks5h?)://[^[:space:]]+$ ]]
}

cmd_proxy() {
  local action="\${1:-show}"
  local arg2="\${2:-}"
  case "\${action}" in
    show|status)
      local tg_proxy ytdlp_raw eff_ytdlp
      tg_proxy="\$(get_env_val PROXY_URL)"
      ytdlp_raw="\$(get_env_val YTDLP_PROXY_URL)"
      eff_ytdlp="\$(get_effective_ytdlp_proxy)"

      echo -e "\${CYAN}\${BOLD}Stardown Proxy Configuration\${NC}"
      echo "  Telegram / Global (PROXY_URL)   : \${tg_proxy:-direct (disabled)}"
      if [[ -z "\${ytdlp_raw}" ]]; then
        echo "  yt-dlp Dedicated (YTDLP_PROXY)  : (inherits global -> \${eff_ytdlp:-direct})"
      elif [[ "\${ytdlp_raw,,}" == "direct" || "\${ytdlp_raw,,}" == "none" || "\${ytdlp_raw,,}" == "off" ]]; then
        echo "  yt-dlp Dedicated (YTDLP_PROXY)  : direct (explicitly bypassing global proxy)"
      else
        echo "  yt-dlp Dedicated (YTDLP_PROXY)  : \${ytdlp_raw}"
      fi
      ;;
    ytdlp|yt-dlp|downloader)
      if [[ -z "\${arg2}" || "\${arg2}" == "show" ]]; then
        local ytdlp_raw eff_ytdlp
        ytdlp_raw="\$(get_env_val YTDLP_PROXY_URL)"
        eff_ytdlp="\$(get_effective_ytdlp_proxy)"
        info "yt-dlp proxy setting: \${ytdlp_raw:-(inherit)} | effective: \${eff_ytdlp:-direct}"
        return 0
      fi
      require_root_if_needed "proxy" "ytdlp" "\${arg2}"
      case "\${arg2}" in
        off|clear|inherit)
          set_env_val "YTDLP_PROXY_URL" ""
          ok "Dedicated yt-dlp proxy cleared (now inherits global PROXY_URL or direct)."
          restart_service_quiet
          ;;
        direct|none)
          set_env_val "YTDLP_PROXY_URL" "direct"
          ok "yt-dlp set to direct mode (bypasses Telegram PROXY_URL)."
          restart_service_quiet
          ;;
        *)
          if ! validate_proxy_url "\${arg2}"; then
            err "Invalid yt-dlp proxy URL. Supported: http://, https://, socks5://, socks5h://, 'direct', or 'off'."
            exit 1
          fi
          set_env_val "YTDLP_PROXY_URL" "\${arg2}"
          ok "Dedicated yt-dlp proxy set to \${arg2}."
          restart_service_quiet
          ;;
      esac
      ;;
    telegram|tg)
      if [[ -z "\${arg2}" || "\${arg2}" == "show" ]]; then
        local tg_proxy
        tg_proxy="\$(get_env_val PROXY_URL)"
        info "Telegram proxy (PROXY_URL): \${tg_proxy:-direct (disabled)}"
        return 0
      fi
      require_root_if_needed "proxy" "telegram" "\${arg2}"
      case "\${arg2}" in
        off|disable|clear|direct)
          set_env_val "PROXY_URL" ""
          ok "Telegram proxy disabled."
          restart_service_quiet
          ;;
        *)
          if ! validate_proxy_url "\${arg2}"; then
            err "Invalid Telegram proxy URL. Supported: http://, https://, socks5://, socks5h://, or 'off'."
            exit 1
          fi
          set_env_val "PROXY_URL" "\${arg2}"
          ok "Telegram proxy set to \${arg2}."
          restart_service_quiet
          ;;
      esac
      ;;
    test)
      local tg_proxy eff_ytdlp
      tg_proxy="\$(get_env_val PROXY_URL)"
      eff_ytdlp="\$(get_effective_ytdlp_proxy)"
      info "Testing Telegram API reachability (proxy=\${tg_proxy:-direct})..."
      local tg_args=(-fsSL --max-time 10)
      [[ -n "\${tg_proxy}" ]] && tg_args+=(--proxy "\${tg_proxy}")
      if curl "\${tg_args[@]}" "https://api.telegram.org" >/dev/null 2>&1; then
        ok "Telegram API reachable."
      else
        err "Telegram API unreachable via \${tg_proxy:-direct}."
      fi

      info "Testing yt-dlp target reachability (youtube.com, proxy=\${eff_ytdlp:-direct})..."
      local yt_args=(-fsSL --max-time 10)
      [[ -n "\${eff_ytdlp}" ]] && yt_args+=(--proxy "\${eff_ytdlp}")
      if curl "\${yt_args[@]}" "https://www.youtube.com/robots.txt" >/dev/null 2>&1; then
        ok "yt-dlp proxy connectivity succeeded."
      else
        err "yt-dlp target unreachable via \${eff_ytdlp:-direct}."
      fi
      ;;
    set)
      if [[ -z "\${arg2}" ]] || ! validate_proxy_url "\${arg2}"; then
        err "Usage: stardown proxy set <http://|https://|socks5://...>"
        exit 1
      fi
      require_root_if_needed "proxy" "set" "\${arg2}"
      set_env_val "PROXY_URL" "\${arg2}"
      ok "Global/Telegram proxy set to \${arg2}."
      restart_service_quiet
      ;;
    off|disable|clear)
      require_root_if_needed "proxy" "off"
      set_env_val "PROXY_URL" ""
      set_env_val "YTDLP_PROXY_URL" ""
      ok "All proxies (Telegram & yt-dlp) disabled."
      restart_service_quiet
      ;;
    http://*|https://*|socks5://*|socks5h://*)
      require_root_if_needed "proxy" "\${action}"
      set_env_val "PROXY_URL" "\${action}"
      ok "Global/Telegram proxy set to \${action}."
      restart_service_quiet
      ;;
    *)
      err "Invalid proxy command."
      echo "Examples:"
      echo "  stardown proxy show"
      echo "  stardown proxy socks5://127.0.0.1:1080"
      echo "  stardown proxy ytdlp socks5://127.0.0.1:40000"
      echo "  stardown proxy ytdlp direct"
      echo "  stardown proxy ytdlp off"
      echo "  stardown proxy telegram socks5://127.0.0.1:1080"
      echo "  stardown proxy test"
      echo "  stardown proxy off"
      exit 1
      ;;
  esac
}

cmd_settings() {
  local token api_mode max_mb local_url tg_proxy ytdlp_raw eff_ytdlp quality audio_fmt conc access_pol admins allowed channel
  token="\$(get_env_val BOT_TOKEN)"
  api_mode="\$(get_env_val BOT_API_MODE)"
  max_mb="\$(get_env_val MAX_FILE_SIZE_MB)"
  local_url="\$(get_env_val LOCAL_BOT_API_URL)"
  tg_proxy="\$(get_env_val PROXY_URL)"
  ytdlp_raw="\$(get_env_val YTDLP_PROXY_URL)"
  eff_ytdlp="\$(get_effective_ytdlp_proxy)"
  quality="\$(get_env_val DEFAULT_QUALITY)"
  audio_fmt="\$(get_env_val AUDIO_FORMAT)"
  conc="\$(get_env_val MAX_CONCURRENT_DOWNLOADS)"
  access_pol="\$(get_env_val ACCESS_POLICY)"
  admins="\$(get_env_val ADMIN_IDS)"
  allowed="\$(get_env_val ALLOWED_IDS)"
  channel="\$(get_env_val FORCE_JOIN_CHANNEL)"

  local cookie_status="empty"
  if [[ -f "\${COOKIES_FILE}" && -s "\${COOKIES_FILE}" ]]; then
    cookie_status="active (\$(grep -cvE '^(#|\$)' "\${COOKIES_FILE}" || true) entries)"
  fi

  echo -e "\${CYAN}\${BOLD}=== Stardown Active Settings (\${ENV_FILE}) ===\${NC}"
  echo "  BOT_TOKEN                 : \$(mask_secret "\${token}")"
  echo "  BOT_API_MODE              : \${api_mode:-standard} (max \${max_mb:-50} MB)"
  [[ -n "\${local_url}" ]] && echo "  LOCAL_BOT_API_URL         : \${local_url}"
  echo "  PROXY_URL (Telegram)      : \${tg_proxy:-direct (disabled)}"
  echo "  YTDLP_PROXY_URL (yt-dlp)  : \${ytdlp_raw:-(inherit -> \${eff_ytdlp:-direct})}"
  echo "  DEFAULT_QUALITY           : \${quality:-1080}"
  echo "  AUDIO_FORMAT              : \${audio_fmt:-mp3}"
  echo "  MAX_CONCURRENT_DOWNLOADS  : \${conc:-3}"
  echo "  ACCESS_POLICY             : \${access_pol:-public}"
  echo "  ADMIN_IDS                 : \${admins:-(none)}"
  [[ -n "\${allowed}" ]] && echo "  ALLOWED_IDS               : \${allowed}"
  echo "  FORCE_JOIN_CHANNEL        : \${channel:-(disabled)}"
  echo "  COOKIES_FILE              : \${cookie_status}"
}

cmd_set() {
  local key="\${1:-}"
  local val="\${2:-}"
  if [[ -z "\${key}" || ! "\${key}" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    err "Usage: stardown set <ENV_KEY> <VALUE>  (e.g. stardown set DEFAULT_QUALITY 720)"
    exit 1
  fi
  require_root_if_needed "set" "\${key}" "\${val}"
  set_env_val "\${key}" "\${val}"
  ok "Updated \${key} in \${ENV_FILE}."
  restart_service_quiet
}

cmd_quality() {
  local q="\${1:-}"
  case "\${q}" in
    best|1080|720|480)
      require_root_if_needed "quality" "\${q}"
      set_env_val "DEFAULT_QUALITY" "\${q}"
      ok "Default video quality set to \${q}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown quality <best|1080|720|480>  (current: \$(get_env_val DEFAULT_QUALITY))"
      exit 1
      ;;
  esac
}

cmd_audio() {
  local fmt="\${1:-}"
  case "\${fmt}" in
    mp3|m4a|opus)
      require_root_if_needed "audio" "\${fmt}"
      set_env_val "AUDIO_FORMAT" "\${fmt}"
      ok "Audio extraction format set to \${fmt}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown audio <mp3|m4a|opus>  (current: \$(get_env_val AUDIO_FORMAT))"
      exit 1
      ;;
  esac
}

cmd_concurrency() {
  local num="\${1:-}"
  if [[ ! "\${num}" =~ ^[0-9]+$ ]] || [[ "\${num}" -lt 1 || "\${num}" -gt 12 ]]; then
    err "Usage: stardown concurrency <1-12>  (current: \$(get_env_val MAX_CONCURRENT_DOWNLOADS))"
    exit 1
  fi
  require_root_if_needed "concurrency" "\${num}"
  set_env_val "MAX_CONCURRENT_DOWNLOADS" "\${num}"
  ok "Max concurrent downloads set to \${num}."
  restart_service_quiet
}

cmd_access() {
  local policy="\${1:-}"
  case "\${policy}" in
    public|whitelist)
      require_root_if_needed "access" "\${policy}"
      set_env_val "ACCESS_POLICY" "\${policy}"
      ok "Access policy set to \${policy}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown access <public|whitelist>  (current: \$(get_env_val ACCESS_POLICY))"
      exit 1
      ;;
  esac
}

cmd_channel() {
  local ch="\${1:-}"
  if [[ -z "\${ch}" ]]; then
    info "Force-join channel: \$(get_env_val FORCE_JOIN_CHANNEL || echo '(disabled)')"
    return 0
  fi
  require_root_if_needed "channel" "\${ch}"
  if [[ "\${ch}" == "off" || "\${ch}" == "none" || "\${ch}" == "clear" ]]; then
    set_env_val "FORCE_JOIN_CHANNEL" ""
    ok "Force-join channel disabled."
    restart_service_quiet
    return 0
  fi
  if [[ ! "\${ch}" =~ ^@[A-Za-z][A-Za-z0-9_]{3,31}$ ]]; then
    err "Channel must start with @ (e.g. @mychannel) or use 'off' to disable."
    exit 1
  fi
  set_env_val "FORCE_JOIN_CHANNEL" "\${ch}"
  ok "Force-join channel set to \${ch}."
  restart_service_quiet
}

cmd_admins() {
  local sub="\${1:-show}"
  local val="\${2:-}"
  local current
  current="\$(get_env_val ADMIN_IDS)"
  case "\${sub}" in
    show|list)
      info "Configured ADMIN_IDS: \${current:-(none)}"
      ;;
    add)
      if [[ ! "\${val}" =~ ^[0-9]{5,15}$ ]]; then
        err "Usage: stardown admins add <numeric_telegram_id>"
        exit 1
      fi
      require_root_if_needed "admins" "add" "\${val}"
      if [[ ",\${current}," == *",\${val},"* ]]; then
        info "Admin \${val} is already present."
        return 0
      fi
      local updated="\${current:+\${current},}\${val}"
      set_env_val "ADMIN_IDS" "\${updated}"
      ok "Added admin \${val}. Current admins: \${updated}"
      restart_service_quiet
      ;;
    remove|rm)
      if [[ ! "\${val}" =~ ^[0-9]{5,15}$ ]]; then
        err "Usage: stardown admins remove <numeric_telegram_id>"
        exit 1
      fi
      require_root_if_needed "admins" "remove" "\${val}"
      local updated
      updated="\$(echo "\${current}" | tr ',' '\\n' | grep -vx "\${val}" | paste -sd',' - || true)"
      set_env_val "ADMIN_IDS" "\${updated}"
      ok "Removed admin \${val}. Current admins: \${updated:-(none)}"
      restart_service_quiet
      ;;
    set)
      if [[ ! "\${val}" =~ ^[0-9]{5,15}(,[0-9]{5,15})*$ ]]; then
        err "Usage: stardown admins set <id1,id2,...>"
        exit 1
      fi
      require_root_if_needed "admins" "set" "\${val}"
      set_env_val "ADMIN_IDS" "\${val}"
      ok "ADMIN_IDS set to \${val}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown admins {show|add <id>|remove <id>|set <id1,id2>}"
      exit 1
      ;;
  esac
}

cmd_cookies() {
  local sub="\${1:-status}"
  mkdir -p "\$(dirname "\${COOKIES_FILE}")"
  touch "\${COOKIES_FILE}"

  case "\${sub}" in
    status)
      if [[ -s "\${COOKIES_FILE}" ]]; then
        local count size
        count="\$(grep -cvE '^(#|\$)' "\${COOKIES_FILE}" || true)"
        size="\$(du -h "\${COOKIES_FILE}" | awk '{print \$1}')"
        ok "cookies.txt active: \${count} entries (\${size}) at \${COOKIES_FILE}"
      else
        info "cookies.txt is empty. Import one with: stardown cookies import /path/to/cookies.txt"
      fi
      ;;
    import)
      require_root_if_needed "cookies" "import" "\${2:-}"
      local src="\${2:-}"
      if [[ -z "\${src}" || ! -f "\${src}" ]]; then
        err "Source file not found. Example: stardown cookies import ~/cookies.txt"
        exit 1
      fi
      install -m 600 "\${src}" "\${COOKIES_FILE}"
      ok "Imported cookies into \${COOKIES_FILE} (chmod 600)."
      restart_service_quiet
      ;;
    clear)
      require_root_if_needed "cookies" "clear"
      : > "\${COOKIES_FILE}"
      chmod 600 "\${COOKIES_FILE}"
      ok "Cleared cookies.txt."
      ;;
    edit)
      require_root_if_needed "cookies" "edit"
      \${EDITOR:-nano} "\${COOKIES_FILE}"
      chmod 600 "\${COOKIES_FILE}"
      ok "Saved cookies.txt."
      ;;
    *)
      err "Unknown subcommand. Usage: stardown cookies {status|import <file>|edit|clear}"
      exit 1
      ;;
  esac
}

cmd_update() {
  require_root_if_needed "update" "\${1:-all}"
  local target="\${1:-all}"
  local old_ytdlp="unknown"
  [[ -x "\${VENV_DIR}/bin/yt-dlp" ]] && old_ytdlp="\$("\${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'unknown')"

  if [[ "\${target}" == "all" || "\${target}" == "bot" ]]; then
    info "Pulling latest Stardown updates from GitHub..."
    git -C "\${INSTALL_DIR}" pull --ff-only
    "\${VENV_DIR}/bin/pip" install --upgrade -r "\${INSTALL_DIR}/requirements.txt" --quiet
    if [[ -f "\${INSTALL_DIR}/stardown-cli.sh" ]]; then
      install -m 755 "\${INSTALL_DIR}/stardown-cli.sh" "\${CLI_BIN}"
    fi
    ok "Updated Stardown source and CLI binary."
  fi

  if [[ "\${target}" == "all" || "\${target}" == "ytdlp" ]]; then
    info "Upgrading yt-dlp from https://github.com/yt-dlp/yt-dlp ..."
    "\${VENV_DIR}/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \\
      "\${VENV_DIR}/bin/pip" install --upgrade yt-dlp --quiet
    local new_ytdlp="\$("\${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'latest')"
    ok "yt-dlp updated: \${old_ytdlp} -> \${new_ytdlp}"
  fi

  restart_service_quiet
}

cmd_backup() {
  require_root_if_needed "backup" "\${1:-}"
  local out_dir="\${1:-/root/stardown-backups}"
  mkdir -p "\${out_dir}"
  local stamp archive
  stamp="\$(date +%Y%m%d-%H%M%S)"
  archive="\${out_dir}/stardown-backup-\${stamp}.tar.gz"

  local items=()
  [[ -f "\${ENV_FILE}" ]] && items+=(".env")
  [[ -f "\${COOKIES_FILE}" ]] && items+=("data/cookies.txt")

  if [[ "\${#items[@]}" -eq 0 ]]; then
    warn "No configuration files found to back up."
    exit 1
  fi

  tar -czf "\${archive}" -C "\${INSTALL_DIR}" "\${items[@]}"
  chmod 600 "\${archive}"
  ok "Created secure backup (chmod 600): \${archive}"
}

cmd_clean() {
  require_root_if_needed "clean"
  mkdir -p "\${DOWNLOAD_DIR}"
  local before
  before="\$(du -sh "\${DOWNLOAD_DIR}" | awk '{print \$1}')"
  rm -rf "\${DOWNLOAD_DIR:?}"/*
  ok "Cleaned temporary downloads directory (reclaimed: \${before})."
}

cmd_logs() {
  local arg="\${1:-80}"
  if [[ "\${arg}" == "errors" ]]; then
    journalctl -u "\${SERVICE_NAME}" -p err..warning -n 100 --no-pager
  else
    journalctl -u "\${SERVICE_NAME}" -f -n "\${arg}"
  fi
}

cmd_uninstall() {
  require_root_if_needed "uninstall" "\${1:-}"
  if [[ "\${1:-}" != "--yes" ]]; then
    warn "This will remove stardown.service, the stardown CLI, and all files in \${INSTALL_DIR}."
    read -r -p "Type YES to confirm full uninstall: " confirm
    [[ "\${confirm}" == "YES" ]] || { info "Uninstall canceled."; exit 0; }
  fi
  systemctl disable --now "\${SERVICE_NAME}" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/\${SERVICE_NAME}" /etc/cron.daily/stardown-ytdlp-update "\${CLI_BIN}"
  systemctl daemon-reload >/dev/null 2>&1 || true
  rm -rf "\${INSTALL_DIR}"
  ok "Stardown has been completely uninstalled."
}

cmd_settings_menu() {
  while true; do
    echo ""
    echo -e "\${CYAN}\${BOLD}+------------------------------------------------------+ \${NC}"
    echo -e "\${CYAN}\${BOLD}|          Stardown CLI - Settings & Proxies           | \${NC}"
    echo -e "\${CYAN}\${BOLD}+------------------------------------------------------+ \${NC}"
    echo "  1) Show all settings (settings)     7) Default quality (best/1080/720/480)"
    echo "  2) Telegram/global proxy            8) Audio format (mp3/m4a/opus)"
    echo "  3) Dedicated yt-dlp proxy           9) Max concurrent downloads (1-12)"
    echo "  4) Test proxy connections          10) Access policy & force-join channel"
    echo "  5) API Mode (50MB vs 2GB Local)    11) Manage admin IDs"
    echo "  6) Update bot token (set-token)    12) Manage cookies.txt / Edit raw .env"
    echo "  0) Back to main menu"
    echo ""
    read -r -p "Select a setting [0-12]: " s_choice || break
    case "\${s_choice}" in
      1) cmd_settings || true ;;
      2) read -r -p "Telegram/Global Proxy URL (or 'off'): " p && cmd_proxy telegram "\${p}" || true ;;
      3) read -r -p "Dedicated yt-dlp Proxy URL ('socks5://...', 'direct', or 'off'): " yp && cmd_proxy ytdlp "\${yp}" || true ;;
      4) cmd_proxy test || true ;;
      5) read -r -p "Enter mode ('standard' for 50MB or 'local' for 2GB): " m && cmd_mode "\${m}" || true ;;
      6) cmd_set_token || true ;;
      7) read -r -p "Default quality (best/1080/720/480): " q && cmd_quality "\${q}" || true ;;
      8) read -r -p "Audio format (mp3/m4a/opus): " af && cmd_audio "\${af}" || true ;;
      9) read -r -p "Max concurrent downloads (1-12): " mc && cmd_concurrency "\${mc}" || true ;;
      10)
        read -r -p "Access policy (public/whitelist, Enter to skip): " ap || true
        [[ -n "\${ap}" ]] && cmd_access "\${ap}" || true
        read -r -p "Force-join channel (@channel or 'off', Enter to skip): " fc || true
        [[ -n "\${fc}" ]] && cmd_channel "\${fc}" || true
        ;;
      11)
        cmd_admins show
        read -r -p "Action ('add <id>', 'remove <id>', or Enter to skip): " act id_val || true
        [[ -n "\${act}" ]] && cmd_admins "\${act}" "\${id_val:-}" || true
        ;;
      12)
        read -r -p "Type 'cookies' to check cookies or 'env' to edit .env: " ed || true
        if [[ "\${ed}" == "cookies" ]]; then
          cmd_cookies status
        elif [[ "\${ed}" == "env" ]]; then
          require_root_if_needed "config"
          \${EDITOR:-nano} "\${ENV_FILE}" && chmod 600 "\${ENV_FILE}" && restart_service_quiet
        fi
        ;;
      0) break ;;
      *) warn "Invalid selection." ;;
    esac
  done
}

cmd_menu() {
  while true; do
    echo ""
    echo -e "\${CYAN}\${BOLD}+------------------------------------------------------+ \${NC}"
    echo -e "\${CYAN}\${BOLD}|          Stardown CLI - Server Control Menu          | \${NC}"
    echo -e "\${CYAN}\${BOLD}+------------------------------------------------------+ \${NC}"
    echo "  1) Service status (status)       7) Settings & Proxies menu"
    echo "  2) Health check (doctor)         8) Dedicated yt-dlp proxy (quick)"
    echo "  3) Live service logs (logs)      9) API Mode 50MB / 2GB (mode)"
    echo "  4) Test URL extraction (test)   10) Backup config (backup)"
    echo "  5) Restart service (restart)    11) Clean temp files (clean)"
    echo "  6) Update bot & yt-dlp (update) 12) Show versions (version)"
    echo "  0) Exit"
    echo ""
    read -r -p "Select an option [0-12]: " choice || break
    case "\${choice}" in
      1) systemctl status "\${SERVICE_NAME}" --no-pager || true ;;
      2) cmd_doctor || true ;;
      3) cmd_logs 80 ;;
      4) read -r -p "Enter URL to test: " test_url && cmd_test "\${test_url}" || true ;;
      5) require_root_if_needed "restart"; restart_service_quiet ;;
      6) cmd_update all ;;
      7) cmd_settings_menu ;;
      8) read -r -p "yt-dlp Proxy URL ('socks5://...', 'direct', or 'off'): " yp && cmd_proxy ytdlp "\${yp}" || true ;;
      9) read -r -p "Mode ('standard' / 'local' / 'status'): " m && cmd_mode "\${m}" || true ;;
      10) cmd_backup ;;
      11) cmd_clean ;;
      12) cmd_version ;;
      0) break ;;
      *) warn "Invalid selection." ;;
    esac
  done
}

main() {
  local cmd="\${1:-}"
  if [[ -z "\${cmd}" ]]; then
    if [[ -t 0 && -t 1 ]]; then
      cmd_menu
    else
      cmd_help
    fi
    exit 0
  fi
  shift || true

  case "\${cmd}" in
    menu)                cmd_menu ;;
    start)               require_root_if_needed "start"; systemctl start "\${SERVICE_NAME}" && ok "Stardown started." ;;
    stop)                require_root_if_needed "stop"; systemctl stop "\${SERVICE_NAME}" && ok "Stardown stopped." ;;
    restart)             require_root_if_needed "restart"; restart_service_quiet ;;
    status)              systemctl status "\${SERVICE_NAME}" --no-pager ;;
    logs)                cmd_logs "\${1:-80}" ;;
    run)                 cd "\${INSTALL_DIR}" && exec "\${VENV_DIR}/bin/python" bot.py ;;
    settings)            cmd_settings ;;
    config)
      if [[ "\${1:-edit}" == "show" ]]; then
        cmd_settings
      else
        require_root_if_needed "config"
        \${EDITOR:-nano} "\${ENV_FILE}" && chmod 600 "\${ENV_FILE}" && restart_service_quiet
      fi
      ;;
    set)                 cmd_set "\${1:-}" "\${2:-}" ;;
    doctor)              cmd_doctor ;;
    test)                cmd_test "\${1:-}" ;;
    set-token)           cmd_set_token ;;
    mode)                cmd_mode "\${1:-status}" ;;
    proxy)               cmd_proxy "\${1:-show}" "\${2:-}" ;;
    quality)             cmd_quality "\${1:-}" ;;
    audio)               cmd_audio "\${1:-}" ;;
    concurrency)         cmd_concurrency "\${1:-}" ;;
    access)              cmd_access "\${1:-}" ;;
    channel)             cmd_channel "\${1:-}" ;;
    admins)              cmd_admins "\${1:-show}" "\${2:-}" ;;
    cookies)             cmd_cookies "\${1:-status}" "\${2:-}" ;;
    update)              cmd_update "\${1:-all}" ;;
    backup)              cmd_backup "\${1:-}" ;;
    clean)               cmd_clean ;;
    version|-v|--version) cmd_version ;;
    uninstall)           cmd_uninstall "\${1:-}" ;;
    help|-h|--help)      cmd_help ;;
    *)
      err "Unknown command: \${cmd}"
      cmd_help
      exit 1
      ;;
  esac
}

main "$@"
`;
}

function generatePublishGithubSh(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  const isPrivate = config.repoVisibility === 'private';

  return `#!/usr/bin/env bash
# ==============================================================================
# Stardown - Automated GitHub Repository Creator & Publisher
# Creates https://github.com/${user}/${repo} and pushes all Stardown files
# ==============================================================================
set -Eeuo pipefail

DEFAULT_USER="${user}"
DEFAULT_REPO="${repo}"
DEFAULT_BRANCH="${branch}"
DEFAULT_PRIVATE="${isPrivate ? 'true' : 'false'}"

echo "=== Stardown GitHub Repository Publisher ==="
read -r -p "GitHub username [\${DEFAULT_USER}]: " GH_USER
GH_USER="\${GH_USER:-\${DEFAULT_USER}}"

read -r -p "Repository name [\${DEFAULT_REPO}]: " GH_REPO
GH_REPO="\${GH_REPO:-\${DEFAULT_REPO}}"

read -r -p "Default branch [\${DEFAULT_BRANCH}]: " GH_BRANCH
GH_BRANCH="\${GH_BRANCH:-\${DEFAULT_BRANCH}}"

if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] git is not installed. Please install git first." >&2
  exit 1
fi

# Update repository slug in install.sh, update.sh, and README.md if changed
if [[ "\${GH_USER}" != "${user}" ]] || [[ "\${GH_REPO}" != "${repo}" ]]; then
  sed -i.bak "s|${user}/${repo}|\${GH_USER}/\${GH_REPO}|g" install.sh update.sh README.md && rm -f install.sh.bak update.sh.bak README.md.bak
fi

if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  echo "[stardown] GitHub CLI (gh) authenticated; creating repository and pushing..."
  VIS_FLAG="--public"
  [[ "\${DEFAULT_PRIVATE}" == "true" ]] && VIS_FLAG="--private"
  git init -b "\${GH_BRANCH}"
  git add .
  git commit -m "feat: initial stardown telegram yt-dlp bot & one-command installer" || true
  gh repo create "\${GH_USER}/\${GH_REPO}" "\${VIS_FLAG}" --source=. --remote=origin --push
else
  echo "[stardown] Enter a GitHub Personal Access Token (with 'repo' scope) to create and push:"
  echo "  Create token: https://github.com/settings/tokens/new?scopes=repo&description=stardown-deploy"
  read -r -s -p "GitHub Personal Access Token: " GH_TOKEN
  echo ""
  if [[ -z "\${GH_TOKEN}" ]]; then
    echo "[ERROR] No token provided. Aborting." >&2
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
  # Remove token from local .git/config
  git remote set-url origin "https://github.com/\${GH_USER}/\${GH_REPO}.git"
fi

echo ""
echo "[OK] Stardown published successfully to GitHub!"
echo "One-line installer:"
echo "  bash <(curl -fsSL https://raw.githubusercontent.com/\${GH_USER}/\${GH_REPO}/\${GH_BRANCH}/install.sh)"
echo ""
echo "One-line quick updater for existing servers:"
echo "  bash <(curl -fsSL https://raw.githubusercontent.com/\${GH_USER}/\${GH_REPO}/\${GH_BRANCH}/update.sh)"
echo ""
`;
}

function generateUpdateSh(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';

  return `#!/usr/bin/env bash
# ==============================================================================
# Stardown - Quick One-Line Updater & Legacy Migration Script
# Quick Update:
#   bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh)
# Repository: https://github.com/${user}/${repo}
# ==============================================================================
set -Eeuo pipefail

REPO_USER="\${STARDOWN_GITHUB_USER:-${user}}"
REPO_NAME="\${STARDOWN_GITHUB_REPO:-${repo}}"
REPO_BRANCH="\${STARDOWN_GITHUB_BRANCH:-${branch}}"
REPO_URL="https://github.com/\${REPO_USER}/\${REPO_NAME}.git"
SERVICE_NAME="stardown.service"
SERVICE_FILE="/etc/systemd/system/\${SERVICE_NAME}"
CLI_BIN="/usr/local/bin/stardown"
BACKUP_BASE="/var/backups/stardown"

INSTALL_DIR="\${STARDOWN_DIR:-}"
BRANCH_EXPLICIT="false"
YTDLP_ONLY="false"
NO_RESTART="false"
DRY_RUN="false"

RED='\\033[0;31m'
GREEN='\\033[0;32m'
YELLOW='\\033[1;33m'
BLUE='\\033[0;34m'
CYAN='\\033[0;36m'
BOLD='\\033[1m'
NC='\\033[0m'

info()  { echo -e "\${BLUE}[stardown-updater]\${NC} $*"; }
ok()    { echo -e "\${GREEN}[OK]\${NC} $*"; }
warn()  { echo -e "\${YELLOW}[WARN]\${NC} $*"; }
err()   { echo -e "\${RED}[ERROR]\${NC} $*" >&2; }

print_help() {
  echo -e "\${CYAN}\${BOLD}Stardown Quick Updater\${NC} - Upgrade legacy & current Stardown installations"
  echo ""
  echo -e "\${BOLD}Quick One-Line Usage:\${NC}"
  echo "  bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh)"
  echo ""
  echo -e "\${BOLD}Options:\${NC}"
  echo "  --dir <path>      Custom installation directory (default: auto-detected or /opt/stardown)"
  echo "  --branch <name>   GitHub branch to pull from (default: ${branch})"
  echo "  --ytdlp-only      Fast mode: only upgrade yt-dlp from GitHub and restart service"
  echo "  --no-restart      Update code, .env schema, dependencies, and CLI without restarting"
  echo "  --dry-run         Preview detected paths and update steps without making changes"
  echo "  -h, --help        Show this help message"
}

parse_args() {
  while [[ \$# -gt 0 ]]; do
    case "\$1" in
      --dir)
        [[ \$# -ge 2 ]] || { err "--dir requires a path argument."; exit 1; }
        INSTALL_DIR="\$2"
        shift 2
        ;;
      --branch)
        [[ \$# -ge 2 ]] || { err "--branch requires a branch name."; exit 1; }
        REPO_BRANCH="\$2"
        BRANCH_EXPLICIT="true"
        shift 2
        ;;
      --ytdlp-only)
        YTDLP_ONLY="true"
        shift
        ;;
      --no-restart)
        NO_RESTART="true"
        shift
        ;;
      --dry-run)
        DRY_RUN="true"
        shift
        ;;
      -h|--help|help)
        print_help
        exit 0
        ;;
      *)
        err "Unknown option: \$1 (run with --help for usage)"
        exit 1
        ;;
    esac
  done
}

detect_install_dir() {
  if [[ -n "\${INSTALL_DIR}" ]]; then
    return
  fi

  # 1. Inspect systemd WorkingDirectory if present
  if [[ -f "\${SERVICE_FILE}" ]]; then
    local unit_dir
    unit_dir="\$(grep -E '^WorkingDirectory=' "\${SERVICE_FILE}" 2>/dev/null | head -n 1 | cut -d'=' -f2- || true)"
    if [[ -n "\${unit_dir}" ]] && [[ -d "\${unit_dir}" ]]; then
      INSTALL_DIR="\${unit_dir}"
      return
    fi
  fi

  # 2. Standard path
  if [[ -d "/opt/stardown" ]]; then
    INSTALL_DIR="/opt/stardown"
    return
  fi

  # 3. Current working directory fallback for custom setups
  if [[ -f "\${PWD}/bot.py" ]] && [[ -f "\${PWD}/downloader.py" ]]; then
    INSTALL_DIR="\${PWD}"
    return
  fi

  INSTALL_DIR="/opt/stardown"
}

detect_venv_dir() {
  if [[ -d "\${INSTALL_DIR}/.venv" ]]; then
    VENV_DIR="\${INSTALL_DIR}/.venv"
  elif [[ -d "\${INSTALL_DIR}/venv" ]]; then
    VENV_DIR="\${INSTALL_DIR}/venv"
  else
    VENV_DIR="\${INSTALL_DIR}/.venv"
  fi
}

require_root_if_needed() {
  if [[ "\${DRY_RUN}" == "true" ]]; then
    return
  fi
  if [[ "\${EUID}" -ne 0 ]]; then
    if [[ -f "\$0" ]] && command -v sudo >/dev/null 2>&1; then
      info "Elevating privileges with sudo..."
      exec sudo -E bash "\$0" "\$@"
    else
      err "Root privileges are required to update \${INSTALL_DIR}, CLI, and systemd."
      echo "Run with sudo:"
      echo "  sudo bash <(curl -fsSL https://raw.githubusercontent.com/\${REPO_USER}/\${REPO_NAME}/\${REPO_BRANCH}/update.sh)"
      exit 1
    fi
  fi
}

get_env_val() {
  local key="\$1"
  local env_file="\${INSTALL_DIR}/.env"
  [[ -f "\${env_file}" ]] || return 0
  grep -E "^\${key}=" "\${env_file}" 2>/dev/null | tail -n 1 | cut -d'=' -f2- | sed -e 's/^"//' -e 's/"\$//' -e "s/^'//" -e "s/'\$//" || true
}

create_pre_update_backup() {
  local ts
  ts="\$(date +%Y%m%d-%H%M%S)"
  BACKUP_ARCHIVE="\${BACKUP_BASE}/pre-update-\${ts}.tar.gz"
  local items=()
  [[ -f "\${INSTALL_DIR}/.env" ]] && items+=(".env")
  [[ -f "\${INSTALL_DIR}/data/cookies.txt" ]] && items+=("data/cookies.txt")

  if [[ \${#items[@]} -eq 0 ]]; then
    warn "No .env or cookies.txt found to back up."
    BACKUP_ARCHIVE="(none)"
    return
  fi

  if [[ "\${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would create safety backup: \${BACKUP_ARCHIVE} (\${items[*]})"
    return
  fi

  mkdir -p "\${BACKUP_BASE}"
  chmod 700 "\${BACKUP_BASE}"
  tar -czf "\${BACKUP_ARCHIVE}" -C "\${INSTALL_DIR}" "\${items[@]}"
  chmod 600 "\${BACKUP_ARCHIVE}"
  ok "Safety backup created: \${BACKUP_ARCHIVE}"
}

sync_repo_code() {
  if [[ "\${YTDLP_ONLY}" == "true" ]]; then
    info "Skipping source sync (--ytdlp-only mode)."
    return
  fi

  if [[ "\${DRY_RUN}" == "true" ]]; then
    if [[ -d "\${INSTALL_DIR}/.git" ]]; then
      info "[dry-run] Would fetch and reset git repository in \${INSTALL_DIR} to origin/\${REPO_BRANCH}"
    else
      info "[dry-run] Would migrate legacy non-git directory \${INSTALL_DIR} from \${REPO_URL} (\${REPO_BRANCH})"
    fi
    return
  fi

  if ! command -v git >/dev/null 2>&1; then
    err "git is required for updating Stardown. Install git and retry."
    exit 1
  fi

  if [[ -d "\${INSTALL_DIR}/.git" ]]; then
    info "Fetching latest source from \${REPO_URL} (branch: \${REPO_BRANCH})..."
    git -C "\${INSTALL_DIR}" remote set-url origin "\${REPO_URL}" >/dev/null 2>&1 || true
    git -C "\${INSTALL_DIR}" fetch --depth 1 origin "\${REPO_BRANCH}"
    git -C "\${INSTALL_DIR}" checkout -B "\${REPO_BRANCH}" "origin/\${REPO_BRANCH}" --force
    ok "Source code updated via git."
  else
    warn "Legacy non-git installation detected in \${INSTALL_DIR}. Migrating safely while preserving .env, data/, downloads/, and venv..."
    local tmp_clone
    tmp_clone="\$(mktemp -d /tmp/stardown-update.XXXXXX)"
    trap 'rm -rf "\${tmp_clone}"' EXIT

    git clone --depth 1 --branch "\${REPO_BRANCH}" "\${REPO_URL}" "\${tmp_clone}"

    # Copy updated tracked files and .git metadata without touching user data
    rm -rf "\${INSTALL_DIR}/.git"
    cp -a "\${tmp_clone}/.git" "\${INSTALL_DIR}/.git"
    for f in install.sh update.sh stardown-cli.sh publish-github.sh bot.py downloader.py config.py requirements.txt .env.example Dockerfile docker-compose.yml README.md .gitignore; do
      if [[ -f "\${tmp_clone}/\${f}" ]]; then
        cp -f "\${tmp_clone}/\${f}" "\${INSTALL_DIR}/\${f}"
      fi
    done

    rm -rf "\${tmp_clone}"
    trap - EXIT
    ok "Legacy installation migrated to git-tracked Stardown repository."
  fi

  chmod +x "\${INSTALL_DIR}/install.sh" "\${INSTALL_DIR}/update.sh" "\${INSTALL_DIR}/stardown-cli.sh" "\${INSTALL_DIR}/publish-github.sh" 2>/dev/null || true
}

migrate_env_schema() {
  if [[ "\${YTDLP_ONLY}" == "true" ]]; then
    return
  fi

  local env_file="\${INSTALL_DIR}/.env"
  local example_file="\${INSTALL_DIR}/.env.example"

  if [[ ! -f "\${env_file}" ]] || [[ ! -f "\${example_file}" ]]; then
    return
  fi

  local added_keys=()
  while IFS= read -r line || [[ -n "\${line}" ]]; do
    [[ -z "\${line}" ]] && continue
    [[ "\${line}" =~ ^[[:space:]]*# ]] && continue
    [[ "\${line}" != *=* ]] && continue

    local key="\${line%%=*}"
    if ! grep -qE "^\${key}=" "\${env_file}"; then
      added_keys+=("\${key}")
      if [[ "\${DRY_RUN}" != "true" ]]; then
        if [[ \${#added_keys[@]} -eq 1 ]]; then
          echo "" >> "\${env_file}"
          echo "# Added automatically by Stardown updater (\$(date +%Y-%m-%d))" >> "\${env_file}"
        fi
        echo "\${line}" >> "\${env_file}"
      fi
    fi
  done < "\${example_file}"

  if [[ \${#added_keys[@]} -gt 0 ]]; then
    if [[ "\${DRY_RUN}" == "true" ]]; then
      info "[dry-run] Would append new .env keys: \${added_keys[*]}"
    else
      chmod 600 "\${env_file}"
      ok "Migrated .env with new configuration keys: \${added_keys[*]}"
    fi
  else
    ok ".env schema is already up to date."
  fi
}

upgrade_python_and_ytdlp() {
  if [[ "\${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would upgrade Python dependencies and latest yt-dlp in \${VENV_DIR}"
    return
  fi

  if [[ ! -x "\${VENV_DIR}/bin/python" ]]; then
    info "Creating Python virtualenv at \${VENV_DIR}..."
    python3 -m venv "\${VENV_DIR}"
  fi

  info "Upgrading pip and Python packages..."
  "\${VENV_DIR}/bin/pip" install --quiet --upgrade pip

  if [[ "\${YTDLP_ONLY}" != "true" ]] && [[ -f "\${INSTALL_DIR}/requirements.txt" ]]; then
    "\${VENV_DIR}/bin/pip" install --quiet --upgrade -r "\${INSTALL_DIR}/requirements.txt"
  fi

  info "Upgrading yt-dlp to latest release from https://github.com/yt-dlp/yt-dlp ..."
  if ! "\${VENV_DIR}/bin/pip" install --quiet --upgrade --force-reinstall "git+https://github.com/yt-dlp/yt-dlp.git"; then
    warn "GitHub install failed; falling back to PyPI yt-dlp..."
    "\${VENV_DIR}/bin/pip" install --quiet --upgrade yt-dlp
  fi

  if ! command -v ffmpeg >/dev/null 2>&1; then
    warn "FFmpeg not found in PATH. Install ffmpeg for 1080p muxing and MP3 extraction."
  fi
  ok "Python dependencies & yt-dlp upgraded."
}

refresh_cli_and_systemd() {
  if [[ "\${YTDLP_ONLY}" == "true" ]]; then
    return
  fi

  if [[ "\${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would refresh \${CLI_BIN} and reload systemd unit \${SERVICE_NAME}"
    return
  fi

  if [[ -f "\${INSTALL_DIR}/stardown-cli.sh" ]]; then
    cp -f "\${INSTALL_DIR}/stardown-cli.sh" "\${CLI_BIN}"
    chmod +x "\${CLI_BIN}"
    ok "CLI tool updated at \${CLI_BIN}"
  fi

  mkdir -p "\${INSTALL_DIR}/data" "\${INSTALL_DIR}/downloads"

  if command -v systemctl >/dev/null 2>&1; then
    if [[ ! -f "\${SERVICE_FILE}" ]]; then
      info "Creating missing systemd unit \${SERVICE_FILE}..."
      cat > "\${SERVICE_FILE}" <<EOF
[Unit]
Description=Stardown Telegram yt-dlp Downloader Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=\${INSTALL_DIR}
EnvironmentFile=\${INSTALL_DIR}/.env
ExecStart=\${VENV_DIR}/bin/python \${INSTALL_DIR}/bot.py
Restart=always
RestartSec=5
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
      systemctl enable "\${SERVICE_NAME}" >/dev/null 2>&1 || true
    fi
    systemctl daemon-reload
  fi
}

restart_service() {
  if [[ "\${NO_RESTART}" == "true" ]]; then
    info "Skipping service restart (--no-restart)."
    return
  fi
  if [[ "\${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would restart \${SERVICE_NAME}"
    return
  fi

  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q "^\${SERVICE_NAME}"; then
    info "Restarting \${SERVICE_NAME}..."
    systemctl restart "\${SERVICE_NAME}"
    sleep 1
    if systemctl is-active --quiet "\${SERVICE_NAME}"; then
      ok "Service \${SERVICE_NAME} is active and running."
    else
      warn "Service \${SERVICE_NAME} did not report active. Check logs with: stardown logs errors"
    fi
  else
    warn "systemd service \${SERVICE_NAME} not found; restart Stardown manually if using Docker or screen/tmux."
  fi
}

main() {
  local raw_args=("\$@")
  parse_args "\$@"
  detect_install_dir
  detect_venv_dir

  echo -e "\${CYAN}\${BOLD}"
  echo "============================================================"
  echo "   Stardown Quick Updater  (Legacy & Current Versions)"
  echo "============================================================"
  echo -e "\${NC}"

  if [[ ! -d "\${INSTALL_DIR}" ]]; then
    err "Stardown installation not found at \${INSTALL_DIR}."
    echo "If this is a fresh server, run the one-line installer instead:"
    echo "  bash <(curl -fsSL https://raw.githubusercontent.com/\${REPO_USER}/\${REPO_NAME}/\${REPO_BRANCH}/install.sh)"
    exit 1
  fi

  # Respect saved GITHUB_BRANCH in .env if user did not pass --branch explicitly
  local env_branch
  env_branch="\$(get_env_val GITHUB_BRANCH)"
  if [[ -n "\${env_branch}" ]] && [[ "\${BRANCH_EXPLICIT}" != "true" ]] && [[ -z "\${STARDOWN_GITHUB_BRANCH:-}" ]]; then
    REPO_BRANCH="\${env_branch}"
  fi

  require_root_if_needed "\${raw_args[@]+"\${raw_args[@]}"}"

  local old_commit="legacy-nogit"
  [[ -d "\${INSTALL_DIR}/.git" ]] && old_commit="\$(git -C "\${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
  local old_ytdlp="not-installed"
  [[ -x "\${VENV_DIR}/bin/yt-dlp" ]] && old_ytdlp="\$("\${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'unknown')"

  info "Install dir : \${INSTALL_DIR}"
  info "Virtualenv  : \${VENV_DIR}"
  info "Source repo : \${REPO_USER}/\${REPO_NAME} (branch: \${REPO_BRANCH})"
  info "Current ver : commit=\${old_commit}, yt-dlp=\${old_ytdlp}"

  create_pre_update_backup
  sync_repo_code
  migrate_env_schema
  upgrade_python_and_ytdlp
  refresh_cli_and_systemd
  restart_service

  if [[ "\${DRY_RUN}" == "true" ]]; then
    echo ""
    ok "Dry run complete. No files were modified."
    exit 0
  fi

  local new_commit="unknown"
  [[ -d "\${INSTALL_DIR}/.git" ]] && new_commit="\$(git -C "\${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
  local new_ytdlp="unknown"
  [[ -x "\${VENV_DIR}/bin/yt-dlp" ]] && new_ytdlp="\$("\${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'unknown')"

  echo ""
  echo -e "\${GREEN}\${BOLD}=== Stardown Upgrade Complete ===\${NC}"
  echo "  Commit  : \${old_commit} -> \${new_commit}"
  echo "  yt-dlp  : \${old_ytdlp} -> \${new_ytdlp}"
  echo "  CLI     : \${CLI_BIN}"
  echo "  Backup  : \${BACKUP_ARCHIVE}"
  echo ""
  echo "Verify health with:  stardown doctor"
  echo "Watch live logs   :  stardown logs"
}

main "\$@"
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
    ytdlp_proxy_url: str = ""
    cookies_file: Path = Path("data/cookies.txt")
    download_dir: Path = Path("downloads")

    @property
    def effective_ytdlp_proxy(self) -> str:
        raw = self.ytdlp_proxy_url.strip()
        if raw.lower() in {"direct", "none", "off"}:
            return ""
        return raw or self.proxy_url.strip()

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
            ytdlp_proxy_url=os.getenv("YTDLP_PROXY_URL", "").strip(),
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
        if self.settings.effective_ytdlp_proxy:
            opts["proxy"] = self.settings.effective_ytdlp_proxy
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
import socket
import subprocess
import sys
import uuid
from dataclasses import dataclass
from typing import Final
from urllib.parse import urlparse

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
            f"• پروکسی تلگرام: {'فعال' if self.settings.proxy_url else 'مستقیم'}\\n"
            f"• پروکسی yt-dlp: {'فعال' if self.settings.effective_ytdlp_proxy else 'مستقیم'}"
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

    @staticmethod
    def _is_endpoint_reachable(url: str, timeout: float = 2.5) -> bool:
        try:
            parsed = urlparse(url)
            host = parsed.hostname
            if not host:
                return False
            port = parsed.port or (443 if parsed.scheme == "https" else 80)
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            return False

    @staticmethod
    def _normalize_local_api_urls(raw_url: str) -> tuple[str, str]:
        # python-telegram-bot concatenates base_url + token directly (no trailing slash)
        base = raw_url.strip().rstrip("/")
        if not base.endswith("/bot"):
            base = f"{base}/bot"
        file_base = f"{base[:-4]}/file/bot"
        return base, file_base

    def build_application(self) -> Application:
        builder = Application.builder().token(self.settings.bot_token)
        if self.settings.bot_api_mode == "local_api" and self.settings.local_bot_api_url:
            base, file_base = self._normalize_local_api_urls(self.settings.local_bot_api_url)
            if self._is_endpoint_reachable(base):
                builder = builder.base_url(base).base_file_url(file_base).local_mode(True)
            else:
                logger.warning(
                    "Local Bot API at %s is unreachable (connection refused). "
                    "Falling back to Standard Telegram Bot API (50MB). "
                    "Start telegram-bot-api on port 8081 or run: stardown mode standard",
                    base,
                )
                self.settings.bot_api_mode = "standard"
                self.settings.max_file_size_mb = min(self.settings.max_file_size_mb, 50)
                if self.settings.proxy_url:
                    builder = builder.proxy(self.settings.proxy_url).get_updates_proxy(self.settings.proxy_url)
        elif self.settings.proxy_url:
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
    app.run_polling(drop_pending_updates=True, bootstrap_retries=-1)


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
YTDLP_PROXY_URL=${config.ytdlpProxyUrl.trim()}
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
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  const installCmd = buildInstallCommand(config);
  const wgetCmd = buildWgetInstallCommand(config);
  const updateCmd = buildUpdateCommand(config);
  const wgetUpdateCmd = buildWgetUpdateCommand(config);
  const repoUrl = buildGitHubRepoUrl(config);
  const maxMb = getMaxFileSizeMb(config.botApiMode);

  return `<div align="center">

# Stardown

**بات تلگرام دانلودر همه‌کاره مبتنی بر [yt-dlp](https://github.com/yt-dlp/yt-dlp) با نصب تک‌دستوره، سرویس systemd و ابزار CLI حرفه‌ای**

*Universal Telegram Media Downloader Bot powered by \`yt-dlp\` with one-command Linux installer & full CLI manager.*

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
| **انتخاب کیفیت تعاملی** | نمایش کیبورد شیشه‌ای در تلگرام برای انتخاب \`Auto\`، \`1080p\`، \`720p\`، \`480p\` یا استخراج مستقیم صوت (\`MP3 320k\` / \`M4A\` / \`Opus\`) با ادغام خودکار صدا و تصویر توسط \`FFmpeg\` |
| **نوار پیشرفت زنده** | نمایش درصد پیشرفت، سرعت لحظه‌ای و زمان باقی‌مانده دانلود به‌صورت کنترل‌شده (بدون محدودیت Rate-Limit تلگرام) |
| **حالت استاندارد و ۲ گیگابایتی** | پشتیبانی از API استاندارد تلگرام (تا ۵۰ مگابایت) و حالت \`Local Bot API\` (تا ۲ گیگابایت) |
| **نصاب تک‌دستوره هوشمند** | نصب خودکار \`python3\`، \`venv\`، \`ffmpeg\`، \`git\`، آخرین نسخه \`yt-dlp\`، دریافت و اعتبارسنجی آنلاین توکن تلگرام و راه‌اندازی سرویس دائمی \`systemd\` |
| **آپدیتر سریع نسخه‌های قدیمی** | ارتقای ایمن نسخه‌های قدیمی (حتی بدون git) با لینک تک‌خطی \`update.sh\`، بکاپ خودکار \`.env\` و کوکی‌ها، و مهاجرت تنظیمات جدید بدون حذف توکن |
| **ابزار خط فرمان \`stardown\`** | منوی تعاملی، عیب‌یابی ۸ موردی (\`doctor\`)، تست زنده لینک (\`test\`)، مدیریت پروکسی و کوکی، پشتیبان‌گیری و بروزرسانی تک‌دستوره |
| **پروکسی، کوکی و کنترل دسترسی** | پشتیبانی کامل از پروکسی \`HTTP/SOCKS5\`، فایل \`cookies.txt\`، عضویت اجباری کانال، لیست مجاز کاربران (Whitelist) و آپدیت روزانه \`yt-dlp\` |

---

## نصب تک‌دستوره از گیت‌هاب (لینوکس)

روی هر سرور لینوکس (**Ubuntu / Debian / CentOS / Rocky / Fedora / Arch / Alpine**) کافیست یکی از دستورات زیر را اجرا کنید:

**با \`curl\` (پیشنهادی):**

\`\`\`bash
${installCmd}
\`\`\`

**با \`wget\`:**

\`\`\`bash
${wgetCmd}
\`\`\`

### نصاب دقیقاً چه کارهایی انجام می‌دهد؟

1. بررسی دسترسی \`root/sudo\` و نصب خودکار پیش‌نیازهای سیستم (\`python3\`، \`python3-venv\`، \`ffmpeg\`، \`git\`، \`curl\`، \`jq\`).
2. کلون مخزن **${user}/${repo}** (شاخه \`${branch}\`) در مسیر \`/opt/stardown\` با پشتیبانی از مخازن Public و Private.
3. ساخت محیط ایزوله پایتون (\`.venv\`) و نصب مستقیم آخرین نسخه **yt-dlp** از \`https://github.com/yt-dlp/yt-dlp.git\`.
4. دریافت تعاملی پیش‌نیازهای تلگرام (پروکسی اختیاری، \`BOT_TOKEN\` با تست زنده \`getMe\`، آیدی عددی ادمین‌ها، کانال عضویت اجباری و حالت ${maxMb}MB) و ذخیره امن در \`/opt/stardown/.env\` با سطح دسترسی \`chmod 600\`.
5. ساخت و فعال‌سازی سرویس دائمی \`stardown.service\`، تنظیم Cron روزانه آپدیت \`yt-dlp\` و نصب ابزار CLI در \`/usr/local/bin/stardown\`.

---

## آپدیت سریع نسخه‌های قدیمی (Quick Updater)

اگر نسخه قدیمی Stardown روی سرور شما نصب است (حتی اگر ابزار CLI جدید را نداشته باشد یا بدون git نصب شده باشد)، با یک دستور به‌صورت ایمن به آخرین نسخه ارتقا دهید:

**با \`curl\` (پیشنهادی):**

\`\`\`bash
${updateCmd}
\`\`\`

**با \`wget\`:**

\`\`\`bash
${wgetUpdateCmd}
\`\`\`

**سوییچ‌های کاربردی \`update.sh\`:**
- پیش‌نمایش بدون تغییر فایل‌ها: \`bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh) --dry-run\`
- آپدیت سریع فقط \`yt-dlp\`: \`bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh) --ytdlp-only\`
- مسیر نصب سفارشی: \`bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh) --dir /custom/path\`

> آپدیتر پیش از هر تغییر، بکاپ امن (\`chmod 600\`) از \`.env\` و \`cookies.txt\` در \`/var/backups/stardown/\` می‌گیرد، متغیرهای جدید \`.env\` را بدون پاک کردن توکن فعلی اضافه می‌کند، \`yt-dlp\` و ابزار \`stardown\` CLI را بروزرسانی کرده و سرویس را ری‌استارت می‌کند.

---

## پیش‌نیازهای تلگرام و گیت‌هاب (Prerequisites)

پیش از اجرای دستور نصب، موارد زیر را آماده داشته باشید:

1. **توکن بات تلگرام (\`BOT_TOKEN\`)**: به [@BotFather](https://t.me/BotFather) پیام دهید، دستور \`/newbot\` را بزنید، نام **Stardown** را انتخاب کرده و توکن دریافتی را ذخیره کنید.
2. **آیدی عددی ادمین (\`ADMIN_IDS\`)**: به [@userinfobot](https://t.me/userinfobot) پیام دهید تا آیدی عددی خود را برای دسترسی به دستورات مدیریتی دریافت کنید.
3. **اختیاری — حالت فایل تا ۲ گیگابایت**: برای ارسال فایل‌های حجیم‌تر از ۵۰ مگابایت، \`API_ID\` و \`API_HASH\` خود را از [my.telegram.org](https://my.telegram.org) بگیرید و از بخش Docker زیر استفاده کنید.
4. **اختیاری — کوکی مرورگر (\`cookies.txt\`)**: برای دانلود استوری اینستاگرام یا رفع محدودیت «Sign in to confirm you're not a bot» در یوتیوب، کوکی‌ها را با فرمت Netscape خروجی گرفته و با \`stardown cookies import\` وارد کنید.

---

## مرجع کامل ابزار خط فرمان (Stardown CLI)

پس از نصب، با اجرای دستور \`stardown\` بدون آرگومان **منوی تعاملی مدیریت سرور** باز می‌شود. همچنین تمام دستورات زیر به‌صورت مستقیم قابل اجرا هستند:

| دستور CLI | عملکرد |
| :--- | :--- |
| \`stardown\` یا \`stardown menu\` | باز کردن منوی تعاملی مدیریت سرور و زیرمنوی کامل تنظیمات |
| \`stardown settings\` | نمایش کامل تنظیمات فعال سرور (با مخفی‌سازی امن توکن) |
| \`stardown doctor\` | بررسی سلامت ۹ بخش: سرویس، پایتون، \`yt-dlp\`، \`FFmpeg\`، امنیت \`.env\`، کوکی‌ها، دیسک، پروکسی \`yt-dlp\` و API تلگرام |
| \`stardown test <URL>\` | تست استخراج و بررسی لینک با موتور \`yt-dlp\` و پروکسی اختصاصی/کوکی فعلی |
| \`stardown status\` | نمایش وضعیت سرویس \`stardown.service\` و مصرف حافظه |
| \`stardown logs [N\\|errors]\` | مشاهده زنده لاگ‌ها (یا فقط خطاها با \`stardown logs errors\`) |
| \`stardown start \\| stop \\| restart\` | شروع، توقف یا راه‌اندازی مجدد سرویس بات |
| \`stardown mode [standard\\|local\\|status]\` | جابه‌جایی سریع بین API استاندارد (۵۰ مگابایت) و Local Bot API (۲ گیگابایت با داکر) |
| \`stardown proxy [show\\|set <url>\\|off]\` | تنظیم یا غیرفعال‌سازی پروکسی عمومی/تلگرام |
| \`stardown proxy ytdlp <url\\|direct\\|off>\` | اتصال پروکسی اختصاصی فقط برای \`yt-dlp\` (مثلاً \`socks5://127.0.0.1:40000\`) یا حالت \`direct\` |
| \`stardown proxy telegram <url\\|off>\` | تنظیم پروکسی اختصاصی فقط برای اتصال تلگرام |
| \`stardown proxy test\` | تست زنده اتصال هر دو پروکسی تلگرام و \`yt-dlp\` |
| \`stardown quality <best\\|1080\\|720\\|480>\` | تغییر کیفیت پیش‌فرض دانلود ویدئو |
| \`stardown audio <mp3\\|m4a\\|opus>\` | تغییر فرمت پیش‌فرض استخراج صوت |
| \`stardown concurrency <1-12>\` | تنظیم حداکثر تعداد دانلود همزمان |
| \`stardown access <public\\|whitelist>\` | تغییر سیاست دسترسی کاربران بات |
| \`stardown channel <@username\\|off>\` | تنظیم یا حذف کانال عضویت اجباری |
| \`stardown admins [show\\|add <id>\\|remove <id>]\` | افزودن یا حذف آیدی عددی ادمین‌ها بدون نیاز به ویرایش دستی |
| \`stardown set-token\` | تغییر توکن بات تلگرام، اعتبارسنجی آنلاین با \`getMe\` و ری‌استارت خودکار |
| \`stardown set <KEY> <VALUE>\` | تغییر مستقیم هر متغیر داخل \`.env\` با ری‌استارت خودکار |
| \`stardown cookies [status\\|import <file>\\|edit\\|clear]\` | مدیریت و واردسازی امن فایل \`cookies.txt\` |
| \`stardown update [all\\|bot\\|ytdlp]\` | بروزرسانی سورس Stardown از گیت‌هاب، ابزار CLI و آخرین نسخه \`yt-dlp\` |
| \`stardown backup [dir]\` | تهیه نسخه پشتیبان فشرده (\`chmod 600\`) از \`.env\` و \`cookies.txt\` |
| \`stardown clean\` | پاک‌سازی فایل‌های موقت دانلود و آزادسازی فضای دیسک |
| \`stardown config [show\\|edit]\` | نمایش تنظیمات یا ویرایش مستقیم فایل \`.env\` |
| \`stardown version\` | نمایش نسخه Stardown، پایتون، \`yt-dlp\` و \`FFmpeg\` |
| \`stardown uninstall [--yes]\` | حذف کامل سرویس، Cron، ابزار CLI و پوشه \`/opt/stardown\` |

---

## دستورات داخل بات تلگرام

| دستور | دسترسی | توضیح |
| :--- | :--- | :--- |
| \`/start\` | همه کاربران | پیام خوش‌آمدگویی و نمایش سقف حجم فایل |
| \`/help\` | همه کاربران | راهنمای ارسال لینک و انتخاب کیفیت |
| \`/stats\` | فقط ادمین | نمایش تعداد دانلودها، حالت API، همزمانی و وضعیت پروکسی |
| \`/update_ytdlp\` | فقط ادمین | بروزرسانی فوری \`yt-dlp\` از مخزن گیت‌هاب بدون نیاز به SSH |
| \`/allow <user_id>\` | فقط ادمین | افزودن کاربر جدید به لیست مجاز (در حالت \`whitelist\`) |

---

## اجرا با Docker و پشتیبانی ۲ گیگابایتی (Local Bot API)

\`\`\`bash
git clone ${repoUrl}.git
cd ${repo}
cp .env.example .env
nano .env
docker compose up -d --build
\`\`\`

برای فعال‌سازی ارسال فایل تا **۲ گیگابایت**، در فایل \`.env\` مقدار \`BOT_API_MODE=local_api\`، \`TELEGRAM_API_ID\` و \`TELEGRAM_API_HASH\` را تنظیم کرده و سرویس \`telegram-bot-api\` را اجرا کنید.

---

## مرجع متغیرهای محیطی (\`.env\`)

| متغیر | مقدار پیش‌فرض | توضیح |
| :--- | :--- | :--- |
| \`BOT_TOKEN\` | *(الزامی)* | توکن دریافتی از \`@BotFather\` |
| \`ADMIN_IDS\` | *(اختیاری)* | آیدی عددی ادمین‌ها جداشده با کاما (\`123456,789012\`) |
| \`ACCESS_POLICY\` | \`${config.accessPolicy}\` | \`public\` (همه کاربران) یا \`whitelist\` (فقط ادمین و کاربران مجاز) |
| \`FORCE_JOIN_CHANNEL\` | *(خالی)* | آیدی کانال عضویت اجباری (مثلاً \`@mychannel\`) |
| \`BOT_API_MODE\` | \`${config.botApiMode}\` | \`standard\` (۵۰ مگابایت) یا \`local_api\` (۲ گیگابایت) |
| \`LOCAL_BOT_API_URL\` | *(خالی)* | آدرس سرور Local Bot API (مثلاً \`http://127.0.0.1:8081/bot\`) |
| \`MAX_FILE_SIZE_MB\` | \`${maxMb}\` | سقف حجم مجاز هر فایل دانلودی به مگابایت |
| \`DEFAULT_QUALITY\` | \`${config.defaultQuality}\` | کیفیت پیش‌فرض (\`best\` / \`1080\` / \`720\` / \`480\`) |
| \`AUDIO_FORMAT\` | \`${config.audioFormat}\` | فرمت استخراج صوت (\`mp3\` / \`m4a\` / \`opus\`) |
| \`MAX_CONCURRENT_DOWNLOADS\` | \`${config.maxConcurrentDownloads}\` | حداکثر تعداد دانلود همزمان برای جلوگیری از فشار روی رم/CPU |
| \`PROXY_URL\` | *(خالی)* | پروکسی HTTP/SOCKS5 برای تلگرام (و پیش‌فرض دانلود در صورت خالی بودن \`YTDLP_PROXY_URL\`) |
| \`YTDLP_PROXY_URL\` | *(خالی)* | پروکسی اختصاصی فقط برای \`yt-dlp\` (مقدار \`direct\` برای دانلود مستقیم و دور زدن \`PROXY_URL\`) |
| \`COOKIES_FILE\` | \`data/cookies.txt\` | مسیر فایل کوکی برای پلتفرم‌های نیازمند احراز هویت |

---

## ساختار فایل‌های پروژه

\`\`\`text
${repo}/
├── install.sh           # نصاب تک‌دستوره تعاملی لینوکس
├── update.sh            # آپدیتر تک‌دستوره و امن برای نسخه‌های قدیمی و جدید
├── stardown-cli.sh      # ابزار CLI مدیریت سرور (/usr/local/bin/stardown)
├── publish-github.sh    # اسکریپت ساخت و انتشار خودکار مخزن روی گیت‌هاب
├── bot.py               # هسته بات تلگرام، کیبورد انتخاب کیفیت و پنل ادمین
├── downloader.py        # موتور دانلود ناهمگام مبتنی بر yt-dlp و FFmpeg
├── config.py            # بارگذاری و اعتبارسنجی تنظیمات از .env
├── requirements.txt     # وابستگی‌های پایتون (python-telegram-bot + yt-dlp)
├── Dockerfile           # ایمیج Docker با Python 3.12 و FFmpeg
├── docker-compose.yml   # پیکربندی اجرای داکری (پشتیبانی از Local Bot API)
└── .env.example         # الگوی متغیرهای محیطی
\`\`\`

---

## عیب‌یابی سریع (Troubleshooting)

- **خطای اتصال به تلگرام یا Timeout روی سرورهای محدود**:
  پروکسی خود را با یک دستور تنظیم کرده و سلامت اتصال را چک کنید:
  \`\`\`bash
  stardown proxy socks5://127.0.0.1:1080
  stardown doctor
  \`\`\`
- **خطای یوتیوب (\`Sign in to confirm you're not a bot\`) یا استوری اینستاگرام**:
  ابتدا \`yt-dlp\` را آپدیت کنید و فایل \`cookies.txt\` مرورگر را وارد نمایید:
  \`\`\`bash
  stardown update ytdlp
  stardown cookies import ~/cookies.txt
  stardown test "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  \`\`\`
- **بررسی سریع خطاهای اخیر بات**:
  \`\`\`bash
  stardown logs errors
  \`\`\`

---

<div align="center">

Repository: [${escapeDoubleQuoted(repoUrl)}](${escapeDoubleQuoted(repoUrl)}) · Powered by [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp)

</div>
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
      path: 'update.sh',
      language: 'bash',
      summary: 'آپدیتر تک‌دستوره و ایمن برای نسخه‌های قدیمی و جدید (بکاپ خودکار .env، مهاجرت تنظیمات، آپدیت yt-dlp و CLI)',
      executable: true,
      content: generateUpdateSh(config),
    },
    {
      path: 'stardown-cli.sh',
      language: 'bash',
      summary: 'ابزار خط فرمان حرفه‌ای stardown (منوی تعاملی، doctor، تست لینک، پروکسی، کوکی، پشتیبان‌گیری و آپدیت)',
      executable: true,
      content: generateStardownCliSh(config),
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
      summary: 'مستندات جامع و حرفه‌ای گیت‌هاب با جداول CLI، متغیرهای محیطی، داکر و عیب‌یابی',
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
