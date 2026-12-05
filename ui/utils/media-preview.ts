/** サーバがストリーミング再生可と判定した内容に、再生元のダウンロードURLを持たせる。 */
export function withMediaUrl(content: Record<string, any>, downloadUrl: string): Record<string, any> {
  return content.streamable ? { ...content, media_url: downloadUrl } : content;
}

/** data URL（小さい画像）とストリーミング（大きいGIF）の両方を同じ <img> で扱う。 */
export function imageSourceOf(content: Record<string, any> | null | undefined): string {
  if (!content?.image) return "";
  return content.data_url || content.media_url || "";
}
