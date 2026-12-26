import { GLYPH } from './glyphs.ts';
import { ledgerPositions, parseNote, staffPosition, type Clef } from './theory.ts';

const INK = '#23305a';
const NOTE_X = 78;
const NOTE_W = 16.9;

/** 五線譜（線の間隔 = 10）。音は全音符で、和音は縦に重ねる。 */
export function Staff({ clef, notes, label, className }: { clef: Clef; notes: string[]; label: string; className?: string }) {
  const y = (pos: number) => 40 - pos * 5;
  const placed = notes.map((n) => ({ n, pos: staffPosition(n, clef), acc: parseNote(n).acc }));
  const ledgers = [...new Set(placed.flatMap((p) => ledgerPositions(p.pos)))];
  return (
    <svg className={`kd-staff${className ? ` ${className}` : ''}`} viewBox="0 -20 130 82" role="img" aria-label={label}>
      <g stroke={INK} strokeWidth={1.1}>
        {[0, 2, 4, 6, 8].map((p) => (
          <line key={p} x1={4} x2={126} y1={y(p)} y2={y(p)} />
        ))}
        {ledgers.map((p) => (
          <line key={p} x1={NOTE_X - 6} x2={NOTE_X + NOTE_W + 6} y1={y(p)} y2={y(p)} strokeWidth={1.4} />
        ))}
      </g>
      <g fill={INK}>
        {clef === 'treble' ? <path d={GLYPH.gClef} transform={`translate(9 ${y(2)})`} /> : <path d={GLYPH.fClef} transform={`translate(9 ${y(6)})`} />}
        {placed.map((p) => (
          <g key={p.n}>
            {p.acc && <path d={p.acc === '#' ? GLYPH.sharp : GLYPH.flat} transform={`translate(${NOTE_X - 15} ${y(p.pos)})`} />}
            <path d={GLYPH.whole} transform={`translate(${NOTE_X} ${y(p.pos)})`} />
          </g>
        ))}
      </g>
    </svg>
  );
}
