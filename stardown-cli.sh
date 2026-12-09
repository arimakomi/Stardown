#!/usr/bin/env bash
# ==============================================================================
# Stardown CLI - Interactive & Scriptable Server Manager for Stardown Bot
# Repository: https://github.com/arimakomi/Stardown
# Engine:     https://github.com/yt-dlp/yt-dlp
# ==============================================================================
set -Eeuo pipefail

INSTALL_DIR="${STARDOWN_DIR:-/opt/stardown}"
ENV_FILE="${INSTALL_DIR}/.env"
COOKIES_FILE="${INSTALL_DIR}/data/cookies.txt"
DOWNLOAD_DIR="${INSTALL_DIR}/downloads"
VENV_DIR="${INSTALL_DIR}/.venv"
SERVICE_NAME="stardown.service"
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}"
CLI_BIN="/usr/local/bin/stardown"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

info() { echo -e "${BLUE}[stardown]${NC} $*"; }
ok()   { echo -e "${GREEN}[OK]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()  { echo -e "${RED}[ERROR]${NC} $*" >&2; }

require_root_if_needed() {
  if [[ "${EUID}" -ne 0 ]]; then
    if command -v sudo >/dev/null 2>&1; then
      exec sudo -E "$0" "$@"
    else
      err "This command requires root privileges or sudo."
      exit 1
    fi
  fi
}

get_env_val() {
  local key="$1"
  [[ -f "${ENV_FILE}" ]] || return 0
  awk -F= -v k="${key}" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "${ENV_FILE}"
}

set_env_val() {
  local key="$1"
  local value="$2"
  mkdir -p "$(dirname "${ENV_FILE}")"
  touch "${ENV_FILE}"
  local tmp_file
  tmp_file="$(mktemp)"
  awk -F= -v k="${key}" -v v="${value}" '
    BEGIN { updated = 0 }
    $1 == k { print k "=" v; updated = 1; next }
    { print }
    END { if (!updated) print k "=" v }
  ' "${ENV_FILE}" > "${tmp_file}"
  mv "${tmp_file}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
}

ensure_systemd_unit() {
  if ! command -v systemctl >/dev/null 2>&1 || [[ ! -d /run/systemd/system ]]; then
    return 1
  fi
  if [[ ! -f "${SERVICE_FILE}" ]]; then
    info "Creating systemd unit ${SERVICE_FILE}..."
    cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=Stardown Telegram yt-dlp Downloader Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${INSTALL_DIR}/.env
ExecStart=${VENV_DIR}/bin/python ${INSTALL_DIR}/bot.py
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
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || true
  elif ! grep -q "^TimeoutStopSec=" "${SERVICE_FILE}" 2>/dev/null; then
    sed -i '/^RestartSec=/a TimeoutStopSec=10' "${SERVICE_FILE}" 2>/dev/null || true
    grep -q "^KillMode=" "${SERVICE_FILE}" 2>/dev/null || sed -i '/^TimeoutStopSec=/a KillMode=mixed' "${SERVICE_FILE}" 2>/dev/null || true
    systemctl daemon-reload >/dev/null 2>&1 || true
  fi
  return 0
}

restart_service_quiet() {
  if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
    ensure_systemd_unit || true
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl reset-failed "${SERVICE_NAME}" >/dev/null 2>&1 || true
    info "Restarting ${SERVICE_NAME}..."
    if ! systemctl restart "${SERVICE_NAME}"; then
      err "Failed to restart ${SERVICE_NAME}. Recent logs:"
      journalctl -u "${SERVICE_NAME}" -n 15 --no-pager 2>/dev/null || true
      return 1
    fi

    local i=0
    while [[ $i -lt 10 ]]; do
      if systemctl is-active --quiet "${SERVICE_NAME}"; then
        local pid
        pid="$(systemctl show -p MainPID --value "${SERVICE_NAME}" 2>/dev/null || echo '?')"
        ok "Service ${SERVICE_NAME} restarted and active (PID: ${pid})."
        return 0
      fi
      sleep 0.5
      i=$((i + 1))
    done

    err "Service ${SERVICE_NAME} did not stay active after restart. Recent logs:"
    journalctl -u "${SERVICE_NAME}" -n 15 --no-pager 2>/dev/null || true
    return 1
  elif command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx 'stardown-bot'; then
    info "Restarting Docker container stardown-bot..."
    docker restart stardown-bot >/dev/null
    ok "Docker container stardown-bot restarted."
  else
    warn "systemd is not active; restart the bot manually if running in foreground."
  fi
}

get_effective_ytdlp_proxy() {
  local ytdlp_p global_p
  ytdlp_p="$(get_env_val YTDLP_PROXY_URL)"
  global_p="$(get_env_val PROXY_URL)"
  case "${ytdlp_p,,}" in
    direct|none|off) echo "" ;;
    "")              echo "${global_p}" ;;
    *)               echo "${ytdlp_p}" ;;
  esac
}

