#!/usr/bin/env bash
# ==============================================================================
# Stardown - Automated GitHub Repository Creator & Publisher
# Creates https://github.com/arimakomi/Stardown and pushes all Stardown files
# ==============================================================================
set -Eeuo pipefail

DEFAULT_USER="arimakomi"
DEFAULT_REPO="Stardown"
DEFAULT_BRANCH="main"
DEFAULT_PRIVATE="false"

echo "=== Stardown GitHub Repository Publisher ==="
read -r -p "GitHub username [${DEFAULT_USER}]: " GH_USER
GH_USER="${GH_USER:-${DEFAULT_USER}}"

read -r -p "Repository name [${DEFAULT_REPO}]: " GH_REPO
GH_REPO="${GH_REPO:-${DEFAULT_REPO}}"

read -r -p "Default branch [${DEFAULT_BRANCH}]: " GH_BRANCH
GH_BRANCH="${GH_BRANCH:-${DEFAULT_BRANCH}}"

if ! command -v git >/dev/null 2>&1; then
  echo "[ERROR] git is not installed. Please install git first." >&2
  exit 1
fi

# Update repository slug in install.sh, update.sh, and README.md if changed
if [[ "${GH_USER}" != "arimakomi" ]] || [[ "${GH_REPO}" != "Stardown" ]]; then
  sed -i.bak "s|arimakomi/Stardown|${GH_USER}/${GH_REPO}|g" install.sh update.sh README.md && rm -f install.sh.bak update.sh.bak README.md.bak
fi

if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  echo "[stardown] GitHub CLI (gh) authenticated; creating repository and pushing..."
  VIS_FLAG="--public"
  [[ "${DEFAULT_PRIVATE}" == "true" ]] && VIS_FLAG="--private"
  git init -b "${GH_BRANCH}"
  git add .
  git commit -m "feat: initial stardown telegram yt-dlp bot & one-command installer" || true
  gh repo create "${GH_USER}/${GH_REPO}" "${VIS_FLAG}" --source=. --remote=origin --push
else
  echo "[stardown] Enter a GitHub Personal Access Token (with 'repo' scope) to create and push:"
  echo "  Create token: https://github.com/settings/tokens/new?scopes=repo&description=stardown-deploy"
  read -r -s -p "GitHub Personal Access Token: " GH_TOKEN
  echo ""
  if [[ -z "${GH_TOKEN}" ]]; then
    echo "[ERROR] No token provided. Aborting." >&2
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
  # Remove token from local .git/config
  git remote set-url origin "https://github.com/${GH_USER}/${GH_REPO}.git"
fi

echo ""
echo "[OK] Stardown published successfully to GitHub!"
echo "One-line installer:"
echo "  bash <(curl -fsSL https://raw.githubusercontent.com/${GH_USER}/${GH_REPO}/${GH_BRANCH}/install.sh)"
echo ""
echo "One-line quick updater for existing servers:"
echo "  bash <(curl -fsSL https://raw.githubusercontent.com/${GH_USER}/${GH_REPO}/${GH_BRANCH}/update.sh)"
echo ""
