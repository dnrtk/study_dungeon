import { Link } from 'react-router';

type Props = { label: string; ariaLabel?: string; className?: string } & ({ to: string; onClick?: never } | { to?: never; onClick: () => void });

/** 全画面共通の「戻る」ボタン。必ず画面の左上に置く。 */
export function BackButton({ label, ariaLabel, className, to, onClick }: Props) {
  const cls = `back-btn${className ? ` ${className}` : ''}`;
  const body = (
    <>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{label}</span>
    </>
  );
  return to !== undefined ? (
    <Link to={to} className={cls} aria-label={ariaLabel}>
      {body}
    </Link>
  ) : (
    <button type="button" className={cls} aria-label={ariaLabel} onClick={onClick}>
      {body}
    </button>
  );
}
