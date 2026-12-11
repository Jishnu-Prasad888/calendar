import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Account } from '../domain';
import { demoPreferences } from '../lib/ipc';
import { SettingsPage } from './SettingsPage';

const account: Account = {
  id: 'account-1',
  email: 'person@example.com',
  displayName: 'Person',
  connected: true,
  needsReauth: false,
};

function renderSettings(
  overrides: Partial<ComponentProps<typeof SettingsPage>> = {},
) {
  const props: ComponentProps<typeof SettingsPage> = {
    preferences: demoPreferences,
    accounts: [account],
    syncState: { status: 'idle' },
    oauthConfiguration: {
      clientId: 'client.apps.googleusercontent.com',
      clientSecretConfigured: true,
    },
    version: '2.0.0',
    onUpdate: vi.fn(),
    onImportBackground: vi.fn(),
    onConfigured: vi.fn(),
    onAddAccount: vi.fn(),
    onReconnect: vi.fn(),
    onRemove: vi.fn(),
    onSync: vi.fn(),
    ...overrides,
  };
  render(<SettingsPage {...props} />);
  return props;
}

describe('SettingsPage', () => {
  it('asks before removing an account', () => {
    const props = renderSettings();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove person@example.com' }),
    );
    expect(props.onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(props.onRemove).toHaveBeenCalledWith(account);
  });

  it('shows the client setup when no OAuth client is configured', () => {
    renderSettings({
      oauthConfiguration: { clientId: '', clientSecretConfigured: false },
    });
    expect(
      screen.getByRole('button', {
        name: 'Choose your OAuth client JSON file',
      }),
    ).toBeInTheDocument();
  });

  it('updates general and sync preferences', () => {
    const props = renderSettings();
    fireEvent.change(screen.getByRole('combobox', { name: 'Start of week' }), {
      target: { value: '1' },
    });
    expect(props.onUpdate).toHaveBeenCalledWith({ weekStartsOn: 1 });
    fireEvent.change(
      screen.getByRole('combobox', { name: 'Check Google for changes every' }),
      {
        target: { value: '30' },
      },
    );
    expect(props.onUpdate).toHaveBeenCalledWith({ syncIntervalMinutes: 30 });
    fireEvent.click(screen.getByRole('switch', { name: /Show week numbers/ }));
    expect(props.onUpdate).toHaveBeenCalledWith({ showWeekNumbers: true });
  });

  it('sets a background image from a URL or a picked file', () => {
    const props = renderSettings();
    const useUrl = screen.getByRole('button', { name: 'Use URL' });
    const urlInput = screen.getByLabelText('Background image URL');
    fireEvent.change(urlInput, { target: { value: 'not a url' } });
    expect(useUrl).toBeDisabled();
    fireEvent.change(urlInput, {
      target: { value: ' https://example.com/sky.jpg ' },
    });
    fireEvent.click(useUrl);
    expect(props.onUpdate).toHaveBeenCalledWith({
      backgroundImage: 'https://example.com/sky.jpg',
    });

    const file = new File(['image'], 'sky.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Background image file'), {
      target: { files: [file] },
    });
    expect(props.onImportBackground).toHaveBeenCalledWith(file);
  });

  it('removes the current background image', () => {
    const props = renderSettings({
      preferences: { ...demoPreferences, backgroundImage: 'local:sky.png' },
    });
    expect(screen.getByLabelText('Background image URL')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: /^Remove$/ }));
    expect(props.onUpdate).toHaveBeenCalledWith({ backgroundImage: '' });
  });
});
