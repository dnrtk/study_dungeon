import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, del, get, post, put } from '../api';
import { useChildren, type ChildSummary } from './ParentShell';
import { AVATARS } from '../kid/KidShell';
import { isMusicSkill, suggestTheme, THEME_LABEL, ThemeLine, type ThemeData, type ThemeId } from './Theme';

interface DayLimits {
  studyLimitMin: number;
  quota: number;
  newPerDay: number;
  funBaseMin: number;
  funPerExtraMin: number;
  funMaxMin: number;
  windowStart: string;
  windowEnd: string;
  breakEveryMin: number;
}

interface ChildSettings {
  default: DayLimits;
  weekday: Record<string, DayLimits>;
  limitOffKeepsWindow: boolean;
  limitOffKeepsBreak: boolean;
  limitOffStudyDefault: boolean;
  limitOffFunDefault: boolean;
  strictness: 'easy' | 'normal' | 'strict';
  showGrid: boolean;
  allowFinger: boolean;
  targetRetention: number;
  maxIntervalDays: number;
  nigateThreshold: number;
  nigateMaxInterval: number;
  nigateRecoverDays: number;
  wakeRatio: number;
  hardSeconds: number;
  easySeconds: number;
  maxReviewsPerDay: number;
  useUnreviewedItems: boolean;
  sound: boolean;
  theme: 'kanji' | 'music' | 'both';
  musicShare: number;
  musicNewPerDay: number;
}

const DAYS: [string, string][] = [
  ['mon', '月'],
  ['tue', '火'],
  ['wed', '水'],
  ['thu', '木'],
  ['fri', '金'],
  ['sat', '土'],
  ['sun', '日'],
];

function Num({ label, value, onChange, step = 1, min = 0, max, suffix }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string }) {
  return (
    <label className="p-field">
      <span>{label}</span>
      <span className="p-field-input">
        <input type="number" value={value} step={step} min={min} max={max} onChange={(e) => onChange(Number(e.target.value))} />
        {suffix}
      </span>
    </label>
  );
}

function Check({ label, value, onChange, help }: { label: string; value: boolean; onChange: (v: boolean) => void; help?: string }) {
  return (
    <label className="p-check">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {help && <small className="p-muted"> {help}</small>}
      </span>
    </label>
  );
}

function LimitsForm({ v, onChange }: { v: DayLimits; onChange: (v: DayLimits) => void }) {
  const set = <K extends keyof DayLimits>(k: K, val: DayLimits[K]) => onChange({ ...v, [k]: val });
  return (
    <div className="p-grid">
      <Num label="学習時間の上限" value={v.studyLimitMin} onChange={(x) => set('studyLimitMin', x)} suffix="分/日" />
      <Num label="学習ノルマ" value={v.quota} onChange={(x) => set('quota', x)} min={1} suffix="問/日" />
      <Num label="新しい字の上限" value={v.newPerDay} onChange={(x) => set('newPerDay', x)} suffix="字/日" />
      <Num label="おたのしみの基本時間" value={v.funBaseMin} onChange={(x) => set('funBaseMin', x)} suffix="分" />
      <Num label="追加学習で増える時間" value={v.funPerExtraMin} step={0.5} onChange={(x) => set('funPerExtraMin', x)} suffix="分/問" />
      <Num label="おたのしみの上限" value={v.funMaxMin} onChange={(x) => set('funMaxMin', x)} suffix="分/日" />
      <label className="p-field">
        <span>利用できる時間帯</span>
        <span className="p-field-input">
          <input type="time" value={v.windowStart} onChange={(e) => set('windowStart', e.target.value)} />〜
          <input type="time" value={v.windowEnd} onChange={(e) => set('windowEnd', e.target.value)} />
        </span>
      </label>
      <Num label="休憩の声かけ" value={v.breakEveryMin} onChange={(x) => set('breakEveryMin', x)} suffix="分ごと（0で無効）" />
    </div>
  );
}

