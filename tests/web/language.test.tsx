// 中文 / English, chosen in the settings (⌘,): the interface changes at once, the server keeps the choice, and the page
// speaks the language of last time until the server has answered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/web/api/client', () => ({
  api: {
    modelStatus: vi.fn(),
    updateModelSettings: vi.fn(),
    testModel: vi.fn(),
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    getBackups: vi.fn(), // the settings hold the backups too
  },
}));

import { api } from '../../src/web/api/client';
import { ModelSettingsModal } from '../../src/web/components/panels/ModelSettingsModal';
import { getLanguage, setLanguage } from '../../src/shared/i18n';
import { languageFirst, loadLanguage, startLanguage, useLanguage } from '../../src/web/store/language';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api.modelStatus).mockResolvedValue({ providers: [], settings: { tiers: { fast: null, strong: null } } });
  vi.mocked(api.updateSettings).mockImplementation(async (body) => ({ settings: { language: body.language ?? 'zh' } }));
  vi.mocked(api.getBackups).mockResolvedValue({ place: { where: 'local', dir: '/data/MaxLec-备份' }, backups: [], busy: false, failed: null, totalBytes: 0 });
});
afterEach(() => act(() => setLanguage('zh')));

const openSettings = () => render(<ModelSettingsModal open onClose={() => {}} />);

describe('the language in the settings', () => {
  it('is a choice of two, each in its own language, at the top of the settings; 中文 until another is chosen', async () => {
    openSettings();
    const chooser = await screen.findByRole('radiogroup', { name: '语言' });
    const choices = [...chooser.querySelectorAll('[role="radio"]')];
    expect(choices.map((c) => c.textContent)).toEqual(['中文', 'English']);
    expect(screen.getByRole('radio', { name: '中文' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('changes the interface at once, and is kept by the server and in this browser', async () => {
    openSettings();
    fireEvent.click(await screen.findByRole('radio', { name: 'English' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Language' })).toBeInTheDocument();
    expect(api.updateSettings).toHaveBeenCalledWith({ language: 'en' });
    await waitFor(() => expect(localStorage.getItem('maxlec.language')).toBe('en'));
    expect(document.documentElement.lang).toBe('en');
  });

  it('goes back, and says so, when the server could not keep it', async () => {
    vi.mocked(api.updateSettings).mockRejectedValue(new Error('offline'));
    openSettings();
    fireEvent.click(await screen.findByRole('radio', { name: 'English' }));
    await waitFor(() => expect(getLanguage()).toBe('zh'));
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
    expect(screen.getByRole('radio', { name: '中文' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('the language when the page opens', () => {
  it('is the one of last time at once, then the one the server keeps', async () => {
    localStorage.setItem('maxlec.language', 'en');
    startLanguage();
    expect(getLanguage()).toBe('en');
    vi.mocked(api.getSettings).mockResolvedValue({ settings: { language: 'zh' } });
    await loadLanguage();
    expect(getLanguage()).toBe('zh');
    expect(localStorage.getItem('maxlec.language')).toBe('zh');
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('is the one the server keeps before anything is drawn, also where this page kept none (a new window, a new port)', async () => {
    localStorage.removeItem('maxlec.language');
    act(() => setLanguage('zh'));
    vi.mocked(api.getSettings).mockResolvedValue({ settings: { language: 'en' } });
    await languageFirst();
    expect(getLanguage()).toBe('en');
  });

  it('a server that is slow to answer is waited for a moment only: then the page is drawn in the language of last time', async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem('maxlec.language', 'en');
      vi.mocked(api.getSettings).mockReturnValue(new Promise(() => {}));
      let drawn = false;
      void languageFirst().then(() => (drawn = true));
      await vi.advanceTimersByTimeAsync(999);
      expect(drawn).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(drawn).toBe(true);
      expect(getLanguage()).toBe('en');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays as it is when the server does not answer', async () => {
    act(() => setLanguage('en'));
    vi.mocked(api.getSettings).mockRejectedValue(new Error('offline'));
    await loadLanguage();
    expect(getLanguage()).toBe('en');
  });

  it('is followed by what is on screen', () => {
    function Shows() {
      return <span>{useLanguage()}</span>;
    }
    render(<Shows />);
    expect(screen.getByText('zh')).toBeInTheDocument();
    act(() => setLanguage('en'));
    expect(screen.getByText('en')).toBeInTheDocument();
  });
});
