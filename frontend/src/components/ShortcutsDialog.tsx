import { Dialog } from './ui/Dialog';

const groups: { title: string; items: [string, string][] }[] = [
  {
    title: 'Navigation',
    items: [
      ['k or p', 'Previous date range'],
      ['j or n', 'Next date range'],
      ['t', 'Jump to today'],
      ['g', 'Go to date'],
    ],
  },
  {
    title: 'Views',
    items: [
      ['d or 1', 'Day'],
      ['w or 2', 'Week'],
      ['m or 3', 'Month'],
      ['x or 4', 'Custom view'],
      ['y', 'Year'],
      ['a', 'Schedule'],
    ],
  },
  {
    title: 'Actions',
    items: [
      ['c', 'Create event'],
      ['e', 'See event details'],
      ['Backspace or Delete', 'Delete event'],
      ['z or Ctrl+Z', 'Undo'],
      ['Ctrl+S', 'Save event (in the editor)'],
      ['Esc', 'Back to calendar / close'],
    ],
  },
  {
    title: 'Application',
    items: [
      ['/', 'Search'],
      ['r', 'Refresh (sync now)'],
      ['s', 'Settings'],
      ['?', 'Keyboard shortcuts'],
    ],
  },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      label="Keyboard shortcuts"
      title="Keyboard shortcuts"
      className="shortcuts-dialog"
      onClose={onClose}
      actions={
        <button
          type="button"
          className="text-button text-button--strong"
          onClick={onClose}
        >
          Close
        </button>
      }
    >
      <div className="shortcuts-grid">
        {groups.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.items.map(([keys, label]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {keys.split(' or ').map((key, index) => (
                      <span key={key}>
                        {index > 0 && <small> or </small>}
                        <kbd>{key}</kbd>
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
