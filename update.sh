#!/usr/bin/env bash
# ==============================================================================
# Stardown - Quick One-Line Updater & Legacy Migration Script
# Quick Update:
#   bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh)
# Repository: https://github.com/arimakomi/Stardown
# ==============================================================================
set -Eeuo pipefail

REPO_USER="${STARDOWN_GITHUB_USER:-arimakomi}"
REPO_NAME="${STARDOWN_GITHUB_REPO:-Stardown}"
REPO_BRANCH="${STARDOWN_GITHUB_BRANCH:-main}"
REPO_URL="https://github.com/${REPO_USER}/${REPO_NAME}.git"
SERVICE_NAME="stardown.service"
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}"
CLI_BIN="/usr/local/bin/stardown"
BACKUP_BASE="/var/backups/stardown"

INSTALL_DIR="${STARDOWN_DIR:-}"
BRANCH_EXPLICIT="false"
YTDLP_ONLY="false"
NO_RESTART="false"
DRY_RUN="false"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

info()  { echo -e "${BLUE}[stardown-updater]${NC} $*"; }
ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }

print_help() {
  echo -e "${CYAN}${BOLD}Stardown Quick Updater${NC} - Upgrade legacy & current Stardown installations"
  echo ""
  echo -e "${BOLD}Quick One-Line Usage:${NC}"
  echo "  bash <(curl -fsSL https://raw.githubusercontent.com/arimakomi/Stardown/main/update.sh)"
  echo ""
  echo -e "${BOLD}Options:${NC}"
  echo "  --dir <path>      Custom installation directory (default: auto-detected or /opt/stardown)"
  echo "  --branch <name>   GitHub branch to pull from (default: main)"
  echo "  --ytdlp-only      Fast mode: only upgrade yt-dlp from GitHub and restart service"
  echo "  --no-restart      Update code, .env schema, dependencies, and CLI without restarting"
  echo "  --dry-run         Preview detected paths and update steps without making changes"
  echo "  -h, --help        Show this help message"
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --dir)
        [[ $# -ge 2 ]] || { err "--dir requires a path argument."; exit 1; }
        INSTALL_DIR="$2"
        shift 2
        ;;
      --branch)
        [[ $# -ge 2 ]] || { err "--branch requires a branch name."; exit 1; }
        REPO_BRANCH="$2"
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
        err "Unknown option: $1 (run with --help for usage)"
        exit 1
        ;;
    esac
  done
}

detect_install_dir() {
  if [[ -n "${INSTALL_DIR}" ]]; then
    return
  fi

  # 1. Inspect systemd WorkingDirectory if present
  if [[ -f "${SERVICE_FILE}" ]]; then
    local unit_dir
    unit_dir="$(grep -E '^WorkingDirectory=' "${SERVICE_FILE}" 2>/dev/null | head -n 1 | cut -d'=' -f2- || true)"
    if [[ -n "${unit_dir}" ]] && [[ -d "${unit_dir}" ]]; then
      INSTALL_DIR="${unit_dir}"
      return
    fi
  fi

  # 2. Standard path
  if [[ -d "/opt/stardown" ]]; then
    INSTALL_DIR="/opt/stardown"
    return
  fi

  # 3. Current working directory fallback for custom setups
  if [[ -f "${PWD}/bot.py" ]] && [[ -f "${PWD}/downloader.py" ]]; then
    INSTALL_DIR="${PWD}"
    return
  fi

  INSTALL_DIR="/opt/stardown"
}

detect_venv_dir() {
  if [[ -d "${INSTALL_DIR}/.venv" ]]; then
    VENV_DIR="${INSTALL_DIR}/.venv"
  elif [[ -d "${INSTALL_DIR}/venv" ]]; then
    VENV_DIR="${INSTALL_DIR}/venv"
  else
    VENV_DIR="${INSTALL_DIR}/.venv"
  fi
}

require_root_if_needed() {
  if [[ "${DRY_RUN}" == "true" ]]; then
    return
  fi
  if [[ "${EUID}" -ne 0 ]]; then
    if [[ -f "$0" ]] && command -v sudo >/dev/null 2>&1; then
      info "Elevating privileges with sudo..."
      exec sudo -E bash "$0" "$@"
    else
      err "Root privileges are required to update ${INSTALL_DIR}, CLI, and systemd."
      echo "Run with sudo:"
      echo "  sudo bash <(curl -fsSL https://raw.githubusercontent.com/${REPO_USER}/${REPO_NAME}/${REPO_BRANCH}/update.sh)"
      exit 1
    fi
  fi
}

get_env_val() {
  local key="$1"
  local env_file="${INSTALL_DIR}/.env"
  [[ -f "${env_file}" ]] || return 0
  grep -E "^${key}=" "${env_file}" 2>/dev/null | tail -n 1 | cut -d'=' -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true
}

create_pre_update_backup() {
  local ts
  ts="$(date +%Y%m%d-%H%M%S)"
  BACKUP_ARCHIVE="${BACKUP_BASE}/pre-update-${ts}.tar.gz"
  local items=()
  [[ -f "${INSTALL_DIR}/.env" ]] && items+=(".env")
  [[ -f "${INSTALL_DIR}/data/cookies.txt" ]] && items+=("data/cookies.txt")
  [[ -f "${INSTALL_DIR}/data/state.json" ]] && items+=("data/state.json")

  if [[ ${#items[@]} -eq 0 ]]; then
    warn "No .env or cookies.txt found to back up."
    BACKUP_ARCHIVE="(none)"
    return
  fi

  if [[ "${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would create safety backup: ${BACKUP_ARCHIVE} (${items[*]})"
    return
  fi

  mkdir -p "${BACKUP_BASE}"
  chmod 700 "${BACKUP_BASE}"
  tar -czf "${BACKUP_ARCHIVE}" -C "${INSTALL_DIR}" "${items[@]}"
  chmod 600 "${BACKUP_ARCHIVE}"
  ok "Safety backup created: ${BACKUP_ARCHIVE}"
}

sync_repo_code() {
  if [[ "${YTDLP_ONLY}" == "true" ]]; then
    info "Skipping source sync (--ytdlp-only mode)."
    return
  fi

  if [[ "${DRY_RUN}" == "true" ]]; then
    if [[ -d "${INSTALL_DIR}/.git" ]]; then
      info "[dry-run] Would fetch and reset git repository in ${INSTALL_DIR} to origin/${REPO_BRANCH}"
    else
      info "[dry-run] Would migrate legacy non-git directory ${INSTALL_DIR} from ${REPO_URL} (${REPO_BRANCH})"
    fi
    return
  fi

  if ! command -v git >/dev/null 2>&1; then
    err "git is required for updating Stardown. Install git and retry."
    exit 1
  fi

  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    info "Fetching latest source from ${REPO_URL} (branch: ${REPO_BRANCH})..."
    git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" remote set-url origin "${REPO_URL}" >/dev/null 2>&1 || true
    git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" fetch --depth 1 origin "${REPO_BRANCH}"
    git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" checkout -B "${REPO_BRANCH}" "origin/${REPO_BRANCH}" --force
    ok "Source code updated via git."
  else
    warn "Legacy non-git installation detected in ${INSTALL_DIR}. Migrating safely while preserving .env, data/, downloads/, and venv..."
    local tmp_clone
    tmp_clone="$(mktemp -d /tmp/stardown-update.XXXXXX)"
    trap 'rm -rf "${tmp_clone}"' EXIT

    git clone --depth 1 --branch "${REPO_BRANCH}" "${REPO_URL}" "${tmp_clone}"

    # Copy updated tracked files and .git metadata without touching user data
    rm -rf "${INSTALL_DIR}/.git"
    cp -a "${tmp_clone}/.git" "${INSTALL_DIR}/.git"
    for f in install.sh update.sh stardown-cli.sh publish-github.sh bot.py downloader.py widgets.py config.py requirements.txt .env.example Dockerfile docker-compose.yml README.md .gitignore; do
      if [[ -f "${tmp_clone}/${f}" ]]; then
        cp -f "${tmp_clone}/${f}" "${INSTALL_DIR}/${f}"
      fi
    done

    rm -rf "${tmp_clone}"
    trap - EXIT
    ok "Legacy installation migrated to git-tracked Stardown repository."
  fi

  chmod +x "${INSTALL_DIR}/install.sh" "${INSTALL_DIR}/update.sh" "${INSTALL_DIR}/stardown-cli.sh" "${INSTALL_DIR}/publish-github.sh" 2>/dev/null || true
}

migrate_env_schema() {
  if [[ "${YTDLP_ONLY}" == "true" ]]; then
    return
  fi

  local env_file="${INSTALL_DIR}/.env"
  local example_file="${INSTALL_DIR}/.env.example"

  if [[ ! -f "${env_file}" ]] || [[ ! -f "${example_file}" ]]; then
    return
  fi

  local added_keys=()
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ -z "${line}" ]] && continue
    [[ "${line}" =~ ^[[:space:]]*# ]] && continue
    [[ "${line}" != *=* ]] && continue

    local key="${line%%=*}"
    if ! grep -qE "^${key}=" "${env_file}"; then
      added_keys+=("${key}")
      if [[ "${DRY_RUN}" != "true" ]]; then
        if [[ ${#added_keys[@]} -eq 1 ]]; then
          echo "" >> "${env_file}"
          echo "# Added automatically by Stardown updater ($(date +%Y-%m-%d))" >> "${env_file}"
        fi
        echo "${line}" >> "${env_file}"
      fi
    fi
  done < "${example_file}"

  if [[ ${#added_keys[@]} -gt 0 ]]; then
    if [[ "${DRY_RUN}" == "true" ]]; then
      info "[dry-run] Would append new .env keys: ${added_keys[*]}"
    else
      chmod 600 "${env_file}"
      ok "Migrated .env with new configuration keys: ${added_keys[*]}"
    fi
  else
    ok ".env schema is already up to date."
  fi
}

upgrade_python_and_ytdlp() {
  if [[ "${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would upgrade Python dependencies and latest yt-dlp in ${VENV_DIR}"
    return
  fi

  if [[ ! -x "${VENV_DIR}/bin/python" ]]; then
    info "Creating Python virtualenv at ${VENV_DIR}..."
    python3 -m venv "${VENV_DIR}"
  fi

  info "Upgrading pip and Python packages..."
  "${VENV_DIR}/bin/pip" install --quiet --upgrade pip

  if [[ "${YTDLP_ONLY}" != "true" ]] && [[ -f "${INSTALL_DIR}/requirements.txt" ]]; then
    "${VENV_DIR}/bin/pip" install --quiet --upgrade -r "${INSTALL_DIR}/requirements.txt"
  fi

  info "Upgrading yt-dlp to latest release from https://github.com/yt-dlp/yt-dlp ..."
  if ! "${VENV_DIR}/bin/pip" install --quiet --upgrade --force-reinstall "git+https://github.com/yt-dlp/yt-dlp.git"; then
    warn "GitHub install failed; falling back to PyPI yt-dlp..."
    "${VENV_DIR}/bin/pip" install --quiet --upgrade yt-dlp
  fi

  if ! command -v ffmpeg >/dev/null 2>&1; then
    warn "FFmpeg not found in PATH. Install ffmpeg for 1080p muxing and MP3 extraction."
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
  ok "Python dependencies & yt-dlp upgraded."
}

refresh_cli_and_systemd() {
  if [[ "${YTDLP_ONLY}" == "true" ]]; then
    return
  fi

  if [[ "${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would refresh ${CLI_BIN} and reload systemd unit ${SERVICE_NAME}"
    return
  fi

  if [[ -f "${INSTALL_DIR}/stardown-cli.sh" ]]; then
    cp -f "${INSTALL_DIR}/stardown-cli.sh" "${CLI_BIN}"
    chmod +x "${CLI_BIN}"
    ok "CLI tool updated at ${CLI_BIN}"
  fi

  mkdir -p "${INSTALL_DIR}/data" "${INSTALL_DIR}/downloads"

  if command -v systemctl >/dev/null 2>&1; then
    if [[ ! -f "${SERVICE_FILE}" ]]; then
      info "Creating missing systemd unit ${SERVICE_FILE}..."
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

[Install]
WantedBy=multi-user.target
EOF
      systemctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || true
    elif ! grep -q "^TimeoutStopSec=" "${SERVICE_FILE}" 2>/dev/null; then
      sed -i '/^RestartSec=/a TimeoutStopSec=10' "${SERVICE_FILE}" 2>/dev/null || true
      grep -q "^KillMode=" "${SERVICE_FILE}" 2>/dev/null || sed -i '/^TimeoutStopSec=/a KillMode=mixed' "${SERVICE_FILE}" 2>/dev/null || true
    fi
    systemctl daemon-reload
  fi
}

restart_service() {
  if [[ "${NO_RESTART}" == "true" ]]; then
    info "Skipping service restart (--no-restart)."
    return
  fi
  if [[ "${DRY_RUN}" == "true" ]]; then
    info "[dry-run] Would restart ${SERVICE_NAME}"
    return
  fi

  if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]] && { [[ -f "${SERVICE_FILE}" ]] || systemctl cat "${SERVICE_NAME}" >/dev/null 2>&1; }; then
    info "Auto-restarting ${SERVICE_NAME}..."
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl reset-failed "${SERVICE_NAME}" >/dev/null 2>&1 || true
    systemctl restart "${SERVICE_NAME}"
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
    warn "Service ${SERVICE_NAME} did not report active. Check logs with: stardown logs errors"
  elif command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx 'stardown-bot'; then
    info "Auto-restarting Docker container stardown-bot..."
    docker restart stardown-bot >/dev/null
    ok "Docker container stardown-bot restarted."
  else
    warn "systemd service ${SERVICE_NAME} not found; restart Stardown manually if using Docker or screen/tmux."
  fi
}

main() {
  local raw_args=("$@")
  parse_args "$@"
  detect_install_dir
  detect_venv_dir

  echo -e "${CYAN}${BOLD}"
  echo "============================================================"
  echo "   Stardown Quick Updater  (Legacy & Current Versions)"
  echo "============================================================"
  echo -e "${NC}"

  if [[ ! -d "${INSTALL_DIR}" ]]; then
    err "Stardown installation not found at ${INSTALL_DIR}."
    echo "If this is a fresh server, run the one-line installer instead:"
    echo "  bash <(curl -fsSL https://raw.githubusercontent.com/${REPO_USER}/${REPO_NAME}/${REPO_BRANCH}/install.sh)"
    exit 1
  fi

  # Respect saved GITHUB_BRANCH in .env if user did not pass --branch explicitly
  local env_branch
  env_branch="$(get_env_val GITHUB_BRANCH)"
  if [[ -n "${env_branch}" ]] && [[ "${BRANCH_EXPLICIT}" != "true" ]] && [[ -z "${STARDOWN_GITHUB_BRANCH:-}" ]]; then
    REPO_BRANCH="${env_branch}"
  fi

  require_root_if_needed "${raw_args[@]+"${raw_args[@]}"}"

  local old_commit="legacy-nogit"
  [[ -d "${INSTALL_DIR}/.git" ]] && old_commit="$(git -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
  local old_ytdlp="not-installed"
  [[ -x "${VENV_DIR}/bin/yt-dlp" ]] && old_ytdlp="$("${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'unknown')"

  info "Install dir : ${INSTALL_DIR}"
  info "Virtualenv  : ${VENV_DIR}"
  info "Source repo : ${REPO_USER}/${REPO_NAME} (branch: ${REPO_BRANCH})"
  info "Current ver : commit=${old_commit}, yt-dlp=${old_ytdlp}"

  create_pre_update_backup
  sync_repo_code
  migrate_env_schema
  upgrade_python_and_ytdlp
  refresh_cli_and_systemd
  restart_service

  if [[ "${DRY_RUN}" == "true" ]]; then
    echo ""
    ok "Dry run complete. No files were modified."
    exit 0
  fi

  local new_commit="unknown"
  [[ -d "${INSTALL_DIR}/.git" ]] && new_commit="$(git -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
  local new_ytdlp="unknown"
  [[ -x "${VENV_DIR}/bin/yt-dlp" ]] && new_ytdlp="$("${VENV_DIR}/bin/yt-dlp" --version 2>/dev/null || echo 'unknown')"

  echo ""
  echo -e "${GREEN}${BOLD}=== Stardown Upgrade Complete ===${NC}"
  echo "  Commit  : ${old_commit} -> ${new_commit}"
  echo "  yt-dlp  : ${old_ytdlp} -> ${new_ytdlp}"
  echo "  CLI     : ${CLI_BIN}"
  echo "  Backup  : ${BACKUP_ARCHIVE}"
  echo ""
  echo "Verify health with:  stardown doctor"
  echo "Watch live logs   :  stardown logs"
}

main "$@"
