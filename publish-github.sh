#!/usr/bin/env bash
# ==============================================================================
# Stardown — Automated GitHub Repository Creator & Publisher
# Creates https://github.com/arimakomi/Stardown and pushes all Stardown files
# ==============================================================================
set -Eeuo pipefail

DEFAULT_USER="arimakomi"
DEFAULT_REPO="Stardown"
DEFAULT_BRANCH="main"
DEFAULT_PRIVATE="false"

echo "=== انتشار خودکار پروژه Stardown روی گیت‌هاب ==="
read -r -p "نام کاربری گیت‌هاب [${DEFAULT_USER}]: " GH_USER
GH_USER="${GH_USER:-${DEFAULT_USER}}"

read -r -p "نام مخزن [${DEFAULT_REPO}]: " GH_REPO
GH_REPO="${GH_REPO:-${DEFAULT_REPO}}"

read -r -p "شاخه پیش‌فرض [${DEFAULT_BRANCH}]: " GH_BRANCH
GH_BRANCH="${GH_BRANCH:-${DEFAULT_BRANCH}}"

if ! command -v git >/dev/null 2>&1; then
  echo "خطا: git نصب نیست. لطفاً ابتدا git را نصب کنید."
  exit 1
fi

# Update placeholder username in install.sh and README.md if changed
if [[ "${GH_USER}" != "arimakomi" ]] || [[ "${GH_REPO}" != "Stardown" ]]; then
  sed -i.bak "s|arimakomi/Stardown|${GH_USER}/${GH_REPO}|g" install.sh README.md && rm -f install.sh.bak README.md.bak
fi

if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  echo "ابزار GitHub CLI (gh) متصل است؛ ساخت مخزن و Push خودکار..."
  VIS_FLAG="--public"
  [[ "${DEFAULT_PRIVATE}" == "true" ]] && VIS_FLAG="--private"
  git init -b "${GH_BRANCH}"
  git add .
  git commit -m "feat: initial stardown telegram yt-dlp bot & one-command installer" || true
  gh repo create "${GH_USER}/${GH_REPO}" "${VIS_FLAG}" --source=. --remote=origin --push
else
  echo "برای ساخت خودکار مخزن بدون gh، یک Personal Access Token (دارای دسترسی repo) وارد کنید:"
  echo "لینک ساخت سریع توکن: https://github.com/settings/tokens/new?scopes=repo&description=stardown-deploy"
  read -r -s -p "GitHub Personal Access Token: " GH_TOKEN
  echo ""
  if [[ -z "${GH_TOKEN}" ]]; then
    echo "توکن وارد نشد. لغو عملیات."
    exit 1
  fi

  curl -fsSL -X POST \
    -H "Authorization: Bearer ${GH_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    https://api.github.com/user/repos \
    -d "{\"name\":\"${GH_REPO}\",\"description\":\"Stardown Telegram yt-dlp Downloader Bot with One-Command Installer\",\"private\":${DEFAULT_PRIVATE}}" >/dev/null || true

  git init -b "${GH_BRANCH}"
  git add .
  git commit -m "feat: initial stardown telegram yt-dlp bot & one-command installer" || true
  git remote remove origin >/dev/null 2>&1 || true
  git remote add origin "https://${GH_TOKEN}@github.com/${GH_USER}/${GH_REPO}.git"
  git push -u origin "${GH_BRANCH}"
  # Clean token from local .git/config
  git remote set-url origin "https://github.com/${GH_USER}/${GH_REPO}.git"
fi

echo ""
echo "پروژه Stardown با موفقیت روی گیت‌هاب منتشر شد!"
echo "دستور نصب تک‌خطی روی هر سرور لینوکس:"
echo ""
echo "  bash <(curl -fsSL https://raw.githubusercontent.com/${GH_USER}/${GH_REPO}/${GH_BRANCH}/install.sh)"
echo ""