mask_secret() {
  local val="${1:-}"
  if [[ -z "${val}" ]]; then
    echo "(empty)"
  elif [[ ${#val} -le 10 ]]; then
    echo "********"
  else
    echo "${val:0:6}...***...${val: -4}"
  fi
}

cmd_help() {
  echo -e "${CYAN}${BOLD}Stardown CLI${NC} - Telegram yt-dlp Bot Server Manager"
  echo ""
  echo -e "${BOLD}Usage:${NC} stardown <command> [options]"
  echo ""
  echo -e "${BOLD}Service Control:${NC}"
  echo "  menu                                Open interactive management menu (default on TTY)"
  echo "  start | stop | restart              Start, stop, or restart stardown.service"
  echo "  status                              Show systemd service status and memory usage"
  echo "  logs [N|errors]                     Follow live logs (e.g. stardown logs 120 | stardown logs errors)"
  echo "  run                                 Run bot in foreground for direct debugging"
  echo ""
  echo -e "${BOLD}Diagnostics & Testing:${NC}"
  echo "  doctor                              Run 9-point health check (service, yt-dlp, FFmpeg, proxies, Telegram API)"
  echo "  test <URL>                          Test URL extraction using Stardown yt-dlp, yt-dlp proxy, and cookies"
  echo "  version                             Show Stardown commit, Python, yt-dlp, and FFmpeg versions"
  echo ""
  echo -e "${BOLD}Configuration & Settings:${NC}"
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
  echo "  group [on|off|status]               Toggle automatic best-quality downloads in Telegram groups"
  echo "  channel <@username|off>             Set or disable force-join Telegram channel"
  echo "  admins [show|add <id>|remove <id>]  Manage admin Telegram user IDs"
  echo "  cookies [status|import|edit|clear]  Manage cookies.txt for Instagram/YouTube"
  echo ""
  echo -e "${BOLD}Maintenance:${NC}"
  echo "  update [all|bot|ytdlp]              Update GitHub repo, CLI binary, and latest yt-dlp"
  echo "  backup [dir]                        Create secure (chmod 600) tar.gz backup of .env & cookies.txt"
  echo "  clean                               Purge temporary download files and reclaim disk space"
  echo "  uninstall [--yes]                   Completely remove Stardown, systemd unit, and CLI"
}

cmd_version() {
  local commit="unknown"
  local commit_date=""
  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    commit="$(git -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
    commit_date="$(git -C "${INSTALL_DIR}" log -1 --format=%cs 2>/dev/null || true)"
  fi
  local py_ver="missing"
  [[ -x "${VENV_DIR}/bin/python" ]] && py_ver="$("${VENV_DIR}/bin/python" --version 2>&1)"
  local ytdlp_ver="missing"
  [[ -x "${VENV_DIR}/bin/yt-dlp" ]] && ytdlp_ver="$("${VENV_DIR}/bin/yt-dlp" --version 2>&1)"
  local ff_ver="missing"
  command -v ffmpeg >/dev/null 2>&1 && ff_ver="$(ffmpeg -version 2>/dev/null | head -n 1 | awk '{print $3}')"
  local aria2_ver="missing"
  command -v aria2c >/dev/null 2>&1 && aria2_ver="$(aria2c --version 2>/dev/null | head -n 1 | awk '{print $3}')"
  local api_mode="$(get_env_val BOT_API_MODE)"

  echo -e "${CYAN}${BOLD}Stardown Version Info${NC}"
  echo "  Stardown commit : ${commit} ${commit_date:+(${commit_date})}"
  echo "  Python          : ${py_ver}"
  echo "  yt-dlp          : ${ytdlp_ver}"
  echo "  FFmpeg          : ${ff_ver}"
  echo "  aria2c (turbo)  : ${aria2_ver}"
  echo "  Telegram Mode   : ${api_mode:-standard}"
  echo "  Install Dir     : ${INSTALL_DIR}"
}

cmd_doctor() {
  echo -e "${CYAN}${BOLD}=== Stardown Health Diagnostics (doctor) ===${NC}"
  local issues=0

  # 1. systemd service
  if command -v systemctl >/dev/null 2>&1; then
    if systemctl is-active --quiet "${SERVICE_NAME}"; then
      ok "Service ${SERVICE_NAME} is active (running)."
    else
      warn "Service ${SERVICE_NAME} is not running (run: stardown start)."
      issues=$((issues + 1))
    fi
  else
    warn "systemd is not installed on this host."
  fi

  # 2. Python virtualenv
  if [[ -x "${VENV_DIR}/bin/python" ]]; then
    ok "Python virtualenv healthy ($("${VENV_DIR}/bin/python" --version 2>&1))."
  else
    err "Python virtualenv missing at ${VENV_DIR}."
    issues=$((issues + 1))
  fi

  # 3. yt-dlp
  if [[ -x "${VENV_DIR}/bin/yt-dlp" ]]; then
    ok "yt-dlp binary ready (version $("${VENV_DIR}/bin/yt-dlp" --version))."
  else
    err "yt-dlp binary missing (run: stardown update ytdlp)."
    issues=$((issues + 1))
  fi

  # 4. FFmpeg & aria2c
  if command -v ffmpeg >/dev/null 2>&1; then
    ok "FFmpeg installed ($(ffmpeg -version | head -n 1 | awk '{print $3}'))."
  else
    err "FFmpeg not found; 1080p muxing and MP3 extraction will fail."
    issues=$((issues + 1))
  fi
  if command -v aria2c >/dev/null 2>&1; then
    ok "aria2c installed (16-connection turbo downloads enabled)."
  else
    warn "aria2c not installed; install aria2 for maximum multi-connection download speed."
  fi

  # 5. .env & permissions
  if [[ -f "${ENV_FILE}" ]]; then
    local perms
    perms="$(stat -c '%a' "${ENV_FILE}" 2>/dev/null || stat -f '%Lp' "${ENV_FILE}" 2>/dev/null || echo 'unknown')"
    if [[ "${perms}" == "600" ]]; then
      ok ".env file exists with secure permissions (600)."
    else
      warn ".env permissions are ${perms}; recommended: chmod 600 ${ENV_FILE}."
    fi
  else
    err ".env file is missing."
    issues=$((issues + 1))
  fi

  # 6. cookies.txt
  if [[ -f "${COOKIES_FILE}" ]] && [[ -s "${COOKIES_FILE}" ]]; then
    local cookie_lines
    cookie_lines="$(grep -cvE '^(#|$)' "${COOKIES_FILE}" || true)"
    ok "cookies.txt active (${cookie_lines} entries)."
  else
    info "cookies.txt is empty (optional; useful for Instagram Stories & YouTube anti-bot)."
  fi

  # 7. Disk space
  mkdir -p "${DOWNLOAD_DIR}"
  local free_human
  free_human="$(df -h "${DOWNLOAD_DIR}" | awk 'NR==2 {print $4 " free of " $2 " (" $5 " used)"}')"
  ok "Download storage: ${free_human}"

  # 8. Telegram API getMe check (respects standard vs local_api mode)
  local token proxy api_mode local_url
  token="$(get_env_val BOT_TOKEN)"
  proxy="$(get_env_val PROXY_URL)"
  api_mode="$(get_env_val BOT_API_MODE)"
  local_url="$(get_env_val LOCAL_BOT_API_URL)"
  if [[ -z "${token}" ]]; then
    err "BOT_TOKEN is empty in .env (run: stardown set-token)."
    issues=$((issues + 1))
  else
    local curl_args=(-fsSL --max-time 10)
    local api_endpoint="https://api.telegram.org/bot${token}/getMe"
    if [[ "${api_mode}" == "local_api" ]] && [[ -n "${local_url}" ]]; then
      api_endpoint="${local_url%/}${token}/getMe"
    else
      [[ -n "${proxy}" ]] && curl_args+=(--proxy "${proxy}")
    fi

    local resp
    resp="$(curl "${curl_args[@]}" "${api_endpoint}" 2>/dev/null || true)"
    if echo "${resp}" | grep -q '"ok":true'; then
      local uname can_read_grp
      uname="$(echo "${resp}" | jq -r '.result.username // "stardown_bot"' 2>/dev/null || echo 'verified')"
      can_read_grp="$(echo "${resp}" | jq -r '.result.can_read_all_group_messages // false' 2>/dev/null || echo 'false')"
      ok "Telegram Bot API reachable (@${uname}, mode=${api_mode:-standard})${proxy:+ via proxy}."
      if [[ "${can_read_grp}" == "true" ]]; then
        ok "Group Privacy Mode: OFF (bot reads all group video links automatically without /dl)."
      else
        info "Group Privacy Mode: ON in @BotFather -> promote bot to Admin in groups (or disable Group Privacy in @BotFather) for zero-command group auto-download."
      fi
    elif [[ "${api_mode}" == "local_api" ]]; then
      err "Local Bot API at ${local_url:-http://127.0.0.1:8081/bot} is NOT reachable! Start telegram-bot-api or run: stardown mode standard"
      issues=$((issues + 1))
    else
      err "Cannot reach api.telegram.org! Configure a proxy if needed: stardown proxy socks5://..."
      issues=$((issues + 1))
    fi
  fi

  # 9. yt-dlp proxy connectivity check
  local eff_ytdlp_proxy
  eff_ytdlp_proxy="$(get_effective_ytdlp_proxy)"
  if [[ -n "${eff_ytdlp_proxy}" ]]; then
    if curl -fsSL --max-time 10 --proxy "${eff_ytdlp_proxy}" "https://www.youtube.com/robots.txt" >/dev/null 2>&1; then
      ok "yt-dlp proxy reachable (${eff_ytdlp_proxy})."
    else
      err "yt-dlp proxy (${eff_ytdlp_proxy}) failed connectivity test! Update with: stardown proxy ytdlp <url|off>"
      issues=$((issues + 1))
    fi
  else
    info "yt-dlp proxy: direct (no proxy). Set one anytime with: stardown proxy ytdlp socks5://..."
  fi

  echo ""
  if [[ "${issues}" -eq 0 ]]; then
    echo -e "${GREEN}${BOLD}Result: All Stardown checks passed (0 issues).${NC}"
  else
    echo -e "${YELLOW}${BOLD}Result: ${issues} issue(s) need attention.${NC}"
    return 1
  fi
}

cmd_test() {
  local url="${1:-}"
  if [[ -z "${url}" ]]; then
    err "Please provide a URL. Example: stardown test https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    exit 1
  fi
  if [[ ! -x "${VENV_DIR}/bin/yt-dlp" ]]; then
    err "yt-dlp is not installed."
    exit 1
  fi

  local ytdlp_proxy
  ytdlp_proxy="$(get_effective_ytdlp_proxy)"
  local args=(--no-playlist --skip-download --print "Extractor: %(extractor_key)s | Title: %(title)s | Uploader: %(uploader)s | Duration: %(duration_string)s")
  [[ -n "${ytdlp_proxy}" ]] && args+=(--proxy "${ytdlp_proxy}")
  [[ -f "${COOKIES_FILE}" && -s "${COOKIES_FILE}" ]] && args+=(--cookies "${COOKIES_FILE}")

  info "Probing URL with Stardown yt-dlp (proxy=${ytdlp_proxy:-direct})..."
  "${VENV_DIR}/bin/yt-dlp" "${args[@]}" "${url}"
  ok "URL probe succeeded."
}

cmd_set_token() {
  require_root_if_needed "set-token"
  local new_token=""
  read -r -p "New Telegram Bot Token (BOT_TOKEN): " new_token
  if [[ ! "${new_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
    err "Invalid token format."
    exit 1
  fi

  local proxy curl_args=(-fsSL --max-time 10)
  proxy="$(get_env_val PROXY_URL)"
  [[ -n "${proxy}" ]] && curl_args+=(--proxy "${proxy}")
  local resp
  resp="$(curl "${curl_args[@]}" "https://api.telegram.org/bot${new_token}/getMe" 2>/dev/null || true)"
  if echo "${resp}" | grep -q '"ok":true'; then
    ok "Token verified (@$(echo "${resp}" | jq -r '.result.username // "bot"' 2>/dev/null || echo 'bot'))."
  else
    warn "Online verification failed; saving token anyway. Check connectivity with: stardown doctor"
  fi

  set_env_val "BOT_TOKEN" "${new_token}"
  ok "Saved BOT_TOKEN to ${ENV_FILE}."
  restart_service_quiet
}

cmd_mode() {
  local action="${1:-status}"
  local current_mode current_url current_max
  current_mode="$(get_env_val BOT_API_MODE)"
  current_url="$(get_env_val LOCAL_BOT_API_URL)"
  current_max="$(get_env_val MAX_FILE_SIZE_MB)"

  case "${action}" in
    status|show)
      info "Telegram API Mode : ${current_mode:-standard}"
      info "Max File Size     : ${current_max:-50} MB"
      [[ -n "${current_url}" ]] && info "Local Bot API URL : ${current_url}"
      if [[ "${current_mode}" == "local_api" ]]; then
        local token
        token="$(get_env_val BOT_TOKEN)"
        if curl -fsS --max-time 4 "${current_url%/}${token}/getMe" >/dev/null 2>&1; then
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
      api_id="$(get_env_val TELEGRAM_API_ID)"
      api_hash="$(get_env_val TELEGRAM_API_HASH)"
      local_url="${current_url:-http://127.0.0.1:8081/bot}"
      local_url="${local_url%/}"

      if [[ -z "${api_id}" ]]; then
        read -r -p "TELEGRAM_API_ID (from my.telegram.org): " api_id
      fi
      if [[ -z "${api_hash}" ]]; then
        read -r -p "TELEGRAM_API_HASH (from my.telegram.org): " api_hash
      fi
      if [[ -z "${api_id}" || -z "${api_hash}" ]]; then
        err "TELEGRAM_API_ID and TELEGRAM_API_HASH are required for Local Bot API (2GB) mode."
        exit 1
      fi

      set_env_val TELEGRAM_API_ID "${api_id}"
      set_env_val TELEGRAM_API_HASH "${api_hash}"

      if command -v docker >/dev/null 2>&1; then
        info "Starting aiogram/telegram-bot-api Docker container on 127.0.0.1:8081..."
        mkdir -p "${INSTALL_DIR}/downloads"
        docker rm -f stardown-telegram-api >/dev/null 2>&1 || true
        docker run -d --name stardown-telegram-api --restart unless-stopped \
          -p 127.0.0.1:8081:8081 \
          -v "${INSTALL_DIR}/downloads:${INSTALL_DIR}/downloads:ro" \
          -e TELEGRAM_API_ID="${api_id}" \
          -e TELEGRAM_API_HASH="${api_hash}" \
          -e TELEGRAM_LOCAL=1 \
          aiogram/telegram-bot-api:latest >/dev/null
        sleep 2
        ok "Container stardown-telegram-api is running on 127.0.0.1:8081."
      else
        warn "Docker is not installed. Make sure telegram-bot-api is running at ${local_url}."
      fi

      set_env_val BOT_API_MODE "local_api"
      set_env_val MAX_FILE_SIZE_MB "2000"
      set_env_val LOCAL_BOT_API_URL "${local_url}"
      ok "Switched to Local Bot API mode (2000MB limit, URL: ${local_url})."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown mode [standard|local|status]"
      exit 1
      ;;
  esac
}

validate_proxy_url() {
  local url="${1:-}"
  [[ "${url}" =~ ^(https?|socks5h?)://[^[:space:]]+$ ]]
}

cmd_proxy() {
  local action="${1:-show}"
  local arg2="${2:-}"
  case "${action}" in
    show|status)
      local tg_proxy ytdlp_raw eff_ytdlp
      tg_proxy="$(get_env_val PROXY_URL)"
      ytdlp_raw="$(get_env_val YTDLP_PROXY_URL)"
      eff_ytdlp="$(get_effective_ytdlp_proxy)"

      echo -e "${CYAN}${BOLD}Stardown Proxy Configuration${NC}"
      echo "  Telegram / Global (PROXY_URL)   : ${tg_proxy:-direct (disabled)}"
      if [[ -z "${ytdlp_raw}" ]]; then
        echo "  yt-dlp Dedicated (YTDLP_PROXY)  : (inherits global -> ${eff_ytdlp:-direct})"
      elif [[ "${ytdlp_raw,,}" == "direct" || "${ytdlp_raw,,}" == "none" || "${ytdlp_raw,,}" == "off" ]]; then
        echo "  yt-dlp Dedicated (YTDLP_PROXY)  : direct (explicitly bypassing global proxy)"
      else
        echo "  yt-dlp Dedicated (YTDLP_PROXY)  : ${ytdlp_raw}"
      fi
      ;;
    ytdlp|yt-dlp|downloader)
      if [[ -z "${arg2}" || "${arg2}" == "show" ]]; then
        local ytdlp_raw eff_ytdlp
        ytdlp_raw="$(get_env_val YTDLP_PROXY_URL)"
        eff_ytdlp="$(get_effective_ytdlp_proxy)"
        info "yt-dlp proxy setting: ${ytdlp_raw:-(inherit)} | effective: ${eff_ytdlp:-direct}"
        return 0
      fi
      require_root_if_needed "proxy" "ytdlp" "${arg2}"
      case "${arg2}" in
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
          if ! validate_proxy_url "${arg2}"; then
            err "Invalid yt-dlp proxy URL. Supported: http://, https://, socks5://, socks5h://, 'direct', or 'off'."
            exit 1
          fi
          set_env_val "YTDLP_PROXY_URL" "${arg2}"
          ok "Dedicated yt-dlp proxy set to ${arg2}."
          restart_service_quiet
          ;;
      esac
      ;;
    telegram|tg)
      if [[ -z "${arg2}" || "${arg2}" == "show" ]]; then
        local tg_proxy
        tg_proxy="$(get_env_val PROXY_URL)"
        info "Telegram proxy (PROXY_URL): ${tg_proxy:-direct (disabled)}"
        return 0
      fi
      require_root_if_needed "proxy" "telegram" "${arg2}"
      case "${arg2}" in
        off|disable|clear|direct)
          set_env_val "PROXY_URL" ""
          ok "Telegram proxy disabled."
          restart_service_quiet
          ;;
        *)
          if ! validate_proxy_url "${arg2}"; then
            err "Invalid Telegram proxy URL. Supported: http://, https://, socks5://, socks5h://, or 'off'."
            exit 1
          fi
          set_env_val "PROXY_URL" "${arg2}"
          ok "Telegram proxy set to ${arg2}."
          restart_service_quiet
          ;;
      esac
      ;;
    test)
      local tg_proxy eff_ytdlp
      tg_proxy="$(get_env_val PROXY_URL)"
      eff_ytdlp="$(get_effective_ytdlp_proxy)"
      info "Testing Telegram API reachability (proxy=${tg_proxy:-direct})..."
      local tg_args=(-fsSL --max-time 10)
      [[ -n "${tg_proxy}" ]] && tg_args+=(--proxy "${tg_proxy}")
      if curl "${tg_args[@]}" "https://api.telegram.org" >/dev/null 2>&1; then
        ok "Telegram API reachable."
      else
        err "Telegram API unreachable via ${tg_proxy:-direct}."
      fi

      info "Testing yt-dlp target reachability (youtube.com, proxy=${eff_ytdlp:-direct})..."
      local yt_args=(-fsSL --max-time 10)
      [[ -n "${eff_ytdlp}" ]] && yt_args+=(--proxy "${eff_ytdlp}")
      if curl "${yt_args[@]}" "https://www.youtube.com/robots.txt" >/dev/null 2>&1; then
        ok "yt-dlp proxy connectivity succeeded."
      else
        err "yt-dlp target unreachable via ${eff_ytdlp:-direct}."
      fi
      ;;
    set)
      if [[ -z "${arg2}" ]] || ! validate_proxy_url "${arg2}"; then
        err "Usage: stardown proxy set <http://|https://|socks5://...>"
        exit 1
      fi
      require_root_if_needed "proxy" "set" "${arg2}"
      set_env_val "PROXY_URL" "${arg2}"
      ok "Global/Telegram proxy set to ${arg2}."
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
      require_root_if_needed "proxy" "${action}"
      set_env_val "PROXY_URL" "${action}"
      ok "Global/Telegram proxy set to ${action}."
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
  local token api_mode max_mb local_url tg_proxy ytdlp_raw eff_ytdlp quality audio_fmt conc access_pol group_auto admins allowed channel
  token="$(get_env_val BOT_TOKEN)"
  api_mode="$(get_env_val BOT_API_MODE)"
  max_mb="$(get_env_val MAX_FILE_SIZE_MB)"
  local_url="$(get_env_val LOCAL_BOT_API_URL)"
  tg_proxy="$(get_env_val PROXY_URL)"
  ytdlp_raw="$(get_env_val YTDLP_PROXY_URL)"
  eff_ytdlp="$(get_effective_ytdlp_proxy)"
  quality="$(get_env_val DEFAULT_QUALITY)"
  audio_fmt="$(get_env_val AUDIO_FORMAT)"
  conc="$(get_env_val MAX_CONCURRENT_DOWNLOADS)"
  access_pol="$(get_env_val ACCESS_POLICY)"
  group_auto="$(get_env_val GROUP_AUTO_DOWNLOAD)"
  admins="$(get_env_val ADMIN_IDS)"
  allowed="$(get_env_val ALLOWED_IDS)"
  channel="$(get_env_val FORCE_JOIN_CHANNEL)"

  local cookie_status="empty"
  if [[ -f "${COOKIES_FILE}" && -s "${COOKIES_FILE}" ]]; then
    cookie_status="active ($(grep -cvE '^(#|$)' "${COOKIES_FILE}" || true) entries)"
  fi

  echo -e "${CYAN}${BOLD}=== Stardown Active Settings (${ENV_FILE}) ===${NC}"
  echo "  BOT_TOKEN                 : $(mask_secret "${token}")"
  echo "  BOT_API_MODE              : ${api_mode:-standard} (max ${max_mb:-50} MB)"
  [[ -n "${local_url}" ]] && echo "  LOCAL_BOT_API_URL         : ${local_url}"
  echo "  PROXY_URL (Telegram)      : ${tg_proxy:-direct (disabled)}"
  echo "  YTDLP_PROXY_URL (yt-dlp)  : ${ytdlp_raw:-(inherit -> ${eff_ytdlp:-direct})}"
  echo "  DEFAULT_QUALITY           : ${quality:-1080}"
  echo "  AUDIO_FORMAT              : ${audio_fmt:-mp3}"
  echo "  MAX_CONCURRENT_DOWNLOADS  : ${conc:-3}"
  echo "  ACCESS_POLICY             : ${access_pol:-public}"
  echo "  GROUP_AUTO_DOWNLOAD       : ${group_auto:-true}"
  echo "  ADMIN_IDS                 : ${admins:-(none)}"
  [[ -n "${allowed}" ]] && echo "  ALLOWED_IDS               : ${allowed}"
  echo "  FORCE_JOIN_CHANNEL        : ${channel:-(disabled)}"
  echo "  COOKIES_FILE              : ${cookie_status}"
}

