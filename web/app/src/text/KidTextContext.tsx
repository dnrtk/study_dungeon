import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { makeKidTexts, type KidTexts } from './kid';

const KANA = makeKidTexts({ grade: 0 });
const Ctx = createContext<KidTexts>(KANA);

/** 子ども向け文言。KidTextProvider の外（ログイン前など）ではすべてかな。 */
export function useKidText(): KidTexts {
  return useContext(Ctx);
}

/**
 * grade: 子どもの学年。hide: かなで出す字（出題中の答え）。
 * hide を渡さない場合は外側の Provider の設定を引き継がない（学年だけで決める）。
 */
export function KidTextProvider({ grade, hide, children }: { grade: number; hide?: readonly string[]; children: ReactNode }) {
  const key = hide ? [...hide].sort().join('') : '';
  const texts = useMemo(() => makeKidTexts({ grade, hide: key ? new Set(key) : undefined }), [grade, key]);
  return <Ctx.Provider value={texts}>{children}</Ctx.Provider>;
}
