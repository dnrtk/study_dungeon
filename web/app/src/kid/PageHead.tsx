import type { ReactNode } from 'react';

/** 子ども画面の見出し（アイコン＋画面名）。 */
export function PageHead({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="kd-page-head">
      <h1>
        <span aria-hidden="true">{icon}</span> {title}
      </h1>
      {children}
    </div>
  );
}
