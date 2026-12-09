import { useState } from 'react';
import {
  AlertCircle,
  CheckSquare,
  Download,
  Eye,
  EyeOff,
  FolderCode,
  Square,
  Terminal,
} from 'lucide-react';
import {
  AccessPolicy,
  AudioFormat,
  BotApiMode,
  DefaultQuality,
  RepoVisibility,
  StardownConfig,
  ValidationResult,
  buildGitHubRepoUrl,
  buildInstallCommand,
  buildUpdateCommand,
  buildWgetInstallCommand,
  buildWgetUpdateCommand,
  getMaxFileSizeMb,
} from '../utils/stardownConfig';
import { CopyButton } from './CopyButton';

interface SetupWizardViewProps {
  config: StardownConfig;
  validation: ValidationResult;
  onChange: <K extends keyof StardownConfig>(key: K, value: StardownConfig[K]) => void;
  onDownloadZip: () => void;
  onOpenFiles: () => void;
  onOpenSimulator: () => void;
}

interface ChecklistItem {
  id: string;
  title: string;
  group: 'تلگرام' | 'گیت‌هاب' | 'سرور';
  guide: string;
}

const PREREQUISITE_ITEMS: ChecklistItem[] = [
  {
    id: 'botfather',
    title: 'ساخت بات در \u2066@BotFather\u2069 و دریافت \u2066BOT_TOKEN\u2069',
    group: 'تلگرام',
    guide: 'در تلگرام دستور \u2066/newbot\u2069 را به \u2066@BotFather\u2069 بفرستید، نام Stardown را انتخاب کنید و توکن را نگه دارید.',
  },
  {
    id: 'admin-id',
    title: 'دریافت آیدی عددی ادمین از \u2066@userinfobot\u2069',
    group: 'تلگرام',
    guide: 'پیامی به \u2066@userinfobot\u2069 بفرستید تا آیدی عددی شما برای دسترسی به \u2066/stats\u2069 و \u2066/update_ytdlp\u2069 ثبت شود.',
  },
  {
    id: 'github-repo',
    title: 'انتشار فایل‌های رپو روی گیت‌هاب (عمومی یا خصوصی)',
    group: 'گیت‌هاب',
    guide: 'فایل ZIP پروژه را دانلود کرده و اسکریپت \u2066publish-github.sh\u2069 را اجرا کنید تا مخزن \u2066stardown\u2069 ساخته و پوش شود.',
  },
  {
    id: 'vps-linux',
    title: 'دسترسی SSH به سرور لینوکس (Ubuntu / Debian / CentOS)',
    group: 'سرور',
    guide: 'حداقل ۵۱۲ مگابایت رم و دسترسی sudo؛ نصاب به‌صورت خودکار Python 3، FFmpeg و yt-dlp را نصب می‌کند.',
  },
  {
    id: 'local-api',
    title: 'اختیاری: دریافت API ID و API Hash از \u2066my.telegram.org\u2069',
    group: 'تلگرام',
    guide: 'تنها در صورتی لازم است که بخواهید محدودیت ۵۰ مگابایت تلگرام را به ۲ گیگابایت ارتقا دهید.',
  },
];

