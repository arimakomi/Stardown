#!/usr/bin/env bash
# ==============================================================================
# Stardown CLI — Interactive & Scriptable Server Manager for Stardown Bot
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
      err "این دستور نیاز به دسترسی root یا sudo دارد."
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
    ok "سرویس ${SERVICE_NAME} مجدداً راه‌اندازی شد."
  else
    warn "systemd فعال نیست؛ در صورت اجرای دستی، بات را دوباره اجرا کنید."
  fi
}

cmd_help() {
  echo -e "${CYAN}${BOLD}Stardown CLI${NC} — مدیریت کامل بات دانلودر تلگرام (yt-dlp)"
  echo ""
  echo -e "${BOLD}استفاده:${NC} stardown <command> [options]"
  echo ""
  echo -e "${BOLD}مدیریت سرویس:${NC}"
  echo "  menu                       باز کردن منوی تعاملی مدیریت (پیش‌فرض بدون آرگومان)"
  echo "  start | stop | restart     شروع، توقف یا راه‌اندازی مجدد سرویس بات"
  echo "  status                     نمایش وضعیت سرویس و مصرف منابع"
  echo "  logs [N|errors]            نمایش زنده لاگ‌ها (مثلاً: stardown logs 120 یا stardown logs errors)"
  echo "  run                        اجرای مستقیم بات در پیش‌زمینه برای دیباگ"
  echo ""
  echo -e "${BOLD}عیب‌یابی و تست:${NC}"
  echo "  doctor                     بررسی ۸ موردی سلامت سرویس، yt-dlp، FFmpeg، دیسک و API تلگرام"
  echo "  test <URL>                 تست استخراج لینک با yt-dlp و پروکسی/کوکی فعلی Stardown"
  echo "  version                    نمایش نسخه Stardown، پایتون، yt-dlp و FFmpeg"
  echo ""
  echo -e "${BOLD}پیکربندی سریع:${NC}"
  echo "  config                     ویرایش فایل .env و ری‌استارت خودکار"
  echo "  set-token                  تغییر و اعتبارسنجی آنلاین توکن بات تلگرام"
  echo "  proxy [url|off|show]       تنظیم، نمایش یا غیرفعال کردن پروکسی HTTP/SOCKS5"
  echo "  cookies [status|import|edit|clear]  مدیریت فایل cookies.txt (اینستاگرام/یوتیوب)"
  echo ""
  echo -e "${BOLD}نگهداری و بروزرسانی:${NC}"
  echo "  update [all|bot|ytdlp]     بروزرسانی مخزن گیت‌هاب، CLI و آخرین نسخه yt-dlp"
  echo "  backup [dir]               پشتیبان‌گیری رمزنگاری-سطح فایل (chmod 600) از .env و cookies.txt"
  echo "  clean                      پاک‌سازی فایل‌های موقت دانلود و آزادسازی فضا"
  echo "  uninstall [--yes]          حذف کامل Stardown، سرویس systemd و فایل‌ها"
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
      ok "سرویس ${SERVICE_NAME} فعال و در حال اجرا است."
    else
      warn "سرویس ${SERVICE_NAME} متوقف است (برای شروع: stardown start)."
      issues=$((issues + 1))
    fi
  else
    warn "systemd روی این سیستم نصب نیست."
  fi

  # 2. Python virtualenv
  if [[ -x "${VENV_DIR}/bin/python" ]]; then
    ok "محیط پایتون سالم است ($("${VENV_DIR}/bin/python" --version 2>&1))."
  else
    err "محیط پایتون در ${VENV_DIR} یافت نشد."
    issues=$((issues + 1))
  fi

  # 3. yt-dlp
  if [[ -x "${VENV_DIR}/bin/yt-dlp" ]]; then
    ok "موتور yt-dlp آماده است (نسخه $("${VENV_DIR}/bin/yt-dlp" --version))."
  else
    err "باینری yt-dlp یافت نشد (اجرا کنید: stardown update ytdlp)."
    issues=$((issues + 1))
  fi

  # 4. FFmpeg
  if command -v ffmpeg >/dev/null 2>&1; then
    ok "FFmpeg نصب است ($(ffmpeg -version | head -n 1 | awk '{print $3}'))."
  else
    err "FFmpeg نصب نیست؛ ادغام صدا/تصویر 1080p و استخراج MP3 کار نخواهد کرد."
    issues=$((issues + 1))
  fi

  # 5. .env & permissions
  if [[ -f "${ENV_FILE}" ]]; then
    local perms
    perms="$(stat -c '%a' "${ENV_FILE}" 2>/dev/null || stat -f '%Lp' "${ENV_FILE}" 2>/dev/null || echo 'unknown')"
    if [[ "${perms}" == "600" ]]; then
      ok "فایل .env موجود است و دسترسی امن (600) دارد."
    else
      warn "دسترسی فایل .env برابر ${perms} است؛ توصیه می‌شود chmod 600 ${ENV_FILE} اجرا شود."
    fi
  else
    err "فایل .env وجود ندارد."
    issues=$((issues + 1))
  fi

  # 6. cookies.txt
  if [[ -f "${COOKIES_FILE}" ]] && [[ -s "${COOKIES_FILE}" ]]; then
    local cookie_lines
    cookie_lines="$(grep -cvE '^(#|$)' "${COOKIES_FILE}" || true)"
    ok "فایل cookies.txt فعال است (${cookie_lines} ورودی کوکی)."
  else
    info "فایل cookies.txt خالی است (اختیاری؛ برای استوری اینستاگرام و محدودیت یوتیوب مفید است)."
  fi

  # 7. Disk space
  mkdir -p "${DOWNLOAD_DIR}"
  local free_human
  free_human="$(df -h "${DOWNLOAD_DIR}" | awk 'NR==2 {print $4 " آزاد از " $2 " (" $5 " مصرف شده)"}')"
  ok "فضای دیسک مسیر دانلود: ${free_human}"

  # 8. Telegram API getMe check
  local token proxy
  token="$(get_env_val BOT_TOKEN)"
  proxy="$(get_env_val PROXY_URL)"
  if [[ -z "${token}" ]]; then
    err "مقدار BOT_TOKEN در .env خالی است (اجرا کنید: stardown set-token)."
    issues=$((issues + 1))
  else
    local curl_args=(-fsSL --max-time 10)
    [[ -n "${proxy}" ]] && curl_args+=(--proxy "${proxy}")
    local resp
    resp="$(curl "${curl_args[@]}" "https://api.telegram.org/bot${token}/getMe" 2>/dev/null || true)"
    if echo "${resp}" | grep -q '"ok":true'; then
      local uname
      uname="$(echo "${resp}" | jq -r '.result.username // "stardown_bot"' 2>/dev/null || echo 'verified')"
      ok "اتصال به Telegram API برقرار است (@${uname})${proxy:+ از طریق پروکسی}."
    else
      err "اتصال به api.telegram.org ناموفق بود! اگر سرور محدود است پروکسی تنظیم کنید: stardown proxy socks5://..."
      issues=$((issues + 1))
    fi
  fi

  echo ""
  if [[ "${issues}" -eq 0 ]]; then
    echo -e "${GREEN}${BOLD}نتیجه: تمام بررسی‌های Stardown با موفقیت پاس شد (0 خطا).${NC}"
  else
    echo -e "${YELLOW}${BOLD}نتیجه: ${issues} مورد نیاز به بررسی دارد.${NC}"
    return 1
  fi
}

