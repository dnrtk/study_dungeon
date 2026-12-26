// 音楽の出題形式 (music.learn / music.key / music.name / music.staff)。
//   key   … 楽譜か音の名前を見て、鍵盤をおす
//   name  … 楽譜か光った鍵盤を見て、音の名前を選ぶ
//   staff … 音の名前か光った鍵盤を見て、正しい楽譜を選ぶ
// 1問が短いので、正解したら自動で次へ進む。まちがえたら正しい答えをおしてから進む。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ItemPlugin, ItemPluginProps, ItemResult } from '../types.ts';
import { shuffled } from '../Yoji.tsx';
import { Keyboard, type KeyMark } from './Keyboard.tsx';
import { Staff } from './Staff.tsx';
import { gradeKeys, keyboardRange, LETTERS, midiOf, parseNote, pianoKeys, sameNames, type MusicData } from './theory.ts';

export const MUSIC_VERSION = 'music-1';
const NEXT_DELAY_MS = 1100;

type Phase = 'ask' | 'ok' | 'fix';

function useMusic({ question, text, onResult, onFinish, onBusy, playNotes, sound }: ItemPluginProps) {
  const data = question.item.data as unknown as MusicData;
  const t = text.music;
  const midis = useMemo(() => data.notes.map(midiOf), [data]);
  const range = useMemo(() => keyboardRange(data.clef), [data]);
  const nameOf = (notes: string[]) => notes.map((n) => t.note(parseNote(n))).join('・');
  const start = useRef(performance.now());
  const alive = useRef(true);
  const sent = useRef<Promise<void>>(Promise.resolve());
  const [answeredMs, setAnsweredMs] = useState<number | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const send = (r: { correct: boolean; dontKnow?: boolean; hintUsed?: boolean; issues?: string[]; firstMs?: number; detail?: unknown }) => {
    const duration = Math.round(performance.now() - start.current);
    const dk = !!r.dontKnow;
    const score = r.correct ? 100 : 0;
    const res: ItemResult = {
      correct: r.correct,
      score,
      understanding: dk ? 0 : r.correct ? (r.hintUsed ? 2 : 3) : 1,
      hintUsed: !!r.hintUsed,
      rewrote: false,
      dontKnow: dk,
      durationMs: duration,
      firstStrokeMs: r.firstMs ?? duration,
      judgeVersion: MUSIC_VERSION,
      boxSize: 0,
      // ★は 5 問セットの正解数で決まる（サーバ）。1問ずつは ★2 まで
      boxes: [{ skillId: question.item.skills[0], correct: r.correct, score, stars: r.correct ? 2 : 0, issues: r.issues ?? [], strokes: [] }],
      detail: r.detail,
    };
    onBusy?.(false);
    if (r.correct) setAnsweredMs(duration);
    sent.current = Promise.resolve(onResult(res));
  };

  /** 結果の保存と、正解を見せる間の両方を待ってから次の問題へ。 */
  const finish = async (delay = NEXT_DELAY_MS) => {
    await Promise.all([sent.current, new Promise((r) => setTimeout(r, delay))]);
    if (alive.current) onFinish();
  };

  /** 鍵盤に出す音の名前（白鍵すべて）。 */
  const whiteNames = useMemo(() => {
    const out: Record<number, string> = {};
    for (const k of pianoKeys(range)) if (!k.black) out[k.midi] = t.note({ letter: LETTERS[k.at % 7], acc: '', octave: 0 });
    return out;
  }, [range, t]);
  const answerNames: Record<number, string> = Object.fromEntries(midis.map((m, i) => [m, nameOf([data.notes[i]])]));
  return { data, t, midis, range, nameOf, whiteNames, answerNames, answeredMs, send, finish, start, play: () => playNotes?.(midis), press: (m: number) => playNotes?.([m]), sound };
}

/** 正解したときだけ、答えるまでの時間を見せる（解いている間は せかさないように 出さない）。 */
function AnswerTime({ m }: { m: ReturnType<typeof useMusic> }) {
  return m.answeredMs === null ? null : <span className="kd-music-time">{m.t.seconds(m.answeredMs / 1000)}</span>;
}

function Prompt({ m, reveal }: { m: ReturnType<typeof useMusic>; reveal?: boolean }) {
  const { data, t, nameOf } = m;
  if (data.show === 'staff' && data.clef) {
    return (
      <div className="kd-music-card">
        <Staff clef={data.clef} notes={data.notes} label={t.staffLabel} />
        {reveal && <span className="kd-music-answer">{nameOf(data.notes)}</span>}
      </div>
    );
  }
  if (data.show === 'name' || reveal) return <div className="kd-music-card kd-music-name">{nameOf(data.notes)}</div>;
  return null;
}

