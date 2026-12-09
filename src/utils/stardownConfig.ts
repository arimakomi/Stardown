export type BotApiMode = 'standard' | 'local_api';
export type AccessPolicy = 'public' | 'whitelist';
export type DefaultQuality = 'best' | '1080' | '720' | '480';
export type AudioFormat = 'mp3' | 'm4a' | 'opus';
export type RepoVisibility = 'public' | 'private';

export interface StardownConfig {
  // GitHub settings
  githubUsername: string;
  repoName: string;
  branch: string;
  repoVisibility: RepoVisibility;

  // Telegram settings
  botToken: string;
  adminIds: string;
  botApiMode: BotApiMode;
  telegramApiId: string;
  telegramApiHash: string;
  forceJoinChannel: string;
  accessPolicy: AccessPolicy;

  // yt-dlp & server settings
  defaultQuality: DefaultQuality;
  audioFormat: AudioFormat;
  maxConcurrentDownloads: number;
  proxyUrl: string;
  ytdlpProxyUrl: string;
  enableCookies: boolean;
  autoUpdateYtDlp: boolean;
  includeSecretsInEnv: boolean;
}

export interface ValidationResult {
  isValid: boolean;
  errors: Partial<Record<keyof StardownConfig, string>>;
  warnings: string[];
}

export const DEFAULT_STARDOWN_CONFIG: StardownConfig = {
  githubUsername: 'arimakomi',
  repoName: 'Stardown',
  branch: 'main',
  repoVisibility: 'public',

  botToken: '',
  adminIds: '',
  botApiMode: 'standard',
  telegramApiId: '',
  telegramApiHash: '',
  forceJoinChannel: '',
  accessPolicy: 'public',

  defaultQuality: '1080',
  audioFormat: 'mp3',
  maxConcurrentDownloads: 3,
  proxyUrl: '',
  ytdlpProxyUrl: '',
  enableCookies: true,
  autoUpdateYtDlp: true,
  includeSecretsInEnv: false,
};

const GITHUB_USER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const REPO_NAME_RE = /^[a-zA-Z0-9._-]{1,100}$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]{1,80}$/;
const BOT_TOKEN_RE = /^\d{7,12}:[A-Za-z0-9_-]{30,60}$/;
const ADMIN_IDS_RE = /^\s*\d{5,15}(\s*,\s*\d{5,15})*\s*$/;
const API_ID_RE = /^\d{5,12}$/;
const API_HASH_RE = /^[a-fA-F0-9]{32}$/;
const CHANNEL_RE = /^@[a-zA-Z][a-zA-Z0-9_]{3,31}$/;
const PROXY_RE = /^(https?|socks5h?):\/\/[^\s]+$/i;

export function sanitizeSlug(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, '');
  return cleaned || fallback;
}

export function validateStardownConfig(config: StardownConfig): ValidationResult {
  const errors: Partial<Record<keyof StardownConfig, string>> = {};
  const warnings: string[] = [];

  const user = config.githubUsername.trim();
  if (!user) {
    errors.githubUsername = 'نام کاربری گیت‌هاب نمی‌تواند خالی باشد.';
  } else if (!GITHUB_USER_RE.test(user)) {
    errors.githubUsername = 'نام کاربری گیت‌هاب فقط شامل حروف انگلیسی، عدد و خط تیره است.';
  }

  const repo = config.repoName.trim();
  if (!repo) {
    errors.repoName = 'نام مخزن گیت‌هاب الزامی است.';
  } else if (!REPO_NAME_RE.test(repo)) {
    errors.repoName = 'نام مخزن فقط می‌تواند شامل حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط باشد.';
  }

  const branch = config.branch.trim();
  if (!branch || !BRANCH_RE.test(branch)) {
    errors.branch = 'نام شاخه گیت نامعتبر است (مثلاً main).';
  }

  const token = config.botToken.trim();
  if (token && !BOT_TOKEN_RE.test(token)) {
    errors.botToken = 'فرمت توکن بات تلگرام نادرست است (نمونه: 1234567890:AAH...).';
  } else if (!token) {
    warnings.push('توکن بات تلگرام وارد نشده است؛ هنگام اجرای نصاب روی سرور از شما پرسیده می‌شود.');
  }

  const admins = config.adminIds.trim();
  if (admins && !ADMIN_IDS_RE.test(admins)) {
    errors.adminIds = 'آیدی عددی ادمین‌ها باید عدد باشند و با کاما جدا شوند (مثلاً 123456789, 987654321).';
  } else if (!admins) {
    warnings.push('آیدی ادمین خالی است؛ برای دسترسی به دستورات مدیریتی هنگام نصب آن را وارد کنید.');
  }

  if (config.botApiMode === 'local_api') {
    const apiId = config.telegramApiId.trim();
    const apiHash = config.telegramApiHash.trim();
    if (apiId && !API_ID_RE.test(apiId)) {
      errors.telegramApiId = 'API ID تلگرام باید عددی ۵ تا ۱۲ رقمی از my.telegram.org باشد.';
    }
    if (apiHash && !API_HASH_RE.test(apiHash)) {
      errors.telegramApiHash = 'API Hash باید دقیقاً ۳۲ کاراکتر هگزادسیمال از my.telegram.org باشد.';
    }
    if (!apiId || !apiHash) {
      warnings.push('برای حالت ۲ گیگابایتی (Local Bot API)، دریافت API ID و API Hash از my.telegram.org الزامی است.');
    }
  }

  const channel = config.forceJoinChannel.trim();
  if (channel && !CHANNEL_RE.test(channel)) {
    errors.forceJoinChannel = 'نام کانال عضویت اجباری باید با @ شروع شود (مثلاً @mychannel).';
  }

  const proxy = config.proxyUrl.trim();
  if (proxy && !PROXY_RE.test(proxy)) {
    errors.proxyUrl = 'آدرس پروکسی باید با http://، https:// یا socks5:// شروع شود.';
  }

  const ytdlpProxy = config.ytdlpProxyUrl.trim();
  if (ytdlpProxy && ytdlpProxy.toLowerCase() !== 'direct' && !PROXY_RE.test(ytdlpProxy)) {
    errors.ytdlpProxyUrl = 'پروکسی yt-dlp باید با http://، https://، socks5:// شروع شود یا مقدار direct داشته باشد.';
  }

  if (config.maxConcurrentDownloads < 1 || config.maxConcurrentDownloads > 12) {
    errors.maxConcurrentDownloads = 'تعداد دانلود همزمان باید بین ۱ تا ۱۲ باشد.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    warnings,
  };
}

export function buildInstallCommand(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  return `bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/install.sh)`;
}

export function buildWgetInstallCommand(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  return `bash <(wget -qO- https://raw.githubusercontent.com/${user}/${repo}/${branch}/install.sh)`;
}

export function buildUpdateCommand(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  return `bash <(curl -fsSL https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh)`;
}

export function buildWgetUpdateCommand(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  const branch = config.branch.trim() || 'main';
  return `bash <(wget -qO- https://raw.githubusercontent.com/${user}/${repo}/${branch}/update.sh)`;
}

export function buildGitHubRepoUrl(config: StardownConfig): string {
  const user = sanitizeSlug(config.githubUsername, 'arimakomi');
  const repo = sanitizeSlug(config.repoName, 'Stardown');
  return `https://github.com/${user}/${repo}`;
}

export function getMaxFileSizeMb(mode: BotApiMode): number {
  return mode === 'local_api' ? 2000 : 50;
}

export function parseAdminIdList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => /^\d+$/.test(item));
}
