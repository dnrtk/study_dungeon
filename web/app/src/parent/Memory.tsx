import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { InputStroke } from '@kd/judge';
import { parseMusicSkill, Staff, StrokeAnimator } from '@kd/item-types';
import { get, post } from '../api';
import { useTemplates } from '../lib/templates';
import { MISTAKE_LABEL } from './Dashboard';
import { NoteTrend } from './MusicReport';
import { skillPrefix } from './Theme';

interface Tile {
  skillId: string;
  char: string;
  unitId: string;
  courseId: string;
  grade: number;
  status: string;
  category: 'new' | 'learning' | 'nigate' | 'mastered' | 'fading';
  r: number;
  stability: number;
  dueDay: string;
  againCount: number;
  enabled: boolean;
}

const CAT: Record<Tile['category'], string> = { new: '未学習', learning: '学習中', nigate: 'ニガテ', mastered: '定着', fading: '忘れかけ' };
const CAT_MARK: Record<Tile['category'], string> = { new: '', learning: '・', nigate: '!', mastered: '◎', fading: '△' };

/** 漢字の記憶マップ: tiles in 配当表 order, colored by memory (2.4). */
export function MemoryMap() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['p-map', id], queryFn: () => get<{ tiles: Tile[]; units: { id: string; courseId: string; title: string }[]; courses: { id: string; title: string; grade: number }[] }>(`/parent/children/${id}/skills`) });
  const [filter, setFilter] = useState<Tile['category'] | 'all'>('all');
  const [course, setCourse] = useState<string | null>(null);
  if (!q.data) return <p>読み込み中…</p>;
  // 初期表示は、いちばん多く学習しているコース（まだなければ最後の学年）
  const studied = (c: string) => q.data.tiles.filter((t) => t.courseId === c && t.status !== 'new').length;
  const most = [...q.data.courses].sort((a, b) => studied(b.id) - studied(a.id))[0];
  const cur = course ?? (most && studied(most.id) > 0 ? most.id : q.data.courses.at(-1)?.id);
  const tiles = q.data.tiles.filter((t) => t.courseId === cur);
  const counts = tiles.reduce<Record<string, number>>((m, t) => ((m[t.category] = (m[t.category] ?? 0) + 1), m), {});
  return (
    <section className="p-card">
      <div className="p-card-head">
        <h1>記憶マップ</h1>
      </div>
      <div className="p-tabs">
        {q.data.courses.map((c) => (
          <button type="button" key={c.id} className={c.id === cur ? 'is-on' : ''} onClick={() => setCourse(c.id)}>
            {c.title}
          </button>
        ))}
      </div>
      <div className="p-filter" role="group" aria-label="絞り込み">
        <button type="button" className={filter === 'all' ? 'is-on' : ''} onClick={() => setFilter('all')}>
          すべて（{tiles.length}）
        </button>
        {(Object.keys(CAT) as Tile['category'][]).map((k) => (
          <button type="button" key={k} className={`cat-${k}${filter === k ? ' is-on' : ''}`} onClick={() => setFilter(k)}>
            {CAT_MARK[k]} {CAT[k]}（{counts[k] ?? 0}）
          </button>
        ))}
      </div>
      {q.data.units
        .filter((u) => u.courseId === cur)
        .map((u) => {
          const ts = tiles.filter((t) => t.unitId === u.id && (filter === 'all' || t.category === filter));
          if (!ts.length) return null;
          return (
            <div key={u.id} className="p-unit">
              <h3>{u.title}</h3>
              <div className="p-tiles">
                {ts.map((t) => (
                  <Link
                    key={t.skillId}
                    to={`/parent/c/${id}/skill/${encodeURIComponent(t.skillId)}`}
                    className={`p-tile cat-${t.category}${t.enabled ? '' : ' is-off'}`}
                    title={`${t.char}：${CAT[t.category]}${t.status !== 'new' ? ` / 想起率 ${Math.round(t.r * 100)}% / 安定度 ${t.stability.toFixed(1)}日 / 次回 ${t.dueDay}` : ''}`}
                  >
                    <span className="p-tile-char">{t.char}</span>
                    <span className="p-tile-mark" aria-label={CAT[t.category]}>
                      {CAT_MARK[t.category]}
                    </span>
                    {t.status !== 'new' && <span className="p-tile-r" style={{ width: `${Math.round(t.r * 100)}%` }} />}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      <p className="p-muted">色と記号：◎定着（緑）／・学習中（黄）／△忘れかけ（橙）／!ニガテ（赤）／無印は未学習。下のバーは今思い出せる確率。薄い字は学習範囲外。</p>
    </section>
  );
}

interface AttemptRow {
  attemptId: number;
  skillId: string;
  pos: number;
  correct: number;
  score: number;
  stars: number;
  issues: string;
  override: number;
  day: string;
  mode: string;
  hintUsed: number;
  rewrote: number;
  dontKnow: number;
  firstStrokeMs: number;
  durationMs: number;
  createdAt: string;
}

const MODE: Record<string, string> = { review: '復習', nigate: 'ニガテ', wake: '掘り起こし', new: 'まなぶ', retry: '再出題', boss: 'ボス戦', test: 'テスト対策', extra: '追加', preview: '先取り', drill: 'ドリル' };

/** Replays handwriting with its real timing. */
export function Replay({ strokes, boxSize, size = 200 }: { strokes: InputStroke[]; boxSize: number; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [run, setRun] = useState(0);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size * dpr;
    cv.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = size / boxSize;
    const t0 = strokes[0]?.points[0]?.t ?? 0;
    const end = strokes.at(-1)?.points.at(-1)?.t ?? 0;
    const start = performance.now();
    let raf = 0;
    const draw = () => {
      const el = performance.now() - start + t0;
      ctx.fillStyle = '#fffdf7';
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(220,120,90,.35)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(size / 2, 0);
      ctx.lineTo(size / 2, size);
      ctx.moveTo(0, size / 2);
      ctx.lineTo(size, size / 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = '#23305a';
      ctx.lineWidth = Math.max(3, size * 0.04);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const s of strokes) {
        const pts = s.points.filter((p) => p.t <= el);
        if (!pts.length) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0].x * k, pts[0].y * k);
        for (const p of pts) ctx.lineTo(p.x * k, p.y * k);
        ctx.stroke();
      }
      if (el < end + 200) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [strokes, boxSize, size, run]);
  return (
    <div className="p-replay">
      <canvas ref={ref} style={{ width: size, height: size }} aria-label="書き順の再生" />
      <button type="button" className="p-btn" onClick={() => setRun(run + 1)}>
        ▶ もう一度再生
      </button>
    </div>
  );
}

function AttemptReplay({ attemptId, skillId }: { attemptId: number; skillId: string }) {
  const q = useQuery({
    queryKey: ['p-attempt', attemptId],
    queryFn: () => get<{ detail: { boxSize: number; boxes: { skillId: string; strokes: InputStroke[] }[] } }>(`/parent/attempts/${attemptId}`),
  });
  const box = q.data?.detail.boxes?.find((b) => b.skillId === skillId);
  if (!q.data) return <p>読み込み中…</p>;
  if (!box) return <p className="p-muted">ストロークがありません</p>;
  return <Replay strokes={box.strokes} boxSize={q.data.detail.boxSize || 300} />;
}

/** 漢字の詳細: history, next review, stability, lapses, typical mistakes, replay, override (2.4). */
export function SkillDetail() {
  const { id, skillId } = useParams();
  const sid = decodeURIComponent(skillId ?? '');
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['p-skill', id, sid],
    queryFn: () =>
      get<{
        char: { char: string; on: string[]; kun: string[] };
        attempts: AttemptRow[];
        mistakes: Record<string, number>;
        state?: { status: string; dueDay: string; stability: number; difficulty: number; againCount: number; lapses: number; reps: number; nigate: boolean; r: number; firstDay: string; lastReviewDay: string };
      }>(`/parent/children/${id}/skills/${encodeURIComponent(sid)}`),
  });
  const [open, setOpen] = useState<number | null>(null);
  const music = parseMusicSkill(sid);
  const tpl = useTemplates(q.data && !music ? [q.data.char.char] : []);
  const rows = useMemo(() => [...(q.data?.attempts ?? [])].reverse(), [q.data]);
  if (!q.data) return <p>読み込み中…</p>;
  const s = q.data.state;
  const override = async (attemptId: number, correct: boolean, pos: number) => {
    await post(`/parent/attempts/${attemptId}/override`, { correct, pos });
    await qc.invalidateQueries({ queryKey: ['p-skill'] });
    await qc.invalidateQueries({ queryKey: ['p-map'] });
    await qc.invalidateQueries({ queryKey: ['p-music'] });
  };
  return (
    <div className="p-stack">
      <section className="p-card">
        <div className="p-card-head">
          <h1 className={music ? undefined : 'p-kanji-title'}>
            {skillPrefix(sid)}
            {q.data.char.char}
          </h1>
        </div>
        <div className="p-detail-grid">
          {music?.clef && (
            <div className="p-staff">
              <Staff clef={music.clef} notes={music.notes} label={q.data.char.char} />
            </div>
          )}
          {!music && tpl && <StrokeAnimator template={tpl[q.data.char.char]} size={160} />}
          {s ? (
            <dl className="p-stats">
              <div>
                <dt>状態</dt>
                <dd>
                  {s.nigate ? 'ニガテ' : { new: '未学習', learning: '学習中', review: '復習中', mastered: '定着' }[s.status]}
                </dd>
              </div>
              <div>
                <dt>次の出題日</dt>
                <dd>{s.dueDay}</dd>
              </div>
              <div>
                <dt>今思い出せる確率</dt>
                <dd>{Math.round(s.r * 100)}%</dd>
              </div>
              <div>
                <dt>定着度（安定度）</dt>
                <dd>{s.stability.toFixed(1)}日</dd>
              </div>
              <div>
                <dt>忘れた回数</dt>
                <dd>{s.againCount}</dd>
              </div>
              <div>
                <dt>よくある間違い</dt>
                <dd>
                  {Object.entries(q.data.mistakes)
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => `${MISTAKE_LABEL[k] ?? k} ${v}`)
                    .join('・') || '—'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="p-muted">まだ学習していません</p>
          )}
        </div>
      </section>
      {music && id && <NoteTrend childId={id} skillId={sid} />}
      <section className="p-card">
        <h2>回答履歴</h2>
        <p className="p-muted">自動判定がおかしいときは「正解にする / 不正解にする」で上書きできます。復習スケジュールも計算し直されます。</p>
        <div className="p-table-wrap">
          <table className="p-table">
            <thead>
              <tr>
                <th>日付</th>
                <th>種類</th>
                <th>判定</th>
                <th>回答時間</th>
                <th>きれいさ</th>
                <th>指摘</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const eff = r.override >= 0 ? r.override === 1 : r.correct === 1;
                return (
                  <tr key={`${r.attemptId}-${r.pos}`}>
                    <td>{r.day}</td>
                    <td>
                      {MODE[r.mode] ?? r.mode}
                      {r.dontKnow ? '（わからない）' : ''}
                      {r.hintUsed ? '（ヒント）' : ''}
                    </td>
                    <td>
                      {eff ? '⭕' : '❌'}
                      {r.override >= 0 && <small>（上書き）</small>}
                    </td>
                    <td>{(r.durationMs / 1000).toFixed(1)}秒</td>
                    <td>{eff ? '★'.repeat(r.stars) : '—'}</td>
                    <td className="p-small">{(JSON.parse(r.issues) as string[]).join(', ') || '—'}</td>
                    <td className="p-actions">
                      {!music && (
                        <button type="button" className="p-btn" onClick={() => setOpen(open === r.attemptId ? null : r.attemptId)}>
                          再生
                        </button>
                      )}
                      <button type="button" className="p-btn" onClick={() => override(r.attemptId, !eff, r.pos)}>
                        {eff ? '不正解にする' : '正解にする'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {open !== null && (
          <div className="p-replay-box">
            <AttemptReplay attemptId={open} skillId={sid} />
          </div>
        )}
      </section>
    </div>
  );
}
