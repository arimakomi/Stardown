import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import {
  PlatformCategory,
  SUPPORTED_PLATFORMS,
  filterPlatforms,
} from '../utils/linkParser';

const CATEGORIES: Array<{ id: PlatformCategory | 'all'; label: string }> = [
  { id: 'all', label: 'همه پلتفرم‌ها' },
  { id: 'video', label: 'ویدئو' },
  { id: 'social', label: 'شبکه‌های اجتماعی' },
  { id: 'audio', label: 'صوت و پادکست' },
  { id: 'iranian', label: 'پلتفرم‌های ایرانی' },
  { id: 'direct', label: 'لینک مستقیم' },
];

export function PlatformsView() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<PlatformCategory | 'all'>('all');

  const filtered = useMemo(
    () => filterPlatforms(SUPPORTED_PLATFORMS, query, category),
    [query, category]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            پلتفرم‌های پشتیبانی‌شده توسط Stardown و yt-dlp
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            علاوه بر پلتفرم‌های پرتقاضای زیر، موتور{' '}
            <span dir="ltr" className="font-mono text-slate-700">
              yt-dlp/yt-dlp
            </span>{' '}
            به‌صورت بومی بیش از ۱۰۰۰ سایت و استریم مستقیم HLS/M3U8 را پشتیبانی می‌کند.
          </p>
        </div>
        <p className="text-xs font-mono tabular-nums text-slate-500">
          نمایش {filtered.length} از {SUPPORTED_PLATFORMS.length} دسته اصلی
        </p>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search
            className="pointer-events-none absolute inset-y-0 right-3 my-auto h-4 w-4 text-slate-400"
            aria-hidden="true"
          />
          <label htmlFor="platformSearch" className="sr-only">
            جستجو در نام سایت یا دامنه
          </label>
          <input
            id="platformSearch"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجوی پلتفرم یا دامنه (مثلاً آپارات، youtube، mp3)..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-9 pl-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
          />
        </div>

        <div
          className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
          role="group"
          aria-label="فیلتر دسته‌بندی پلتفرم‌ها"
        >
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                category === cat.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-800">
              موردی مطابق با جستجوی شما در جدول پرتقاضا یافت نشد.
            </p>
            <p className="text-xs text-slate-500">
              توجه: حتی اگر نام سایتی در این جدول نباشد، موتور Generic در yt-dlp بسیاری از لینک‌های
              مستقیم ویدئو و صوت را به‌صورت خودکار تشخیص می‌دهد.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategory('all');
              }}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              پاک کردن فیلترها
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3">پلتفرم</th>
                  <th className="px-4 py-3">دامنه‌های اصلی</th>
                  <th className="px-4 py-3">حداکثر کیفیت</th>
                  <th className="px-4 py-3">فرمت خروجی</th>
                  <th className="px-4 py-3">پیش‌نیاز فنی</th>
                  <th className="px-4 py-3">توضیحات اجرایی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 align-top">
                      <div className="font-semibold text-slate-900 text-xs">{item.persianName}</div>
                      <div dir="ltr" className="font-mono text-[11px] text-slate-500 mt-0.5 text-right">
                        {item.name}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span dir="ltr" className="font-mono text-xs text-slate-600">
                        {item.domains.join(' · ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span dir="ltr" className="font-mono text-xs tabular-nums text-slate-800">
                        {item.maxQuality}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span dir="ltr" className="font-mono text-xs text-slate-600">
                        {item.formats.join(' / ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top text-xs text-slate-600 whitespace-nowrap">
                      {item.requiresFfmpeg ? 'FFmpeg' : 'مستقیم'}
                      {item.cookiesRecommended ? ' · کوکی اختیاری' : ''}
                    </td>
                    <td className="px-4 py-3 align-top text-xs leading-5 text-slate-600 max-w-sm">
                      {item.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
