import { Link, useParams } from 'react-router';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, put, type UsageStatus } from '../api';
import { useChildren } from './ParentShell';
import { avatarEmoji } from '../kid/KidShell';
import { skillPrefix, THEME_LABEL, ThemeLine, type ThemeId } from './Theme';

export interface DashboardData {
  child: { id: number; name: string; avatar: string; grade: number };
  day: string;
  status: UsageStatus;
  usage: {
    studySec: number;
    funSec: number;
    answers: number;
    correctAnswers: number;
    quotaDone: number;
    quotaTarget: number;
    quotaAchievedAt: string;
    adjustStudyMin: number;
    adjustFunMin: number;
    limitOffStudy: number;
    limitOffFun: number;
  };
  accuracy: number;
  streak: { current: number; best: number; alive: boolean };
  tickets: number;
  coins: number;
  history: { day: string; studyMin: number; funMin: number; answers: number; correct: number; achieved: boolean }[];
  counts: Record<string, number>;
  nigate: { skillId: string; char: string; againCount: number; mistakes: Record<string, number> }[];
  dueToday: number;
  scopeDefault: boolean;
  theme: ThemeId;
  /** 今の設定では、出せる問題が 1 問もない */
  noQuestions: boolean;
  unreviewed: number;
  limitOffStudyDefault: boolean;
  limitOffFunDefault: boolean;
}

export const MISTAKE_LABEL: Record<string, string> = { order: '筆順', shape: '画数・形', balance: 'バランス' };

const mins = (sec: number) => `${Math.floor(sec / 60)}分`;

/** 今日だけ時間制限OFF: one tap from a phone (2.3, 2.4). */
export function LimitOffToggle({ d, onChange }: { d: DashboardData; onChange: () => void }) {
  const on = d.usage.limitOffStudy === 1 || d.usage.limitOffFun === 1;
  return (
    <button
      type="button"
      className={`p-toggle${on ? ' is-on' : ''}`}
      aria-pressed={on}
      onClick={async () => {
        if (on) await put(`/parent/children/${d.child.id}/today-limit-off`, { study: false, fun: false });
        else await put(`/parent/children/${d.child.id}/today-limit-off`, { study: d.limitOffStudyDefault, fun: d.limitOffFunDefault });
        onChange();
      }}
    >
      <span className="p-toggle-knob" aria-hidden="true" />
      <span>
        今日だけ時間制限OFF：<strong>{on ? 'オン' : 'オフ'}</strong>
        {on && <small>（{[d.usage.limitOffStudy ? '学習' : '', d.usage.limitOffFun ? 'おたのしみ' : ''].filter(Boolean).join('・')}）</small>}
      </span>
    </button>
  );
}

