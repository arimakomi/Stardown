import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Play, RotateCcw, Send, StepForward, Terminal } from 'lucide-react';
import {
  StardownConfig,
  buildInstallCommand,
  getMaxFileSizeMb,
  sanitizeSlug,
} from '../utils/stardownConfig';
import {
  ParsedLinkPreview,
  ParsedMediaFormat,
  SAMPLE_TEST_URLS,
  parseLinkForBotPreview,
} from '../utils/linkParser';

interface SimulatorViewProps {
  config: StardownConfig;
}

interface TerminalLine {
  kind: 'cmd' | 'info' | 'ok' | 'prompt' | 'output';
  text: string;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  preview?: ParsedLinkPreview;
  downloading?: {
    format: ParsedMediaFormat;
    progress: number;
    done: boolean;
    exceededLimit?: boolean;
  };
}

function buildInstallSteps(config: StardownConfig): TerminalLine[][] {
  const user = sanitizeSlug(config.githubUsername, 'your-username');
  const repo = sanitizeSlug(config.repoName, 'stardown');
  const branch = config.branch.trim() || 'main';
  const maxMb = getMaxFileSizeMb(config.botApiMode);
  const maskedToken = config.botToken.trim()
    ? `${config.botToken.trim().slice(0, 10)}••••••••••••`
    : '7412985012:AAH••••••••••••';
  const adminIds = config.adminIds.trim() || '128492014';

  return [
    [
      { kind: 'cmd', text: `$ ${buildInstallCommand(config)}` },
      { kind: 'info', text: '[stardown] Checking root privileges & Linux distro (Ubuntu 24.04 LTS)...' },
      { kind: 'info', text: '[stardown] Installing python3, python3-venv, ffmpeg, aria2, git, curl, jq...' },
      { kind: 'ok', text: '[OK] System dependencies ready (Python 3.12.3, FFmpeg 6.1.1, aria2c 1.37).' },
    ],
    [
      { kind: 'info', text: '[stardown] Step 1/4 — GitHub Prerequisites' },
      { kind: 'prompt', text: `> GitHub username [${user}]: ${user}` },
      { kind: 'prompt', text: `> Repository name [${repo}]: ${repo}` },
      { kind: 'info', text: `[stardown] Cloning https://github.com/${user}/${repo}.git (${branch}) -> /opt/stardown` },
      { kind: 'ok', text: '[OK] Repository cloned into /opt/stardown.' },
    ],
    [
      { kind: 'info', text: '[stardown] Step 2/4 — Creating virtualenv & installing yt-dlp from GitHub' },
      { kind: 'output', text: '  pip install -r /opt/stardown/requirements.txt' },
      { kind: 'output', text: '  pip install --upgrade git+https://github.com/yt-dlp/yt-dlp.git' },
      { kind: 'ok', text: '[OK] yt-dlp (latest master) & python-telegram-bot installed.' },
    ],
    [
      { kind: 'info', text: '[stardown] Step 3/4 — Telegram Prerequisites' },
      { kind: 'prompt', text: `> BOT_TOKEN: ${maskedToken}` },
      { kind: 'ok', text: '[OK] Verified via Telegram getMe API -> @stardown_bot' },
      { kind: 'prompt', text: `> ADMIN_IDS: ${adminIds}` },
      {
        kind: 'prompt',
        text: `> Telegram API Mode: ${config.botApiMode} (Max ${maxMb} MB)`,
      },
      { kind: 'ok', text: '[OK] Written secure /opt/stardown/.env (chmod 600).' },
    ],
    [
      { kind: 'info', text: '[stardown] Step 4/4 — Creating systemd service & stardown CLI' },
      { kind: 'output', text: '  Created /etc/systemd/system/stardown.service' },
      { kind: 'output', text: '  Installed /usr/local/bin/stardown' },
      ...(config.autoUpdateYtDlp
        ? [{ kind: 'output' as const, text: '  Scheduled daily yt-dlp auto-updater in /etc/cron.daily/' }]
        : []),
      { kind: 'ok', text: '[OK] stardown.service is active (running). Installation complete!' },
    ],
  ];
}