/** Settings per child (2.3, 2.4, 3.3, 4.7). */
export function ChildSettingsPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['p-settings', id], queryFn: () => get<ChildSettings>(`/parent/children/${id}/settings`) });
  const [s, setS] = useState<ChildSettings | null>(null);
  const [tab, setTab] = useState('default');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (!s) return <p>読み込み中…</p>;
  const set = <K extends keyof ChildSettings>(k: K, v: ChildSettings[K]) => setS({ ...s, [k]: v });
  const limits = tab === 'default' ? s.default : s.weekday[tab];
  return (
    <form
      className="p-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await put(`/parent/children/${id}/settings`, s);
          setMsg('保存しました');
        } catch (err) {
          setMsg(err instanceof ApiError ? `保存できません：${err.message}` : '保存できません');
        }
      }}
    >
      <section className="p-card">
        <div className="p-card-head">
          <h1>時間制限</h1>
        </div>
        <div className="p-tabs">
          <button type="button" className={tab === 'default' ? 'is-on' : ''} onClick={() => setTab('default')}>
            基本
          </button>
          {DAYS.map(([k, l]) => (
            <button type="button" key={k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>
              {l}
              {s.weekday[k] ? '＊' : ''}
            </button>
          ))}
        </div>
        {tab !== 'default' && !limits ? (
          <p>
            {DAYS.find((d) => d[0] === tab)?.[1]}曜日は基本設定を使っています。
            <button type="button" className="p-btn" onClick={() => set('weekday', { ...s.weekday, [tab]: { ...s.default } })}>
              この曜日だけ変える
            </button>
          </p>
        ) : (
          <>
            <LimitsForm v={limits} onChange={(v) => (tab === 'default' ? set('default', v) : set('weekday', { ...s.weekday, [tab]: v }))} />
            {tab !== 'default' && (
              <button
                type="button"
                className="p-btn"
                onClick={() => {
                  const w = { ...s.weekday };
                  delete w[tab];
                  set('weekday', w);
                }}
              >
                基本設定に戻す
              </button>
            )}
          </>
        )}
        <h3>今日だけ時間制限OFF</h3>
        <Check label="ワンタップで学習時間の上限もOFFにする" value={s.limitOffStudyDefault} onChange={(v) => set('limitOffStudyDefault', v)} />
        <Check label="ワンタップでおたのしみ時間の上限をOFFにする" value={s.limitOffFunDefault} onChange={(v) => set('limitOffFunDefault', v)} />
        <Check label="OFFの日も利用できる時間帯を守る" value={s.limitOffKeepsWindow} onChange={(v) => set('limitOffKeepsWindow', v)} />
        <Check label="OFFの日も休憩の声かけをする" value={s.limitOffKeepsBreak} onChange={(v) => set('limitOffKeepsBreak', v)} />
      </section>

      <section className="p-card">
        <h2>書き取りの判定</h2>
        <label className="p-field">
          <span>判定の厳しさ</span>
          <select value={s.strictness} onChange={(e) => set('strictness', e.target.value as ChildSettings['strictness'])}>
            <option value="easy">やさしい（最初はこれ）</option>
            <option value="normal">ふつう</option>
            <option value="strict">きびしい</option>
          </select>
        </label>
        <Check label="田の字の補助線を出す" value={s.showGrid} onChange={(v) => set('showGrid', v)} />
        <Check label="指での入力をいつも許可する" help="電池で動くペンを一度でも使った端末では、手のひらの誤入力を防ぐため指とタッチペン（ゴム先・ディスク先）の入力を無視します。ペンをなくしたときなどはここをオンにしてください。電池で動くペンを使っていない端末では、オフのままでも指とタッチペンで書けます。" value={s.allowFinger} onChange={(v) => set('allowFinger', v)} />
        <Check label="効果音" value={s.sound} onChange={(v) => set('sound', v)} />
      </section>

      <section className="p-card">
        <h2>復習のスケジュール</h2>
        <div className="p-grid">
          <Num label="目標定着率" value={Math.round(s.targetRetention * 100)} min={70} max={97} onChange={(v) => set('targetRetention', v / 100)} suffix="%" />
          <Num label="復習間隔の上限" value={s.maxIntervalDays} min={1} onChange={(v) => set('maxIntervalDays', v)} suffix="日" />
          <Num label="ニガテにする忘れた回数（これを超えたら）" value={s.nigateThreshold} min={1} onChange={(v) => set('nigateThreshold', v)} suffix="回" />
          <Num label="ニガテの字の間隔の上限" value={s.nigateMaxInterval} min={1} onChange={(v) => set('nigateMaxInterval', v)} suffix="日" />
          <Num label="ニガテを外す連続正解" value={s.nigateRecoverDays} min={1} onChange={(v) => set('nigateRecoverDays', v)} suffix="日" />
          <Num label="掘り起こしの割合" value={Math.round(s.wakeRatio * 100)} min={0} max={50} onChange={(v) => set('wakeRatio', v / 100)} suffix="%" />
          <Num label="1日の復習の上限" value={s.maxReviewsPerDay} min={1} onChange={(v) => set('maxReviewsPerDay', v)} suffix="問" />
          <Num label="「迷った」とみなす書き始めまでの秒数" value={s.hardSeconds} min={1} onChange={(v) => set('hardSeconds', v)} suffix="秒" />
          <Num label="「すらすら」とみなす秒数" value={s.easySeconds} min={1} onChange={(v) => set('easySeconds', v)} suffix="秒" />
        </div>
        <Check label="未確認の例文も出題する" value={s.useUnreviewedItems} onChange={(v) => set('useUnreviewedItems', v)} />
      </section>
      <div className="p-sticky-save">
        <button type="submit" className="p-btn is-primary">
          保存
        </button>
        <span role="status">{msg}</span>
      </div>
    </form>
  );
}

