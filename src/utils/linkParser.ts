export type PlatformCategory = 'video' | 'social' | 'audio' | 'iranian' | 'direct';

export interface SupportedPlatform {
  id: string;
  name: string;
  persianName: string;
  category: PlatformCategory;
  domains: string[];
  cookiesRecommended: boolean;
  requiresFfmpeg: boolean;
  maxQuality: string;
  formats: string[];
  note: string;
}

export interface ParsedMediaFormat {
  id: string;
  label: string;
  container: 'MP4' | 'MP3' | 'M4A' | 'JPG';
  sizeMb: number;
  kind: 'video' | 'audio' | 'thumbnail';
}

export interface ParsedLinkPreview {
  valid: boolean;
  error?: string;
  url: string;
  platform: SupportedPlatform;
  title: string;
  uploader: string;
  duration: string;
  formats: ParsedMediaFormat[];
}

export const SUPPORTED_PLATFORMS: SupportedPlatform[] = [
  {
    id: 'youtube',
    name: 'YouTube & Shorts',
    persianName: 'یوتیوب و شورتس',
    category: 'video',
    domains: ['youtube.com', 'youtu.be', 'music.youtube.com'],
    cookiesRecommended: true,
    requiresFfmpeg: true,
    maxQuality: '4K / 1080p60',
    formats: ['MP4', 'WEBM', 'MP3', 'M4A'],
    note: 'ادغام خودکار صدا و تصویر با FFmpeg؛ پشتیبانی از پلی‌لیست، زیرنویس و کاور.',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    persianName: 'اینستاگرام (ریلز، پست، استوری)',
    category: 'social',
    domains: ['instagram.com', 'instagr.am', 'ddinstagram.com', 'kkinstagram.com'],
    cookiesRecommended: true,
    requiresFfmpeg: true,
    maxQuality: '1080p HD',
    formats: ['MP4', 'MP3', 'JPG'],
    note: 'پشتیبانی خودکار از لینک‌های ddinstagram/kkinstagram؛ برای استوری cookies.txt توصیه می‌شود.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    persianName: 'تیک‌تاک (بدون واترمارک)',
    category: 'social',
    domains: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com', 'vxtiktok.com'],
    cookiesRecommended: false,
    requiresFfmpeg: false,
    maxQuality: '1080p No-Watermark',
    formats: ['MP4', 'MP3'],
    note: 'دانلود مستقیم نسخه بدون واترمارک به همراه استخراج موزیک پس‌زمینه.',
  },
  {
    id: 'twitter',
    name: 'X (Twitter)',
    persianName: 'ایکس / توییتر',
    category: 'social',
    domains: ['x.com', 'twitter.com', 't.co', 'fxtwitter.com', 'vxtwitter.com', 'fixupx.com'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '1080p',
    formats: ['MP4', 'MP3'],
    note: 'تبدیل خودکار لینک‌های fxtwitter/vxtwitter/fixupx به x.com و دانلود ویدئو و گیف.',
  },
  {
    id: 'aparat',
    name: 'Aparat',
    persianName: 'آپارات',
    category: 'iranian',
    domains: ['aparat.com'],
    cookiesRecommended: false,
    requiresFfmpeg: false,
    maxQuality: '1080p',
    formats: ['MP4', 'MP3'],
    note: 'پشتیبانی بومی در yt-dlp بدون نیاز به کوکی یا تنظیم اضافه.',
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    persianName: 'ساندکلود',
    category: 'audio',
    domains: ['soundcloud.com', 'on.soundcloud.com'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '320kbps MP3',
    formats: ['MP3', 'M4A', 'OPUS'],
    note: 'تگ‌گذاری خودکار متادیتا، نام خواننده و کاور آلبوم روی فایل صوتی.',
  },
  {
    id: 'reddit',
    name: 'Reddit',
    persianName: 'ردیت',
    category: 'social',
    domains: ['reddit.com', 'redd.it', 'v.redd.it'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '1080p + Audio',
    formats: ['MP4', 'MP3'],
    note: 'ادغام خودکار استریم جداگانه صدا و تصویر ردیت با FFmpeg.',
  },
  {
    id: 'pinterest',
    name: 'Pinterest',
    persianName: 'پینترست',
    category: 'social',
    domains: ['pinterest.com', 'pin.it'],
    cookiesRecommended: false,
    requiresFfmpeg: false,
    maxQuality: '1080p',
    formats: ['MP4'],
    note: 'دانلود ویدئو پین‌ها و ریلزهای پینترست با لینک کوتاه یا کامل.',
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    persianName: 'ویمیو',
    category: 'video',
    domains: ['vimeo.com', 'player.vimeo.com'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '4K / 1080p',
    formats: ['MP4', 'MP3'],
    note: 'پشتیبانی کامل از استریم‌های DASH و HLS.',
  },
  {
    id: 'facebook',
    name: 'Facebook & Watch',
    persianName: 'فیسبوک و ریلز',
    category: 'social',
    domains: ['facebook.com', 'fb.watch'],
    cookiesRecommended: true,
    requiresFfmpeg: true,
    maxQuality: '1080p',
    formats: ['MP4', 'MP3'],
    note: 'دانلود ویدئوهای عمومی و ریلز؛ برای صفحات خصوصی از cookies.txt استفاده کنید.',
  },
  {
    id: 'twitch',
    name: 'Twitch Clips & VOD',
    persianName: 'توییچ (کلیپ و بازپخش)',
    category: 'video',
    domains: ['twitch.tv', 'clips.twitch.tv'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '1080p60',
    formats: ['MP4', 'MP3'],
    note: 'دانلود کلیپ‌ها و ویدئوهای ضبط‌شده استریمرها.',
  },
  {
    id: 'threads',
    name: 'Threads & Bluesky',
    persianName: 'تردز و بلواسکای',
    category: 'social',
    domains: ['threads.net', 'threads.com', 'bsky.app'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '1080p',
    formats: ['MP4', 'JPG'],
    note: 'دانلود سریع ویدئوها و کلیپ‌های منتشرشده در تردز و بلواسکای.',
  },
  {
    id: 'namasha',
    name: 'Namasha & Telewebion',
    persianName: 'نماشا و پلتفرم‌های HLS ایرانی',
    category: 'iranian',
    domains: ['namasha.com', 'telewebion.com'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: '1080p',
    formats: ['MP4'],
    note: 'استخراج مستقیم لینک ویدئو یا جریان m3u8 توسط اکسترکتور عمومی yt-dlp.',
  },
  {
    id: 'direct',
    name: 'Direct Links & HLS/M3U8',
    persianName: 'لینک مستقیم ویدئو و استریم M3U8',
    category: 'direct',
    domains: ['.mp4', '.m3u8', '.mp3', '.webm'],
    cookiesRecommended: false,
    requiresFfmpeg: true,
    maxQuality: 'Original Source',
    formats: ['MP4', 'MP3', 'M4A'],
    note: 'پشتیبانی از بیش از ۱۰۰۰ سایت و هر لینک مستقیم رسانه‌ای با موتور Generic yt-dlp.',
  },
];

export const SAMPLE_TEST_URLS: Array<{ label: string; url: string }> = [
  { label: 'یوتیوب', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
  { label: 'اینستاگرام ریلز', url: 'https://www.instagram.com/reel/C8xStarDownDemo/' },
  { label: 'آپارات', url: 'https://www.aparat.com/v/stardown99' },
  { label: 'ساندکلود', url: 'https://soundcloud.com/stardown/midnight-synth-mix' },
  { label: 'تیک‌تاک', url: 'https://www.tiktok.com/@creator/video/7392018472910' },
];

export function filterPlatforms(
  platforms: SupportedPlatform[],
  query: string,
  category: PlatformCategory | 'all'
): SupportedPlatform[] {
  const normalized = query.trim().toLowerCase();
  return platforms.filter((item) => {
    if (category !== 'all' && item.category !== category) {
      return false;
    }
    if (!normalized) {
      return true;
    }
    return (
      item.name.toLowerCase().includes(normalized) ||
      item.persianName.toLowerCase().includes(normalized) ||
      item.domains.some((d) => d.toLowerCase().includes(normalized)) ||
      item.note.toLowerCase().includes(normalized)
    );
  });
}

export function parseLinkForBotPreview(rawInput: string): ParsedLinkPreview {
  const trimmed = rawInput.trim();
  const fallbackPlatform = SUPPORTED_PLATFORMS[SUPPORTED_PLATFORMS.length - 1];

  if (!trimmed) {
    return {
      valid: false,
      error: 'لطفاً یک لینک معتبر ارسال کنید (با http:// یا https:// شروع شود).',
      url: trimmed,
      platform: fallbackPlatform,
      title: '',
      uploader: '',
      duration: '00:00',
      formats: [],
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('unsupported protocol');
    }
  } catch {
    return {
      valid: false,
      error: 'فرمت لینک معتبر نیست. نمونه صحیح: https://www.youtube.com/watch?v=...',
      url: trimmed,
      platform: fallbackPlatform,
      title: '',
      uploader: '',
      duration: '00:00',
      formats: [],
    };
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const matched =
    SUPPORTED_PLATFORMS.find((p) =>
      p.domains.some((d) => (d.startsWith('.') ? trimmed.toLowerCase().includes(d) : host === d || host.endsWith(`.${d}`)))
    ) ?? fallbackPlatform;

  if (matched.id === 'soundcloud') {
    return {
      valid: true,
      url: trimmed,
      platform: matched,
      title: 'Midnight Synthwave Session (Original Mix)',
      uploader: '@stardown_audio',
      duration: '04:18',
      formats: [
        { id: 'audio-mp3', label: 'صوت MP3 با کیفیت 320kbps', container: 'MP3', sizeMb: 9.8, kind: 'audio' },
        { id: 'audio-m4a', label: 'صوت M4A اصلی', container: 'M4A', sizeMb: 6.4, kind: 'audio' },
        { id: 'thumb', label: 'دانلود کاور اصلی', container: 'JPG', sizeMb: 0.4, kind: 'thumbnail' },
      ],
    };
  }

  const sampleTitleByPlatform: Record<string, { title: string; uploader: string; duration: string }> = {
    youtube: {
      title: 'آموزش جامع بهینه‌سازی سرور لینوکس و Docker در ۲۰ دقیقه',
      uploader: 'TechLab Studio',
      duration: '18:42',
    },
    instagram: {
      title: 'ریلز معماری مدرن و تایم‌لپس غروب تهران',
      uploader: '@urban.frames',
      duration: '00:47',
    },
    tiktok: {
      title: 'تکنیک‌های فیلم‌برداری سینمایی با موبایل بدون لرزش',
      uploader: '@cinema_tips',
      duration: '00:34',
    },
    aparat: {
      title: 'مستند کوتاه فناوری‌های ابری و شبکه‌های مدرن',
      uploader: 'آپارات تک',
      duration: '09:15',
    },
    twitter: {
      title: 'ویدئوی معرفی نسخه جدید موتور پردازش ویدئو',
      uploader: '@dev_updates',
      duration: '01:12',
    },
  };

  const meta = sampleTitleByPlatform[matched.id] ?? {
    title: `فایل رسانه‌ای استخراج‌شده از ${host}`,
    uploader: host,
    duration: '03:26',
  };

  return {
    valid: true,
    url: trimmed,
    platform: matched,
    title: meta.title,
    uploader: meta.uploader,
    duration: meta.duration,
    formats: [
      { id: 'v-1080', label: 'ویدئو 1080p Full HD', container: 'MP4', sizeMb: 38.4, kind: 'video' },
      { id: 'v-720', label: 'ویدئو 720p HD', container: 'MP4', sizeMb: 21.6, kind: 'video' },
      { id: 'v-480', label: 'ویدئو 480p کم‌حجم', container: 'MP4', sizeMb: 11.2, kind: 'video' },
      { id: 'audio-mp3', label: 'فقط صدا (MP3 320k)', container: 'MP3', sizeMb: 6.1, kind: 'audio' },
    ],
  };
}
