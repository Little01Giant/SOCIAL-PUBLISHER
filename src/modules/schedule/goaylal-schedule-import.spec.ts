import { cleanCaption, hashtagsFor, parseCsv, planImport } from './goaylal-schedule-import.js';

describe('schedule import', () => {
  it('parses quoted fields with commas, quotes and newlines', () => {
    expect(parseCsv('﻿a,b\r\n1,"x, ""y""\r\nz"\r\n')).toEqual([{ a: '1', b: 'x, "y"\nz' }]);
  });

  it('drops bold markers and keeps five hashtags that match the video', () => {
    const caption = cleanCaption('**Гарчиг**\nМөр\n\n#Бээжин #Шанхай #GoAyalal', 'bangkok.mp4');
    expect(caption).toBe('Гарчиг\nМөр\n\n#GoAylal #Аялал #Бангкок #АяллынЗардал #АяллааТөлөвлө');
    expect(hashtagsFor('zagvar7_quiz_hainan_vs_phuket.mp4')).toEqual(['#GoAylal', '#Аялал', '#Хайнань', '#Пукет', '#АяллынЗардал']);
    expect(hashtagsFor('01 - 1-р анги.mp4')).toContain('#3DТүүх');
  });

  it('skips past rows and fills a missing description from the fallback file', () => {
    const row = (date: string, file: string, description: string): Record<string, string> => ({
      Огноо: date,
      'Цаг (УБ)': '12:00',
      Файл: file,
      Description: description,
    });
    const plan = planImport(
      [row('2026-12-05', 'a.mp4', 'old'), row('2026-12-06', '3D stories\\b.mp4', '')],
      [{ 'Файлын зам (Relative)': '3D stories\\b.mp4', 'Facebook Description': 'from fallback' }],
      new Date('2026-12-05T12:00:00Z'),
    );
    expect(plan.past).toBe(1);
    expect(plan.reels).toHaveLength(1);
    expect(plan.reels[0]).toMatchObject({ fileName: 'b.mp4', scheduledAt: '2026-12-06T12:00' });
    expect(plan.reels[0]?.caption).toContain('from fallback');
  });
});

describe('planHymdImport', () => {
  it('keeps the final caption but caps hashtags at five and skips past rows', async () => {
    const { planHymdImport } = await import('./goaylal-schedule-import.js');
    const caption = 'https://hymd.mn/\nPRIUS\n#A #B #C #D #E #F #G';
    const plan = planHymdImport(
      [
        { date: '2099-01-01', time_UB: '09:00', file: 'x.mp4', caption },
        { date: '2000-01-01', time_UB: '09:00', file: 'old.mp4', caption },
      ],
      new Date('2026-12-08T00:00:00Z'),
    );
    expect(plan.past).toBe(1);
    expect(plan.reels).toEqual([{ fileName: 'x.mp4', caption: 'https://hymd.mn/\nPRIUS\n#A #B #C #D #E', scheduledAt: '2099-01-01T09:00' }]);
  });
});