cmd_test() {
  local url="${1:-}"
  if [[ -z "${url}" ]]; then
    err "لطفاً یک لینک وارد کنید. نمونه: stardown test https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    exit 1
  fi
  if [[ ! -x "${VENV_DIR}/bin/yt-dlp" ]]; then
    err "yt-dlp نصب نیست."
    exit 1
  fi

  local proxy
  proxy="$(get_env_val PROXY_URL)"
  local args=(--no-playlist --skip-download --print "Extractor: %(extractor_key)s | Title: %(title)s | Uploader: %(uploader)s | Duration: %(duration_string)s")
  [[ -n "${proxy}" ]] && args+=(--proxy "${proxy}")
  [[ -f "${COOKIES_FILE}" && -s "${COOKIES_FILE}" ]] && args+=(--cookies "${COOKIES_FILE}")

  info "در حال تست استخراج لینک با yt-dlp و تنظیمات فعلی Stardown..."
  "${VENV_DIR}/bin/yt-dlp" "${args[@]}" "${url}"
  ok "تست لینک با موفقیت انجام شد."
}

cmd_set_token() {
  require_root_if_needed "set-token"
  local new_token=""
  read -r -p "توکن جدید بات تلگرام (BOT_TOKEN): " new_token
  if [[ ! "${new_token}" =~ ^[0-9]{7,12}:[A-Za-z0-9_-]{30,60}$ ]]; then
    err "فرمت توکن نامعتبر است."
    exit 1
  fi

  local proxy curl_args=(-fsSL --max-time 10)
  proxy="$(get_env_val PROXY_URL)"
  [[ -n "${proxy}" ]] && curl_args+=(--proxy "${proxy}")
  local resp
  resp="$(curl "${curl_args[@]}" "https://api.telegram.org/bot${new_token}/getMe" 2>/dev/null || true)"
  if echo "${resp}" | grep -q '"ok":true'; then
    ok "توکن تأیید شد (@$(echo "${resp}" | jq -r '.result.username // "bot"' 2>/dev/null || echo 'bot'))."
  else
    warn "تأیید آنلاین ناموفق بود؛ توکن ذخیره می‌شود اما اتصال/پروکسی را با stardown doctor بررسی کنید."
  fi

  set_env_val "BOT_TOKEN" "${new_token}"
  ok "BOT_TOKEN در ${ENV_FILE} ذخیره شد."
  restart_service_quiet
}

