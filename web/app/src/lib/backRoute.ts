/** 「戻る」の行き先。履歴ではなく画面の親子関係で決めるので、直接開いた画面でも必ず一つ上へ戻れる。 */
export interface BackTarget {
  to: string;
  /** 行き先の名前（読み上げ用） */
  name: string;
}

export function parentBack(pathname: string): BackTarget {
  const path = pathname.replace(/\/+$/, '');
  const child = /^\/parent\/c\/([^/]+)(?:\/([^/]+))?/.exec(path);
  if (child) {
    const [, id, page] = child;
    if (!page) return { to: '/parent', name: 'ダッシュボード' };
    if (page === 'skill') return { to: `/parent/c/${id}/map`, name: '記憶マップ' };
    return { to: `/parent/c/${id}`, name: '子どものページ' };
  }
  if (path === '/parent') return { to: '/', name: '子ども画面' };
  return { to: '/parent', name: 'ダッシュボード' };
}