cmd_group() {
  local action="${1:-status}"
  case "${action}" in
    status|show)
      local current
      current="$(get_env_val GROUP_AUTO_DOWNLOAD)"
      info "Group auto-download (GROUP_AUTO_DOWNLOAD): ${current:-true}"
      ;;
    on|enable|true|1)
      require_root_if_needed "group" "on"
      set_env_val "GROUP_AUTO_DOWNLOAD" "true"
      if [[ -f "${INSTALL_DIR}/data/state.json" ]] && command -v jq >/dev/null 2>&1; then
        jq '.group_auto_download = true' "${INSTALL_DIR}/data/state.json" > "${INSTALL_DIR}/data/state.json.tmp" && mv "${INSTALL_DIR}/data/state.json.tmp" "${INSTALL_DIR}/data/state.json" || true
      fi
      ok "Automatic best-quality downloads in Telegram groups enabled."
      restart_service_quiet
      ;;
    off|disable|false|0)
      require_root_if_needed "group" "off"
      set_env_val "GROUP_AUTO_DOWNLOAD" "false"
      if [[ -f "${INSTALL_DIR}/data/state.json" ]] && command -v jq >/dev/null 2>&1; then
        jq '.group_auto_download = false' "${INSTALL_DIR}/data/state.json" > "${INSTALL_DIR}/data/state.json.tmp" && mv "${INSTALL_DIR}/data/state.json.tmp" "${INSTALL_DIR}/data/state.json" || true
      fi
      ok "Automatic downloads in Telegram groups disabled."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown group [on|off|status]  (current: $(get_env_val GROUP_AUTO_DOWNLOAD || echo 'true'))"
      exit 1
      ;;
  esac
}

