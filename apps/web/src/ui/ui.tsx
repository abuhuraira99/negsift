import { CircleAlert, Info, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ButtonHTMLAttributes, ReactNode, RefObject } from 'react';
import { RequestError } from '../lib/api.ts';

export function Button({
  kind,
  small,
  busy,
  children,
  ...rest
}: {
  kind?: 'main' | 'plain';
  small?: boolean;
  busy?: boolean;
} & ButtonHTMLAttributes<HTMLButtonElement>): ReactNode {
  return (
    <button
      type="button"
      {...rest}
      className={['btn', kind, small && 'small', rest.className].filter(Boolean).join(' ')}
      aria-busy={busy || undefined}
      disabled={rest.disabled || busy}
    >
      {children}
    </button>
  );
}

/** A native dialog: the browser handles focus, Escape and the page behind it. */
export function Dialog({
  title,
  onClose,
  children,
  actions,
  wide,
  onKey,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
  /** Single keys that work wherever the focus is in the dialog, except while typing. */
  onKey?: (key: string) => void;
}): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      // The browser would pick the Close button. The first real choice is more useful.
      dialog
        .querySelector<HTMLElement>(
          '.middle input, .middle select, .middle textarea, .middle button, .bottom .main',
        )
        ?.focus();
    }
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : undefined}
      aria-labelledby={id}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onKeyDown={(e) => onKey && !isTyping(e.target) && onKey(e.key)}
      onPointerDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="top">
        <h2 id={id}>{title}</h2>
        <button type="button" className="hit push" onClick={onClose} aria-label="Close">
          <X size={20} aria-hidden />
        </button>
      </div>
      <div className="middle" tabIndex={-1}>
        {children}
      </div>
      {actions && <div className="bottom">{actions}</div>}
    </dialog>
  );
}

/** A button with a menu under it, in the browser's top layer so nothing can cut it off. */
export function Menu({
  label,
  children,
  className,
  title,
}: {
  label: ReactNode;
  children: (close: () => void) => ReactNode;
  className?: string;
  title: string;
}): ReactNode {
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => document.getElementById(id)?.hidePopover(), [id]);
  const place = useCallback(() => {
    const from = button.current?.getBoundingClientRect();
    const box = menu.current;
    if (!from || !box) return;
    const width = box.offsetWidth;
    box.style.top = `${from.bottom + 6}px`;
    box.style.left = `${Math.max(12, Math.min(from.left, window.innerWidth - width - 12))}px`;
  }, []);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => menu.current?.togglePopover()}
      >
        {label}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        className="menu"
        onToggle={(e) => {
          const now = e.newState === 'open';
          setOpen(now);
          if (now) {
            place();
            menu.current
              ?.querySelector<HTMLElement>('input, [aria-current="true"], button, a')
              ?.focus();
          }
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const items = [...(menu.current?.querySelectorAll<HTMLElement>('button, a') ?? [])];
          const at = items.indexOf(document.activeElement as HTMLElement);
          items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
        }}
      >
        {open && children(close)}
      </div>
    </>
  );
}

interface Toast {
  readonly id: number;
  readonly text: string;
  readonly undo?: () => void;
}
const ToastContext = createContext<(text: string, undo?: () => void) => void>(() => {});
export const useToast = (): ((text: string, undo?: () => void) => void) => useContext(ToastContext);

export function Toasts({ children }: { children: ReactNode }): ReactNode {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef(0);
  const show = useCallback((text: string, undo?: () => void) => {
    clearTimeout(timer.current);
    setToast((t) => ({ id: (t?.id ?? 0) + 1, text, ...(undo ? { undo } : {}) }));
    timer.current = window.setTimeout(() => setToast(null), undo ? 9000 : 5000);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toast && (
          // The same box is reused, so quick decisions in a row don't make it bounce.
          <div className="toast on-ink">
            <span>{toast.text}</span>
            {toast.undo && (
              <button type="button" onClick={() => (toast.undo?.(), setToast(null))}>
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext>
  );
}

export function Note({
  tone,
  children,
}: {
  tone?: 'warn' | 'bad';
  children: ReactNode;
}): ReactNode {
  const Icon = tone ? CircleAlert : Info;
  return (
    <div className={`note ${tone ?? ''}`} role={tone === 'bad' ? 'alert' : undefined}>
      <Icon size={20} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export const messageOf = (error: unknown): string =>
  error instanceof RequestError ? error.message : 'Something went wrong. Try again.';

/** Loading, failed and ready, decided in one place so every screen handles all three. */
export function Loaded<T>({
  query,
  children,
  lines = 6,
}: {
  query: { data: T | undefined; error: unknown; refetch: () => unknown; isFetching: boolean };
  children: (data: T) => ReactNode;
  lines?: number;
}): ReactNode {
  if (query.data !== undefined) return children(query.data);
  if (query.error) {
    return (
      <div className="empty">
        <h2>This didn't load</h2>
        <p className="soft">{messageOf(query.error)}</p>
        <Button onClick={() => query.refetch()} busy={query.isFetching}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div
      role="status"
      className="stack"
      style={{ padding: '1.25rem' }}
      aria-busy="true"
      aria-label="Loading"
    >
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="bone" style={{ height: 20, width: `${90 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

/** Money set like a shelf price, with small cents. */
export function Price({ text, label }: { text: string; label: string }): ReactNode {
  const [whole = text, cents] = text.split('.');
  return (
    <div>
      <div className="price" aria-hidden>
        {whole}
        {cents && <sup>{cents}</sup>}
      </div>
      <small aria-hidden>{label}</small>
      <span className="sr">
        {text} {label}
      </span>
    </div>
  );
}

export function TagInput({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
  label: string;
  placeholder: string;
}): ReactNode {
  const [text, setText] = useState('');
  const add = (raw: string): void => {
    const next = raw
      .split(/[,\n]/)
      .map((t) => t.trim())
      .filter((t) => t && !value.some((v) => v.toLowerCase() === t.toLowerCase()));
    if (next.length > 0) onChange([...value, ...next]);
    setText('');
  };
  return (
    <div className="tags">
      {value.map((tag) => (
        <span key={tag}>
          {tag}
          <button
            type="button"
            aria-label={`Remove ${tag}`}
            onClick={() => onChange(value.filter((v) => v !== tag))}
          >
            <X size={14} aria-hidden />
          </button>
        </span>
      ))}
      <input
        aria-label={label}
        placeholder={value.length === 0 ? placeholder : ''}
        value={text}
        onChange={(e) =>
          e.target.value.includes(',') ? add(e.target.value) : setText(e.target.value)
        }
        onBlur={() => text && add(text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(text);
          } else if (e.key === 'Backspace' && text === '' && value.length > 0)
            onChange(value.slice(0, -1));
        }}
      />
    </div>
  );
}

export function useMedia(query: string): boolean {
  const list = useMemo(() => window.matchMedia(query), [query]);
  const [matches, setMatches] = useState(list.matches);
  useEffect(() => {
    const update = (): void => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [list]);
  return matches;
}

/** True while a person is typing, so single-key shortcuts stay out of the way. */
export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.matches('input:not([type=checkbox]):not([type=radio]), textarea, select'));

export function useFocusOnMount<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}
