import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { defaultConfig } from '@kd/judge';
import { noTemplateTypes, pluginFor, type ItemResult } from '@kd/item-types';
import { ApiError, attemptBody, post, type AttemptResult, type BossView, type GameEvent, type NextResult, type SetView } from '../api';
import { useKid } from './KidShell';
import { Partner } from './Home';
import { makeKidTexts } from '../text/kid';
import { useKidText } from '../text/KidTextContext';
import { useTemplates } from '../lib/templates';
import { BossArt, EggArt } from '../components/Art';
import { useToast } from '../components/Toast';
import { playNotes } from '../lib/sound';

export function useBoxSize(): number {
  const calc = () => Math.round(Math.max(240, Math.min(window.innerWidth * 0.56, window.innerHeight - 250, 460)));
  const [s, setS] = useState(calc);
  useEffect(() => {
    const on = () => setS(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return s;
}

type LineKind = 'idle' | 'idleMusic' | 'correct' | 'wrong';
const pickLine = (kind: LineKind) => ({ kind, n: Math.floor(Math.random() * 100) });

/** 音楽の 1 セット（5 問）の進みぐあい。ぜんぶ ならぶと コインが もらえる。 */
function SetMeter({ set }: { set: SetView }) {
  const { ui } = useKidText();
  return (
    <span className="kd-set-meter" role="img" aria-label={ui.setMeter(set.marks.length, set.size)} title={ui.setGoal(set.size)}>
      {Array.from({ length: set.size }, (_, i) => (
        <i key={i} className={i >= set.marks.length ? '' : set.marks[i] ? 'is-ok' : 'is-ng'}>
          ♪
        </i>
      ))}
      <span aria-hidden="true">→ 🪙</span>
    </span>
  );
}

function Celebrate({ events, perfect, onMore, onHome, funMin }: { events: GameEvent[]; perfect?: boolean; onMore: () => void; onHome: () => void; funMin: number }) {
  const { ui, eventText } = useKidText();
  return (
    <div className="kd-celebrate-page">
      <div className="kd-confetti" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 8) * 0.15}s` }} />
        ))}
      </div>
      <h1>🎉 {ui.celebrateTitle}</h1>
      {perfect && <p className="kd-big-note">{eventText({ type: 'perfect' })}</p>}
      <ul className="kd-event-list">
        {events
          .filter((e) => e.type !== 'quota_achieved' && e.type !== 'perfect')
          .map((e, i) => (
            <li key={i}>
              {e.type === 'egg' && <EggArt type={String(e.params?.type)} rare={Boolean(e.params?.rare)} size={64} />}
              {eventText(e)}
            </li>
          ))}
      </ul>
      <p className="kd-big-note">🗝️ {ui.funUnlocked(funMin)}</p>
      <div className="kd-row">
        <button type="button" className="kd-btn is-main is-big" onClick={onHome}>
          {ui.backHome}
        </button>
        <button type="button" className="kd-btn is-sub" onClick={onMore}>
          {ui.questMore}
        </button>
      </div>
    </div>
  );
}

/** 今日のクエスト: serves questions one by one and records answers (2.2, 4.3, 5.2). */
export function Quest() {
  const { today, setMode, setBusy, sound, refresh } = useKid();
  const nav = useNavigate();
  const toast = useToast();
  const boxSize = useBoxSize();
  const [step, setStep] = useState<NextResult | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const [line, setLine] = useState(pickLine('idle'));
  const [mood, setMood] = useState<'happy' | 'cheer' | 'idle'>('idle');
  const [boss, setBoss] = useState<BossView | null>(null);
  const [hit, setHit] = useState<string | null>(null);
  const [set, setSet] = useState<SetView | null>(null);
  // 送信に失敗して同じ問題がもう一度出ても、画面を最初からやり直せるようにする
  const [serial, setSerial] = useState(0);

  useEffect(() => setMode('study'), [setMode]);
  // 書いている途中で「もどる」を押しても、休憩の声かけが止まったままにならないようにする
  useEffect(() => () => setBusy(false), [setBusy]);

  const loadNext = useCallback(async () => {
    setMood('idle');
    try {
      const r = await post<NextResult>('/kid/study/next');
      setStep(r);
      setSet(r.set ?? null);
      setSerial((n) => n + 1);
      setLine(pickLine(r.question?.item.type.startsWith('music.') ? 'idleMusic' : 'idle'));
      if (r.boss) setBoss(r.boss);
      if (r.kind === 'celebrate') {
        sound('fanfare');
        void refresh();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setClosed(e.code);
      else if (e instanceof ApiError && e.status === 401) nav('/login');
      else toast(ui.error, 'warn');
    }
  }, [nav, refresh, sound, toast]);

  // load the first question once (loadNext changes identity when the shell re-renders)
  const loadRef = useRef(loadNext);
  loadRef.current = loadNext;
  useEffect(() => {
    void loadRef.current();
  }, []);

  const q = step?.question;
  // 出題中の答えの字は、画面の文言では かな にする（答えが見えてしまわないように）
  const hideKey = q ? q.chars.map((c) => c.char).join('') : '';
  const { ui, kidText, partnerLines, reasonText, slotBanner, musicBanner, eventText } = useMemo(
    () => makeKidTexts({ grade: today.child.grade, hide: hideKey ? new Set(hideKey) : undefined }),
    [today.child.grade, hideKey],
  );
  const lines = partnerLines[line.kind];
  const lineText = lines[line.n % lines.length];
  // 四字熟語のスキルの char は熟語全体なので、1字ずつに分けてお手本を読み込む
  const templateChars = q && !noTemplateTypes.includes(q.item.type) ? [...new Set(q.chars.flatMap((c) => [...c.char]))] : [];
  const templates = useTemplates(templateChars);

  const submit = async (r: ItemResult) => {
    if (!q) return;
    try {
      const res = await post<AttemptResult>('/kid/attempts', attemptBody(q, r));
      setMood(res.correct ? 'happy' : 'cheer');
      setLine(pickLine(res.correct ? 'correct' : 'wrong'));
      if (res.boss) setBoss(res.boss);
      if (res.set) {
        setSet(res.set);
        if (res.set.marks.length >= res.set.size) {
          sound('egg');
          if (res.set.marks.every(Boolean)) toast(ui.setAll, 'good');
        }
      }
      if (res.bossHit) {
        setHit(res.critical ? ui.bossCritical : ui.bossHit);
        sound('hit');
        setTimeout(() => setHit(null), 1400);
      }
      const gains: string[] = [];
      if (res.reward.coins) gains.push(`🪙+${res.reward.coins}`);
      if (res.reward.mana) gains.push(`✨+${res.reward.mana}`);
      if (res.reward.funMin) gains.push(`⏱️${ui.funMinGain(res.reward.funMin)}`);
      if (gains.length) toast(gains.join('  '), 'good');
      for (const ev of res.events) {
        const t = eventText(ev);
        if (t && ev.type !== 'streak') toast(t, 'good');
      }
      void refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setClosed(e.code);
      else if (!(e instanceof ApiError && e.status === 409)) toast(ui.error, 'warn');
    }
  };

  const finish = () => {
    setBusy(false);
    if (closed) return;
    void loadNext();
  };

  if (closed) {
    return (
      <div className="kd-timeup">
        <h1>{ui.timeUpStudy}</h1>
        <p>{reasonText[closed] ?? ''}</p>
        <button type="button" className="kd-btn is-main is-big" onClick={() => nav('/kid')}>
          {ui.backHome}
        </button>
      </div>
    );
  }
  if (!step) return <div className="kd-loading">{ui.loading}</div>;
  if (step.kind === 'celebrate') {
    return <Celebrate events={step.events ?? []} perfect={step.perfect} funMin={Number(step.events?.find((e) => e.type === 'quota_achieved')?.params?.funMin ?? 10)} onHome={() => nav('/kid')} onMore={() => void loadNext()} />;
  }
  if (step.kind === 'done' || !q) {
    return (
      <div className="kd-timeup">
        <h1>🌟 {ui.allDone}</h1>
        <button type="button" className="kd-btn is-main is-big" onClick={() => nav('/kid')}>
          {ui.backHome}
        </button>
      </div>
    );
  }
  const plugin = pluginFor(q.item.type);
  const isBoss = step.kind === 'boss';
  const isMusic = q.item.type.startsWith('music.');
  const target = q.chars.find((c) => c.skillId === q.skillId);
  return (
    <div className={`kd-quest slot-${q.slot}`}>
      <div className="kd-quest-top">
        <span className={`kd-banner slot-${q.slot}`}>{(isMusic ? (musicBanner[q.slot] ?? musicBanner.review) : slotBanner[q.slot]) ?? ''}</span>
        {set && <SetMeter set={set} />}
        {target?.rusty && q.slot === 'wake' && <span className="kd-rust-tag">{ui.rustyCard}</span>}
        {!step.progress.achieved && (
          <span className="kd-quest-progress" aria-label="すすみぐあい">
            {step.progress.done} / {step.progress.target}
          </span>
        )}
      </div>
      {isBoss && boss && (
        <div className="kd-boss-panel">
          <BossArt size={110} hurt={!!hit} />
          <div className="kd-boss-hp" role="meter" aria-valuemin={0} aria-valuemax={boss.maxHp} aria-valuenow={boss.hp} aria-label={`${ui.bossName} HP`}>
            <span>{ui.bossName}</span>
            <div className="kd-hp-bar">
              <div style={{ width: `${(100 * boss.hp) / Math.max(1, boss.maxHp)}%` }} />
            </div>
          </div>
          {hit && <div className="kd-hit-text">{hit}</div>}
        </div>
      )}
      {plugin && templates ? (
        <plugin.Component
          key={`${q.token}-${serial}`}
          question={q}
          templates={templates}
          prefs={today.prefs}
          config={defaultConfig}
          text={kidText}
          boxSize={boxSize}
          onResult={submit}
          onFinish={finish}
          onBusy={setBusy}
          partner={<Partner m={today.partner} line={lineText} mood={mood} />}
          sound={sound}
          playNotes={(m) => playNotes(m, today.prefs.sound)}
        />
      ) : (
        <div className="kd-loading">{ui.loading}</div>
      )}
    </div>
  );
}
