import { undo } from './actions';
import { useTallyRaw } from './context';
import { useUI, dismissToast } from './ui';

export function ToastView() {
  const tally = useTallyRaw();
  const t = useUI(s => s.toast);
  if (!t) return null;
  return <div className="toast" role="status">{t.msg}{t.undo && <button onClick={() => { dismissToast(); undo(tally); }}>Undo</button>}</div>;
}
