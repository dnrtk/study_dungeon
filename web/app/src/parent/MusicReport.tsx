import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { parseMusicSkill, Staff } from '@kd/item-types';
import { get } from '../api';
import { skillPrefix } from './Theme';

interface Day {
  day: string;
  answers: number;
  correct: number;
  medianMs: number;
}

interface Topic {
  id: string;
  title: string;
  answers: number;
  accuracy: number;
  days: Day[];
  compared: number;
  faster: number;
  firstMs: number;
  recentMs: number;
}

type Level = 'weak' | 'slow' | 'few' | 'ok';

interface Skill {
  skillId: string;
  name: string;
  topicId: string;
  answers: number;
  accuracy: number;
  recentMs: number;
  firstMs: number;
  mistakes: { name: string; count: number }[];
  level: Level;
  slow: boolean;
}

interface Report {
  day: string;
  rules: { days: number; recentAnswers: number; minAnswers: number; weakAccuracy: number; compareAnswers: number; slowRatio: number };
  topics: Topic[];
  skills: Skill[];
}

const LEVEL: Record<Level, string> = { weak: '❗ まちがえやすい', slow: '🐢 時間がかかる', few: '… まだ少ない', ok: '✔ 順調' };

const sec = (ms: number) => `${(ms / 1000).toFixed(1)}秒`;
const pct = (r: number) => `${Math.round(r * 100)}%`;
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
const dayNo = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

interface Point {
  day: string;
  value: number;
  note: string;
}

/** 1日1点の折れ線。値は点に触れると出る（同じ値は下の「日ごとの数字」の表にもある）。 */
function DayLine({ title, points, max, ticks, format }: { title: string; points: Point[]; max: number; ticks: number[]; format: (v: number) => string }) {
  const [at, setAt] = useState<number | null>(null);
  const [W, H, L, R, T, B] = [440, 190, 44, 56, 14, 24];
  if (points.length === 0) return null;
  const first = dayNo(points[0].day);
  const span = dayNo(points.at(-1)!.day) - first;
  const x = (p: Point) => (span === 0 ? (L + W - R) / 2 : L + 8 + ((dayNo(p.day) - first) / span) * (W - L - R - 16));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const last = points.at(-1)!;
  const cur = at === null ? null : points[at];
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setAt(points.reduce((best, p, i) => (Math.abs(x(p) - px) < Math.abs(x(points[best]) - px) ? i : best), 0));
  };
  return (
    <figure className="p-line">
      <h3>{title}</h3>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        tabIndex={0}
        aria-label={`${title}。${md(points[0].day)}は${format(points[0].value)}、${md(last.day)}は${format(last.value)}`}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (step) setAt(Math.max(0, Math.min(points.length - 1, (at ?? points.length - 1) + (at === null ? 0 : step))));
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line className="p-line-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
            <text x={L - 6} y={y(v) + 4} textAnchor="end">
              {format(v).replace('.0', '')}
            </text>
          </g>
        ))}
        {cur && <line className="p-line-cross" x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} />}
        <polyline className="p-line-path" points={points.map((p) => `${x(p)},${y(p.value)}`).join(' ')} />
        {points.map((p) => (
          <circle key={p.day} className="p-line-dot" cx={x(p)} cy={y(p.value)} r={p === cur ? 6 : 4.5} />
        ))}
        <text className="p-line-end" x={x(last) + 9} y={y(last.value) + 4}>
          {format(last.value)}
        </text>
        <text x={x(points[0])} y={H - 6} textAnchor="middle">
          {md(points[0].day)}
        </text>
        {span > 0 && (
          <text x={x(last)} y={H - 6} textAnchor="middle">
            {md(last.day)}
          </text>
        )}
      </svg>
      {cur && (
        <div className="p-line-tip" style={{ left: `${Math.min(80, Math.max(20, (x(cur) / W) * 100))}%` }}>
          <strong>{format(cur.value)}</strong> {md(cur.day)}（{cur.note}）
        </div>
      )}
    </figure>
  );
}

/** 目盛りの上限（秒）。きりのよい数にする。 */
function niceMax(v: number): number {
  return [2, 4, 6, 10, 20, 30, 60, 120].find((m) => m >= v) ?? Math.ceil(v / 60) * 60;
}

/** 回答時間（秒）の推移。目盛りの上限はデータに合わせる。 */
function TimeLine({ title, points }: { title: string; points: Point[] }) {
  const top = niceMax(Math.max(0, ...points.map((p) => p.value)));
  return <DayLine title={title} points={points} max={top} ticks={[0, top / 2, top]} format={(v) => `${v.toFixed(1)}秒`} />;
}

function RateLine({ title, points }: { title: string; points: Point[] }) {
  return <DayLine title={title} points={points} max={100} ticks={[0, 50, 100]} format={(v) => `${Math.round(v)}%`} />;
}

