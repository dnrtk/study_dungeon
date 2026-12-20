import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, get, post, put } from '../api';

interface ItemRow {
  id: string;
  type: string;
  prompt: string;
  answer: string[];
  skills: string[];
  reviewed: boolean;
  disabled: boolean;
  edited: boolean;
  packId: string;
}

function ItemEditor({ it, onSaved }: { it: ItemRow; onSaved: () => void }) {
  const [prompt, setPrompt] = useState(it.prompt);
  const [answer, setAnswer] = useState(it.answer.join(','));
  const [err, setErr] = useState('');
  const save = async (patch: Partial<{ reviewed: boolean; disabled: boolean }>) => {
    try {
      await put('/parent/items', { id: it.id, prompt, answer: answer.split(',').map((s) => s.trim()), reviewed: patch.reviewed ?? it.reviewed, disabled: patch.disabled ?? it.disabled });
      setErr('');
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '保存できませんでした');
    }
  };
  return (
    <tr className={it.disabled ? 'is-off' : ''}>
      <td className="p-small">{it.id}</td>
      <td>
        <input className="p-wide-input" value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="問題文" />
        <div className="p-preview">{prompt.replace(/\{\{([^}]*)\}\}/g, (_, r: string) => `［${r}］`)}</div>
        {err && <p className="p-error">{err}</p>}
      </td>
      <td>
        <input className="p-short-input" value={answer} onChange={(e) => setAnswer(e.target.value)} aria-label="答え" />
      </td>
      <td>{it.reviewed ? <span className="p-ok">確認済み</span> : <span className="p-warn">要確認</span>}</td>
      <td className="p-actions">
        <button type="button" className="p-btn" onClick={() => save({ reviewed: true })}>
          {it.reviewed ? '保存' : 'OK（確認済みにする）'}
        </button>
        <button type="button" className="p-btn" onClick={() => save({ disabled: !it.disabled })}>
          {it.disabled ? '有効にする' : '無効にする'}
        </button>
      </td>
    </tr>
  );
}

/** 例文の確認・編集・無効化 (2.4). Unreviewed sentences are shown as 要確認. */
const QUESTION_TYPES = ['kanji.write', 'yoji.write', 'yoji.fill', 'yoji.meaning'];

export function ItemsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p-items'], queryFn: () => get<ItemRow[]>('/parent/items') });
  const [filter, setFilter] = useState<'todo' | 'all' | 'off'>('todo');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(50);
  const rows = useMemo(
    () =>
      (q.data ?? [])
        .filter((i) => QUESTION_TYPES.includes(i.type))
        .filter((i) => (filter === 'todo' ? !i.reviewed && !i.disabled : filter === 'off' ? i.disabled : true))
        .filter((i) => !search || i.answer.join('').includes(search) || i.prompt.includes(search)),
    [q.data, filter, search],
  );
  return (
    <section className="p-card">
      <h1>例文の確認</h1>
      <p className="p-muted">
        例文は Claude Code が下書きしたものです。<code>{'{{よみ}}'}</code> が書かせる部分です。内容を確認して「OK」を押してください。未確認でも出題されます（設定で止められます）。
      </p>
      <div className="p-filter">
        <button type="button" className={filter === 'todo' ? 'is-on' : ''} onClick={() => setFilter('todo')}>
          要確認（{(q.data ?? []).filter((i) => QUESTION_TYPES.includes(i.type) && !i.reviewed && !i.disabled).length}）
        </button>
        <button type="button" className={filter === 'all' ? 'is-on' : ''} onClick={() => setFilter('all')}>
          すべて
        </button>
        <button type="button" className={filter === 'off' ? 'is-on' : ''} onClick={() => setFilter('off')}>
          無効
        </button>
        <input placeholder="字や文で検索" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="検索" />
      </div>
      <div className="p-table-wrap">
        <table className="p-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>問題文</th>
              <th>答え</th>
              <th>状態</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((it) => (
              <ItemEditor key={it.id + it.prompt + it.reviewed + it.disabled} it={it} onSaved={() => void qc.invalidateQueries({ queryKey: ['p-items'] })} />
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button type="button" className="p-btn" onClick={() => setLimit(limit + 100)}>
          もっと見る（残り {rows.length - limit} 件）
        </button>
      )}
    </section>
  );
}

/** Content packs, backups and exports. */
export function PacksPage() {
  const q = useQuery({ queryKey: ['p-packs'], queryFn: () => get<{ id: string; version: number; importedAt: string; source: string }[]>('/parent/packs') });
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="p-stack">
      <section className="p-card">
        <h1>コンテンツパック</h1>
        <table className="p-table">
          <thead>
            <tr>
              <th>パック</th>
              <th>版</th>
              <th>取り込み日時</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((p) => (
              <tr key={p.id}>
                <td>{p.id}</td>
                <td>{p.version}</td>
                <td>{new Date(p.importedAt).toLocaleString('ja-JP')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="p-links">
          <button
            type="button"
            className="p-btn"
            onClick={async () => {
              const r = await post<{ imported: string[] }>('/parent/packs/import', { force: true });
              setMsg(`取り込みました：${r.imported.join(', ') || 'なし'}（学習履歴と保護者の編集は残ります）`);
              await qc.invalidateQueries();
            }}
          >
            content/packs から取り込み直す
          </button>
          <input ref={file} type="file" accept=".yaml,.yml" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const r = await api<{ imported: string[] }>('POST', '/parent/packs/import', await f.text(), { headers: { 'Content-Type': 'application/yaml' } });
              setMsg(`取り込みました：${r.imported.join(', ')}`);
              await qc.invalidateQueries();
            } catch (err) {
              setMsg(err instanceof ApiError ? `取り込めません：${err.message}` : '取り込めません');
            }
          }} />
          <button type="button" className="p-btn" onClick={() => file.current?.click()}>
            パック（YAML）をアップロード
          </button>
        </div>
        <p role="status">{msg}</p>
      </section>
      <section className="p-card">
        <h2>エクスポートとバックアップ</h2>
        <p className="p-muted">毎日午前4時（日付の切り替わり後）に data/backups へ自動でバックアップを取り、14世代残します。</p>
        <div className="p-links">
          <a className="p-btn" href="/api/parent/export?type=db">
            データベース（SQLite）をダウンロード
          </a>
          <a className="p-btn" href="/api/parent/export?type=csv">
            回答履歴（CSV）をダウンロード
          </a>
        </div>
      </section>
    </div>
  );
}