/** 鍵盤をおして答える。単音は 1 回おすだけ、和音は選んでから「答え合わせ」。 */
function MusicKey(props: ItemPluginProps) {
  const m = useMusic(props);
  const { data, t, midis, range, nameOf, whiteNames, answerNames } = m;
  const { text, partner, question } = props;
  const chord = midis.length > 1;
  const anyOctave = !data.clef;
  const [phase, setPhase] = useState<Phase>('ask');
  const [picked, setPicked] = useState<number[]>([]);
  const [wrong, setWrong] = useState<number[]>([]);
  const [hint, setHint] = useState(question.practice);
  const [msg, setMsg] = useState('');
  const first = useRef<number | undefined>(undefined);

  const submit = (keys: number[], dontKnow = false) => {
    const v = dontKnow ? 'ng' : gradeKeys(data.notes, keys, anyOctave);
    m.send({ correct: v === 'ok', dontKnow, hintUsed: hint, firstMs: first.current, issues: v === 'octave' ? ['octave'] : [], detail: { picked: keys } });
    if (v === 'ok') {
      setPicked(keys);
      setPhase('ok');
      if (chord) m.play();
      void m.finish();
      return;
    }
    m.sound?.('ng');
    setWrong(keys.filter((k) => !midis.includes(k)));
    setPicked([]);
    setMsg(v === 'octave' ? t.octave : t.fixKey(midis.length));
    setPhase('fix');
  };

  const press = (k: number) => {
    if (phase === 'ok') return;
    m.press(k);
    if (phase === 'fix') {
      // 正しい鍵盤をぜんぶおしたら次へ（おとした鍵盤は光ったまま）
      if (!midis.includes(k) || picked.includes(k)) return;
      const next = [...picked, k];
      setPicked(next);
      if (next.length === midis.length) {
        setPhase('ok');
        void m.finish(700);
      }
      return;
    }
    first.current ??= Math.round(performance.now() - m.start.current);
    if (!chord) return submit([k]);
    setPicked(picked.includes(k) ? picked.filter((x) => x !== k) : picked.length < midis.length ? [...picked, k] : picked);
  };

  const marks: Record<number, KeyMark> = {};
  if (phase === 'fix') {
    for (const k of wrong) marks[k] = 'ng';
    for (const k of midis) marks[k] = 'target';
  }
  for (const k of picked) marks[k] = phase === 'ask' ? 'sel' : 'ok';
  const names = { ...(hint ? whiteNames : {}), ...(phase === 'ask' ? {} : answerNames) };
  if (phase === 'ok' && anyOctave) for (const k of picked) names[k] = nameOf(data.notes);

  return (
    <div className="kd-q kd-music" data-phase={phase}>
      <p className={`kd-q-guide${phase === 'ok' ? ' is-ok' : ''}`} role="status" aria-live="polite">
        {phase === 'ok' ? `⭕ ${nameOf(data.notes)}！` : phase === 'fix' ? msg : data.show === 'name' ? t.findKey(nameOf(data.notes)) : t.tapKey(midis.length)}
        <AnswerTime m={m} />
      </p>
      <div className="kd-music-top">
        <Prompt m={m} reveal={phase !== 'ask'} />
        <div className="kd-music-side">
          {phase === 'ask' ? (
            <>
              {chord && (
                <button type="button" className="kd-btn is-main" disabled={picked.length !== midis.length} onClick={() => submit(picked)}>
                  {picked.length < midis.length ? t.more(midis.length - picked.length) : text.check}
                </button>
              )}
              <button type="button" className="kd-btn is-sub" disabled={hint} onClick={() => setHint(true)}>
                💡 {text.hint}
              </button>
              <button type="button" className="kd-btn is-soft" onClick={() => submit([], true)}>
                {text.dontKnow}
              </button>
            </>
          ) : (
            partner
          )}
        </div>
      </div>
      <Keyboard range={range} marks={marks} names={names} middleC={t.middleC} label={t.keyboard} disabled={phase === 'ok'} onPress={press} />
    </div>
  );
}

