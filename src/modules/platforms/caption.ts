/** Each network has its own text limits, so one stored caption is shaped per platform at publish time. */

const URL_LINE = /^\s*https?:\/\/\S+\s*$/;

/** Cuts to `max` characters (not UTF-16 units, so an emoji is never split) and marks the cut. */
export function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join('').trimEnd()}…`;
}

function split(caption: string): { body: string; link: string } {
  const lines = caption.replace(/\r\n/g, '\n').split('\n');
  const link = lines.find((line) => URL_LINE.test(line))?.trim() ?? '';
  const body = lines.filter((line) => !URL_LINE.test(line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { body, link };
}

/** Threads allows 500 characters. The link goes last so the cut never removes it; a too-long hashtag line is dropped whole. */
export function forThreads(caption: string, max = 480): string {
  const { body, link } = split(caption);
  const budget = link ? max - [...link].length - 2 : max;
  const lines = body.split("\n");
  const onlyTags = /^\s*(#\S+\s*)+$/u.test(lines.at(-1) ?? '');
  const shortened = onlyTags ? lines.slice(0, -1).join("\n").trimEnd() : body;
  const text = [...body].length <= budget ? body : truncate(shortened, budget);
  return link ? `${text}\n\n${link}` : text;
}

/** The first real line is the title (max 100 characters with the tag); angle brackets are not allowed by YouTube. */
export function youtubeTitle(caption: string): string {
  const first = split(caption).body.split('\n').find((line) => line.trim().length > 0) ?? 'GoAylal';
  return `${truncate(first.replace(/[<>]/g, '').trim(), 90)} #Shorts`;
}

export function youtubeDescription(caption: string): string {
  return truncate(`${caption.replace(/[<>]/g, '')}\n\n#Shorts`, 4900);
}

/** TikTok captions allow 2200 characters; links are not clickable there, so the link line is dropped. */
export function forTikTok(caption: string): string {
  return truncate(split(caption).body, 2200);
}

/** Error text must never carry a token. */
export function redact(message: string, secrets: readonly string[]): string {
  return secrets.filter((secret) => secret.length > 0).reduce((text, secret) => text.replaceAll(secret, '[redacted]'), message);
}