function HistoryChart({ h }: { h: DashboardData['history'] }) {
  const w = 560;
  const hh = 160;
  const max = Math.max(30, ...h.map((d) => d.studyMin + d.funMin));
  const bw = w / h.length;
  return (
    <figure className="p-chart">
      <svg viewBox={`0 0 ${w} ${hh + 24}`} role="img" aria-labelledby="hist-title hist-desc">
        <title id="hist-title">直近14日の利用時間</title>
        <desc id="hist-desc">学習時間（濃い色）とおたのしみ時間（薄い色）の積み上げ。★はノルマ達成日。</desc>
        {h.map((d, i) => {
          const sh = (d.studyMin / max) * hh;
          const fh = (d.funMin / max) * hh;
          return (
            <g key={d.day} transform={`translate(${i * bw + 4},0)`}>
              <rect y={hh - sh} width={bw - 8} height={sh} className="p-bar-study">
                <title>{`${d.day} 学習${Math.round(d.studyMin)}分 / おたのしみ${Math.round(d.funMin)}分 / ${d.answers}問（正解${d.correct}）`}</title>
              </rect>
              <rect y={hh - sh - fh} width={bw - 8} height={fh} className="p-bar-fun" />
              <text x={(bw - 8) / 2} y={hh + 14} textAnchor="middle" className="p-axis">
                {d.day.slice(8)}
              </text>
              {d.achieved && (
                <text x={(bw - 8) / 2} y={Math.max(10, hh - sh - fh - 4)} textAnchor="middle" className="p-star">
                  ★
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span className="p-legend is-study">学習</span> <span className="p-legend is-fun">おたのしみ</span> ★ノルマ達成
      </figcaption>
    </figure>
  );
}

function NoQuestions({ d }: { d: DashboardData }) {
  if (!d.noQuestions) return null;
  return (
    <p className="p-error" role="alert">
      ⚠ 今の設定では、問題が1問も出ません。<Link to={`/parent/c/${d.child.id}/theme`}>出題テーマ</Link>か<Link to={`/parent/c/${d.child.id}/scope`}>学習範囲</Link>を見直してください。
    </p>
  );
}

function TodayStats({ d }: { d: DashboardData }) {
  const u = d.usage;
  return (
    <dl className="p-stats">
      <div>
        <dt>学習時間</dt>
        <dd>
          {mins(u.studySec)}
          {d.status.study.limitSec !== null && <small> / {mins(d.status.study.limitSec)}</small>}
        </dd>
      </div>
      <div>
        <dt>おたのしみ</dt>
        <dd>
          {mins(u.funSec)}
          {d.status.fun.limitSec !== null && <small> / {mins(d.status.fun.limitSec)}</small>}
        </dd>
      </div>
      <div>
        <dt>回答数</dt>
        <dd>{u.answers}問</dd>
      </div>
      <div>
        <dt>正答率</dt>
        <dd>{u.answers ? Math.round(d.accuracy * 100) : 0}%</dd>
      </div>
      <div>
        <dt>ノルマ</dt>
        <dd>
          {u.quotaAchievedAt ? <span className="p-ok">✔ 達成</span> : `${u.quotaDone} / ${u.quotaTarget}`}
        </dd>
      </div>
      <div>
        <dt>連続日数</dt>
        <dd>
          {d.streak.current}日 <small>（最高 {d.streak.best}・チケット {d.tickets}）</small>
        </dd>
      </div>
    </dl>
  );
}

/** Top page: every child with the one-tap toggle at the very top. */
export function ParentHome() {
  const children = useChildren();
  const qc = useQueryClient();
  const ds = useQueries({
    queries: (children.data ?? []).map((c) => ({ queryKey: ['p-dash', c.id], queryFn: () => get<DashboardData>(`/parent/children/${c.id}/dashboard`), refetchInterval: 30000 })),
  });
  if (children.data && children.data.length === 0) {
    return (
      <section className="p-card">
        <h1>ようこそ</h1>
        <p>
          まず <Link to="/parent/children">子どもを登録</Link> してください。
        </p>
      </section>
    );
  }
  return (
    <div className="p-stack">
      <h1 className="p-page-title">ダッシュボード</h1>
      {ds.map((q, i) =>
        q.data ? (
          <section key={children.data![i].id} className="p-card">
            <div className="p-card-head">
              <h2>
                <span aria-hidden="true">{avatarEmoji(q.data.child.avatar)}</span> {q.data.child.name}
              </h2>
              <Link to={`/parent/c/${q.data.child.id}`}>詳しく →</Link>
            </div>
            <LimitOffToggle d={q.data} onChange={() => void qc.invalidateQueries({ queryKey: ['p-dash'] })} />
            <NoQuestions d={q.data} />
            <TodayStats d={q.data} />
            <ThemeLine childId={q.data.child.id} theme={q.data.theme} />
          </section>
        ) : (
          <section key={i} className="p-card">
            読み込み中…
          </section>
        ),
      )}
    </div>
  );
}

/** Child dashboard (2.4). */
export function ChildDashboard() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p-dash', Number(id)], queryFn: () => get<DashboardData>(`/parent/children/${id}/dashboard`), refetchInterval: 30000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['p-dash'] });
  if (!q.data) return <p>読み込み中…</p>;
  const d = q.data;
  const adjust = async (studyMin: number, funMin: number) => {
    await post(`/parent/children/${id}/time-adjust`, { studyMin, funMin });
    refresh();
  };
  return (
    <div className="p-stack">
      <section className="p-card">
        <div className="p-card-head">
          <h1>
            <span aria-hidden="true">{avatarEmoji(d.child.avatar)}</span> {d.child.name}（{d.child.grade}年生）
          </h1>
          <span className="p-muted">{d.day}</span>
        </div>
        <LimitOffToggle d={d} onChange={refresh} />
        <NoQuestions d={d} />
        <TodayStats d={d} />
        <div className="p-adjust">
          <span>今日だけ時間を調整：</span>
          <button type="button" className="p-btn" onClick={() => adjust(0, 5)}>
            おたのしみ +5分
          </button>
          <button type="button" className="p-btn" onClick={() => adjust(0, -5)}>
            おたのしみ −5分
          </button>
          <button type="button" className="p-btn" onClick={() => adjust(15, 0)}>
            学習 +15分
          </button>
          <button type="button" className="p-btn" onClick={() => adjust(-15, 0)}>
            学習 −15分
          </button>
          <span className="p-muted">
            （今日の調整：学習 {d.usage.adjustStudyMin >= 0 ? '+' : ''}
            {d.usage.adjustStudyMin}分・おたのしみ {d.usage.adjustFunMin >= 0 ? '+' : ''}
            {d.usage.adjustFunMin}分）
          </span>
        </div>
      </section>

      <section className="p-card">
        <div className="p-card-head">
          <h2>出題テーマ：{THEME_LABEL[d.theme]}</h2>
          <Link to={`/parent/c/${id}/theme`} className="p-btn is-primary">
            テーマを変える
          </Link>
        </div>
        {d.theme !== 'kanji' && (
          <p>
            <Link to={`/parent/c/${id}/music`}>音の記録（回答時間・苦手な音）→</Link>
          </p>
        )}
      </section>

      {(d.scopeDefault || d.unreviewed > 0) && (
        <section className="p-card note">
          <h2>お知らせ</h2>
          <ul>
            {d.scopeDefault && (
              <li>
                学習範囲がまだ初期値（{d.child.grade}年生までの全字）です。学校で習った字に合わせて <Link to={`/parent/c/${id}/scope`}>学習範囲</Link> を設定してください。
              </li>
            )}
            {d.unreviewed > 0 && (
              <li>
                未確認の例文が {d.unreviewed} 件あります（<Link to="/parent/items">例文の確認</Link>）。
              </li>
            )}
          </ul>
        </section>
      )}

      <section className="p-card">
        <h2>直近14日</h2>
        <HistoryChart h={d.history} />
      </section>

      <section className="p-card">
        <div className="p-card-head">
          <h2>記憶の状態</h2>
          <Link to={`/parent/c/${id}/map`}>記憶マップ →</Link>
        </div>
        <dl className="p-stats">
          <div>
            <dt>学習中</dt>
            <dd>{d.counts.learning ?? 0}</dd>
          </div>
          <div>
            <dt>復習中</dt>
            <dd>{d.counts.review ?? 0}</dd>
          </div>
          <div>
            <dt>定着</dt>
            <dd>{d.counts.mastered ?? 0}</dd>
          </div>
          <div>
            <dt>今日の復習</dt>
            <dd>{d.dueToday}</dd>
          </div>
        </dl>
        <h3>ニガテの字・音</h3>
        {d.nigate.length === 0 ? (
          <p className="p-muted">ありません</p>
        ) : (
          <div className="p-table-wrap">
            <table className="p-table">
              <thead>
                <tr>
                  <th>字・音</th>
                  <th>忘れた回数</th>
                  <th>よくある間違い</th>
                </tr>
              </thead>
              <tbody>
                {d.nigate.map((n) => (
                  <tr key={n.skillId}>
                    <td>
                      <Link to={`/parent/c/${id}/skill/${encodeURIComponent(n.skillId)}`} className="p-kanji">
                        {skillPrefix(n.skillId)}
                        {n.char}
                      </Link>
                    </td>
                    <td>{n.againCount}</td>
                    <td>
                      {Object.entries(n.mistakes)
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, v]) => `${MISTAKE_LABEL[k] ?? k} ${v}`)
                        .join('・') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="p-card">
        <h2>設定とツール</h2>
        <div className="p-links">
          <Link to={`/parent/c/${id}/theme`} className="p-btn">
            出題テーマ（漢字・音楽）
          </Link>
          <Link to={`/parent/c/${id}/music`} className="p-btn">
            音の記録
          </Link>
          <Link to={`/parent/c/${id}/settings`} className="p-btn">
            時間制限・判定の設定
          </Link>
          <Link to={`/parent/c/${id}/scope`} className="p-btn">
            学習範囲
          </Link>
          <Link to={`/parent/c/${id}/tests`} className="p-btn">
            テスト対策
          </Link>
          <button
            type="button"
            className="p-btn"
            onClick={async () => {
              await post(`/parent/children/${id}/tickets`);
              refresh();
            }}
          >
            おやすみチケットを1枚あげる
          </button>
        </div>
      </section>
    </div>
  );
}
