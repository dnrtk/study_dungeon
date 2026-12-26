import { MIDDLE_C, pianoKeys } from './theory.ts';

export type KeyMark = 'target' | 'ok' | 'ng' | 'sel';

export interface KeyboardProps {
  range: [number, number];
  marks?: Record<number, KeyMark>;
  /** 鍵盤の上に出す名前 */
  names?: Record<number, string>;
  middleC: string;
  label: string;
  disabled?: boolean;
  onPress?: (midi: number) => void;
}

/** 画面の幅いっぱいのピアノの鍵盤。まんなかのドには目印を付ける。 */
export function Keyboard({ range, marks = {}, names = {}, middleC, label, disabled, onPress }: KeyboardProps) {
  const keys = pianoKeys(range);
  const whites = keys.filter((k) => !k.black).length;
  const w = 100 / whites;
  return (
    <div className="kd-piano" role="group" aria-label={label}>
      {keys.map((k, i) => {
        const mark = marks[k.midi];
        return (
          <button
            type="button"
            key={k.midi}
            data-midi={k.midi}
            aria-label={`${label} ${i + 1}`}
            aria-pressed={mark === 'sel'}
            aria-disabled={disabled}
            className={`kd-key ${k.black ? 'is-black' : 'is-white'}${mark ? ` is-${mark}` : ''}`}
            style={k.black ? { left: `${(k.at - 0.31) * w}%`, width: `${w * 0.62}%` } : { left: `${k.at * w}%`, width: `${w}%` }}
            // click は 1 本目の指でしか起きないので、和音を同時におせるように pointerdown で受ける
            onPointerDown={(e) => e.button === 0 && !disabled && onPress?.(k.midi)}
            // キーボードの Enter / Space（pointerdown が無い）
            onClick={(e) => e.detail === 0 && !disabled && onPress?.(k.midi)}
          >
            {names[k.midi] && <span className="kd-key-name">{names[k.midi]}</span>}
            {k.midi === MIDDLE_C && !names[k.midi] && <span className="kd-key-middle">{middleC}</span>}
          </button>
        );
      })}
    </div>
  );
}