cmd_proxy() {
  local action="${1:-show}"
  case "${action}" in
    show)
      local current
      current="$(get_env_val PROXY_URL)"
      if [[ -n "${current}" ]]; then
        info "پروکسی فعلی: ${current}"
      else
        info "پروکسی در حال حاضر غیرفعال است."
      fi
      ;;
    off|disable|clear)
      require_root_if_needed "proxy" "off"
      set_env_val "PROXY_URL" ""
      ok "پروکسی غیرفعال شد."
      restart_service_quiet
      ;;
    http://*|https://*|socks5://*|socks5h://*)
      require_root_if_needed "proxy" "${action}"
      set_env_val "PROXY_URL" "${action}"
      ok "پروکسی روی ${action} تنظیم شد."
      restart_service_quiet
      ;;
    *)
      err "فرمت نامعتبر. نمونه‌ها: stardown proxy socks5://127.0.0.1:1080 | stardown proxy off | stardown proxy show"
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
        ok "cookies.txt فعال است: ${count} ردیف (${size}) — مسیر: ${COOKIES_FILE}"
      else
        info "فایل cookies.txt خالی است. برای وارد کردن: stardown cookies import /path/to/cookies.txt"
      fi
      ;;
    import)
      require_root_if_needed "cookies" "import" "${2:-}"
      local src="${2:-}"
      if [[ -z "${src}" || ! -f "${src}" ]]; then
        err "فایل مبدا یافت نشد. نمونه: stardown cookies import ~/cookies.txt"
        exit 1
      fi
      install -m 600 "${src}" "${COOKIES_FILE}"
      ok "فایل کوکی با موفقیت به ${COOKIES_FILE} منتقل شد (chmod 600)."
      restart_service_quiet
      ;;
    clear)
      require_root_if_needed "cookies" "clear"
      : > "${COOKIES_FILE}"
      chmod 600 "${COOKIES_FILE}"
      ok "فایل cookies.txt پاک‌سازی شد."
      ;;
    edit)
      require_root_if_needed "cookies" "edit"
      ${EDITOR:-nano} "${COOKIES_FILE}"
      chmod 600 "${COOKIES_FILE}"
      ok "تغییرات cookies.txt ذخیره شد."
      ;;
    *)
      err "زیرفرمان نامعتبر. استفاده: stardown cookies {status|import <file>|edit|clear}"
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
    info "در حال دریافت آخرین نسخه Stardown از گیت‌هاب..."
    git -C "${INSTALL_DIR}" pull --ff-only
    "${VENV_DIR}/bin/pip" install --upgrade -r "${INSTALL_DIR}/requirements.txt" --quiet
    if [[ -f "${INSTALL_DIR}/stardown-cli.sh" ]]; then
      install -m 755 "${INSTALL_DIR}/stardown-cli.sh" "${CLI_BIN}"
    fi
    ok "سورس Stardown و ابزار CLI بروزرسانی شدند."
  fi

  if [[ "${target}" == "all" || "${target}" == "ytdlp" ]]; then
    info "در حال بروزرسانی yt-dlp از https://github.com/yt-dlp/yt-dlp ..."
    "${VENV_DIR}/bin/pip" install --upgrade "git+https://github.com/yt-dlp/yt-dlp.git" --quiet || \
      "${VENV_DIR}/bin/pip" install --upgrade yt-dlp --quiet
    local new_ytdlp="$("${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'latest')"
    ok "yt-dlp بروزرسانی شد: ${old_ytdlp} -> ${new_ytdlp}"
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
    warn "فایلی برای پشتیبان‌گیری یافت نشد."
    exit 1
  fi

  tar -czf "${archive}" -C "${INSTALL_DIR}" "${items[@]}"
  chmod 600 "${archive}"
  ok "نسخه پشتیبان امن (chmod 600) ساخته شد: ${archive}"
}

