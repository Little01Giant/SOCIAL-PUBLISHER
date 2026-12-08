/** Pure helpers for importing the posting-schedule CSV: parsing, caption cleanup and row selection. */

const PLACE_TAGS: Readonly<Record<string, string>> = {
  bali: 'Бали',
  bangkok: 'Бангкок',
  beijing: 'Бээжин',
  cebu: 'Себу',
  china: 'Хятад',
  chongqing: 'Чунцин',
  danang: 'Дананг',
  guangzhou: 'Гуанжоу',
  hainan: 'Хайнань',
  hanoi: 'Ханой',
  hochiminh: 'ХоШиМин',
  hohhot: 'ХөхХот',
  hongkong: 'Хонконг',
  indonesia: 'Индонез',
  jakarta: 'Жакарта',
  japan: 'Япон',
  korea: 'Солонгос',
  losangeles: 'ЛосАнжелес',
  manila: 'Манила',
  philippines: 'Филиппин',
  phuket: 'Пукет',
  phuquoc: 'Фукуок',
  seoul: 'Сөүл',
  shanghai: 'Шанхай',
  singapore: 'Сингапур',
  taipei: 'Тайбэй',
  taiwan: 'Тайвань',
  thailand: 'Тайланд',
  tokyo: 'Токио',
  usa: 'АНУ',
  vietnam: 'Вьетнам',
};
const MAX_HASHTAGS = 5;
const FILL_TAGS = ['АяллынЗардал', 'АяллааТөлөвлө', 'Travel'];
const HASHTAG_LINE = /^\s*(#[\p{L}\p{M}\p{N}_]+\s*)+$/u;

/** RFC 4180 CSV (quoted fields may hold commas, quotes and newlines) into one object per row. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  for (let i = 0; i < source.length; i += 1) {
    const char = source.charAt(i);
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (source.charAt(i + 1) === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',' || char === '\n') {
      row.push(field);
      field = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    rows.push([...row, field]);
  }
  const [header = [], ...body] = rows;
  return body.map((cells) => Object.fromEntries(header.map((name, index) => [name, cells[index] ?? ''])));
}

/** The file name without folders, in one Unicode form so CSV and Drive names compare equal. */
export function baseName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? '').normalize('NFC').trim();
}

/** At most five hashtags, taken from the places named in the video's file name. */
export function hashtagsFor(fileName: string): string[] {
  const words = baseName(fileName).toLowerCase().replace(/\.mp4$/, '').split('_');
  const places = words.flatMap((word) => PLACE_TAGS[word] ?? []);
  const own = /анги/.test(fileName) ? ['3DТүүх', 'Монгол'] : places;
  return [...new Set(['GoAylal', 'Аялал', ...own, ...FILL_TAGS])].slice(0, MAX_HASHTAGS).map((tag) => `#${tag}`);
}

/** Removes Markdown bold (Instagram shows the asterisks) and replaces the trailing hashtag block. */
export function cleanCaption(description: string, fileName: string): string {
  const lines = description.replace(/\r\n/g, '\n').replace(/\*\*/g, '').trim().split('\n');
  while (lines.length > 0 && (HASHTAG_LINE.test(lines.at(-1) ?? '') || (lines.at(-1) ?? '').trim() === '')) {
    lines.pop();
  }
  return `${lines.join('\n')}\n\n${hashtagsFor(fileName).join(' ')}`;
}

export interface PlannedReel {
  readonly fileName: string;
  readonly caption: string;
  /** Asia/Ulaanbaatar wall-clock time, as the API expects it. */
  readonly scheduledAt: string;
}

export interface ImportPlan {
  readonly reels: PlannedReel[];
  readonly past: number;
  readonly problems: string[];
}

/** Turns schedule rows into future posts; descriptions missing there come from the fallback CSV. */
export function planImport(
  schedule: Record<string, string>[],
  descriptions: Record<string, string>[],
  now: Date,
): ImportPlan {
  const fallback = new Map(
    descriptions.map((row) => [baseName(row['Файлын зам (Relative)'] ?? ''), row['Facebook Description'] ?? '']),
  );
  const reels: PlannedReel[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let past = 0;
  for (const row of schedule) {
    const fileName = baseName(row['Файл'] ?? '');
    const scheduledAt = `${row['Огноо'] ?? ''}T${row['Цаг (УБ)'] ?? ''}`;
    const time = Date.parse(`${scheduledAt}:00+08:00`);
    const description = (row['Description'] ?? '').trim() || (fallback.get(fileName) ?? '').trim();
    if (!fileName || Number.isNaN(time)) {
      problems.push(`Буруу мөр: ${fileName || '(файлгүй)'} ${scheduledAt}`);
    } else if (time <= now.getTime()) {
      past += 1;
    } else if (!description) {
      problems.push(`Description алга: ${fileName}`);
    } else if (seen.has(fileName)) {
      problems.push(`Файл хоёр удаа товлогдсон: ${fileName}`);
    } else {
      seen.add(fileName);
      reels.push({ fileName, caption: cleanCaption(description, fileName), scheduledAt });
    }
  }
  return { reels, past, problems };
}

/** Instagram allows at most five hashtags: keeps the first five and drops the rest. */
export function capHashtags(caption: string, max = MAX_HASHTAGS): string {
  let seen = 0;
  return caption
    .replace(/[ ]?#[\p{L}\p{M}\p{N}_]+/gu, (tag) => (++seen <= max ? tag : ''))
    .replace(/[ \t]+$/gm, '')
    .trimEnd();
}

/**
 * hymd.mn schedule (`date,time_UB,file,caption`): the caption is already final, so only the hashtag count is capped.
 * Rows in the past or without a file are skipped like in {@link planImport}.
 */
export function planHymdImport(schedule: Record<string, string>[], now: Date): ImportPlan {
  const reels: PlannedReel[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let past = 0;
  for (const row of schedule) {
    const fileName = baseName(row['file'] ?? '');
    const scheduledAt = `${row['date'] ?? ''}T${row['time_UB'] ?? ''}`;
    const time = Date.parse(`${scheduledAt}:00+08:00`);
    const caption = capHashtags((row['caption'] ?? '').replace(/\r\n/g, '\n').trim());
    if (!fileName || Number.isNaN(time)) {
      problems.push(`Буруу мөр: ${fileName || '(файлгүй)'} ${scheduledAt}`);
    } else if (time <= now.getTime()) {
      past += 1;
    } else if (!caption) {
      problems.push(`Caption алга: ${fileName}`);
    } else if (seen.has(fileName)) {
      problems.push(`Файл хоёр удаа товлогдсон: ${fileName}`);
    } else {
      seen.add(fileName);
      reels.push({ fileName, caption, scheduledAt });
    }
  }
  return { reels, past, problems };
}
