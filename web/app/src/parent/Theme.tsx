import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { parseMusicSkill } from '@kd/item-types';
import { ApiError, get, put } from '../api';

export type ThemeId = 'kanji' | 'music' | 'both';

export const THEME_LABEL: Record<ThemeId, string> = { kanji: '漢字', music: '音楽', both: '漢字と音楽' };

/** 音楽のスキルは名前（ド、レ…）だけでは区別できないので、記号の名前を前に付ける。 */
export function skillPrefix(skillId: string): string {
  const m = parseMusicSkill(skillId);
  if (!m) return '';
  return m.clef === 'treble' ? 'ト音 ' : m.clef === 'bass' ? 'ヘ音 ' : '鍵盤 ';
}

/** 学習範囲が片方だけになったとき、合わせて変えるとよいテーマ（変えなくてよければ null）。 */
export function suggestTheme(theme: ThemeId, kanjiOn: boolean, musicOn: boolean): ThemeId | null {
  if (kanjiOn === musicOn) return null;
  const only: ThemeId = kanjiOn ? 'kanji' : 'music';
  return theme === only ? null : only;
}

export const isMusicSkill = (skillId: string) => skillId.startsWith('music:');

/** 今のテーマと、変えるためのボタン。 */
export function ThemeLine({ childId, theme }: { childId: string | number; theme: ThemeId }) {
  return (
    <p className="p-theme-line">
      <span>
        出題テーマ：<strong>{THEME_LABEL[theme]}</strong>
      </span>
      <Link to={`/parent/c/${childId}/theme`} className="p-btn">
        テーマを変える
      </Link>
    </p>
  );
}

export interface ThemeData {
  theme: ThemeId;
  musicShare: number;
  musicNewPerDay: number;
  quota: number;
  questionsPerSet: number;
  grades: { grade: number; kanji: number; yoji: number; enabled: number }[];
  topics: { id: string; title: string; total: number; enabled: number }[];
  appliesTomorrow: boolean;
}

const CHOICES: { id: ThemeId; icon: string; help: string }[] = [
  { id: 'kanji', icon: '✏️', help: '書き取りと四字熟語' },
  { id: 'music', icon: '🎹', help: '楽譜の読み方と鍵盤の場所' },
  { id: 'both', icon: '✏️🎹', help: '毎日どちらも出題' },
];

const SHARES: [number, string][] = [
  [0.25, '漢字多め（音楽 4分の1）'],
  [0.5, '半分ずつ'],
  [0.75, '音楽多め（音楽 4分の3）'],
];

/** ノルマのうち音楽のセット数（サーバの settings.MusicSets と同じ計算）。 */
function musicSets(theme: ThemeId, quota: number, share: number): number {
  if (theme === 'kanji') return 0;
  if (theme === 'music') return quota;
  return Math.max(Math.min(Math.round(quota * share), quota - 1), Math.min(1, quota - 1));
}

function Toggle({ on, partial, disabled, title, note, onClick }: { on: boolean; partial?: boolean; disabled?: boolean; title: string; note: string; onClick: () => void }) {
  return (
    <button type="button" className={`p-pick${on ? ' is-on' : ''}${partial ? ' is-partial' : ''}`} aria-pressed={partial ? 'mixed' : on} disabled={disabled} onClick={onClick}>
      <strong>
        <span aria-hidden="true">{partial ? '◐' : on ? '✔' : '－'}</span> {title}
      </strong>
      <small>{note}</small>
    </button>
  );
}

