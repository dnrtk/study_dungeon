import { useMemo, useState } from 'react';
import { defaultConfig, judge, synthesize, type InputStroke, type JudgeConfig, type Strictness } from '@kd/judge';
import { WritingPad, inputVerdict, penSeen, type InputVerdict, type PointerInfo } from '@kd/item-types';
import { get } from '../api';
import { useTemplates } from '../lib/templates';
import { makeKidTexts } from '../text/kid';

const { kidText } = makeKidTexts({ grade: 0 });

const SIZE = 320;

const VERDICT_LABEL: Record<InputVerdict, string> = {
  pen: '書ける（電池で動くペン）',
  mouse: '書ける（マウス）',
  'mouse-off': '書けない（マウス不可）',
  'finger-allowed': '書ける（指の入力を許可中）',
  'palm-rejected': '書けない（この端末では電池で動くペンが使われたため、手のひら対策で指・タッチペンを無視）',
  touch: '書ける（指またはタッチペン）',
  'too-large': '書けない（接触が大きいため手のひらとみなす）',
};

/**
 * 判定ラボ (3.3): write a character and see the stroke matching, per-stroke distances, scores
 * and advice. Saved answers can be loaded and re-judged with different thresholds.
 */
export function LabPage() {
  const [char, setChar] = useState('湯');
  const [strokes, setStrokes] = useState<InputStroke[]>([]);
  const [strictness, setStrictness] = useState<Strictness>('easy');
  const [cfg, setCfg] = useState<JudgeConfig>(() => structuredClone(defaultConfig));
  const [attemptId, setAttemptId] = useState('');
  const [msg, setMsg] = useState('');
  const [ptr, setPtr] = useState<PointerInfo | null>(null);
  const tpls = useTemplates(char ? [[...char][0]] : []);
  const tpl = tpls?.[[...char][0]];
  const result = useMemo(() => (tpl && strokes.length ? judge({ strokes, boxSize: SIZE, template: tpl, config: cfg, strictness }) : null), [tpl, strokes, cfg, strictness]);
  const level = cfg.levels[strictness];

  const setLevel = (k: keyof typeof level, v: number | boolean) => setCfg({ ...cfg, levels: { ...cfg.levels, [strictness]: { ...level, [k]: v } } });

  const load = async () => {
    try {
      const a = await get<{ detail: { boxSize: number; boxes: { skillId: string; strokes: InputStroke[] }[] }; chars: { char: string; skillId: string }[] }>(`/parent/attempts/${attemptId}`);
      const box = a.detail.boxes[0];
      const k = SIZE / (a.detail.boxSize || 300);
      setChar(a.chars[0]?.char ?? char);
      setStrokes(box.strokes.map((s) => ({ points: s.points.map((p) => ({ ...p, x: p.x * k, y: p.y * k })) })));
      setMsg(`回答 #${attemptId} を読み込みました`);
    } catch {
      setMsg('読み込めませんでした');
    }
  };

  return (
    <div className="p-stack">
      <section className="p-card">
        <h1>判定ラボ</h1>
        <p className="p-muted">字を書くと、お手本との対応付け・画ごとの距離・各スコア・指摘を重ねて表示します。閾値を変えると即座に判定し直します（ここでの変更は保存されません。確定した値は judge-config.json に反映してください）。</p>
        <div className="p-lab">
          <div>
            <div className="p-row">
              <label className="p-field">
                <span>字</span>
                <input value={char} maxLength={1} onChange={(e) => {
                  setChar(e.target.value);
                  setStrokes([]);
                }} className="p-short-input" />
              </label>
              <label className="p-field">
                <span>厳しさ</span>
                <select value={strictness} onChange={(e) => setStrictness(e.target.value as Strictness)}>
                  <option value="easy">やさしい</option>
                  <option value="normal">ふつう</option>
                  <option value="strict">きびしい</option>
                </select>
              </label>
            </div>
            <WritingPad size={SIZE} strokes={strokes} onStrokesChange={setStrokes} startTime={performance.now()} onPointerInfo={setPtr} allowFinger allowMouse showGrid template={tpl} model={result ? 'faint' : 'none'} highlight={result?.feedback.flatMap((f) => f.strokes)} />
            <p className="p-muted" role="status">
              {ptr
                ? `入力の種類: ${ptr.type} ／ 接触の大きさ: ${ptr.width}×${ptr.height}px ／ 筆圧: ${ptr.pressure} → 子ども画面では（指の入力を許可していないとき）: ${VERDICT_LABEL[inputVerdict(ptr.type, ptr.width, ptr.height, { allowFinger: false, allowMouse: true, penSeen: penSeen() })]}`
                : '入力チェック: ここにペンや指で触れると、タブレットが報告する入力の種類と、子ども画面で書けるかどうかを表示します。'}
            </p>
            <div className="p-row">
              <button type="button" className="p-btn" onClick={() => setStrokes(strokes.slice(0, -1))}>
                1画戻す
              </button>
              <button type="button" className="p-btn" onClick={() => setStrokes([])}>
                クリア
              </button>
              <button type="button" className="p-btn" disabled={!tpl} onClick={() => tpl && setStrokes(synthesize(tpl, { boxSize: SIZE, noise: 4, scale: 0.85, seed: Date.now() % 1000 }))}>
                お手本＋ノイズで書く
              </button>
            </div>
            <div className="p-row">
              <input placeholder="回答ID" value={attemptId} onChange={(e) => setAttemptId(e.target.value)} className="p-short-input" />
              <button type="button" className="p-btn" onClick={load}>
                保存済みの回答を読み込む
              </button>
            </div>
            <p role="status">{msg}</p>
          </div>
          {result && tpl && (
            <figure className="p-lab-overlay">
              <svg viewBox="0 0 109 109" width={SIZE} height={SIZE} role="img" aria-labelledby="lab-t">
                <title id="lab-t">正規化した字（青）とお手本（灰）の対応付け</title>
                <rect x="0" y="0" width="109" height="109" fill="#fffdf7" />
                {tpl.strokes.map((s, i) => (
                  <path key={i} d={s.d} fill="none" stroke="rgba(120,130,150,.45)" strokeWidth={3} strokeLinecap="round" />
                ))}
                {result.debug.normalized.map((s, i) => (
                  <polyline key={i} points={s.map((p) => p.join(',')).join(' ')} fill="none" stroke="rgba(40,110,220,.85)" strokeWidth={2} strokeLinecap="round" />
                ))}
                {result.debug.pairs.map((p) => {
                  const w = result.debug.normalized[p.written][16];
                  const t = tpl.strokes[p.template].points[16];
                  return (
                    <g key={p.written}>
                      <line x1={w[0]} y1={w[1]} x2={t[0]} y2={t[1]} stroke="#e4572e" strokeWidth={0.8} />
                      <text x={t[0] + 1} y={t[1] - 1} fontSize={5} fill="#e4572e">
                        {p.template + 1}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <figcaption>灰＝お手本、青＝書いた字（正規化後）、赤線＝画の対応（数字はお手本の画番号）</figcaption>
            </figure>
          )}
        </div>
      </section>
      {result && (
        <section className="p-card">
          <h2>
            判定：{result.correct ? '⭕ 正解' : '❌ 不正解'} ／ きれいさ {result.score}点（{'★'.repeat(result.stars)}）
          </h2>
          <h3>指摘（子どもに見せるのは上位2件）</h3>
          <ul>
            {result.issues.map((i, k) => (
              <li key={k} className={i.severity === 'error' ? 'p-error' : ''}>
                [{i.severity === 'error' ? '誤り' : '助言'}] {i.code}：{kidText.issue(i, result.char)}
              </li>
            ))}
            {result.issues.length === 0 && <li>なし</li>}
          </ul>
          <div className="p-two">
            <div className="p-table-wrap">
              <table className="p-table">
                <caption>画の対応と距離（109座標系）</caption>
                <thead>
                  <tr>
                    <th>書いた画</th>
                    <th>お手本の画</th>
                    <th>距離</th>
                    <th>逆向き距離</th>
                  </tr>
                </thead>
                <tbody>
                  {[...result.debug.pairs]
                    .sort((a, b) => a.written - b.written)
                    .map((p) => (
                      <tr key={p.written} className={Math.min(p.distance, p.reversedDistance) > level.shapeThreshold ? 'p-error' : ''}>
                        <td>{p.written + 1}</td>
                        <td>{p.template + 1}</td>
                        <td>{p.distance.toFixed(1)}</td>
                        <td>
                          {p.reversedDistance.toFixed(1)}
                          {p.reversed ? '（逆）' : ''}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="p-table-wrap">
              <table className="p-table">
                <caption>きれいさの減点</caption>
                <tbody>
                  {Object.entries(result.debug.penalties).map(([k, v]) => (
                    <tr key={k}>
                      <th>{k}</th>
                      <td>{v.toFixed(1)}</td>
                    </tr>
                  ))}
                  <tr>
                    <th>大きさ（お手本比）</th>
                    <td>{result.debug.sizeRatio.toFixed(2)}</td>
                  </tr>
                  <tr>
                    <th>中心のずれ</th>
                    <td>{result.debug.centerOffset.map((x) => x.toFixed(2)).join(', ')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
      <section className="p-card">
        <h2>閾値（{strictness}）</h2>
        <div className="p-grid">
          <label className="p-field">
            <span>形の距離の閾値</span>
            <input type="number" step={0.5} value={level.shapeThreshold} onChange={(e) => setLevel('shapeThreshold', Number(e.target.value))} />
          </label>
          <label className="p-field">
            <span>画数の違いを許す数</span>
            <input type="number" value={level.strokeCountTolerance} onChange={(e) => setLevel('strokeCountTolerance', Number(e.target.value))} />
          </label>
          <label className="p-field">
            <span>長さの関係の比</span>
            <input type="number" step={0.01} value={level.lengthRelationRatio} onChange={(e) => setLevel('lengthRelationRatio', Number(e.target.value))} />
          </label>
          <label className="p-field">
            <span>きれいさの合格ライン</span>
            <input type="number" value={level.minBeauty} onChange={(e) => setLevel('minBeauty', Number(e.target.value))} />
          </label>
          <label className="p-check">
            <input type="checkbox" checked={level.orderIsError} onChange={(e) => setLevel('orderIsError', e.target.checked)} /> 筆順の違いを不正解にする
          </label>
          <label className="p-check">
            <input type="checkbox" checked={level.directionIsError} onChange={(e) => setLevel('directionIsError', e.target.checked)} /> 画の向きの逆を不正解にする
          </label>
          <label className="p-field">
            <span>★★★の点</span>
            <input type="number" value={cfg.common.stars.three} onChange={(e) => setCfg({ ...cfg, common: { ...cfg.common, stars: { ...cfg.common.stars, three: Number(e.target.value) } } })} />
          </label>
          <label className="p-field">
            <span>★★の点</span>
            <input type="number" value={cfg.common.stars.two} onChange={(e) => setCfg({ ...cfg, common: { ...cfg.common, stars: { ...cfg.common.stars, two: Number(e.target.value) } } })} />
          </label>
        </div>
        <details>
          <summary>現在の設定（JSON）</summary>
          <pre>
            <code className="language-json">{JSON.stringify(cfg, null, 2)}</code>
          </pre>
        </details>
      </section>
    </div>
  );
}
