import { undo } from './actions';
import { usePaceRaw } from './context';
import { useUI, dismissToast } from './ui';

export function ToastView() {
  const pace = usePaceRaw();
  const t = useUI(s => s.toast);
  if (!t) return null;
  return <div className="toast" role="status">{t.msg}{t.undo && <button onClick={() => { dismissToast(); undo(pace); }}>Undo</button>}</div>;
}
