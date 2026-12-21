/** プロセス名の比較用。サーバ（preview.rs の process_name_key）と同じ規則にそろえる。 */
export function processNameKey(name: string): string {
  const head = name.trim().split(/[\s\\]/)[0] ?? "";
  return head.toLowerCase().replace(/[0-9.]+$/, "");
}