/** 音の名前か楽譜を、選択肢から選んで答える。 */
function MusicChoice(props: ItemPluginProps) {
  const m = useMusic(props);
  const { data, t, midis, range, nameOf, answerNames } = m;
  const { text, partner, question } = props;
  const staves = question.item.type === 'music.staff';
  const choices = useMemo(() => (data.choices ? shuffled(data.choices, question.token) : LETTERS.map((l) => [`${l}4`])), [data, question.token]);
  const right = choices.findIndex((c) => sameNames(c, data.notes));
  const [phase, setPhase] = useState<Phase>('ask');
  const [wrong, setWrong] = useState<number | null>(null);

  const answer = (i: number | null) => {
    if (phase === 'ok') return;
    if (phase === 'fix') {
      if (i !== right) return;
      m.play();
      setPhase('ok');
      void m.finish(700);
      return;
    }
    const ok = i === right;
    m.send({ correct: ok, dontKnow: i === null, detail: { choice: i === null ? null : choices[i] } });
    if (ok) {
      m.play();
      setPhase('ok');
      void m.finish();
    } else {
      m.sound?.('ng');
      setWrong(i);
      setPhase('fix');
    }
  };

  const guide = phase === 'ok' ? `⭕ ${nameOf(data.notes)}！` : phase === 'fix' ? t.fixChoice : staves ? (data.show === 'key' ? t.staffOfKey(midis.length) : t.whichStaff(nameOf(data.notes))) : t.whatName(midis.length);
  return (
    <div className="kd-q kd-music" data-phase={phase}>
      <p className={`kd-q-guide${phase === 'ok' ? ' is-ok' : ''}`} role="status" aria-live="polite">
        {guide}
        <AnswerTime m={m} />
      </p>
      {/* 鍵盤の問題は、選択肢まで 1 画面に入るように 上の段を出さない */}
      {!staves && data.show !== 'key' && (
        <div className="kd-music-top">
          <Prompt m={m} reveal={phase === 'ok'} />
          <div className="kd-music-side">{partner}</div>
        </div>
      )}
      {data.show === 'key' && <Keyboard range={range} marks={Object.fromEntries(midis.map((k) => [k, 'target' as const]))} names={phase === 'ok' ? answerNames : {}} middleC="" label={t.keyboard} disabled />}
      <div className={staves ? `kd-music-staves${data.show === 'key' ? ' is-row' : ''}` : 'kd-music-names'} role="group" aria-label={t.choices}>
        {choices.map((c, i) => (
          <button
            type="button"
            key={c.join('-')}
            data-choice={c.join('-')}
            className={`kd-music-choice${phase !== 'ask' && i === right ? ' is-ok' : ''}${i === wrong ? ' is-ng' : ''}`}
            onClick={() => answer(i)}
          >
            {staves && data.clef ? <Staff clef={data.clef} notes={c} label={`${t.staffLabel} ${i + 1}`} /> : nameOf(c)}
          </button>
        ))}
      </div>
      {phase === 'ask' && (
        <div className="kd-row">
          <button type="button" className="kd-btn is-soft" onClick={() => answer(null)}>
            {text.dontKnow}
          </button>
        </div>
      )}
    </div>
  );
}

/** はじめての音: 楽譜・名前・鍵盤をいっしょに見て、光っている鍵盤をおす。 */
function MusicLearn(props: ItemPluginProps) {
  const m = useMusic(props);
  const { data, t, midis, range, nameOf, answerNames } = m;
  const { partner } = props;
  const [picked, setPicked] = useState<number[]>([]);
  const done = picked.length === midis.length;
  const press = (k: number) => {
    if (done) return;
    m.press(k);
    if (!midis.includes(k) || picked.includes(k)) return;
    const next = [...picked, k];
    setPicked(next);
    if (next.length < midis.length) return;
    if (midis.length > 1) setTimeout(m.play, 350);
    m.send({ correct: true, hintUsed: true }); // 答えは見えている
    void m.finish(1400);
  };
  const marks: Record<number, KeyMark> = Object.fromEntries(midis.map((k) => [k, picked.includes(k) ? 'ok' : 'target']));
  return (
    <div className="kd-q kd-music kd-music-learn" data-phase={done ? 'ok' : 'learn'}>
      <p className={`kd-q-guide${done ? ' is-ok' : ''}`} role="status" aria-live="polite">
        {done ? `⭕ ${t.learned(nameOf(data.notes))}` : t.learnTap(midis.length)}
      </p>
      <div className="kd-music-top">
        {data.clef && (
          <div className="kd-music-card">
            <Staff clef={data.clef} notes={data.notes} label={t.staffLabel} />
          </div>
        )}
        <div className="kd-music-lesson">
          <strong className="kd-music-big">{nameOf(data.notes)}</strong>
          <p>{t.tip(data.clef, data.notes)}</p>
          <button type="button" className="kd-btn is-sub" onClick={m.play}>
            🔊 {t.listen}
          </button>
        </div>
        <div className="kd-music-side">{partner}</div>
      </div>
      <Keyboard range={range} marks={marks} names={answerNames} middleC={t.middleC} label={t.keyboard} disabled={done} onPress={press} />
    </div>
  );
}

export const musicLearn: ItemPlugin = { type: 'music.learn', Component: MusicLearn };
export const musicKey: ItemPlugin = { type: 'music.key', Component: MusicKey };
export const musicName: ItemPlugin = { type: 'music.name', Component: MusicChoice };
export const musicStaff: ItemPlugin = { type: 'music.staff', Component: MusicChoice };
