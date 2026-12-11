import { useState } from 'react';
import type { RecurringScope, SendUpdates } from '../domain';
import { Dialog } from './ui/Dialog';

const scopeLabels: Record<RecurringScope, string> = {
  this: 'This event',
  following: 'This and following events',
  all: 'All events',
};

/** "Edit recurring event" / "Delete recurring event". */
export function ScopeDialog({
  title,
  scopes,
  onDone,
  onCancel,
}: {
  title: string;
  scopes: readonly RecurringScope[];
  onDone: (scope: RecurringScope) => void;
  onCancel: () => void;
}) {
  const [scope, setScope] = useState<RecurringScope>(scopes[0]);
  return (
    <Dialog
      label={title}
      title={title}
      className="prompt-dialog"
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="text-button" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="text-button text-button--strong"
            onClick={() => onDone(scope)}
          >
            OK
          </button>
        </>
      }
    >
      <form
        className="radio-list"
        onSubmit={(event) => {
          event.preventDefault();
          onDone(scope);
        }}
      >
        {scopes.map((value) => (
          <label key={value} className="radio">
            <input
              type="radio"
              name="scope"
              checked={scope === value}
              onChange={() => setScope(value)}
            />
            <span>{scopeLabels[value]}</span>
          </label>
        ))}
      </form>
    </Dialog>
  );
}

/** Google's "send update emails to guests?" question. */
export function SendUpdatesDialog({
  kind,
  onDone,
  onCancel,
}: {
  kind: 'invite' | 'update' | 'cancel';
  onDone: (sendUpdates: SendUpdates) => void;
  onCancel: () => void;
}) {
  const text = {
    invite:
      'Would you like to send invitation emails to Google Calendar guests?',
    update:
      'Would you like to send update emails to existing Google Calendar guests?',
    cancel:
      'Would you like to send cancellation emails to Google Calendar guests?',
  }[kind];
  return (
    <Dialog
      label={text}
      className="prompt-dialog"
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="text-button" onClick={onCancel}>
            Back to editing
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => onDone('none')}
          >
            Don’t send
          </button>
          <button
            type="button"
            className="text-button text-button--strong"
            data-autofocus
            onClick={() => onDone('all')}
          >
            Send
          </button>
        </>
      }
    >
      <p>{text}</p>
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirm,
  cancel = 'Cancel',
  danger = false,
  onConfirm,
  onCancel,
}: {
  title?: string;
  message: string;
  confirm: string;
  cancel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      label={title ?? message}
      title={title}
      className="prompt-dialog"
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="text-button" onClick={onCancel}>
            {cancel}
          </button>
          <button
            type="button"
            className="text-button text-button--strong"
            data-danger={danger}
            data-autofocus
            onClick={onConfirm}
          >
            {confirm}
          </button>
        </>
      }
    >
      <p>{message}</p>
    </Dialog>
  );
}
