import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderCode,
  Globe,
  Menu,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import {
  DEFAULT_STARDOWN_CONFIG,
  StardownConfig,
  sanitizeSlug,
  validateStardownConfig,
} from './utils/stardownConfig';
import { generateStardownRepository } from './utils/repoGenerator';
import { buildZipArchive } from './utils/zipBuilder';
import { SetupWizardView } from './components/SetupWizardView';
import { RepoExplorerView } from './components/RepoExplorerView';
import { SimulatorView } from './components/SimulatorView';
import { PlatformsView } from './components/PlatformsView';

type ActiveSection = 'setup' | 'files' | 'simulator' | 'platforms';

const NAV_ITEMS: Array<{
  id: ActiveSection;
  label: string;
  breadcrumb: string;
  icon: typeof SlidersHorizontal;
}> = [
  {
    id: 'setup',
    label: 'نصب سریع و پیش‌نیازها',
    breadcrumb: 'نصب تک‌دستوره و پیش‌نیازها',
    icon: SlidersHorizontal,
  },
  {
    id: 'files',
    label: 'فایل‌های مخزن گیت‌هاب',
    breadcrumb: 'سورس‌کد مخزن (۱۴ فایل)',
    icon: FolderCode,
  },
  {
    id: 'simulator',
    label: 'شبیه‌ساز ترمینال و بات',
    breadcrumb: 'شبیه‌ساز نصاب و تلگرام',
    icon: Terminal,
  },
  {
    id: 'platforms',
    label: 'پلتفرم‌های پشتیبانی‌شده',
    breadcrumb: 'لیست سایت‌های yt-dlp',
    icon: Globe,
  },
];

export default function App() {
  const [config, setConfig] = useState<StardownConfig>(DEFAULT_STARDOWN_CONFIG);
  const [activeSection, setActiveSection] = useState<ActiveSection>('setup');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const validation = useMemo(() => validateStardownConfig(config), [config]);
  const repoFiles = useMemo(() => generateStardownRepository(config), [config]);

  const handleConfigChange = <K extends keyof StardownConfig>(
    key: K,
    value: StardownConfig[K]
  ) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const handleDownloadZip = () => {
    const folder = sanitizeSlug(config.repoName, 'stardown');
    const zipBytes = buildZipArchive(
      repoFiles.map((file) => ({
        path: `${folder}/${file.path}`,
        content: file.content,
        executable: file.executable,
      }))
    );

    const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${folder}-github-repo.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setDownloadNotice(
      `فایل ${folder}-github-repo.zip شامل ${repoFiles.length} فایل آماده انتشار دانلود شد.`
    );
    window.setTimeout(() => setDownloadNotice(null), 5000);
  };

  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  const handleSelectSection = (id: ActiveSection) => {
    setActiveSection(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:border-l lg:border-slate-200 lg:bg-white lg:shrink-0">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span
            dir="ltr"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Stardown
          </span>
        </div>

        <nav aria-label="منوی اصلی Stardown" className="flex-1 p-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-sky-50 text-sky-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-sky-600' : 'text-slate-400'}`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-2 text-xs text-slate-500">
          <p className="font-medium text-slate-700">موتور دانلودر</p>
          <a
            href="https://github.com/yt-dlp/yt-dlp"
            target="_blank"
            rel="noreferrer"
            dir="ltr"
            className="block font-mono text-sky-700 hover:underline truncate"
          >
            github.com/yt-dlp/yt-dlp
          </a>
          <p className="text-[11px] leading-5 text-slate-500">
            ساختار آماده برای Ubuntu، Debian، CentOS و Docker
          </p>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="relative w-72 max-w-[85vw] bg-white border-l border-slate-200 flex flex-col shadow-xl">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span
                dir="ltr"
                className="text-base font-bold text-slate-900"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Stardown
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="بستن منو"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="منوی موبایل Stardown" className="p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSection(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-sky-50 text-sky-900'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
          <button
            type="button"
            aria-label="بستن پس‌زمینه منو"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-slate-900/30"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Contract: Breadcrumb on start, 1 Primary Action on end */}
        <header className="h-14 lg:h-16 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="باز کردن منوی ناوبری"
              className="lg:hidden p-2 -mr-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>

            <nav aria-label="مسیر صفحه" className="flex items-center gap-2 text-sm min-w-0">
              <span
                dir="ltr"
                className="font-semibold text-slate-900 whitespace-nowrap shrink-0"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Stardown
              </span>
              <span className="text-slate-300 shrink-0" aria-hidden="true">
                /
              </span>
              <span className="text-slate-600 truncate">{currentNav.breadcrumb}</span>
            </nav>
          </div>

          <button
            type="button"
            onClick={handleDownloadZip}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>دانلود پکیج گیت‌هاب</span>
          </button>
        </header>

        {/* Download feedback banner */}
        {downloadNotice && (
          <div
            role="status"
            className="bg-emerald-50 border-b border-emerald-200 px-4 lg:px-8 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>{downloadNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setDownloadNotice(null)}
              aria-label="بستن اعلان دانلود"
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1280px] w-full mx-auto">
          {activeSection === 'setup' && (
            <SetupWizardView
              config={config}
              validation={validation}
              onChange={handleConfigChange}
              onDownloadZip={handleDownloadZip}
              onOpenFiles={() => handleSelectSection('files')}
              onOpenSimulator={() => handleSelectSection('simulator')}
            />
          )}

          {activeSection === 'files' && (
            <RepoExplorerView
              files={repoFiles}
              repoName={config.repoName}
              onDownloadZip={handleDownloadZip}
            />
          )}

          {activeSection === 'simulator' && <SimulatorView config={config} />}

          {activeSection === 'platforms' && <PlatformsView />}
        </main>
      </div>
    </div>
  );
}
