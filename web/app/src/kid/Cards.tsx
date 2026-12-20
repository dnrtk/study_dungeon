import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { StrokeAnimator, StrokePreview } from '@kd/item-types';
import type { InputStroke } from '@kd/judge';
import { get, type CardView } from '../api';
import { useKid } from './KidShell';
import { PageHead } from './PageHead';
import { useKidText } from '../text/KidTextContext';
import { useTemplates } from '../lib/templates';

const RANK_LABEL: Record<string, string> = { silhouette: '？', bronze: 'ブロンズ', silver: 'シルバー', gold: 'ゴールド', legend: 'レジェンド' };

interface CardDetail {
  char: { char: string; on: string[]; kun: string[]; strokes: number };
  examples: string[];
  best?: { score: number; detail: { boxSize: number; boxes: { skillId: string; strokes: InputStroke[] }[] }; skillId: string };
  card?: { rank: string; rusty: boolean; fled: boolean };
}

function Detail({ card, onClose }: { card: CardView; onClose: () => void }) {
  const { ui, kidText } = useKidText();
  const d = useQuery({ queryKey: ['card', card.skillId], queryFn: () => get<CardDetail>(`/kid/cards/${encodeURIComponent(card.skillId)}`) });
  const tpl = useTemplates([card.char]);
  const [replay, setReplay] = useState(0);
  const best = d.data?.best;
  const bestBox = best?.detail.boxes.find((b) => b.skillId === best.skillId);
  return (
    <div className="kd-overlay" role="dialog" aria-modal="true" aria-label={`${card.char} の カード`} onClick={onClose}>
      <div className={`kd-card-detail rank-${card.rank}`} onClick={(e) => e.stopPropagation()}>
        <div className="kd-card-detail-head">
          <span className="kd-rank-badge">{RANK_LABEL[card.rank]}</span>
          {card.rusty && <span className="kd-rust-tag">{ui.cardRusty}</span>}
          {card.fled && <span className="kd-fled-tag">{ui.cardFled}</span>}
          <button type="button" className="kd-icon-btn" onClick={onClose} aria-label="とじる">
            ✕
          </button>
        </div>
        <div className="kd-card-detail-body">
          <div onClick={() => setReplay(replay + 1)} title="もういちど">
            {tpl && <StrokeAnimator template={tpl[card.char]} size={220} replayKey={replay} />}
          </div>
          <div>
            {d.data && (
              <>
                <p>
                  <span className="kd-tag">{kidText.readingsKun}</span> {d.data.char.kun.slice(0, 4).map((k) => k.replace(/^-|-$/g, '').replace('.', '（') + (k.includes('.') ? '）' : '')).join('、') || 'ー'}
                </p>
                <p>
                  <span className="kd-tag">{kidText.readingsOn}</span> {d.data.char.on.slice(0, 3).join('、') || 'ー'}
                </p>
                <p className="kd-muted">{kidText.strokeCount(d.data.char.strokes)}</p>
                <h3>{ui.examples}</h3>
                <ul className="kd-examples">
                  {d.data.examples.map((e, i) => (
                    <li key={i}>{e.replace(/\{\{([^}]*)\}\}/g, (_, r: string) => r)}</li>
                  ))}
                </ul>
                {bestBox && (
                  <>
                    <h3>{ui.bestWriting}</h3>
                    <div className="kd-best">
                      <StrokePreview strokes={bestBox.strokes} boxSize={best!.detail.boxSize || 300} size={110} />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 漢字カード図鑑 (5.1): the rank of each card is the memory state of that character. */
export function Cards() {
  const { setMode, today } = useKid();
  const { ui } = useKidText();
  useEffect(() => setMode('idle'), [setMode]);
  const q = useQuery({ queryKey: ['cards'], queryFn: () => get<{ cards: CardView[]; courses: { id: string; grade: number; title: string }[]; childGrade: number }>('/kid/cards') });
  const [course, setCourse] = useState<string | null>(null);
  const [open, setOpen] = useState<CardView | null>(null);
  const courses = q.data?.courses ?? [];
  const cur = course ?? courses.find((c) => c.grade === today.child.grade)?.id ?? courses[0]?.id;
  const cards = useMemo(() => (q.data?.cards ?? []).filter((c) => c.courseId === cur), [q.data, cur]);
  const found = cards.filter((c) => c.rank !== 'silhouette').length;
  if (!q.data) return <div className="kd-loading">{ui.loading}</div>;
  return (
    <div className="kd-cards">
      <PageHead icon="📖" title={ui.cards}>
        <div className="kd-tabs" role="tablist">
          {courses.map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={c.id === cur} className={c.id === cur ? 'is-on' : ''} onClick={() => setCourse(c.id)}>
              {c.title}
            </button>
          ))}
        </div>
        <p className="kd-muted">
          {ui.cardsFound(found, cards.length)}
        </p>
      </PageHead>
      <div className="kd-card-grid">
        {cards.map((c) => (
          <button
            type="button"
            key={c.skillId}
            className={`kd-kcard rank-${c.rank}${c.rusty ? ' is-rusty' : ''}${c.fled ? ' is-fled' : ''}`}
            onClick={() => c.rank !== 'silhouette' && setOpen(c)}
            aria-label={c.rank === 'silhouette' ? ui.cardLocked : `${c.char} ${RANK_LABEL[c.rank]}`}
          >
            <span className="kd-kcard-char" lang="ja">
              {c.rank === 'silhouette' ? '？' : c.char}
            </span>
            {c.fled && <span className="kd-kcard-flag">💨</span>}
            {c.rusty && !c.fled && <span className="kd-kcard-flag">🟤</span>}
          </button>
        ))}
      </div>
      {open && <Detail card={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
