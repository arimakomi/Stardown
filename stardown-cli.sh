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

restart_service_quiet() {
  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q "^${SERVICE_NAME}"; then
    systemctl restart "${SERVICE_NAME}"
    ok "Service ${SERVICE_NAME} restarted."
  else
    warn "systemd is not active; restart the bot manually if running in foreground."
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
  echo "  doctor                              Run 8-point health check (service, yt-dlp, FFmpeg, disk, Telegram API)"
  echo "  test <URL>                          Test URL extraction using Stardown yt-dlp, proxy, and cookies"
  echo "  version                             Show Stardown commit, Python, yt-dlp, and FFmpeg versions"
  echo ""
  echo -e "${BOLD}Configuration:${NC}"
  echo '  config                              Edit .env in $EDITOR and restart service'
  echo "  set-token                           Update BOT_TOKEN with live Telegram getMe verification"
  echo "  mode [standard|local|status]        Switch between Standard API (50MB) & Local Bot API (2GB)"
  echo "  proxy [url|off|show]                Show, set, or disable HTTP/SOCKS5 proxy"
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
  local api_mode="$(get_env_val BOT_API_MODE)"

  echo -e "${CYAN}${BOLD}Stardown Version Info${NC}"
  echo "  Stardown commit : ${commit} ${commit_date:+(${commit_date})}"
  echo "  Python          : ${py_ver}"
  echo "  yt-dlp          : ${ytdlp_ver}"
  echo "  FFmpeg          : ${ff_ver}"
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

  # 4. FFmpeg
  if command -v ffmpeg >/dev/null 2>&1; then
    ok "FFmpeg installed ($(ffmpeg -version | head -n 1 | awk '{print $3}'))."
  else
    err "FFmpeg not found; 1080p muxing and MP3 extraction will fail."
    issues=$((issues + 1))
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
      local uname
      uname="$(echo "${resp}" | jq -r '.result.username // "stardown_bot"' 2>/dev/null || echo 'verified')"
      ok "Telegram Bot API reachable (@${uname}, mode=${api_mode:-standard})${proxy:+ via proxy}."
    elif [[ "${api_mode}" == "local_api" ]]; then
      err "Local Bot API at ${local_url:-http://127.0.0.1:8081/bot} is NOT reachable! Start telegram-bot-api or run: stardown mode standard"
      issues=$((issues + 1))
    else
      err "Cannot reach api.telegram.org! Configure a proxy if needed: stardown proxy socks5://..."
      issues=$((issues + 1))
    fi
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

  local proxy
  proxy="$(get_env_val PROXY_URL)"
  local args=(--no-playlist --skip-download --print "Extractor: %(extractor_key)s | Title: %(title)s | Uploader: %(uploader)s | Duration: %(duration_string)s")
  [[ -n "${proxy}" ]] && args+=(--proxy "${proxy}")
  [[ -f "${COOKIES_FILE}" && -s "${COOKIES_FILE}" ]] && args+=(--cookies "${COOKIES_FILE}")

  info "Probing URL with Stardown yt-dlp, proxy, and cookies..."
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
        docker rm -f stardown-telegram-api >/dev/null 2>&1 || true
        docker run -d --name stardown-telegram-api --restart unless-stopped \
          -p 127.0.0.1:8081:8081 \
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

cmd_proxy() {
  local action="${1:-show}"
  case "${action}" in
    show)
      local current
      current="$(get_env_val PROXY_URL)"
      if [[ -n "${current}" ]]; then
        info "Current proxy: ${current}"
      else
        info "Proxy is currently disabled."
      fi
      ;;
    off|disable|clear)
      require_root_if_needed "proxy" "off"
      set_env_val "PROXY_URL" ""
      ok "Proxy disabled."
      restart_service_quiet
      ;;
    http://*|https://*|socks5://*|socks5h://*)
      require_root_if_needed "proxy" "${action}"
      set_env_val "PROXY_URL" "${action}"
      ok "Proxy set to ${action}."
      restart_service_quiet
      ;;
    *)
      err "Invalid proxy argument. Examples: stardown proxy socks5://127.0.0.1:1080 | stardown proxy off | stardown proxy show"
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

  if [[ "${target}" == "all" || "${target}" == "bot" ]]; then
    info "Pulling latest Stardown updates from GitHub..."
    git -C "${INSTALL_DIR}" pull --ff-only
    "${VENV_DIR}/bin/pip" install --upgrade -r "${INSTALL_DIR}/requirements.txt" --quiet
    if [[ -f "${INSTALL_DIR}/stardown-cli.sh" ]]; then
      install -m 755 "${INSTALL_DIR}/stardown-cli.sh" "${CLI_BIN}"
    fi
    ok "Updated Stardown source and CLI binary."
  fi

  if [[ "${target}" == "all" || "${target}" == "ytdlp" ]]; then
    info "Upgrading yt-dlp from https://github.com/yt-dlp/yt-dlp ..."
    "${VENV_DIR}/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \
      "${VENV_DIR}/bin/pip" install --upgrade yt-dlp --quiet
    local new_ytdlp="$("${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'latest')"
    ok "yt-dlp updated: ${old_ytdlp} -> ${new_ytdlp}"
  fi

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

cmd_menu() {
  while true; do
    echo ""
    echo -e "${CYAN}${BOLD}+------------------------------------------------------+ ${NC}"
    echo -e "${CYAN}${BOLD}|          Stardown CLI - Server Control Menu          | ${NC}"
    echo -e "${CYAN}${BOLD}+------------------------------------------------------+ ${NC}"
    echo "  1) Service status (status)       7) Update bot token (set-token)"
    echo "  2) Health check (doctor)         8) Configure proxy (proxy)"
    echo "  3) Live service logs (logs)      9) Cookies status (cookies)"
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
      5) require_root_if_needed "restart"; restart_service_quiet ;;
      6) cmd_update all ;;
      7) cmd_set_token ;;
      8) read -r -p "Proxy URL (or 'off' to disable): " p && cmd_proxy "${p}" || true ;;
      9) cmd_cookies status ;;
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
    config)              require_root_if_needed "config"; ${EDITOR:-nano} "${ENV_FILE}" && chmod 600 "${ENV_FILE}" && restart_service_quiet ;;
    doctor)              cmd_doctor ;;
    test)                cmd_test "${1:-}" ;;
    set-token)           cmd_set_token ;;
    mode)                cmd_mode "${1:-status}" ;;
    proxy)               cmd_proxy "${1:-show}" ;;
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