cmd_set() {
  local key="${1:-}"
  local val="${2:-}"
  if [[ -z "${key}" || ! "${key}" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    err "Usage: stardown set <ENV_KEY> <VALUE>  (e.g. stardown set DEFAULT_QUALITY 720)"
    exit 1
  fi
  require_root_if_needed "set" "${key}" "${val}"
  set_env_val "${key}" "${val}"
  ok "Updated ${key} in ${ENV_FILE}."
  restart_service_quiet
}

cmd_quality() {
  local q="${1:-}"
  case "${q}" in
    best|1080|720|480)
      require_root_if_needed "quality" "${q}"
      set_env_val "DEFAULT_QUALITY" "${q}"
      ok "Default video quality set to ${q}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown quality <best|1080|720|480>  (current: $(get_env_val DEFAULT_QUALITY))"
      exit 1
      ;;
  esac
}

cmd_audio() {
  local fmt="${1:-}"
  case "${fmt}" in
    mp3|m4a|opus)
      require_root_if_needed "audio" "${fmt}"
      set_env_val "AUDIO_FORMAT" "${fmt}"
      ok "Audio extraction format set to ${fmt}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown audio <mp3|m4a|opus>  (current: $(get_env_val AUDIO_FORMAT))"
      exit 1
      ;;
  esac
}

