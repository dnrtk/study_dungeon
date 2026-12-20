import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post } from '../api';
import { makeKidTexts } from '../text/kid';
import { BackButton } from '../components/BackButton';
import { avatarEmoji } from './KidShell';

interface ChildSummary {
  id: number;
  name: string;
  avatar: string;
  grade: number;
  hasPin: boolean;
}

/** Child login: tap your avatar, then the 4-digit PIN (2.1). */
export function KidLogin() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const children = useQuery({ queryKey: ['children-public'], queryFn: () => get<ChildSummary[]>('/auth/children') });
  const [sel, setSel] = useState<ChildSummary | null>(null);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  // 子どもを選ぶ前は、登録されている子のうち一番下の学年に合わせる
  const kids = children.data ?? [];
  const grade = sel ? sel.grade : kids.length ? Math.min(...kids.map((c) => c.grade)) : 0;
  const { ui, reasonText } = useMemo(() => makeKidTexts({ grade }), [grade]);

  const login = async (c: ChildSummary, p: string) => {
    try {
      await post('/auth/child/login', { childId: c.id, pin: p });
      qc.removeQueries({ type: 'inactive' }); // 前に遊んだ子のデータを見せない
      await qc.invalidateQueries();
      nav('/kid', { replace: true });
    } catch (e) {
      setPin('');
      if (e instanceof ApiError) setErr(e.code === 'pin_locked' ? ui.pinLocked : reasonText[e.code] ?? ui.pinWrong);
      else setErr(ui.error);
    }
  };

  const choose = (c: ChildSummary) => {
    setErr('');
    setPin('');
    if (!c.hasPin) void login(c, '');
    else setSel(c);
  };

  const press = (d: string) => {
    if (!sel) return;
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length === 4) void login(sel, next);
  };

  return (
    <div className="kd-login">
      {sel && (
        <BackButton
          className="is-corner"
          label={ui.back}
          onClick={() => {
            setErr('');
            setSel(null);
          }}
        />
      )}
      <h1 className="kd-logo">{ui.appName}</h1>
      {!sel && (
        <>
          <h2>{ui.whoAreYou}</h2>
          <div className="kd-avatar-grid">
            {(children.data ?? []).map((c) => (
              <button type="button" key={c.id} className="kd-avatar-btn" onClick={() => choose(c)}>
                <span className="kd-avatar-big" aria-hidden="true">
                  {avatarEmoji(c.avatar)}
                </span>
                <span>{c.name}</span>
              </button>
            ))}
          </div>
          {children.data && children.data.length === 0 && <p className="kd-muted">{ui.noChildren}</p>}
        </>
      )}
      {sel && (
        <div className="kd-pin">
          <p className="kd-avatar-big" aria-hidden="true">
            {avatarEmoji(sel.avatar)}
          </p>
          <h2>{ui.pin}</h2>
          <div className="kd-pin-dots" aria-label={`${pin.length}もじ にゅうりょく`}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={i < pin.length ? 'is-on' : ''} />
            ))}
          </div>
          <div className="kd-pin-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '←'].map((d, i) =>
              d === '' ? (
                <span key={i} />
              ) : (
                <button type="button" key={i} className="kd-pin-key" onClick={() => (d === '←' ? setPin(pin.slice(0, -1)) : press(d))} aria-label={d === '←' ? 'ひとつ けす' : d}>
                  {d}
                </button>
              ),
            )}
          </div>
        </div>
      )}
      {err && (
        <p className="kd-error" role="alert">
          {err}
        </p>
      )}
      <Link to="/parent/login" className="kd-parent-link">
        {ui.parentLink}
      </Link>
    </div>
  );
}