export function SetupWizardView({
  config,
  validation,
  onChange,
  onDownloadZip,
  onOpenFiles,
  onOpenSimulator,
}: SetupWizardViewProps) {
  const [commandMode, setCommandMode] = useState<'curl' | 'wget'>('curl');
  const [showToken, setShowToken] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({
    'vps-linux': false,
  });

  const installCommand =
    commandMode === 'curl' ? buildInstallCommand(config) : buildWgetInstallCommand(config);
  const updateCommand =
    commandMode === 'curl' ? buildUpdateCommand(config) : buildWgetUpdateCommand(config);
  const repoUrl = buildGitHubRepoUrl(config);
  const maxMb = getMaxFileSizeMb(config.botApiMode);

  const completedCount = PREREQUISITE_ITEMS.filter((item) => checkedIds[item.id]).length;

  const toggleChecklist = (id: string) => {
    setCheckedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-8">
      {/* Primary Hero Block: One-Command Installer */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-500">
              موتور رسمی yt-dlp · نصاب تعاملی لینوکس · سقف ارسال {maxMb} مگابایت
            </p>
            <h1
              className="text-2xl font-bold tracking-tight text-slate-900"
              style={{ textWrap: 'balance' }}
            >
              نصب تک‌دستوره بات دانلودر تلگرام Stardown از گیت‌هاب
            </h1>
            <p className="max-w-3xl text-sm leading-6 text-slate-600">
              نام کاربری گیت‌هاب و تنظیمات تلگرام خود را پایین مشخص کنید؛ تمام فایل‌های رپوزیتوری،
              اسکریپت انتشار روی گیت‌هاب و نصاب تک‌دستوره به‌صورت زنده ساخته می‌شوند و هنگام اجرا روی
              سرور تمام پیش‌نیازهای سیستم، FFmpeg، yt-dlp و تلگرام را می‌پرسند و پیکربندی می‌کنند.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDownloadZip}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>دانلود ZIP کامل رپو</span>
            </button>
            <button
              type="button"
              onClick={onOpenFiles}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              <FolderCode className="h-4 w-4" aria-hidden="true" />
              <span>مشاهده ۱۳ فایل سورس</span>
            </button>
          </div>
        </div>

        {/* Live One-Line Command Terminal */}
        <div className="mt-6 rounded-lg bg-slate-950 p-4 text-slate-100 overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-800 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5 text-xs text-slate-400">
              <span className="font-medium text-slate-200 whitespace-nowrap">
                دستور نصب تک‌خطی روی سرور لینوکس
              </span>
              <span className="hidden sm:inline" aria-hidden="true">
                ·
              </span>
              <span dir="ltr" className="font-mono text-slate-400 truncate block max-w-full">
                {repoUrl}
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
              <div
                className="inline-flex rounded-md bg-slate-900 p-0.5 border border-slate-800"
                role="group"
                aria-label="انتخاب ابزار دانلود دستور نصب"
              >
                <button
                  type="button"
                  onClick={() => setCommandMode('curl')}
                  className={`rounded px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer whitespace-nowrap ${
                    commandMode === 'curl'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  curl
                </button>
                <button
                  type="button"
                  onClick={() => setCommandMode('wget')}
                  className={`rounded px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer whitespace-nowrap ${
                    commandMode === 'wget'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  wget
                </button>
              </div>
              <CopyButton
                text={installCommand}
                label="کپی دستور"
                ariaLabel="کپی دستور نصب تک‌خطی"
                variant="dark"
              />
            </div>
          </div>

          <div className="mt-3 overflow-x-auto max-w-full" dir="ltr">
            <pre
              data-testid="install-command-preview"
              className="font-mono text-xs sm:text-sm leading-relaxed text-sky-300 select-all"
            >
              <code>{installCommand}</code>
            </pre>
          </div>
        </div>

        {/* Quick One-Line Updater Strip for Older Versions */}
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-900 px-4 py-3 text-slate-100 overflow-hidden">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-emerald-400 whitespace-nowrap">
                  لینک آپدیت سریع نسخه‌های قدیمی (update.sh)
                </span>
                <span className="text-slate-400">
                  بکاپ خودکار .env و کوکی، مهاجرت تنظیمات جدید، آپدیت yt-dlp و CLI
                </span>
              </div>
              <div className="overflow-x-auto max-w-full" dir="ltr">
                <pre
                  data-testid="update-command-preview"
                  className="font-mono text-xs leading-relaxed text-emerald-300 select-all"
                >
                  <code>{updateCommand}</code>
                </pre>
              </div>
            </div>
            <div className="shrink-0">
              <CopyButton
                text={updateCommand}
                label="کپی دستور آپدیت"
                ariaLabel="کپی دستور آپدیت سریع نسخه‌های قدیمی"
                variant="dark"
              />
            </div>
          </div>
        </div>

        {/* 3-Step Workflow Strip */}
        <div className="mt-6 grid grid-cols-1 gap-6 border-t border-slate-100 pt-5 md:grid-cols-3">
          <div>
            <p className="text-xs font-semibold text-slate-900">۰۱. انتشار روی گیت‌هاب شما</p>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              پکیج ZIP را دانلود و استخراج کنید؛ سپس{' '}
              <code
                dir="ltr"
                className="inline-block whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-slate-800"
              >
                ./publish-github.sh
              </code>{' '}
              را اجرا کنید تا مخزن{' '}
              <code
                dir="ltr"
                className="inline-block whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-slate-800"
              >
                {config.repoName || 'stardown'}
              </code>{' '}
              ساخته و پوش شود.
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-900">۰۲. اجرای دستور نصب روی سرور</p>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              دستور بالا را در ترمینال VPS اجرا کنید. نصاب پایتون، FFmpeg و آخرین نسخه{' '}
              <code
                dir="ltr"
                className="inline-block whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-slate-800"
              >
                yt-dlp
              </code>{' '}
              را از مخزن رسمی نصب می‌کند.
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-900">۰۳. وارد کردن توکن و اجرای ۲۴ ساعته</p>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              نصاب توکن تلگرام و آیدی ادمین را می‌پرسد، با API تلگرام تست می‌کند و سرویس دائمی{' '}
              <code
                dir="ltr"
                className="inline-block whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-slate-800"
              >
                stardown.service
              </code>{' '}
              را روشن می‌کند.
            </p>
          </div>
        </div>
      </section>

      {/* Main Split: Configuration Form + Prerequisites Checklist */}
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-12">
        {/* Left/Main Form Column (8 cols) */}
        <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                پیکربندی پیش‌نیازهای گیت‌هاب، تلگرام و موتور yt-dlp
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                تغییرات شما بلافاصله در دستور نصب، فایل install.sh، سورس بات و docker-compose.yml
                اعمال می‌شود.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
              {validation.isValid
                ? 'پیکربندی معتبر'
                : `${Object.keys(validation.errors).length} خطای اعتبارسنجی`}
            </span>
          </div>

          <div className="divide-y divide-slate-200">
            {/* Section 1: GitHub Prerequisites */}
            <div className="p-6 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  ۰۱. مشخصات مخزن گیت‌هاب (GitHub)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  آدرس مخزنی که اسکریپت install.sh و سورس بات Stardown از آن کلون و بروزرسانی می‌شوند.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="githubUsername"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    نام کاربری گیت‌هاب
                  </label>
                  <input
                    id="githubUsername"
                    type="text"
                    dir="ltr"
                    value={config.githubUsername}
                    onChange={(e) => onChange('githubUsername', e.target.value)}
                    placeholder="your-username"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                      validation.errors.githubUsername ? 'border-red-500' : 'border-slate-300'
                    }`}
                  />
                  {validation.errors.githubUsername && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.githubUsername}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="repoName"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    نام مخزن (Repository)
                  </label>
                  <input
                    id="repoName"
                    type="text"
                    dir="ltr"
                    value={config.repoName}
                    onChange={(e) => onChange('repoName', e.target.value)}
                    placeholder="stardown"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                      validation.errors.repoName ? 'border-red-500' : 'border-slate-300'
                    }`}
                  />
                  {validation.errors.repoName && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.repoName}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="branch"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    شاخه (Branch)
                  </label>
                  <input
                    id="branch"
                    type="text"
                    dir="ltr"
                    value={config.branch}
                    onChange={(e) => onChange('branch', e.target.value)}
                    placeholder="main"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                      validation.errors.branch ? 'border-red-500' : 'border-slate-300'
                    }`}
                  />
                  {validation.errors.branch && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.branch}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <span className="text-xs font-medium text-slate-700">وضعیت نمایش مخزن در اسکریپت انتشار:</span>
                <div
                  className="inline-flex rounded-lg bg-slate-100 p-1"
                  role="group"
                  aria-label="وضعیت نمایش مخزن گیت‌هاب"
                >
                  {(
                    [
                      { value: 'public', label: 'عمومی (Public — نصب بدون توکن)' },
                      { value: 'private', label: 'خصوصی (Private — با PAT)' },
                    ] as Array<{ value: RepoVisibility; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChange('repoVisibility', opt.value)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        config.repoVisibility === opt.value
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Section 2: Telegram Prerequisites */}
            <div className="p-6 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  ۰۲. پیش‌نیازهای تلگرام (Telegram Bot API)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  اطلاعات اختیاری برای پیش‌تنظیم؛ اگر خالی بگذارید اسکریپت install.sh هنگام نصب آن‌ها
                  را تعاملی می‌پرسد.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="botToken"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    توکن بات تلگرام (از @BotFather)
                  </label>
                  <div className="relative">
                    <input
                      id="botToken"
                      type={showToken ? 'text' : 'password'}
                      dir="ltr"
                      value={config.botToken}
                      onChange={(e) => onChange('botToken', e.target.value)}
                      placeholder="1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                      className={`w-full rounded-lg border py-2 pr-3 pl-10 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                        validation.errors.botToken ? 'border-red-500' : 'border-slate-300'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((prev) => !prev)}
                      aria-label={showToken ? 'مخفی کردن توکن بات' : 'نمایش توکن بات'}
                      className="absolute inset-y-0 left-2 flex items-center text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {validation.errors.botToken && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.botToken}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="adminIds"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    آیدی عددی ادمین‌ها (با کاما جدا شود)
                  </label>
                  <input
                    id="adminIds"
                    type="text"
                    dir="ltr"
                    value={config.adminIds}
                    onChange={(e) => onChange('adminIds', e.target.value)}
                    placeholder="123456789, 987654321"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                      validation.errors.adminIds ? 'border-red-500' : 'border-slate-300'
                    }`}
                  />
                  {validation.errors.adminIds && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.adminIds}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    حالت سرور تلگرام و سقف حجم فایل
                  </span>
                  <div
                    className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                    role="group"
                    aria-label="حالت API تلگرام"
                  >
                    {(
                      [
                        { value: 'standard', label: 'استاندارد (تا ۵۰ MB)' },
                        { value: 'local_api', label: 'Local API (تا ۲ GB)' },
                      ] as Array<{ value: BotApiMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChange('botApiMode', opt.value)}
                        className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          config.botApiMode === opt.value
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    سیاست دسترسی کاربران
                  </span>
                  <div
                    className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                    role="group"
                    aria-label="سیاست دسترسی کاربران"
                  >
                    {(
                      [
                        { value: 'public', label: 'عمومی (همه کاربران)' },
                        { value: 'whitelist', label: 'خصوصی (لیست مجاز)' },
                      ] as Array<{ value: AccessPolicy; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChange('accessPolicy', opt.value)}
                        className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          config.accessPolicy === opt.value
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {config.botApiMode === 'local_api' && (
                <div className="grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="telegramApiId"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      TELEGRAM_API_ID (از my.telegram.org)
                    </label>
                    <input
                      id="telegramApiId"
                      type="text"
                      dir="ltr"
                      value={config.telegramApiId}
                      onChange={(e) => onChange('telegramApiId', e.target.value)}
                      placeholder="12345678"
                      className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                        validation.errors.telegramApiId ? 'border-red-500' : 'border-slate-300'
                      }`}
                    />
                    {validation.errors.telegramApiId && (
                      <p role="alert" className="mt-1 text-xs text-red-600">
                        {validation.errors.telegramApiId}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="telegramApiHash"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      TELEGRAM_API_HASH (۳۲ کاراکتر)
                    </label>
                    <input
                      id="telegramApiHash"
                      type="text"
                      dir="ltr"
                      value={config.telegramApiHash}
                      onChange={(e) => onChange('telegramApiHash', e.target.value)}
                      placeholder="0123456789abcdef0123456789abcdef"
                      className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                        validation.errors.telegramApiHash ? 'border-red-500' : 'border-slate-300'
                      }`}
                    />
                    {validation.errors.telegramApiHash && (
                      <p role="alert" className="mt-1 text-xs text-red-600">
                        {validation.errors.telegramApiHash}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="forceJoinChannel"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  کانال عضویت اجباری (اختیاری)
                </label>
                <input
                  id="forceJoinChannel"
                  type="text"
                  dir="ltr"
                  value={config.forceJoinChannel}
                  onChange={(e) => onChange('forceJoinChannel', e.target.value)}
                  placeholder="@stardown_news"
                  className={`w-full max-w-sm rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                    validation.errors.forceJoinChannel ? 'border-red-500' : 'border-slate-300'
                  }`}
                />
                {validation.errors.forceJoinChannel && (
                  <p role="alert" className="mt-1 text-xs text-red-600">
                    {validation.errors.forceJoinChannel}
                  </p>
                )}
              </div>
            </div>

            {/* Section 3: yt-dlp Engine Settings */}
            <div className="p-6 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  ۰۳. تنظیمات موتور دانلود yt-dlp
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  کیفیت پیش‌فرض، فرمت استخراج صوت، همزمانی، پروکسی و بروزرسانی خودکار از مخزن رسمی
                  yt-dlp.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="defaultQuality"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    کیفیت پیش‌فرض ویدئو
                  </label>
                  <select
                    id="defaultQuality"
                    value={config.defaultQuality}
                    onChange={(e) => onChange('defaultQuality', e.target.value as DefaultQuality)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
                  >
                    <option value="best">بهترین کیفیت موجود (Auto)</option>
                    <option value="1080">1080p Full HD</option>
                    <option value="720">720p HD</option>
                    <option value="480">480p کم‌حجم</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="audioFormat"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    فرمت استخراج صوت
                  </label>
                  <select
                    id="audioFormat"
                    value={config.audioFormat}
                    onChange={(e) => onChange('audioFormat', e.target.value as AudioFormat)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
                  >
                    <option value="mp3">MP3 (320kbps)</option>
                    <option value="m4a">M4A (AAC)</option>
                    <option value="opus">Opus (فشرده باکیفیت)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="maxConcurrentDownloads"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    حداکثر دانلود همزمان
                  </label>
                  <input
                    id="maxConcurrentDownloads"
                    type="number"
                    min={1}
                    max={12}
                    value={config.maxConcurrentDownloads}
                    onChange={(e) =>
                      onChange('maxConcurrentDownloads', Number(e.target.value) || 1)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="proxyUrl"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    پروکسی تلگرام / عمومی (PROXY_URL — اختیاری)
                  </label>
                  <input
                    id="proxyUrl"
                    type="text"
                    dir="ltr"
                    value={config.proxyUrl}
                    onChange={(e) => onChange('proxyUrl', e.target.value)}
                    placeholder="socks5://127.0.0.1:1080"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                      validation.errors.proxyUrl ? 'border-red-500' : 'border-slate-300'
                    }`}
                  />
                  {validation.errors.proxyUrl && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.proxyUrl}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="ytdlpProxyUrl"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    پروکسی اختصاصی yt-dlp (YTDLP_PROXY_URL — اختیاری)
                  </label>
                  <input
                    id="ytdlpProxyUrl"
                    type="text"
                    dir="ltr"
                    value={config.ytdlpProxyUrl}
                    onChange={(e) => onChange('ytdlpProxyUrl', e.target.value)}
                    placeholder="socks5://127.0.0.1:40000 (یا direct)"
                    className={`w-full rounded-lg border px-3 py-2 text-sm font-mono text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600 ${
                      validation.errors.ytdlpProxyUrl ? 'border-red-500' : 'border-slate-300'
                    }`}
                  />
                  {validation.errors.ytdlpProxyUrl ? (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {validation.errors.ytdlpProxyUrl}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      خالی = استفاده از پروکسی عمومی · مقدار <code dir="ltr" className="font-mono">direct</code> = دانلود مستقیم بدون پروکسی
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 pt-1">
                <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.enableCookies}
                    onChange={(e) => onChange('enableCookies', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                  />
                  <span>
                    پشتیبانی از فایل <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">cookies.txt</code> برای دانلود استوری اینستاگرام و ویدئوهای محدود یوتیوب
                  </span>
                </label>

                <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.autoUpdateYtDlp}
                    onChange={(e) => onChange('autoUpdateYtDlp', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                  />
                  <span>
                    تنظیم Cron روزانه برای آپدیت خودکار <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">yt-dlp</code> از مخزن گیت‌هاب
                  </span>
                </label>

                <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.includeSecretsInEnv}
                    onChange={(e) => onChange('includeSecretsInEnv', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                  />
                  <span>
                    درج توکن تلگرام واردشده داخل فایل <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">.env.example</code> (برای مخزن Public خاموش بگذارید)
                  </span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Right Side Column: Prerequisites Checklist & Warnings (4 cols) */}
        <div className="xl:col-span-4 space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">چک‌لیست پیش‌نیازها</h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {completedCount} / {PREREQUISITE_ITEMS.length}
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {PREREQUISITE_ITEMS.map((item) => {
                const isDone = Boolean(checkedIds[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleChecklist(item.id)}
                    aria-pressed={isDone}
                    className="w-full px-5 py-3.5 text-right transition-colors hover:bg-slate-50 flex items-start gap-3 cursor-pointer"
                  >
                    <span className="mt-0.5 text-slate-400 shrink-0">
                      {isDone ? (
                        <CheckSquare className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Square className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs font-semibold ${
                          isDone ? 'text-slate-400 line-through' : 'text-slate-800'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {item.group} · {item.guide}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-slate-200 p-4">
              <button
                type="button"
                onClick={onOpenSimulator}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 cursor-pointer"
              >
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تست تعاملی نصاب و پیش‌نمایش بات تلگرام</span>
              </button>
            </div>
          </section>

          {validation.warnings.length > 0 && (
            <section
              aria-label="یادداشت‌های پیکربندی"
              className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 space-y-2.5"
            >
              <div className="flex items-center gap-2 text-amber-900">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <h3 className="text-xs font-semibold">نکات قبل از اجرا</h3>
              </div>
              <ul className="space-y-1.5 text-xs leading-5 text-amber-900/90 list-disc pr-4">
                {validation.warnings.map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
