const BROWSERS: Array<[RegExp, string]> = [
  [/Firefox\/(\d+)/i, "Firefox"],
  [/Edg(?:e|A|iOS)?\/(\d+)/i, "Edge"],
  [/(?:Chrome|CriOS|Chromium)\/(\d+)/i, "Chrome"],
  [/Version\/\d+.*Safari\//i, "Safari"],
];

const OSES: Array<[RegExp, string]> = [
  [/iPhone|iPad|iPod/i, "iOS"],
  [/Android/i, "Android"],
  [/Mac OS X|Macintosh/i, "macOS"],
  [/Windows NT/i, "Windows"],
  [/Linux|X11/i, "Linux"],
];

/** The label for a User-Agent that names no browser and no system it knows. */
export const UNKNOWN_DEVICE = "Unknown device";

export function deriveUaLabel(userAgent: string | undefined | null): string | null {
  if (!userAgent) return null;
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1];
  const os = OSES.find(([re]) => re.test(userAgent))?.[1];
  if (!browser && !os) return UNKNOWN_DEVICE;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? UNKNOWN_DEVICE;
}
