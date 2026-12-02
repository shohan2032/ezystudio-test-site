import {type ReactNode, useEffect, useRef, useState} from 'react';

import {Button} from './ui';

/**
 * A destructive action that asks first, IN PLACE (never `window.confirm`):
 * the first press swaps the button for the question with "Yes" and "Keep";
 * focus moves to "Keep" so Enter never confirms by accident. While `pending`,
 * "Yes" spins and both are disabled.
 */
export function ConfirmButton({
  children,
  question,
  confirmLabel,
  pendingLabel,
  pending,
  disabled,
  onConfirm,
  size = 'sm',
}: {
  children: ReactNode;
  question: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  pending: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  size?: 'sm' | 'md';
}) {
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (wasAsking.current) start.current?.focus();
    wasAsking.current = asking;
  }, [asking]);
  // The action finished (done or failed, its error shows beside it): back to the plain button.
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) setAsking(false);
    wasPending.current = pending;
  }, [pending]);

  if (!asking && !pending) {
    return (
      <button
        ref={start}
        type="button"
        className={`button danger${size === 'sm' ? ' small-button' : ''}`}
        disabled={disabled}
        onClick={() => setAsking(true)}>
        {children}
      </button>
    );
  }
  return (
    <span className="confirm-inline" role="group" aria-label="Confirm">
      <span className="confirm-question">{question}</span>
      <Button variant="danger" size={size} pending={pending} pendingLabel={pendingLabel} onClick={onConfirm}>
        {confirmLabel}
      </Button>
      <button
        ref={keep}
        type="button"
        className={`button ghost${size === 'sm' ? ' small-button' : ''}`}
        disabled={pending}
        onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  );
}