interface ScopeData {
  courses: { id: string; title: string; grade: number }[];
  units: { id: string; courseId: string; title: string }[];
  skills: { id: string; char: string; unitId: string; enabled: boolean }[];
}

/** 学習範囲: which characters may be introduced as new (2.4). */
export function ScopePage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['p-scope', id], queryFn: () => get<ScopeData>(`/parent/children/${id}/scope`) });
  const tq = useQuery({ queryKey: ['p-theme', id], queryFn: () => get<ThemeData>(`/parent/children/${id}/theme`) });
  const [ask, setAsk] = useState<ThemeId | null>(null);
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState('');
  const [editUnit, setEditUnit] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  useEffect(() => {
    if (q.data) setFlags(Object.fromEntries(q.data.skills.map((s) => [s.id, s.enabled])));
  }, [q.data]);
  if (!q.data || !tq.data) return <p>{q.isError || tq.isError ? '読み込めませんでした' : '読み込み中…'}</p>;
  const { theme, musicShare, musicNewPerDay } = tq.data;
  const inTheme = (skillId: string) => theme === 'both' || (theme === 'music') === isMusicSkill(skillId);
  const isOn = (music: boolean) => q.data.skills.some((s) => isMusicSkill(s.id) === music && flags[s.id]);
  const courseInTheme = (courseId: string) => {
    const units = new Set(q.data.units.filter((u) => u.courseId === courseId).map((u) => u.id));
    return q.data.skills.some((s) => units.has(s.unitId) && inTheme(s.id));
  };
  // 変更してからは、前の確認や「保存しました」を残さない
  const change = (f: Record<string, boolean>) => {
    setFlags({ ...flags, ...f });
    setAsk(null);
    setMsg('');
  };
  const store = async (newTheme: ThemeId | null) => {
    setAsk(null);
    try {
      let tomorrow = false;
      if (newTheme) tomorrow = (await put<ThemeData>(`/parent/children/${id}/theme`, { theme: newTheme, musicShare, musicNewPerDay, skills: flags })).appliesTomorrow;
      else await put(`/parent/children/${id}/scope`, { skills: flags });
      const saved = newTheme ? `保存して、テーマを「${THEME_LABEL[newTheme]}」に変えました` : '保存しました';
      setMsg(tomorrow ? `${saved}。今日はもう問題を始めているので、明日の問題から変わります。` : `${saved}（今日まだ答えていなければ、今日の問題にもすぐ反映されます）`);
      await qc.invalidateQueries();
    } catch (e) {
      setMsg(e instanceof ApiError ? `保存できません：${e.message}` : '保存できません');
    }
  };
  const save = () => {
    const s = suggestTheme(theme, isOn(false), isOn(true));
    setMsg('');
    if (s) setAsk(s);
    else void store(null);
  };
  return (
    <section className="p-card">
      <div className="p-card-head">
        <h1>学習範囲</h1>
      </div>
      <ThemeLine childId={id!} theme={theme} />
      <p className="p-muted">ここで選ぶのは、新しく出す字と音です。漢字と音楽のどちらを出すかは「出題テーマ」で決まります。学習済みの字の復習は範囲に関係なく続きます。単元名は教科書に合わせて変更できます。</p>
      {q.data.courses.map((c) => (
        <div key={c.id}>
          <h2>{c.title}</h2>
          {!courseInTheme(c.id) && <p>⚠ 今のテーマ「{THEME_LABEL[theme]}」では出題されません。出すには、上の「テーマを変える」で選んでください。</p>}
          {q.data.units
            .filter((u) => u.courseId === c.id)
            .map((u) => {
              const sk = q.data.skills.filter((s) => s.unitId === u.id);
              const all = sk.every((s) => flags[s.id]);
              return (
                <div key={u.id} className={`p-unit${sk.some((s) => inTheme(s.id)) ? '' : ' p-off-theme'}`}>
                  <div className="p-unit-head">
                    <label className="p-check">
                      <input type="checkbox" checked={all} onChange={(e) => change(Object.fromEntries(sk.map((s) => [s.id, e.target.checked])))} />
                      {editUnit === u.id ? (
                        <>
                          <input value={title} onChange={(e) => setTitle(e.target.value)} />
                          <button
                            type="button"
                            className="p-btn"
                            onClick={async () => {
                              await put(`/parent/units/${u.id}`, { title });
                              setEditUnit(null);
                              await q.refetch();
                            }}
                          >
                            決定
                          </button>
                        </>
                      ) : (
                        <strong>{u.title}</strong>
                      )}
                    </label>
                    {editUnit !== u.id && (
                      <button
                        type="button"
                        className="p-link-btn"
                        onClick={() => {
                          setEditUnit(u.id);
                          setTitle(u.title);
                        }}
                      >
                        名前を変える
                      </button>
                    )}
                  </div>
                  <div className="p-chips">
                    {sk.map((s) => (
                      <button key={s.id} type="button" className={`p-kchip${flags[s.id] ? ' is-on' : ''}`} aria-pressed={!!flags[s.id]} onClick={() => change({ [s.id]: !flags[s.id] })}>
                        {s.char}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
        </div>
      ))}
      <div className="p-sticky-save">
        {ask ? (
          <div className="p-confirm" role="alertdialog" aria-label="テーマの確認">
            <p>
              <strong>{THEME_LABEL[ask]}だけが選ばれています。出題テーマも「{THEME_LABEL[ask]}」に変えますか？</strong>
              <br />
              今のテーマは「{THEME_LABEL[theme]}」です。{theme === 'both' ? '変えないと、選んでいないほうは新しい問題が出ません。' : `変えないと、${THEME_LABEL[ask]}は出題されません。`}
            </p>
            <button type="button" className="p-btn is-primary" onClick={() => void store(ask)}>
              テーマも「{THEME_LABEL[ask]}」に変えて保存
            </button>
            <button type="button" className="p-btn" onClick={() => void store(null)}>
              テーマは変えずに保存
            </button>
            <button type="button" className="p-btn" onClick={() => setAsk(null)}>
              やめる
            </button>
          </div>
        ) : (
          <button type="button" className="p-btn is-primary" onClick={save}>
            保存
          </button>
        )}
        <span role="status">{msg}</span>
      </div>
    </section>
  );
}

interface TestRow {
  id: number;
  name: string;
  testDay: string;
  createdDay: string;
  skills: string;
}

/** テスト対策 (4.5): more practice before the test, ふりかえり after it. */
export function TestsPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['p-tests', id], queryFn: () => get<TestRow[]>(`/parent/children/${id}/tests`) });
  const scope = useQuery({ queryKey: ['p-scope', id], queryFn: () => get<ScopeData>(`/parent/children/${id}/scope`) });
  const [name, setName] = useState('');
  const [day, setDay] = useState('');
  const [units, setUnits] = useState<string[]>([]);
  const [chars, setChars] = useState('');
  const [err, setErr] = useState('');
  const charSkills = useMemo(() => {
    const byChar = new Map((scope.data?.skills ?? []).map((s) => [s.char, s.id]));
    return [...chars].map((c) => byChar.get(c)).filter((x): x is string => !!x);
  }, [chars, scope.data]);
  return (
    <div className="p-stack">
      <section className="p-card">
        <div className="p-card-head">
          <h1>テスト対策</h1>
        </div>
        <p className="p-muted">
          テスト日と範囲を登録すると、テスト前（10日前・5日前・2日前の目安）に範囲の字が必ず出るように前倒しし、テスト後は7日後・21日後・60日後に「ふりかえり」で出題します。
        </p>
        <form
          className="p-grid"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await post(`/parent/children/${id}/tests`, { name, testDay: day, units, skills: charSkills });
              setName('');
              setUnits([]);
              setChars('');
              setErr('');
              await q.refetch();
            } catch (e2) {
              setErr(e2 instanceof ApiError ? e2.message : '登録できませんでした');
            }
          }}
        >
          <label className="p-field">
            <span>テストの名前</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="漢字50問テスト" />
          </label>
          <label className="p-field">
            <span>テスト日</span>
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
          </label>
          <fieldset className="p-field is-wide">
            <legend>範囲（単元）</legend>
            <div className="p-chips">
              {(scope.data?.units ?? []).map((u) => (
                <label key={u.id} className="p-check">
                  <input type="checkbox" checked={units.includes(u.id)} onChange={(e) => setUnits(e.target.checked ? [...units, u.id] : units.filter((x) => x !== u.id))} />
                  {u.title}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="p-field is-wide">
            <span>範囲（字を直接入力。例：湯洋暗）</span>
            <input value={chars} onChange={(e) => setChars(e.target.value)} />
            <small className="p-muted">{charSkills.length}字</small>
          </label>
          {err && <p className="p-error">{err}</p>}
          <button type="submit" className="p-btn is-primary">
            登録
          </button>
        </form>
      </section>
      <section className="p-card">
        <h2>登録済み</h2>
        <ul className="p-list">
          {(q.data ?? []).map((t) => (
            <li key={t.id}>
              <strong>{t.name}</strong> {t.testDay}（{(JSON.parse(t.skills) as string[]).length}字）
              <button
                type="button"
                className="p-btn"
                onClick={async () => {
                  await del(`/parent/children/${id}/tests/${t.id}`);
                  await q.refetch();
                }}
              >
                削除
              </button>
            </li>
          ))}
          {q.data?.length === 0 && <li className="p-muted">まだありません</li>}
        </ul>
      </section>
    </div>
  );
}

function ChildForm({ initial, onSaved }: { initial?: ChildSummary; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [grade, setGrade] = useState(initial?.grade ?? 3);
  const [avatar, setAvatar] = useState(initial?.avatar ?? 'fox');
  const [pin, setPin] = useState('');
  const [pinMode, setPinMode] = useState<'keep' | 'set' | 'none'>(initial ? 'keep' : 'none');
  const [err, setErr] = useState('');
  return (
    <form
      className="p-grid"
      onSubmit={async (e) => {
        e.preventDefault();
        const body: Record<string, unknown> = { name, grade, avatar };
        if (pinMode === 'set') body.pin = pin;
        if (pinMode === 'none') body.pin = '';
        try {
          if (initial) await put(`/parent/children/${initial.id}`, body);
          else await post('/parent/children', body);
          setErr('');
          onSaved();
          if (!initial) {
            setName('');
            setPin('');
          }
        } catch (e2) {
          setErr(e2 instanceof ApiError ? e2.message : '保存できませんでした');
        }
      }}
    >
      <label className="p-field">
        <span>表示名（ひらがな推奨）</span>
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={12} />
      </label>
      <label className="p-field">
        <span>学年</span>
        <select value={grade} onChange={(e) => setGrade(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6].map((g) => (
            <option key={g} value={g}>
              {g}年生
            </option>
          ))}
        </select>
      </label>
      <fieldset className="p-field is-wide">
        <legend>アバター</legend>
        <div className="p-chips">
          {Object.entries(AVATARS).map(([k, v]) => (
            <button type="button" key={k} className={`p-avatar${avatar === k ? ' is-on' : ''}`} aria-pressed={avatar === k} onClick={() => setAvatar(k)}>
              {v}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="p-field is-wide">
        <legend>PIN（4桁）</legend>
        {initial && (
          <label className="p-check">
            <input type="radio" checked={pinMode === 'keep'} onChange={() => setPinMode('keep')} /> 変更しない
          </label>
        )}
        <label className="p-check">
          <input type="radio" checked={pinMode === 'none'} onChange={() => setPinMode('none')} /> PINなし
        </label>
        <label className="p-check">
          <input type="radio" checked={pinMode === 'set'} onChange={() => setPinMode('set')} /> PINを設定
          {pinMode === 'set' && <input inputMode="numeric" pattern="\d{4}" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value)} required />}
        </label>
      </fieldset>
      {err && <p className="p-error">{err}</p>}
      <button type="submit" className="p-btn is-primary">
        {initial ? '保存' : '登録'}
      </button>
    </form>
  );
}

export function ChildrenPage() {
  const children = useChildren();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const [edit, setEdit] = useState<number | null>(null);
  const saved = () => {
    setEdit(null);
    void qc.invalidateQueries();
  };
  return (
    <div className="p-stack">
      {sp.get('first') && (
        <section className="p-card note">
          <p>保護者アカウントを作成しました。続けて子どもを登録してください。登録後、子ども画面（タブレット）でアバターをタップするとはじめられます。</p>
        </section>
      )}
      <section className="p-card">
        <h1>子どもの登録</h1>
        <ChildForm onSaved={saved} />
      </section>
      {(children.data ?? []).map((c) => (
        <section className="p-card" key={c.id}>
          <div className="p-card-head">
            <h2>
              {AVATARS[c.avatar] ?? '🙂'} {c.name}（{c.grade}年生）{c.hasPin ? '🔒' : ''}
            </h2>
            <button type="button" className="p-btn" onClick={() => setEdit(edit === c.id ? null : c.id)}>
              編集
            </button>
          </div>
          {edit === c.id && <ChildForm initial={c} onSaved={saved} />}
        </section>
      ))}
    </div>
  );
}

export function GlobalSettingsPage() {
  const q = useQuery({ queryKey: ['p-global'], queryFn: () => get<{ dayStartHour: number }>('/parent/settings') });
  const [h, setH] = useState<number | null>(null);
  const [oldPw, setOld] = useState('');
  const [newPw, setNew] = useState('');
  const [msg, setMsg] = useState('');
  const hour = h ?? q.data?.dayStartHour ?? 4;
  return (
    <div className="p-stack">
      <section className="p-card">
        <h1>全体設定</h1>
        <Num label="日付が切り替わる時刻（Asia/Tokyo）" value={hour} min={0} max={12} onChange={setH} suffix="時" />
        <button
          type="button"
          className="p-btn is-primary"
          onClick={async () => {
            await put('/parent/settings', { dayStartHour: hour });
            setMsg('保存しました');
          }}
        >
          保存
        </button>
      </section>
      <section className="p-card">
        <h2>保護者パスワードの変更</h2>
        <form
          className="p-grid"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await post('/parent/password', { old: oldPw, new: newPw });
              setMsg('パスワードを変更しました');
              setOld('');
              setNew('');
            } catch (e2) {
              setMsg(e2 instanceof ApiError ? e2.message : '変更できませんでした');
            }
          }}
        >
          <label className="p-field">
            <span>今のパスワード</span>
            <input type="password" value={oldPw} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" />
          </label>
          <label className="p-field">
            <span>新しいパスワード（6文字以上）</span>
            <input type="password" value={newPw} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" minLength={6} />
          </label>
          <button type="submit" className="p-btn">
            変更
          </button>
        </form>
      </section>
      <p role="status">{msg}</p>
    </div>
  );
}