export function SimulatorView({ config }: SimulatorViewProps) {
  const steps = useMemo(() => buildInstallSteps(config), [config]);
  const [stepIndex, setStepIndex] = useState<number>(1);
  const [cliLines, setCliLines] = useState<TerminalLine[]>([]);
  const [autoRunning, setAutoRunning] = useState(false);

  const [urlInput, setUrlInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: 'سلام! من بات Stardown هستم. هر لینکی از یوتیوب، اینستاگرام، آپارات، تیک‌تاک یا ساندکلود بفرستید تا کیفیت‌های قابل دانلود را استخراج کنم.',
    },
  ]);

  const timersRef = useRef<number[]>([]);
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const chatRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!autoRunning) return;
    if (stepIndex >= steps.length) {
      setAutoRunning(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIndex((prev) => Math.min(steps.length, prev + 1));
    }, 550);
    return () => window.clearTimeout(timer);
  }, [autoRunning, stepIndex, steps.length]);

  const visibleTerminalLines = useMemo(() => {
    const base = steps.slice(0, stepIndex).flat();
    return [...base, ...cliLines];
  }, [steps, stepIndex, cliLines]);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [visibleTerminalLines.length]);

  useEffect(() => {
    if (chatRef.current) {
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
    }
  }, [messages]);

  const handleResetTerminal = () => {
    setAutoRunning(false);
    setStepIndex(1);
    setCliLines([]);
  };

  const handleRunCliCommand = (
    cmd: 'doctor' | 'status' | 'test' | 'update' | 'proxy' | 'backup' | 'logs'
  ) => {
    setStepIndex(steps.length);
    setAutoRunning(false);
    const maxMb = getMaxFileSizeMb(config.botApiMode);

    const outputs: Record<typeof cmd, TerminalLine[]> = {
      doctor: [
        { kind: 'cmd', text: '$ stardown doctor' },
        { kind: 'info', text: '=== Stardown Health Diagnostics (doctor) ===' },
        { kind: 'ok', text: '[OK] Service stardown.service is active (running).' },
        { kind: 'ok', text: '[OK] Python 3.12.3 | yt-dlp 2026.12.01 | FFmpeg 6.1.1 | aria2c 16-conn' },
        { kind: 'ok', text: '[OK] .env permissions secure (600) | Free disk: 38G' },
        { kind: 'ok', text: '[OK] Telegram API getMe reachable (@stardown_bot) — 0 errors.' },
      ],
      status: [
        { kind: 'cmd', text: '$ stardown status' },
        { kind: 'ok', text: '● stardown.service - Stardown Telegram yt-dlp Downloader Bot' },
        { kind: 'output', text: `   Active: active (running) | API Mode: ${config.botApiMode} (${maxMb} MB)` },
        { kind: 'output', text: '   Memory: 46.2M | Python: /opt/stardown/.venv/bin/python' },
      ],
      test: [
        { kind: 'cmd', text: '$ stardown test https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        { kind: 'info', text: '[stardown] Testing link with yt-dlp & active proxy/cookies...' },
        { kind: 'output', text: 'Extractor: Youtube | Title: Sample HD Video | Duration: 03:33' },
        { kind: 'ok', text: '[OK] Link extraction verified cleanly.' },
      ],
      update: [
        { kind: 'cmd', text: '$ stardown update all' },
        { kind: 'info', text: 'Pulling latest Stardown & upgrading yt-dlp from GitHub...' },
        { kind: 'output', text: '  Refreshed /usr/local/bin/stardown from stardown-cli.sh' },
        { kind: 'ok', text: '[OK] yt-dlp updated & stardown.service restarted.' },
      ],
      proxy: [
        { kind: 'cmd', text: '$ stardown proxy socks5://127.0.0.1:1080' },
        { kind: 'ok', text: '[OK] PROXY_URL updated in /opt/stardown/.env (chmod 600).' },
        { kind: 'ok', text: '[OK] stardown.service restarted with active proxy.' },
      ],
      backup: [
        { kind: 'cmd', text: '$ stardown backup' },
        { kind: 'ok', text: '[OK] Created secure backup (chmod 600): /root/stardown-backups/stardown-backup.tar.gz' },
      ],
      logs: [
        { kind: 'cmd', text: '$ stardown logs errors' },
        { kind: 'output', text: '10:14:02 | INFO | stardown | Stardown bot is running (polling)' },
        { kind: 'output', text: '10:15:28 | INFO | stardown | Sent 1080p MP4 (21.6 MB) and cleaned temp dir' },
      ],
    };

    setCliLines((prev) => [...prev.slice(-10), ...outputs[cmd]]);
  };

  const submitBotUrl = (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;

    const parsed = parseLinkForBotPreview(trimmed);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: 'user',
      text: trimmed,
    };

    if (!parsed.valid) {
      setMessages((prev) => [
        ...prev,
        userMsg,
        {
          id: `b-${Date.now()}`,
          sender: 'bot',
          text: parsed.error || 'لینک معتبر نیست.',
        },
      ]);
      setUrlInput('');
      return;
    }

    const botMsg: ChatMessage = {
      id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: 'bot',
      text: `${parsed.title}\nمنبع: ${parsed.platform.persianName} · مدت: ${parsed.duration}`,
      preview: parsed,
    };

    setMessages((prev) => [...prev, userMsg, botMsg]);
    setUrlInput('');
  };

  const handleUrlFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitBotUrl(urlInput);
  };

  const handleSelectFormat = (messageId: string, format: ParsedMediaFormat) => {
    const maxMb = getMaxFileSizeMb(config.botApiMode);
    const exceeded = format.sizeMb > maxMb;

    const dlMsgId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setMessages((prev) => [
      ...prev,
      {
        id: dlMsgId,
        sender: 'bot',
        text: exceeded
          ? `حجم فایل (${format.sizeMb} MB) از سقف فعلی (${maxMb} MB) بیشتر است. حالت Local Bot API را فعال کنید یا کیفیت پایین‌تر بزنید.`
          : `در حال دانلود ${format.label} (${format.sizeMb} MB)...`,
        downloading: exceeded
          ? { format, progress: 0, done: true, exceededLimit: true }
          : { format, progress: 25, done: false },
      },
    ]);

    if (exceeded) return;

    const stages = [62, 100];
    stages.forEach((pct, index) => {
      const t = window.setTimeout(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === dlMsgId
              ? {
                  ...m,
                  text:
                    pct === 100
                      ? `فایل ${format.label} (${format.container} · ${format.sizeMb} MB) با موفقیت دانلود و به تلگرام ارسال شد.`
                      : `در حال دانلود ${format.label}...`,
                  downloading: {
                    format,
                    progress: pct,
                    done: pct === 100,
                  },
                }
              : m
          )
        );
      }, (index + 1) * 320);
      timersRef.current.push(t);
    });
  };

  const handleResetChat = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
    setMessages([
      {
        id: 'welcome-reset',
        sender: 'bot',
        text: 'گفتگو پاک‌سازی شد. یک لینک جدید بفرستید یا یکی از لینک‌های نمونه را انتخاب کنید.',
      },
    ]);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">شبیه‌ساز نصاب گیت‌هاب و بات تلگرام Stardown</h1>
        <p className="text-xs text-slate-500 mt-1">
          پیش از اجرا روی سرور، مراحل اسکریپت تک‌دستوره و نحوه استخراج لینک و انتخاب کیفیت در تلگرام
          را آزمایش کنید.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 items-stretch">
        {/* Column 1: Linux Installer Terminal */}
        <section className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ۰۱. ترمینال نصاب تک‌دستوره (install.sh)
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                مرحله {stepIndex} از {steps.length}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (stepIndex >= steps.length) {
                    setStepIndex(1);
                    setCliLines([]);
                  }
                  setAutoRunning(true);
                }}
                disabled={autoRunning}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>اجرای خودکار نصب</span>
              </button>
              <button
                type="button"
                onClick={() => setStepIndex((prev) => Math.min(steps.length, prev + 1))}
                disabled={stepIndex >= steps.length}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
                <span>گام بعد</span>
              </button>
              <button
                type="button"
                onClick={handleResetTerminal}
                aria-label="بازنشانی ترمینال نصب"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            ref={terminalRef}
            dir="ltr"
            data-testid="installer-terminal-output"
            className="flex-1 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-200 min-h-[340px] max-h-[420px] overflow-y-auto space-y-1"
          >
            {visibleTerminalLines.map((line, i) => {
              const colorClass =
                line.kind === 'cmd'
                  ? 'text-sky-300 font-semibold'
                  : line.kind === 'ok'
                  ? 'text-emerald-400'
                  : line.kind === 'prompt'
                  ? 'text-amber-300'
                  : line.kind === 'info'
                  ? 'text-slate-100'
                  : 'text-slate-400';

              return (
                <div key={i} className={`break-all ${colorClass}`}>
                  {line.text}
                </div>
              );
            })}
          </div>

          {/* CLI Command Test Bar */}
          <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>تست دستورات CLI پس از نصب:</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5" dir="ltr">
              {(['doctor', 'status', 'test', 'proxy', 'backup', 'update', 'logs'] as const).map(
                (cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => handleRunCliCommand(cmd)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                  >
                    stardown {cmd}
                  </button>
                )
              )}
            </div>
          </div>
        </section>

        {/* Column 2: Interactive Telegram Bot Preview */}
        <section className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ۰۲. پیش‌نمایش گفتگوی بات تلگرام (@stardown_bot)
              </h2>
              <p className="text-xs text-slate-500">
                حالت فعلی: {config.botApiMode === 'local_api' ? 'Local API (۲ گیگابایت)' : 'استاندارد (۵۰ مگابایت)'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetChat}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              پاک کردن گفتگو
            </button>
          </div>

          {/* Sample URL quick buttons */}
          <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 ml-1">لینک نمونه:</span>
            {SAMPLE_TEST_URLS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                onClick={() => submitBotUrl(sample.url)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-sky-300 hover:text-sky-700 whitespace-nowrap cursor-pointer"
              >
                {sample.label}
              </button>
            ))}
          </div>

          {/* Chat Transcript */}
          <div
            ref={chatRef}
            data-testid="telegram-chat-transcript"
            className="flex-1 bg-slate-50 p-4 space-y-3 min-h-[300px] max-h-[380px] overflow-y-auto"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.sender === 'user' ? 'justify-start' : 'justify-end'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-4 py-3 text-xs leading-6 ${
                    msg.sender === 'user'
                      ? 'bg-sky-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-800'
                  }`}
                >
                  <p
                    dir={msg.sender === 'user' ? 'ltr' : 'rtl'}
                    className={`whitespace-pre-line break-all ${
                      msg.sender === 'user' ? 'font-mono text-[11px]' : ''
                    }`}
                  >
                    {msg.text}
                  </p>

                  {msg.preview && (
                    <div className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {msg.preview.formats.map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => handleSelectFormat(msg.id, fmt)}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-right text-xs font-medium text-slate-800 hover:border-sky-500 hover:bg-sky-50 hover:text-sky-900 transition-colors cursor-pointer flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{fmt.label}</span>
                          <span dir="ltr" className="font-mono text-[11px] tabular-nums text-slate-500 shrink-0">
                            {fmt.sizeMb} MB
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.downloading && !msg.downloading.exceededLimit && (
                    <div className="mt-2.5 space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            msg.downloading.done ? 'bg-emerald-600' : 'bg-sky-600'
                          }`}
                          style={{ width: `${msg.downloading.progress}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                        <span>{msg.downloading.done ? 'تکمیل و ارسال شد' : 'در حال دریافت فایل...'}</span>
                        <span>{msg.downloading.progress}%</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={handleUrlFormSubmit}
            className="border-t border-slate-200 bg-white p-3 flex items-center gap-2"
          >
            <label htmlFor="botPreviewUrl" className="sr-only">
              ارسال لینک آزمایشی به بات Stardown
            </label>
            <input
              id="botPreviewUrl"
              type="text"
              dir="ltr"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>ارسال لینک</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
