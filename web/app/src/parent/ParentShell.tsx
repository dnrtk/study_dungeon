import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, type Me } from '../api';
import { BackButton } from '../components/BackButton';
import { parentBack } from '../lib/backRoute';

export interface ChildSummary {
  id: number;
  name: string;
  avatar: string;
  grade: number;
  hasPin: boolean;
}

export function useChildren() {
  return useQuery({ queryKey: ['p-children'], queryFn: () => get<ChildSummary[]>('/parent/children') });
}

/** 保護者画面の「戻る」。行き先は画面の親子関係で決まる。 */
export function ParentBack() {
  const { to, name } = parentBack(useLocation().pathname);
  return <BackButton to={to} label="戻る" ariaLabel={`戻る（${name}へ）`} />;
}

/** Layout of the parent pages (works on phones too). */
export function ParentShell() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/me') });
  const children = useChildren();
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (me.data && !me.data.parent) nav('/parent/login', { replace: true });
  }, [me.data, nav]);
  useEffect(() => {
    if (children.error instanceof ApiError && children.error.status === 401) nav('/parent/login', { replace: true });
  }, [children.error, nav]);
  if (!me.data?.parent) return <div className="p-loading">読み込み中…</div>;
  return (
    <div className="p-shell">
      <header className="p-header">
        <ParentBack />
        <Link to="/parent" className="p-brand">
          かんじダンジョン <small>保護者</small>
        </Link>
        <button type="button" className="p-menu-btn" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          メニュー
        </button>
        <nav className={`p-nav${menu ? ' is-open' : ''}`} onClick={() => setMenu(false)}>
          <NavLink to="/parent" end>
            ダッシュボード
          </NavLink>
          {(children.data ?? []).map((c) => (
            <NavLink key={c.id} to={`/parent/c/${c.id}`}>
              {c.name}
            </NavLink>
          ))}
          <NavLink to="/parent/children">子どもの登録</NavLink>
          <NavLink to="/parent/items">例文の確認</NavLink>
          <NavLink to="/parent/packs">データ</NavLink>
          <NavLink to="/parent/lab">判定ラボ</NavLink>
          <NavLink to="/parent/settings">全体設定</NavLink>
          <NavLink to="/about">このアプリについて</NavLink>
          <Link to="/kid">子ども画面へ</Link>
          <button
            type="button"
            className="p-link-btn"
            onClick={async () => {
              await post('/auth/logout', { role: 'parent' });
              await qc.invalidateQueries();
              nav('/login');
            }}
          >
            ログアウト
          </button>
        </nav>
      </header>
      <main className="p-main">
        <Outlet />
      </main>
    </div>
  );
}

export function ParentLogin() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="p-auth">
      <BackButton className="is-corner" to="/" label="戻る" ariaLabel="戻る（子ども画面へ）" />
      <form
        className="p-card"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await post('/auth/parent/login', { password: pw });
            await qc.invalidateQueries();
            nav('/parent');
          } catch (e2) {
            setErr(e2 instanceof ApiError && e2.code === 'bad_password' ? 'パスワードが違います' : '入れませんでした');
          }
        }}
      >
        <h1>保護者ログイン</h1>
        <label>
          パスワード
          <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        </label>
        {err && (
          <p className="p-error" role="alert">
            {err}
          </p>
        )}
        <button type="submit" className="p-btn is-primary">
          ログイン
        </button>
      </form>
    </div>
  );
}

export function Setup() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="p-auth">
      <form
        className="p-card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (pw !== pw2) return setErr('パスワードが一致しません');
          try {
            await post('/setup', { name, password: pw });
            await qc.invalidateQueries();
            nav('/parent/children?first=1');
          } catch (e2) {
            setErr(e2 instanceof ApiError ? e2.message : '失敗しました');
          }
        }}
      >
        <h1>はじめての設定</h1>
        <p>保護者アカウントを作成します。子ども画面から保護者画面へ移るときにもこのパスワードを使います。</p>
        <label>
          お名前（表示用）
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="おうちのひと" />
        </label>
        <label>
          パスワード（6文字以上）
          <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={6} />
        </label>
        <label>
          パスワード（確認）
          <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required />
        </label>
        {err && (
          <p className="p-error" role="alert">
            {err}
          </p>
        )}
        <button type="submit" className="p-btn is-primary">
          作成する
        </button>
      </form>
    </div>
  );
}
