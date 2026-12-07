import { useState } from 'react';
import { Download, FileCode2, FileText, Terminal } from 'lucide-react';
import { GeneratedRepoFile } from '../utils/repoGenerator';
import { CopyButton } from './CopyButton';

interface RepoExplorerViewProps {
  files: GeneratedRepoFile[];
  repoName: string;
  onDownloadZip: () => void;
}

function formatByteSize(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function RepoExplorerView({ files, repoName, onDownloadZip }: RepoExplorerViewProps) {
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path ?? 'install.sh');

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];
  const lines = activeFile ? activeFile.content.split('\n') : [];

  const handleDownloadSingleFile = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            سورس‌کد و فایل‌های مخزن {repoName || 'stardown'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {files.length} فایل آماده انتشار روی گیت‌هاب · هماهنگ با تنظیمات پیکربندی شما · بررسی‌شده با
            نحو استاندارد Bash و Python 3
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>دانلود کل مخزن (ZIP)</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* File Tree */}
        <aside
          aria-label="فهرست فایل‌های مخزن"
          className="lg:col-span-4 xl:col-span-3 rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-700">
            <span dir="ltr" className="font-mono">
              {repoName || 'stardown'}/
            </span>
            <span className="font-mono tabular-nums text-slate-400">{files.length} فایل</span>
          </div>

          <ul className="divide-y divide-slate-100">
            {files.map((file) => {
              const isSelected = activeFile?.path === file.path;
              const Icon = file.executable
                ? Terminal
                : file.language === 'python'
                ? FileCode2
                : FileText;

              return (
                <li key={file.path}>
                  <button
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`w-full px-4 py-3 text-right transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-sky-50 text-sky-900 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isSelected ? 'text-sky-600' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span dir="ltr" className="font-mono text-xs truncate">
                        {file.path}
                      </span>
                    </span>
                    <span dir="ltr" className="font-mono text-[11px] tabular-nums text-slate-400 shrink-0">
                      {formatByteSize(file.content)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Code Viewer */}
        {activeFile && (
          <section className="lg:col-span-8 xl:col-span-9 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <span dir="ltr" className="font-mono">
                    {activeFile.path}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-normal text-slate-500 tabular-nums">
                    {lines.length} خط
                  </span>
                  {activeFile.executable && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span dir="ltr" className="font-mono text-xs font-normal text-emerald-700">
                        chmod +x
                      </span>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{activeFile.summary}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadSingleFile}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>دانلود این فایل</span>
                </button>
                <CopyButton
                  text={activeFile.content}
                  label="کپی کد"
                  ariaLabel={`کپی محتوای فایل ${activeFile.path}`}
                />
              </div>
            </div>

            <div
              dir="ltr"
              data-testid="code-viewer-surface"
              className="bg-slate-950 text-slate-100 overflow-x-auto max-h-[620px] overflow-y-auto"
            >
              <table className="w-full border-collapse font-mono text-xs leading-6">
                <tbody>
                  {lines.map((line, idx) => (
                    <tr key={idx} className="hover:bg-slate-900/70">
                      <td className="w-12 select-none border-r border-slate-800/80 px-3 py-0 text-right text-slate-500 tabular-nums align-top">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-0 whitespace-pre text-slate-100">{line || ' '}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