cmd_concurrency() {
  local num="${1:-}"
  if [[ ! "${num}" =~ ^[0-9]+$ ]] || [[ "${num}" -lt 1 || "${num}" -gt 12 ]]; then
    err "Usage: stardown concurrency <1-12>  (current: $(get_env_val MAX_CONCURRENT_DOWNLOADS))"
    exit 1
  fi
  require_root_if_needed "concurrency" "${num}"
  set_env_val "MAX_CONCURRENT_DOWNLOADS" "${num}"
  ok "Max concurrent downloads set to ${num}."
  restart_service_quiet
}

cmd_access() {
  local policy="${1:-}"
  case "${policy}" in
    public|whitelist)
      require_root_if_needed "access" "${policy}"
      set_env_val "ACCESS_POLICY" "${policy}"
      if [[ -f "${INSTALL_DIR}/data/state.json" ]] && command -v jq >/dev/null 2>&1; then
        jq --arg p "${policy}" '.access_policy = $p' "${INSTALL_DIR}/data/state.json" > "${INSTALL_DIR}/data/state.json.tmp" && mv "${INSTALL_DIR}/data/state.json.tmp" "${INSTALL_DIR}/data/state.json" || true
      fi
      ok "Access policy set to ${policy}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown access <public|whitelist>  (current: $(get_env_val ACCESS_POLICY))"
      exit 1
      ;;
  esac
}

cmd_channel() {
  local ch="${1:-}"
  if [[ -z "${ch}" ]]; then
    info "Force-join channel: $(get_env_val FORCE_JOIN_CHANNEL || echo '(disabled)')"
    return 0
  fi
  require_root_if_needed "channel" "${ch}"
  if [[ "${ch}" == "off" || "${ch}" == "none" || "${ch}" == "clear" ]]; then
    set_env_val "FORCE_JOIN_CHANNEL" ""
    ok "Force-join channel disabled."
    restart_service_quiet
    return 0
  fi
  if [[ ! "${ch}" =~ ^@[A-Za-z][A-Za-z0-9_]{3,31}$ ]]; then
    err "Channel must start with @ (e.g. @mychannel) or use 'off' to disable."
    exit 1
  fi
  set_env_val "FORCE_JOIN_CHANNEL" "${ch}"
  ok "Force-join channel set to ${ch}."
  restart_service_quiet
}