interface Trend {
  rules: Report['rules'];
  forms: { id: string; answers: number; accuracy: number; firstMs: number; recentMs: number; days: { day: string; answers: number; accuracy: number; recentMs: number }[] }[];
}

/** 問題の形式（出すもの → 答えるもの） */
const FORM: Record<string, string> = {
  '': 'すべて',
  'music.key:name': '名前 → 鍵盤',
  'music.key:staff': '楽譜 → 鍵盤',
  'music.name:key': '鍵盤 → 名前',
  'music.name:staff': '楽譜 → 名前',
  'music.staff:name': '名前 → 楽譜',
  'music.staff:key': '鍵盤 → 楽譜',
};

/** 1つの音の正解率と回答時間の推移（音の詳細画面）。 */
export function NoteTrend({ childId, skillId }: { childId: string; skillId: string }) {
  const [formId, setForm] = useState('');
  const q = useQuery({ queryKey: ['p-music', childId, skillId], queryFn: () => get<Trend>(`/parent/children/${childId}/music/${encodeURIComponent(skillId)}`) });
  if (!q.data) return <section className="p-card">{q.isError ? '推移を読み込めませんでした。' : '読み込み中…'}</section>;
  const { rules, forms } = q.data;
  const form = forms.find((f) => f.id === formId) ?? forms[0];
  return (
    <section className="p-card">
      <h2>正解率と回答時間の推移</h2>
      {!form ? (
        <p className="p-muted">まだ回答がありません。</p>
      ) : (
        <>
          <div className="p-tabs" role="group" aria-label="問題の形式">
            {forms.map((f) => (
              <button type="button" key={f.id} className={f.id === form.id ? 'is-on' : ''} aria-pressed={f.id === form.id} onClick={() => setForm(f.id)}>
                {FORM[f.id] ?? f.id}
              </button>
            ))}
          </div>
          <div className="p-music-charts">
            <RateLine title={`正解率（最近${rules.recentAnswers}回）`} points={form.days.map((d) => ({ day: d.day, value: d.accuracy * 100, note: `この日 ${d.answers}問` }))} />
            <TimeLine title={`回答時間（最近${rules.compareAnswers}回の中央値）`} points={form.days.filter((d) => d.recentMs > 0).map((d) => ({ day: d.day, value: d.recentMs / 1000, note: `この日 ${d.answers}問` }))} />
          </div>
          <p className="p-muted">
            1つの音は1日に数問しか出ないので、その日までの最近の回答をまとめた値で表しています。回答時間はヒントなしで正解した問題だけです。
          </p>
          <div className="p-table-wrap">
            <table className="p-table">
              <caption>問題の形式ごと</caption>
              <thead>
                <tr>
                  <th>形式</th>
                  <th>正解率（最近{rules.recentAnswers}回）</th>
                  <th>回答時間（最初 → 最近）</th>
                  <th>回答数</th>
                </tr>
              </thead>
              <tbody>
                {forms.map((f) => (
                  <tr key={f.id}>
                    <td>{FORM[f.id] ?? f.id}</td>
                    <td>{pct(f.accuracy)}</td>
                    <td>
                      {f.firstMs > 0 && `${sec(f.firstMs)} → `}
                      {f.recentMs > 0 ? sec(f.recentMs) : '—'}
                    </td>
                    <td>{f.answers}回</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>
              日ごとの数字（{FORM[form.id] ?? form.id}・直近{rules.days}日）
            </summary>
            <div className="p-table-wrap">
              <table className="p-table">
                <thead>
                  <tr>
                    <th>日付</th>
                    <th>この日の回答数</th>
                    <th>正解率</th>
                    <th>回答時間</th>
                  </tr>
                </thead>
                <tbody>
                  {[...form.days].reverse().map((d) => (
                    <tr key={d.day}>
                      <td>{d.day}</td>
                      <td>{d.answers}問</td>
                      <td>{pct(d.accuracy)}</td>
                      <td>{d.recentMs > 0 ? sec(d.recentMs) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}

/** 音の記録: 回答時間が短くなっているか、どの音が苦手か。 */
export function MusicReportPage() {
  const { id } = useParams();
  const [topicId, setTopic] = useState('');
  const q = useQuery({ queryKey: ['p-music', id], queryFn: () => get<Report>(`/parent/children/${id}/music`) });
  if (!q.data) return <p>{q.isError ? '読み込めませんでした。' : '読み込み中…'}</p>;
  const { rules, topics } = q.data;
  const topic = topics.find((t) => t.id === topicId) ?? topics[0];
  if (!topic) {
    return (
      <section className="p-card">
        <h1>音の記録</h1>
        <p>
          まだ音楽の回答がありません。<Link to={`/parent/c/${id}/theme`}>出題テーマ</Link>で「音楽」か「両方」を選ぶと、ここに記録がたまります。
        </p>
      </section>
    );
  }
  const skills = q.data.skills.filter((s) => topic.id === '' || s.topicId === topic.id);
  const timed = topic.days.filter((d) => d.medianMs > 0);
  const weak = skills.filter((s) => s.level === 'weak').length;
  const slow = skills.filter((s) => s.slow).length;
  return (
    <div className="p-stack">
      <section className="p-card">
        <h1>音の記録</h1>
        <div className="p-tabs" role="group" aria-label="内容">
          {topics.map((t) => (
            <button type="button" key={t.id} className={t.id === topic.id ? 'is-on' : ''} aria-pressed={t.id === topic.id} onClick={() => setTopic(t.id)}>
              {t.title}
            </button>
          ))}
        </div>
        <h2>速くなっている？</h2>
        {topic.compared > 0 ? (
          <p>
            同じ音どうしで最初と最近を比べると、{topic.compared}種類のうち <strong>{topic.faster}種類で速くなっています</strong>（{sec(topic.firstMs)} → <strong>{sec(topic.recentMs)}</strong>）。
          </p>
        ) : (
          <p className="p-muted">同じ音に{rules.compareAnswers * 2}回正解すると、最初と最近の速さをここで比べられます。</p>
        )}
        <div className="p-music-charts">
          <TimeLine title="1問の回答時間（日ごと）" points={timed.map((d) => ({ day: d.day, value: d.medianMs / 1000, note: `${d.answers}問` }))} />
          <RateLine title="正解率（日ごと）" points={topic.days.map((d) => ({ day: d.day, value: (d.correct / d.answers) * 100, note: `${d.answers}問中${d.correct}問` }))} />
        </div>
        <p className="p-muted">
          回答時間は、問題が出てから答えるまでの時間です。ヒントなしで正解した問題の中央値で、席を外した1回などには影響されにくくなっています。新しい音や和音が増えた日は長くなることがあるので、上の「同じ音どうし」の比較が目安になります。
        </p>
        <details>
          <summary>日ごとの数字（直近{rules.days}日）</summary>
          <div className="p-table-wrap">
            <table className="p-table">
              <thead>
                <tr>
                  <th>日付</th>
                  <th>回答数</th>
                  <th>正解率</th>
                  <th>回答時間</th>
                </tr>
              </thead>
              <tbody>
                {[...topic.days].reverse().map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    <td>{d.answers}問</td>
                    <td>{pct(d.correct / d.answers)}</td>
                    <td>{d.medianMs ? sec(d.medianMs) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section className="p-card">
        <h2>苦手な音</h2>
        <p>
          まちがえやすい音 <strong>{weak}</strong>・時間がかかる音 <strong>{slow}</strong>（苦手な順）。音の名前を押すと、その音の推移が見られます。
        </p>
        <div className="p-table-wrap">
          <table className="p-table p-music-table">
            <thead>
              <tr>
                <th>音</th>
                <th>ようす</th>
                <th>正解率（最近{rules.recentAnswers}回）</th>
                <th>回答時間（最初 → 最近）</th>
                <th>まちがえた答え</th>
                <th>回答数</th>
              </tr>
            </thead>
            <tbody>
              {skills.map((s) => {
                const m = parseMusicSkill(s.skillId);
                return (
                  <tr key={s.skillId}>
                    <td>
                      <Link to={`/parent/c/${id}/skill/${encodeURIComponent(s.skillId)}`} className="p-music-note">
                        {m?.clef && <Staff clef={m.clef} notes={m.notes} label="" />}
                        <span>
                          {skillPrefix(s.skillId)}
                          {s.name}
                        </span>
                      </Link>
                    </td>
                    <td className="p-level">{s.level === 'weak' && s.slow ? (
                      <>
                        {LEVEL.weak}
                        <br />
                        {LEVEL.slow}
                      </>
                    ) : (
                      LEVEL[s.level]
                    )}</td>
                    <td>{pct(s.accuracy)}</td>
                    <td>
                      {s.firstMs > 0 && `${sec(s.firstMs)} → `}
                      {s.recentMs > 0 ? sec(s.recentMs) : '—'}
                    </td>
                    <td>{s.mistakes.map((x) => `${x.name}（${x.count}回）`).join('、') || '—'}</td>
                    <td>{s.answers}回</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="p-muted">
          「まちがえやすい」は最近の正解率が{pct(rules.weakAccuracy)}未満か、ニガテになっている音、「時間がかかる」は同じ内容の音のふつうの速さの{rules.slowRatio}倍より遅い音です。ヒントを使った正解は、正解率に数えません。
        </p>
      </section>
    </div>
  );
}
