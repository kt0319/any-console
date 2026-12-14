export type DelimitedTable = {
  rows: string[][];
  truncated: boolean;
};

const DELIMITER_BY_EXTENSION: Record<string, string> = { csv: ",", tsv: "\t" };

export function delimiterOfFileName(fileName: string): string | null {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  return DELIMITER_BY_EXTENSION[ext] ?? null;
}

// RFC 4180 準拠（引用符内の区切り・改行・"" エスケープ）。maxRows を超えた分は読まず truncated を立てる。
export function parseDelimited(text: string, delimiter: string, maxRows: number): DelimitedTable {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let truncated = false;

  const endRow = () => {
    row.push(cell);
    cell = "";
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch !== '"') cell += ch;
      else if (source[i + 1] === '"') { cell += '"'; i++; }
      else inQuotes = false;
      continue;
    }
    if (ch === '"' && cell === "") inQuotes = true;
    else if (ch === delimiter) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      endRow();
      if (rows.length >= maxRows && i + 1 < source.length) { truncated = true; break; }
    } else cell += ch;
  }
  if (!truncated && (cell !== "" || row.length > 0)) endRow();

  const width = rows.reduce((max, r) => Math.max(max, r.length), 0);
  for (const r of rows) while (r.length < width) r.push("");
  return { rows, truncated };
}

const NUMERIC_CELL = /^-?\d+(\.\d+)?$/;

// 見出しを除く全ての非空セルが数値の列だけ true（右揃えの判定用）。
export function numericColumns(rows: string[][]): boolean[] {
  const width = rows[0]?.length ?? 0;
  return Array.from({ length: width }, (_, col) => {
    const cells = rows.slice(1).map((r) => r[col].trim()).filter((c) => c !== "");
    return cells.length > 0 && cells.every((c) => NUMERIC_CELL.test(c));
  });
}