cmd_admins() {
  local sub="${1:-show}"
  local val="${2:-}"
  local current
  current="$(get_env_val ADMIN_IDS)"
  case "${sub}" in
    show|list)
      info "Configured ADMIN_IDS: ${current:-(none)}"
      ;;
    add)
      if [[ ! "${val}" =~ ^[0-9]{5,15}$ ]]; then
        err "Usage: stardown admins add <numeric_telegram_id>"
        exit 1
      fi
      require_root_if_needed "admins" "add" "${val}"
      if [[ ",${current}," == *",${val},"* ]]; then
        info "Admin ${val} is already present."
        return 0
      fi
      local updated="${current:+${current},}${val}"
      set_env_val "ADMIN_IDS" "${updated}"
      ok "Added admin ${val}. Current admins: ${updated}"
      restart_service_quiet
      ;;
    remove|rm)
      if [[ ! "${val}" =~ ^[0-9]{5,15}$ ]]; then
        err "Usage: stardown admins remove <numeric_telegram_id>"
        exit 1
      fi
      require_root_if_needed "admins" "remove" "${val}"
      local updated
      updated="$(echo "${current}" | tr ',' '\n' | grep -vx "${val}" | paste -sd',' - || true)"
      set_env_val "ADMIN_IDS" "${updated}"
      ok "Removed admin ${val}. Current admins: ${updated:-(none)}"
      restart_service_quiet
      ;;
    set)
      if [[ ! "${val}" =~ ^[0-9]{5,15}(,[0-9]{5,15})*$ ]]; then
        err "Usage: stardown admins set <id1,id2,...>"
        exit 1
      fi
      require_root_if_needed "admins" "set" "${val}"
      set_env_val "ADMIN_IDS" "${val}"
      ok "ADMIN_IDS set to ${val}."
      restart_service_quiet
      ;;
    *)
      err "Usage: stardown admins {show|add <id>|remove <id>|set <id1,id2>}"
      exit 1
      ;;
  esac
}

cmd_cookies() {
  local sub="${1:-status}"
  mkdir -p "$(dirname "${COOKIES_FILE}")"
  touch "${COOKIES_FILE}"

  case "${sub}" in
    status)
      if [[ -s "${COOKIES_FILE}" ]]; then
        local count size
        count="$(grep -cvE '^(#|$)' "${COOKIES_FILE}" || true)"
        size="$(du -h "${COOKIES_FILE}" | awk '{print $1}')"
        ok "cookies.txt active: ${count} entries (${size}) at ${COOKIES_FILE}"
      else
        info "cookies.txt is empty. Import one with: stardown cookies import /path/to/cookies.txt"
      fi
      ;;
    import)
      require_root_if_needed "cookies" "import" "${2:-}"
      local src="${2:-}"
      if [[ -z "${src}" || ! -f "${src}" ]]; then
        err "Source file not found. Example: stardown cookies import ~/cookies.txt"
        exit 1
      fi
      install -m 600 "${src}" "${COOKIES_FILE}"
      ok "Imported cookies into ${COOKIES_FILE} (chmod 600)."
      restart_service_quiet
      ;;
    clear)
      require_root_if_needed "cookies" "clear"
      : > "${COOKIES_FILE}"
      chmod 600 "${COOKIES_FILE}"
      ok "Cleared cookies.txt."
      ;;
    edit)
      require_root_if_needed "cookies" "edit"
      ${EDITOR:-nano} "${COOKIES_FILE}"
      chmod 600 "${COOKIES_FILE}"
      ok "Saved cookies.txt."
      ;;
    *)
      err "Unknown subcommand. Usage: stardown cookies {status|import <file>|edit|clear}"
      exit 1
      ;;
  esac
}