cmd_clean() {
  require_root_if_needed "clean"
  mkdir -p "${DOWNLOAD_DIR}"
  local before
  before="$(du -sh "${DOWNLOAD_DIR}" | awk '{print $1}')"
  rm -rf "${DOWNLOAD_DIR:?}"/*
  ok "پوشه موقت دانلودها پاک‌سازی شد (حجم آزادشده: ${before})."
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
    warn "این عملیات سرویس stardown.service، ابزار CLI و کل پوشه ${INSTALL_DIR} را حذف می‌کند."
    read -r -p "آیا مطمئن هستید؟ برای تأیید عبارت YES را بنویسید: " confirm
    [[ "${confirm}" == "YES" ]] || { info "عملیات حذف لغو شد."; exit 0; }
  fi
  systemctl disable --now "${SERVICE_NAME}" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/${SERVICE_NAME}" /etc/cron.daily/stardown-ytdlp-update "${CLI_BIN}"
  systemctl daemon-reload >/dev/null 2>&1 || true
  rm -rf "${INSTALL_DIR}"
  ok "Stardown به‌طور کامل از سیستم حذف شد."
}

cmd_menu() {
  while true; do
    echo ""
    echo -e "${CYAN}${BOLD}┌────────────────────────────────────────────────────┐${NC}"
    echo -e "${CYAN}${BOLD}│          Stardown CLI — پنل مدیریت سرور            │${NC}"
    echo -e "${CYAN}${BOLD}└────────────────────────────────────────────────────┘${NC}"
    echo "  1) وضعیت سرویس (status)         7) تغییر توکن بات (set-token)"
    echo "  2) بررسی سلامت کامل (doctor)    8) تنظیم/حذف پروکسی (proxy)"
    echo "  3) مشاهده زنده لاگ‌ها (logs)     9) وضعیت کوکی‌ها (cookies)"
    echo "  4) تست دانلود لینک (test)       10) پشتیبان‌گیری (backup)"
    echo "  5) راه‌اندازی مجدد (restart)    11) پاک‌سازی دانلودها (clean)"
    echo "  6) آپدیت بات و yt-dlp (update)  12) نمایش نسخه‌ها (version)"
    echo "  0) خروج"
    echo ""
    read -r -p "شماره گزینه را وارد کنید [0-12]: " choice || break
    case "${choice}" in
      1) systemctl status "${SERVICE_NAME}" --no-pager || true ;;
      2) cmd_doctor || true ;;
      3) cmd_logs 80 ;;
      4) read -r -p "لینک تست را وارد کنید: " test_url && cmd_test "${test_url}" || true ;;
      5) require_root_if_needed "restart"; restart_service_quiet ;;
      6) cmd_update all ;;
      7) cmd_set_token ;;
      8) read -r -p "آدرس پروکسی (یا off برای حذف): " p && cmd_proxy "${p}" || true ;;
      9) cmd_cookies status ;;
      10) cmd_backup ;;
      11) cmd_clean ;;
      12) cmd_version ;;
      0) break ;;
      *) warn "گزینه نامعتبر است." ;;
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
    start)               require_root_if_needed "start"; systemctl start "${SERVICE_NAME}" && ok "Stardown شروع به کار کرد." ;;
    stop)                require_root_if_needed "stop"; systemctl stop "${SERVICE_NAME}" && ok "Stardown متوقف شد." ;;
    restart)             require_root_if_needed "restart"; restart_service_quiet ;;
    status)              systemctl status "${SERVICE_NAME}" --no-pager ;;
    logs)                cmd_logs "${1:-80}" ;;
    run)                 cd "${INSTALL_DIR}" && exec "${VENV_DIR}/bin/python" bot.py ;;
    config)              require_root_if_needed "config"; ${EDITOR:-nano} "${ENV_FILE}" && chmod 600 "${ENV_FILE}" && restart_service_quiet ;;
    doctor)              cmd_doctor ;;
    test)                cmd_test "${1:-}" ;;
    set-token)           cmd_set_token ;;
    proxy)               cmd_proxy "${1:-show}" ;;
    cookies)             cmd_cookies "${1:-status}" "${2:-}" ;;
    update)              cmd_update "${1:-all}" ;;
    backup)              cmd_backup "${1:-}" ;;
    clean)               cmd_clean ;;
    version|-v|--version) cmd_version ;;
    uninstall)           cmd_uninstall "${1:-}" ;;
    help|-h|--help)      cmd_help ;;
    *)
      err "دستور ناشناخته: ${cmd}"
      cmd_help
      exit 1
      ;;
  esac
}

main "$@"
