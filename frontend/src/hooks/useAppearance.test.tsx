import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Preferences } from '../domain';
import { demoPreferences } from '../lib/ipc';
import {
  APPEARANCE_STORAGE_KEY,
  resolveTheme,
  useAppearance,
  useBackgroundImage,
} from './useAppearance';

const preferences: Preferences = {
  ...demoPreferences,
  theme: 'dark',
  surfaceColor: '#223344',
  accentColor: '#cc5500',
  surfaceTransparency: 30,
  surfaceBlur: 12,
};

function AppearanceHarness({ value }: { value: Preferences }) {
  useAppearance(value);
  return null;
}

function BackgroundHarness({
  value,
  load,
}: {
  value: string;
  load: (value: string) => string;
}) {
  useBackgroundImage(value, load);
  return null;
}

describe('appearance', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
    document.documentElement.removeAttribute('data-background-image');
  });

  it('resolves system mode and persists local appearance settings', async () => {
    expect(resolveTheme('system', true)).toBe('dark');
    render(<AppearanceHarness value={preferences} />);

    await waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe('dark'),
    );
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      '#cc5500',
    );
    expect(
      document.documentElement.style.getPropertyValue('--surface-opacity'),
    ).toBe('70%');
    expect(
      document.documentElement.style.getPropertyValue('--surface-blur'),
    ).toBe('12px');
    expect(
      JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? '{}'),
    ).toMatchObject({
      theme: 'dark',
      surfaceColor: '#223344',
      accentColor: '#cc5500',
    });
  });

  it('applies URL and imported background images', () => {
    const root = document.documentElement;
    const resolve = (value: string) =>
      value.startsWith('local:') ? `/backgrounds/${value.slice(6)}` : value;

    const { rerender } = render(
      <BackgroundHarness value="https://example.com/a b.jpg" load={resolve} />,
    );
    expect(root.style.getPropertyValue('--app-background-image')).toBe(
      'url("https://example.com/a b.jpg")',
    );
    expect(root.dataset.backgroundImage).toBe('true');

    rerender(<BackgroundHarness value="local:sky.png" load={resolve} />);
    expect(root.style.getPropertyValue('--app-background-image')).toBe(
      'url("/backgrounds/sky.png")',
    );

    rerender(<BackgroundHarness value="" load={resolve} />);
    expect(root.style.getPropertyValue('--app-background-image')).toBe('');
    expect(root.dataset.backgroundImage).toBeUndefined();
  });
});
