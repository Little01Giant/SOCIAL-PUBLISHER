import { forThreads, forTikTok, redact, truncate, youtubeDescription, youtubeTitle } from './caption.js';

const CAPTION = 'https://www.goaylal.mn/\n\n🇹🇭 Бангкок руу аялахад хэр зардал гарах вэ?\n\nЗардал замаас шалтгаална.\n\n#GoAylal #Аялал';

describe('caption shaping', () => {
  it('never splits an emoji when cutting', () => {
    expect(truncate('ab😀cd', 4)).toBe('ab😀…');
    expect(truncate('short', 10)).toBe('short');
  });

  it('Threads: stays within the limit and keeps the link, moved to the end', () => {
    const long = `https://www.goaylal.mn/\n\n${'Мэдээлэл '.repeat(200)}`;
    const text = forThreads(long);
    expect([...text].length).toBeLessThanOrEqual(480);
    expect(text.endsWith('https://www.goaylal.mn/')).toBe(true);
    expect(text.startsWith('Мэдээлэл')).toBe(true);
  });

  it('YouTube: title is the first real line plus #Shorts and fits 100 characters', () => {
    const title = youtubeTitle(CAPTION);
    expect(title.startsWith('🇹🇭 Бангкок руу')).toBe(true);
    expect(title.endsWith('#Shorts')).toBe(true);
    expect([...youtubeTitle(`${'x'.repeat(300)}`)].length).toBeLessThanOrEqual(100);
    expect(youtubeTitle('<b>bad</b>')).not.toMatch(/[<>]/);
    expect(youtubeDescription(CAPTION)).toContain('#Shorts');
  });

  it('TikTok: drops the link line (not clickable there) and stays under 2200', () => {
    expect(forTikTok(CAPTION)).not.toContain('goaylal.mn');
    expect([...forTikTok('a'.repeat(5000))].length).toBeLessThanOrEqual(2200);
  });

  it('redact removes every secret from a message', () => {
    expect(redact('bad abc and def', ['abc', 'def', ''])).toBe('bad [redacted] and [redacted]');
  });
});