/** 出題テーマ: 漢字（学年）・音楽（内容）・両方を子どもごとに選ぶ。 */
export function ThemePage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p-theme', id], queryFn: () => get<ThemeData>(`/parent/children/${id}/theme`) });
  const [theme, setTheme] = useState<ThemeId>('kanji');
  const [share, setShare] = useState(0.5);
  const [perDay, setPerDay] = useState(5);
  // 変更した学年・内容だけを送る（一部だけオンの細かい設定を、さわらずに壊さないため）
  const [grades, setGrades] = useState<Record<number, boolean>>({});
  const [topics, setTopics] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!q.data) return;
    setTheme(q.data.theme);
    setShare(q.data.musicShare);
    setPerDay(q.data.musicNewPerDay);
    setGrades({});
    setTopics({});
  }, [q.data]);
  if (!q.data) return <p>{q.error ? '読み込めませんでした' : '読み込み中…'}</p>;
  const d = q.data;
  const sets = musicSets(theme, d.quota, share);

  const save = async () => {
    try {
      const r = await put<ThemeData>(`/parent/children/${id}/theme`, { theme, musicShare: share, musicNewPerDay: perDay, grades, topics });
      setMsg(r.appliesTomorrow ? '保存しました。今日はもう問題を始めているので、明日の問題から変わります。' : '保存しました。今日の問題から変わります。');
      await qc.invalidateQueries();
    } catch (e) {
      setMsg(e instanceof ApiError ? `保存できません：${e.message}` : '保存できません');
    }
  };

  return (
    <div className="p-stack">
      <section className="p-card">
        <h1>出題テーマ</h1>
        <div className="p-picks is-theme" role="radiogroup" aria-label="出題テーマ">
          {CHOICES.map((c) => (
            <button type="button" key={c.id} role="radio" aria-checked={theme === c.id} className={`p-pick${theme === c.id ? ' is-on' : ''}`} onClick={() => setTheme(c.id)}>
              <span className="p-pick-icon" aria-hidden="true">
                {c.icon}
              </span>
              <strong>{c.id === 'both' ? '両方' : THEME_LABEL[c.id]}</strong>
              <small>{c.help}</small>
            </button>
          ))}
        </div>
        {theme === 'both' && (
          <label className="p-field">
            <span>漢字と音楽の割合</span>
            <select value={share} onChange={(e) => setShare(Number(e.target.value))}>
              {!SHARES.some(([v]) => v === share) && <option value={share}>音楽 {Math.round(share * 100)}%</option>}
              {SHARES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <p>
          今日の設定での1日のノルマ：
          <strong>
            {[d.quota - sets > 0 ? `漢字 ${d.quota - sets}問` : '', sets > 0 ? `音楽 ${sets * d.questionsPerSet}問（${sets}セット）` : ''].filter(Boolean).join(' ＋ ')}
          </strong>
        </p>
        <p className="p-muted">
          {theme !== 'kanji' && `音楽は1問が短いので、${d.questionsPerSet}問で漢字1問ぶんのコインや経験値になります。`}
          始めて間もない間は、覚えた数に合わせてノルマより少なく出ます。ノルマの数は <Link to={`/parent/c/${id}/settings`}>時間制限・判定の設定</Link> で変えられます。
        </p>
      </section>

      {theme !== 'music' && (
        <section className="p-card">
          <h2>漢字の学年</h2>
          <div className="p-picks">
            {d.grades.map((g) => {
              const total = g.kanji + g.yoji;
              const partial = grades[g.grade] === undefined && g.enabled > 0 && g.enabled < total;
              const on = grades[g.grade] ?? (total > 0 && g.enabled === total);
              const note = total === 0 ? '問題データがまだありません' : [g.kanji ? `漢字 ${g.kanji}字` : '', g.yoji ? `四字熟語 ${g.yoji}` : ''].filter(Boolean).join('・') + (partial ? `（${g.enabled}だけオン）` : '');
              return <Toggle key={g.grade} on={on} partial={partial} disabled={total === 0} title={`${g.grade}年生`} note={note} onClick={() => setGrades({ ...grades, [g.grade]: !on })} />;
            })}
          </div>
          <p className="p-muted">
            1字ずつ選ぶときは <Link to={`/parent/c/${id}/scope`}>学習範囲</Link> を使ってください。ここで切り替えると、その学年の全部がオン／オフになります。オフにしても、もう習った字の復習は続きます。
          </p>
        </section>
      )}

      {theme !== 'kanji' && (
        <section className="p-card">
          <h2>音楽の内容</h2>
          <div className="p-picks">
            {d.topics.map((t) => {
              const partial = topics[t.id] === undefined && t.enabled > 0 && t.enabled < t.total;
              const on = topics[t.id] ?? t.enabled === t.total;
              return <Toggle key={t.id} on={on} partial={partial} title={t.title} note={`${t.total}種類${partial ? `（${t.enabled}だけオン）` : ''}`} onClick={() => setTopics({ ...topics, [t.id]: !on })} />;
            })}
          </div>
          <p className="p-muted">上から順番に少しずつ新しい音が出ます（「鍵盤の場所」と「ト音記号の音」は、1日目から交互に出ます）。全部オンのままで、やさしいものから始まります。オフにした内容は出題されません。</p>
          <label className="p-field">
            <span>1日に新しく覚える音</span>
            <span className="p-field-input">
              <input type="number" min={0} max={20} value={perDay} onChange={(e) => setPerDay(Number(e.target.value))} />
              個まで
            </span>
          </label>
        </section>
      )}
      <div className="p-sticky-save">
        <button type="button" className="p-btn is-primary" onClick={() => void save()}>
          保存
        </button>
        <span role="status">{msg}</span>
      </div>
    </div>
  );
}