cmd_update() {
  require_root_if_needed "update" "${1:-all}"
  local target="${1:-all}"
  local old_ytdlp="unknown"
  [[ -x "${VENV_DIR}/bin/yt-dlp" ]] && old_ytdlp="$("${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'unknown')"

  local repo_slug repo_branch repo_url old_commit new_commit
  repo_slug="$(get_env_val GITHUB_REPO)"
  [[ -z "${repo_slug}" ]] && repo_slug="arimakomi/Stardown"
  repo_branch="$(get_env_val GITHUB_BRANCH)"
  [[ -z "${repo_branch}" ]] && repo_branch="main"
  repo_url="https://github.com/${repo_slug}.git"

  old_commit="legacy"
  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    old_commit="$(git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
  fi

  if [[ "${target}" == "all" || "${target}" == "bot" ]]; then
    if ! command -v git >/dev/null 2>&1; then
      err "git is required for updating Stardown. Install git and retry."
      return 1
    fi

    # Automatic pre-update safety backup of .env & cookies.txt
    local bkp_dir="/var/backups/stardown"
    if [[ -f "${ENV_FILE}" || -f "${COOKIES_FILE}" ]]; then
      mkdir -p "${bkp_dir}" && chmod 700 "${bkp_dir}"
      local bkp_items=()
      [[ -f "${ENV_FILE}" ]] && bkp_items+=(".env")
      [[ -f "${COOKIES_FILE}" ]] && bkp_items+=("data/cookies.txt")
      local bkp_file="${bkp_dir}/stardown-pre-update-$(date +%Y%m%d-%H%M%S).tar.gz"
      tar -czf "${bkp_file}" -C "${INSTALL_DIR}" "${bkp_items[@]}" 2>/dev/null && chmod 600 "${bkp_file}" || true
      info "Backup saved: ${bkp_file}"
    fi

    info "Updating Stardown source from ${repo_slug} (${repo_branch})..."
    if [[ -d "${INSTALL_DIR}/.git" ]]; then
      git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" remote set-url origin "${repo_url}" >/dev/null 2>&1 || true
      git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" fetch --depth 1 origin "${repo_branch}"
      git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" checkout -B "${repo_branch}" "origin/${repo_branch}" --force
    else
      warn "Legacy non-git installation detected; migrating tracked files safely..."
      local tmp_clone
      tmp_clone="$(mktemp -d /tmp/stardown-cli-update.XXXXXX)"
      git clone --depth 1 --branch "${repo_branch}" "${repo_url}" "${tmp_clone}"
      rm -rf "${INSTALL_DIR}/.git"
      cp -a "${tmp_clone}/.git" "${INSTALL_DIR}/.git"
      for f in install.sh update.sh stardown-cli.sh publish-github.sh bot.py widgets.py downloader.py config.py requirements.txt .env.example Dockerfile docker-compose.yml README.md .gitignore; do
        [[ -f "${tmp_clone}/${f}" ]] && cp -f "${tmp_clone}/${f}" "${INSTALL_DIR}/${f}"
      done
      rm -rf "${tmp_clone}"
    fi

    chmod +x "${INSTALL_DIR}/install.sh" "${INSTALL_DIR}/update.sh" "${INSTALL_DIR}/stardown-cli.sh" "${INSTALL_DIR}/publish-github.sh" 2>/dev/null || true

    # Migrate any newly added .env keys without touching existing tokens or settings
    if [[ -f "${ENV_FILE}" && -f "${INSTALL_DIR}/.env.example" ]]; then
      local added_keys=()
      while IFS= read -r line || [[ -n "${line}" ]]; do
        [[ -z "${line}" || "${line}" =~ ^[[:space:]]*# || "${line}" != *=* ]] && continue
        local k="${line%%=*}"
        if ! grep -qE "^${k}=" "${ENV_FILE}"; then
          added_keys+=("${k}")
          echo "${line}" >> "${ENV_FILE}"
        fi
      done < "${INSTALL_DIR}/.env.example"
      if [[ ${#added_keys[@]} -gt 0 ]]; then
        chmod 600 "${ENV_FILE}"
        ok "Added new .env keys: ${added_keys[*]}"
      fi
    fi

    if [[ ! -x "${VENV_DIR}/bin/python" ]]; then
      info "Creating Python virtualenv at ${VENV_DIR}..."
      python3 -m venv "${VENV_DIR}"
    fi
    "${VENV_DIR}/bin/pip" install --upgrade pip --quiet || true
    "${VENV_DIR}/bin/pip" install --upgrade -r "${INSTALL_DIR}/requirements.txt" --quiet || \
      "${VENV_DIR}/bin/pip" install --upgrade "python-telegram-bot>=21.6,<23.0" python-dotenv yt-dlp --quiet

    if [[ -f "${INSTALL_DIR}/stardown-cli.sh" ]]; then
      install -m 755 "${INSTALL_DIR}/stardown-cli.sh" "${CLI_BIN}"
    fi

    if ! command -v aria2c >/dev/null 2>&1; then
      info "Installing aria2 for high-speed 16-connection downloads..."
      if command -v apt-get >/dev/null 2>&1; then
        DEBIAN_FRONTEND=noninteractive apt-get install -y -qq aria2 >/dev/null 2>&1 || true
      elif command -v dnf >/dev/null 2>&1; then
        dnf install -y -q aria2 >/dev/null 2>&1 || true
      elif command -v yum >/dev/null 2>&1; then
        yum install -y -q aria2 >/dev/null 2>&1 || true
      elif command -v pacman >/dev/null 2>&1; then
        pacman -Sy --noconfirm aria2 >/dev/null 2>&1 || true
      elif command -v apk >/dev/null 2>&1; then
        apk add --no-cache aria2 >/dev/null 2>&1 || true
      fi
    fi

    new_commit="$(git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'latest')"
    ok "Updated Stardown source (${old_commit} -> ${new_commit}) and CLI binary."
  fi

  if [[ "${target}" == "all" || "${target}" == "ytdlp" ]]; then
    info "Upgrading yt-dlp from https://github.com/yt-dlp/yt-dlp ..."
    "${VENV_DIR}/bin/pip" install --upgrade --force-reinstall "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \
      "${VENV_DIR}/bin/pip" install --upgrade yt-dlp --quiet
    local new_ytdlp="$("${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'latest')"
    ok "yt-dlp updated: ${old_ytdlp} -> ${new_ytdlp}"
  fi

  info "Auto-restarting Stardown service to apply updates..."
  restart_service_quiet
}

cmd_backup() {
  require_root_if_needed "backup" "${1:-}"
  local out_dir="${1:-/root/stardown-backups}"
  mkdir -p "${out_dir}"
  local stamp archive
  stamp="$(date +%Y%m%d-%H%M%S)"
  archive="${out_dir}/stardown-backup-${stamp}.tar.gz"

  local items=()
  [[ -f "${ENV_FILE}" ]] && items+=(".env")
  [[ -f "${COOKIES_FILE}" ]] && items+=("data/cookies.txt")
  [[ -f "${INSTALL_DIR}/data/state.json" ]] && items+=("data/state.json")

  if [[ "${#items[@]}" -eq 0 ]]; then
    warn "No configuration files found to back up."
    exit 1
  fi

  tar -czf "${archive}" -C "${INSTALL_DIR}" "${items[@]}"
  chmod 600 "${archive}"
  ok "Created secure backup (chmod 600): ${archive}"
}

cmd_clean() {
  require_root_if_needed "clean"
  mkdir -p "${DOWNLOAD_DIR}"
  local before
  before="$(du -sh "${DOWNLOAD_DIR}" | awk '{print $1}')"
  rm -rf "${DOWNLOAD_DIR:?}"/*
  ok "Cleaned temporary downloads directory (reclaimed: ${before})."
}

cmd_logs() {
  local arg="${1:-80}"
  if [[ "${arg}" == "errors" ]]; then
    journalctl -u "${SERVICE_NAME}" -p err..warning -n 100 --no-pager
  else
    journalctl -u "${SERVICE_NAME}" -f -n "${arg}"
  fi
}

cmd_uninstall() {
  require_root_if_needed "uninstall" "${1:-}"
  if [[ "${1:-}" != "--yes" ]]; then
    warn "This will remove stardown.service, the stardown CLI, and all files in ${INSTALL_DIR}."
    read -r -p "Type YES to confirm full uninstall: " confirm
    [[ "${confirm}" == "YES" ]] || { info "Uninstall canceled."; exit 0; }
  fi
  systemctl disable --now "${SERVICE_NAME}" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/${SERVICE_NAME}" /etc/cron.daily/stardown-ytdlp-update "${CLI_BIN}"
  systemctl daemon-reload >/dev/null 2>&1 || true
  rm -rf "${INSTALL_DIR}"
  ok "Stardown has been completely uninstalled."
}

cmd_settings_menu() {
  while true; do
    echo ""
    echo -e "${CYAN}${BOLD}+------------------------------------------------------+ ${NC}"
    echo -e "${CYAN}${BOLD}|          Stardown CLI - Settings & Proxies           | ${NC}"
    echo -e "${CYAN}${BOLD}+------------------------------------------------------+ ${NC}"
    echo "  1) Show all settings (settings)     7) Default quality (best/1080/720/480)"
    echo "  2) Telegram/global proxy            8) Audio format (mp3/m4a/opus)"
    echo "  3) Dedicated yt-dlp proxy           9) Max concurrent downloads (1-12)"
    echo "  4) Test proxy connections          10) Access policy & force-join channel"
    echo "  5) API Mode (50MB vs 2GB Local)    11) Manage admin IDs"
    echo "  6) Update bot token (set-token)    12) Manage cookies.txt / Edit raw .env"
    echo " 13) Group auto-download (on/off)"
    echo "  0) Back to main menu"
    echo ""
    read -r -p "Select a setting [0-13]: " s_choice || break
    case "${s_choice}" in
      1) cmd_settings || true ;;
      2) read -r -p "Telegram/Global Proxy URL (or 'off'): " p && cmd_proxy telegram "${p}" || true ;;
      3) read -r -p "Dedicated yt-dlp Proxy URL ('socks5://...', 'direct', or 'off'): " yp && cmd_proxy ytdlp "${yp}" || true ;;
      4) cmd_proxy test || true ;;
      5) read -r -p "Enter mode ('standard' for 50MB or 'local' for 2GB): " m && cmd_mode "${m}" || true ;;
      6) cmd_set_token || true ;;
      7) read -r -p "Default quality (best/1080/720/480): " q && cmd_quality "${q}" || true ;;
      8) read -r -p "Audio format (mp3/m4a/opus): " af && cmd_audio "${af}" || true ;;
      9) read -r -p "Max concurrent downloads (1-12): " mc && cmd_concurrency "${mc}" || true ;;
      10)
        read -r -p "Access policy (public/whitelist, Enter to skip): " ap || true
        [[ -n "${ap}" ]] && cmd_access "${ap}" || true
        read -r -p "Force-join channel (@channel or 'off', Enter to skip): " fc || true
        [[ -n "${fc}" ]] && cmd_channel "${fc}" || true
        ;;
      11)
        cmd_admins show
        read -r -p "Action ('add <id>', 'remove <id>', or Enter to skip): " act id_val || true
        [[ -n "${act}" ]] && cmd_admins "${act}" "${id_val:-}" || true
        ;;
      12)
        read -r -p "Type 'cookies' to check cookies or 'env' to edit .env: " ed || true
        if [[ "${ed}" == "cookies" ]]; then
          cmd_cookies status
        elif [[ "${ed}" == "env" ]]; then
          require_root_if_needed "config"
          ${EDITOR:-nano} "${ENV_FILE}" && chmod 600 "${ENV_FILE}" && restart_service_quiet
        fi
        ;;
      13) read -r -p "Group auto-download ('on', 'off', or 'status'): " ga && cmd_group "${ga}" || true ;;
      0) break ;;
      *) warn "Invalid selection." ;;
    esac
  done
}

cmd_menu() {
  while true; do
    echo ""
    echo -e "${CYAN}${BOLD}+------------------------------------------------------+ ${NC}"
    echo -e "${CYAN}${BOLD}|          Stardown CLI - Server Control Menu          | ${NC}"
    echo -e "${CYAN}${BOLD}+------------------------------------------------------+ ${NC}"
    echo "  1) Service status (status)       7) Settings & Proxies menu"
    echo "  2) Health check (doctor)         8) Dedicated yt-dlp proxy (quick)"
    echo "  3) Live service logs (logs)      9) API Mode 50MB / 2GB (mode)"
    echo "  4) Test URL extraction (test)   10) Backup config (backup)"
    echo "  5) Restart service (restart)    11) Clean temp files (clean)"
    echo "  6) Update bot & yt-dlp (update) 12) Show versions (version)"
    echo "  0) Exit"
    echo ""
    read -r -p "Select an option [0-12]: " choice || break
    case "${choice}" in
      1) systemctl status "${SERVICE_NAME}" --no-pager || true ;;
      2) cmd_doctor || true ;;
      3) cmd_logs 80 ;;
      4) read -r -p "Enter URL to test: " test_url && cmd_test "${test_url}" || true ;;
      5) require_root_if_needed "restart"; restart_service_quiet || true ;;
      6) cmd_update all || warn "Update failed. Check connectivity or run: stardown doctor" ;;
      7) cmd_settings_menu ;;
      8) read -r -p "yt-dlp Proxy URL ('socks5://...', 'direct', or 'off'): " yp && cmd_proxy ytdlp "${yp}" || true ;;
      9) read -r -p "Mode ('standard' / 'local' / 'status'): " m && cmd_mode "${m}" || true ;;
      10) cmd_backup ;;
      11) cmd_clean ;;
      12) cmd_version ;;
      0) break ;;
      *) warn "Invalid selection." ;;
    esac
  done
}

main() {
  local cmd="${1:-}"
  if [[ -z "${cmd}" ]]; then
    if [[ -t 0 && -t 1 ]]; then
      cmd_menu
    else
      cmd_help
    fi
    exit 0
  fi
  shift || true

  case "${cmd}" in
    menu)                cmd_menu ;;
    start)               require_root_if_needed "start"; systemctl start "${SERVICE_NAME}" && ok "Stardown started." ;;
    stop)                require_root_if_needed "stop"; systemctl stop "${SERVICE_NAME}" && ok "Stardown stopped." ;;
    restart)             require_root_if_needed "restart"; restart_service_quiet ;;
    status)              systemctl status "${SERVICE_NAME}" --no-pager ;;
    logs)                cmd_logs "${1:-80}" ;;
    run)                 cd "${INSTALL_DIR}" && exec "${VENV_DIR}/bin/python" bot.py ;;
    settings)            cmd_settings ;;
    config)
      if [[ "${1:-edit}" == "show" ]]; then
        cmd_settings
      else
        require_root_if_needed "config"
        ${EDITOR:-nano} "${ENV_FILE}" && chmod 600 "${ENV_FILE}" && restart_service_quiet
      fi
      ;;
    set)                 cmd_set "${1:-}" "${2:-}" ;;
    doctor)              cmd_doctor ;;
    test)                cmd_test "${1:-}" ;;
    set-token)           cmd_set_token ;;
    mode)                cmd_mode "${1:-status}" ;;
    proxy)               cmd_proxy "${1:-show}" "${2:-}" ;;
    quality)             cmd_quality "${1:-}" ;;
    audio)               cmd_audio "${1:-}" ;;
    concurrency)         cmd_concurrency "${1:-}" ;;
    access)              cmd_access "${1:-}" ;;
    group)               cmd_group "${1:-status}" ;;
    channel)             cmd_channel "${1:-}" ;;
    admins)              cmd_admins "${1:-show}" "${2:-}" ;;
    cookies)             cmd_cookies "${1:-status}" "${2:-}" ;;
    update)              cmd_update "${1:-all}" ;;
    backup)              cmd_backup "${1:-}" ;;
    clean)               cmd_clean ;;
    version|-v|--version) cmd_version ;;
    uninstall)           cmd_uninstall "${1:-}" ;;
    help|-h|--help)      cmd_help ;;
    *)
      err "Unknown command: ${cmd}"
      cmd_help
      exit 1
      ;;
  esac
}

main "$@"
