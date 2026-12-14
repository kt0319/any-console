/** 。．！？ の直後で改行。半角 . ! ? は後ろにスペースがある文末のみ（foo.txt や 3.14 を割らない）。 */
export function breakAtPunctuation(text: string): string {
  return text
    .replace(/([。．！？])(?!\n)/g, "$1\n")
    .replace(/([.!?]) +/g, "$1\n");
}

export function stripLeadingSpaces(text: string): string {
  return text.replace(/^[ \t]+/gm, "");
}

/**
 * 文末記号（。．！？.!?:：）で終わらない行を次行と繋ぐ。英数字境界はスペース、空行は段落区切りとして残す。
 * filledLines[i] が true の行（画面幅いっぱいで切れた行）は語の途中で折り返されたとみなし、スペースを入れない。
 */
export function joinWrappedLines(text: string, filledLines: readonly boolean[] = []): string {
  const out: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prev = out[out.length - 1]?.replace(/[ \t]+$/, "");
    const continues = prev !== undefined && prev !== "" && line !== "" && !/[。．！？.!?:：]$/.test(prev);
    if (continues) {
      const joiner = !filledLines[i - 1] && /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(line) ? " " : "";
      out[out.length - 1] = prev + joiner + line;
    } else {
      out.push(line);
    }
  }
  return out.join("\n");
}

export function tidyWhitespace(text: string): string {
  return text
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function removeNewlines(text: string): string {
  return text.replace(/\r?\n/g, "");
}

export function removeSpaces(text: string): string {
  return text.replace(/[ \t]/g, "");
}

export function removeAllWhitespace(text: string): string {
  return removeSpaces(removeNewlines(text));
}

export interface FormatOptions {
  /** 行頭スペースの削除 */
  stripLeading?: boolean;
  /** 折り返し改行の結合 */
  joinWrapped?: boolean;
  /** 句読点で改行 */
  breakLines?: boolean;
  /** 余白・改行の整理 */
  tidy?: boolean;
}

/** 有効なオプションのみ順に適用する。全 off なら原文を返す。 */
export function applyFormat(text: string, opts: FormatOptions = {}, filledLines: readonly boolean[] = []): string {
  if (!text) return text;
  let out = text;
  if (opts.stripLeading) out = stripLeadingSpaces(out);
  if (opts.joinWrapped) out = joinWrappedLines(out, filledLines);
  if (opts.breakLines) out = breakAtPunctuation(out);
  if (opts.tidy) out = tidyWhitespace(out);
  return out;
}
