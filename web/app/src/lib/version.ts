/** 開いている画面が、サーバの新しい版より古いかどうか。ビルドごとに変わる assets のファイル名で見分ける。 */
export function assetRefs(html: string): string[] {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
}

/** 読み込み済みでない assets を新しい index.html が指していれば true。assets の無い応答（開発中やエラー画面）は無視する。 */
export function isOutdated(loaded: readonly string[], html: string): boolean {
  return loaded.length > 0 && assetRefs(html).some((r) => !loaded.includes(r));
}

/** 問題を解いている間とダンジョンの中では、お知らせを出さない。 */
export const canInterrupt = (pathname: string) => !/^\/kid\/(quest|dungeon)/.test(pathname);
