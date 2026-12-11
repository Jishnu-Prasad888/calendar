import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

async function renderApp() {
  render(<App />);
  // The demo client is signed in, so the calendar shows straight away.
  return screen.findByRole('button', { name: 'Today' });
}

describe('App', () => {
  it('creates an event from the Create menu', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Event/ }));

    fireEvent.change(await screen.findByPlaceholderText('Add title and time'), {
      target: { value: 'Planning' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Event saved')).toBeInTheDocument();
    expect(await screen.findAllByText('Planning')).not.toHaveLength(0);
  });

  it('creates an event in the full editor opened with c', async () => {
    await renderApp();
    fireEvent.keyDown(window, { key: 'c' });

    fireEvent.change(await screen.findByPlaceholderText('Add title'), {
      target: { value: 'Architecture sync' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Event saved')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Add title')).not.toBeInTheDocument();
  });

  it('switches views from the keyboard', async () => {
    await renderApp();
    fireEvent.keyDown(window, { key: 'm' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Month/ })).toBeInTheDocument(),
    );
    fireEvent.keyDown(window, { key: 'a' });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Schedule/ }),
      ).toBeInTheDocument(),
    );
  });

  it('creates and completes tasks on a separate page', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: /^Tasks$/ }));

    expect(await screen.findByText('Prepare launch notes')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add task' })[0]);
    const form = screen.getByLabelText('Title').closest('form');
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Publish release notes' },
    });
    if (form)
      fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Publish release notes'),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Mark complete: Publish release notes',
      }),
    );
    expect(
      await screen.findByRole('checkbox', {
        name: 'Mark incomplete: Publish release notes',
      }),
    ).toBeChecked();
  });

  it('creates local notes', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: /^Notes$/ }));

    expect(await screen.findByText('Welcome to Notes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take a note' }));
    fireEvent.change(screen.getByLabelText('Note title'), {
      target: { value: 'Release ideas' },
    });
    fireEvent.change(screen.getByLabelText('Note body'), {
      target: { value: 'Add keyboard shortcuts' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Release ideas')).toBeInTheDocument();
  });
});
