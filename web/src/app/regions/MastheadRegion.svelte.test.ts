// The masthead region as the app mounts it, over the fake engine: the data bar in its slot, the settings the
// reader chooses, the skip link, Full screen and Save image, and the Shortcuts and Provenance dialogs.
import '../../styles/index.css';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { tractCatalog } from '../../lib/core/diffusion/catalogs.ts';
import { domainName } from '../../lib/core/catalog/neuropsych-domains.ts';
import { atlasSwitchLabel, t } from '../../lib/core/i18n/index.ts';
import { ASSET_BASE } from '../../../build/site.ts';
import * as snapshot from '../../features/snapshot/snapshot.ts';
import { createShell, expectAxeCleanFitted } from './shell-test-support.ts';

// One subject unless a test publishes the template beside it.
const published = vi.hoisted(() => ({ anatomies: [{ id: 'cdmd' }] as object[] }));
vi.mock('../../lib/core/assets/published-anatomy.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/core/assets/published-anatomy.ts')>()),
  loadAnatomies: async () => ({ default: 'cdmd', anatomies: published.anatomies }),
}));
// The real saver, watched: that the masthead reaches it with the stage is the rule under test.
vi.mock('../../features/snapshot/snapshot.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../features/snapshot/snapshot.ts')>();
  return { ...actual, saveSnapshot: vi.fn(async () => {}) };
});

const shell = createShell();
afterEach(() => {
  shell.close();
  published.anatomies = [{ id: 'cdmd' }];
});

const press = (key: string) =>
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
const button = (name: string) => page.getByRole('button', { name, exact: true });
const dialogNamed = (name: string) =>
  [...document.querySelectorAll('dialog')].find(
    (dialog) => dialog.querySelector('h2')?.textContent === name,
  )!;
/** A dialog fetched on its first opening (Provenance): there once its chunk has arrived. */
const dialogArrived = (name: string) =>
  vi.waitFor(() => {
    const dialog = dialogNamed(name);
    expect(dialog).toBeDefined();
    return dialog;
  });

describe('what the masthead region holds', () => {
  test('the one banner is #masthead; the data bar sits between the brand and the buttons', async () => {
    await shell.open();
    expect(document.querySelectorAll('header#masthead')).toHaveLength(1);
    const header = document.querySelector('header#masthead')!;
    expect(page.getByRole('banner').elements()).toEqual([header]);
    const names = [...header.querySelectorAll<HTMLElement>('a, h1, select, button')]
      .filter((element) => element.checkVisibility())
      .map(
        (element) =>
          element.getAttribute('aria-label') ??
          (element instanceof HTMLSelectElement
            ? element.labels?.[0]?.textContent
            : element.textContent!.trim()),
      );
    // The data bar is its one summary, named with every value it holds.
    expect(names.slice(0, 2)).toEqual(['Skip to model', 'Planum']);
    expect(names[2]).toMatch(/^Subject Individual, Atlas \S.*, Colour \S/);
    expect(names.slice(-6)).toEqual([
      'Save image (PNG)',
      'AR view',
      'Share this view',
      'Source code on GitHub (opens in a new tab)',
      'Contact',
      'More settings',
    ]);
    // One subject is published, so the summary's popover has no Subject list.
    await userEvent.click(page.getByRole('button', { name: /^Subject / }));
    // The lists are a chunk of their own: the popover opens once it has arrived.
    await expect.element(page.getByRole('toolbar', { name: 'Atlas', exact: true })).toBeVisible();
    const lists = [...header.querySelectorAll('[role=toolbar]')]
      .filter((list) => list.checkVisibility())
      .map((list) => document.getElementById(list.getAttribute('aria-labelledby')!)!.textContent);
    expect(lists).toEqual(['Atlas', 'Colour', 'Internal anatomy']);
  });

  test('with the template published, the popover offers every published brain as its Subject', async () => {
    published.anatomies = [
      { id: 'cdmd', display_name: 'MGH CDMD “sub_013”', label: '', individual: true },
      { id: 'mni152', display_name: 'MNI template (ICBM 152 2009c)', label: '', individual: false },
    ];
    await shell.open();
    await userEvent.click(page.getByRole('button', { name: /^Subject / }));
    const subject = page.getByRole('toolbar', { name: 'Subject', exact: true });
    await expect.element(subject).toBeVisible();
    const options = [...subject.element().querySelectorAll('button')];
    expect(
      options.map((button) => [
        button.querySelector('.data-option-name')!.textContent,
        button.getAttribute('aria-pressed'),
      ]),
    ).toEqual([
      ['MGH CDMD sub_013', 'true'],
      ['MNI template (ICBM 152 2009c)', 'false'],
    ]);
  });

  test('before the engine the masthead is there without a data bar, and Save image waits', async () => {
    await shell.open({ start: false });
    expect(document.querySelectorAll('header#masthead')).toHaveLength(1);
    expect(document.querySelector('.data-bar')).toBeNull();
    await expect.element(button('Save image (PNG)')).toBeDisabled();
    await expect.element(button('More settings')).toBeEnabled();
  });

  test('passes axe in both themes at desktop and phone width, once the data bar has refitted', async () => {
    await shell.open();
    await expectAxeCleanFitted();
  });
});

describe('skip to model', () => {
  test('focuses the canvas with a visible ring and leaves the link alone', async () => {
    await shell.open();
    await userEvent.tab();
    expect(document.activeElement!.textContent).toBe('Skip to model');
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(shell.engine.canvas);
    expect(document.activeElement!.matches(':focus-visible')).toBe(true);
    // The link is not followed: the address does not become #viewport.
    expect(location.hash).not.toBe('#viewport');
  });

  test('focuses the stage while there is no canvas', async () => {
    await shell.open({ start: false });
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(document.getElementById('viewport'));
  });

  test('focuses the stage when the canvas cannot take focus', async () => {
    await shell.open();
    shell.engine.canvas.tabIndex = -1;
    shell.engine.canvas.hidden = true;
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(document.getElementById('viewport'));
  });
});

describe('the settings the reader chooses', () => {
  test('Français re-labels the regions, sets the page language and is remembered', async () => {
    await shell.open();
    await userEvent.click(button('More settings'));
    await userEvent.click(page.getByRole('radio', { name: 'Français' }));
    expect(document.documentElement.lang).toBe('fr');
    expect(localStorage.getItem('planum-lang')).toBe('fr');
    await expect
      .element(page.getByRole('complementary', { name: t('fr', 'workspace').panelAria }))
      .toBeInTheDocument();
    expect(document.getElementById('colophon')!.textContent).toContain(
      t('fr', 'footer').statementAlone,
    );
    await expect.element(button(t('fr', 'viewport').snapshot)).toBeInTheDocument();
  });

  test('a link’s language is followed and never remembered', async () => {
    await shell.open({ hash: '#lang=fr' });
    expect(document.documentElement.lang).toBe('fr');
    expect(localStorage.getItem('planum-lang')).toBeNull();
  });

  test('a theme sets the page theme, repaints the scene once and is remembered', async () => {
    await shell.open();
    await userEvent.click(button('More settings'));
    await userEvent.click(page.getByRole('radio', { name: 'Dark' }));
    expect(localStorage.getItem('planum.theme')).toBe('dark');
    // The palette swaps inside the cross-fade's update, a frame later.
    await expect.poll(() => document.documentElement.dataset.theme).toBe('dark');
    await userEvent.click(button('More settings'));
    await expect.element(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
    const themed = shell.engine.calls.filter(
      ({ method, args }) => method === 'applyTheme' && args[0] === 'dark',
    );
    expect(themed).toHaveLength(1);
  });

  test('single keys off turn the stage keys off and set the page attribute', async () => {
    await shell.open();
    expect(document.documentElement.dataset.singleKeys).toBe('on');
    press('1');
    expect(shell.app.session.state.view).toBe('left');
    await userEvent.click(button('More settings'));
    await userEvent.click(page.getByRole('radio', { name: 'Off' }));
    expect(document.documentElement.dataset.singleKeys).toBe('off');
    expect(localStorage.getItem('planum.single-key-shortcuts')).toBe('off');
    press('2');
    expect(shell.app.session.state.view).toBe('left');
  });
});

describe('Full screen and Save image', () => {
  test('both wait for the anatomy: enabled when ready or switching, not otherwise', async () => {
    vi.spyOn(document, 'fullscreenEnabled', 'get').mockReturnValue(true);
    await shell.open({ start: false });
    const enabled = () =>
      ['Full screen', 'Save image (PNG)'].map(
        (name) => !(button(name).element() as HTMLButtonElement).disabled,
      );
    expect(enabled()).toEqual([false, false]);
    const { session } = shell.app;
    for (const [step, expected] of [
      [() => session.setLoaded(), true],
      [() => session.setSwitching({ loaded: 1, total: 4 }), true],
      [() => session.setContextLost(), false],
      [() => session.setError(new Error('boom')), false],
    ] as const) {
      step();
      flushSync();
      expect(enabled()).toEqual([expected, expected]);
    }
  });

  test('Save image saves the stage’s picture at the size chosen', async () => {
    await shell.open();
    await userEvent.click(button('Save image (PNG)'));
    await userEvent.click(button('Save at 3×'));
    await vi.waitFor(() => expect(snapshot.saveSnapshot).toHaveBeenCalledTimes(1));
    const [stage, , , options] = vi.mocked(snapshot.saveSnapshot).mock.calls[0]!;
    expect(stage.host).toBe(document.getElementById('viewport'));
    expect(stage.engine).toBe(shell.engine);
    expect(options).toEqual({ scale: 3 });
  });

  test('Full screen asks the stage for full screen, and the labels follow the stage', async () => {
    vi.spyOn(document, 'fullscreenEnabled', 'get').mockReturnValue(true);
    await shell.open();
    const stage = document.getElementById('viewport')!;
    stage.requestFullscreen = vi.fn(async () => {});
    await userEvent.click(button('Full screen'));
    expect(stage.requestFullscreen).toHaveBeenCalledTimes(1);

    vi.spyOn(document, 'fullscreenElement', 'get').mockReturnValue(stage);
    document.dispatchEvent(new Event('fullscreenchange'));
    await expect
      .element(page.getByRole('button', { name: 'Exit full screen' }).first())
      .toBeInTheDocument();
    expect(document.querySelector('.fullscreen-button')!.getAttribute('aria-label')).toBe(
      'Exit full screen',
    );
  });
});

describe('the data bar', () => {
  // The data lists are behind the masthead's one summary, at every width.
  const openData = () => userEvent.click(page.getByRole('button', { name: /^Subject / }));
  // An option is named by its name, then the note under it.
  const choose = (list: string, name: string) =>
    userEvent.click(
      page
        .getByRole('toolbar', { name: list, exact: true })
        .getByRole('button', { name: new RegExp(`^${name}( |$)`) }),
    );

  test('Colour lifts the paint, then chooses the colouring', async () => {
    await shell.open();
    const { world } = shell.app;
    expect(world!.view.current.paintLifted).toBe(false);
    await openData();
    await choose('Colour', 'T1 MRI');
    await vi.waitFor(() => expect(world!.view.current.surfaceColor).toBe('mri'));
    expect(world!.view.current.paintLifted).toBe(true);
  });

  test('Atlas runs the atlas choice, lifting the paint too', async () => {
    await shell.open();
    const { world } = shell.app;
    await openData();
    await choose('Atlas', 'HCP-MMP');
    await vi.waitFor(() => expect(world!.view.current.atlas).toBe('hcp-mmp'));
    expect(world!.view.current.paintLifted).toBe(true);
  });

  test('Internal anatomy chooses the detail level', async () => {
    await shell.open();
    const { world } = shell.app;
    const other = world!.engine.model.manifest.detail_levels.find(
      ({ id }) => id !== world!.view.current.detail,
    )!;
    await openData();
    // A detail level's name is followed by how precise it is.
    await userEvent.click(
      page
        .getByRole('toolbar', { name: 'Internal anatomy', exact: true })
        .getByRole('button', { name: atlasSwitchLabel(other.id, 'en'), exact: false }),
    );
    await vi.waitFor(() => expect(world!.view.current.detail).toBe(other.id));
  });

  test('the open data popover frames the anatomy beside it, as a stage popover does; not on a phone', async () => {
    await shell.open();
    const { stage } = shell.app;
    const summary = page.getByRole('button', { name: /^Subject / });
    await vi.waitFor(() => expect(stage.visibleRect).not.toBeNull());
    expect(stage.plateBand).toBe(0);
    await userEvent.click(summary);
    const popover = document.querySelector<HTMLElement>('.masthead-data')!;
    await Promise.all(popover.getAnimations().map((animation) => animation.finished));
    const host = document.getElementById('viewport')!.getBoundingClientRect();
    const band = popover.getBoundingClientRect().right - host.left + stage.gutter;
    await vi.waitFor(() => expect(Math.abs(stage.plateBand - band)).toBeLessThan(1));
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(stage.plateBand).toBe(0));
    await page.viewport(390, 844);
    await userEvent.click(summary);
    await expect.element(summary).toHaveAttribute('aria-expanded', 'true');
    expect(stage.plateBand).toBe(0);
  });

  test('the data popover and the settings panel are never open together', async () => {
    await shell.open();
    await page.viewport(390, 844);
    const summary = page.getByRole('button', { name: /^Subject / });
    await expect.element(summary).toBeVisible();
    await userEvent.click(summary);
    await expect.element(summary).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(button('More settings'));
    await expect.element(summary).toHaveAttribute('aria-expanded', 'false');
    await expect.element(button('More settings')).toHaveAttribute('aria-expanded', 'true');
    // A click with no pointer press or focus move before it, so only the shared state can close the panel.
    (summary.element() as HTMLElement).click();
    await expect.element(button('More settings')).toHaveAttribute('aria-expanded', 'false');
    await expect.element(summary).toHaveAttribute('aria-expanded', 'true');
  });

  test('the tract reference replaces the subject: its name alone, and no lists', async () => {
    await shell.open({ tractAnatomy: 'reference-subject' });
    shell.app.world!.excursions.chooseExplorer('diffusion');
    flushSync();
    const bar = document.querySelector<HTMLElement>('.data-bar')!;
    expect(bar.hasAttribute('data-reference')).toBe(true);
    expect(bar.textContent).toContain(tractCatalog('reference-subject').name.en);
    expect(page.getByRole('toolbar', { name: 'Atlas' }).elements()).toHaveLength(0);
  });
});

describe('after a failed start', () => {
  test('More settings is disabled and its panel is shut', async () => {
    await shell.open({ start: false });
    await userEvent.click(button('More settings'));
    await expect.element(button('More settings')).toHaveAttribute('aria-expanded', 'true');
    shell.app.fail(new Error('refused'), { text: 'This anatomy could not be opened.' });
    flushSync();
    await expect.element(button('More settings')).toBeDisabled();
    await expect.element(button('More settings')).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('the dialogs', () => {
  test('Keyboard shortcuts opens from the menu and returns focus to More settings', async () => {
    await shell.open();
    await userEvent.click(button('More settings'));
    await userEvent.click(page.getByRole('button', { name: /Keyboard shortcuts/ }));
    const dialog = dialogNamed('Keyboard shortcuts');
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    expect(shell.app.ports.shortcutsOpen()).toBe(true);
    expect(dialog.parentElement).toBe(shell.target);
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(button('More settings').element()));
    expect(shell.app.ports.shortcutsOpen()).toBe(false);
  });

  test('the menu item opens it with the entry animation for a pointer and without it for the keyboard', async () => {
    await shell.open();
    const dialog = dialogNamed('Keyboard shortcuts');
    const item = page.getByRole('button', { name: /Keyboard shortcuts/ });
    await userEvent.click(button('More settings'));
    await userEvent.click(item);
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    expect(dialog.hasAttribute('data-instant')).toBe(false);
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(dialog.open).toBe(false));

    button('More settings').element().focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(item).toBeVisible();
    item.element().focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    expect(dialog.hasAttribute('data-instant')).toBe(true);
  });

  test('its note follows the single-keys switch', async () => {
    await shell.open();
    await userEvent.click(button('More settings'));
    await userEvent.click(page.getByRole('radio', { name: 'Off' }));
    shell.app.ports.toggleShortcuts({ instant: true });
    flushSync();
    expect(dialogNamed('Keyboard shortcuts').textContent).toContain(
      t('en', 'shortcuts').singleKeysNote(false),
    );
  });

  test('it is in the reader’s language', async () => {
    await shell.open();
    shell.app.chooseLanguage('fr');
    shell.app.ports.toggleShortcuts({ instant: true });
    flushSync();
    expect(dialogNamed(t('fr', 'shortcuts').title).open).toBe(true);
  });

  test('when the control that opened a dialog has gone, focus returns to More settings', async () => {
    await shell.open();
    const opener = page.getByRole('button', { name: 'Provenance' }).element() as HTMLElement;
    for (const [title, open] of [
      ['Provenance', () => userEvent.keyboard('{Enter}')],
      ['Keyboard shortcuts', async () => press('?')],
    ] as const) {
      opener.focus();
      await open();
      const dialog = await dialogArrived(title);
      await vi.waitFor(() => expect(dialog.open).toBe(true));
      // A phone hides the status bar, and the opener with it.
      await page.viewport(390, 844);
      await userEvent.keyboard('{Escape}');
      await vi.waitFor(() => expect(dialog.open).toBe(false));
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(button('More settings').element()),
      );
      await page.viewport(1280, 800);
    }
  });

  test('? opens it and ? closes it, with no animation', async () => {
    await shell.open();
    press('?');
    flushSync();
    const dialog = dialogNamed('Keyboard shortcuts');
    expect(dialog.open).toBe(true);
    expect(dialog.hasAttribute('data-instant')).toBe(true);
    press('?');
    flushSync();
    expect(dialog.open).toBe(false);
  });

  test('Provenance waits for the manifest in the phone menu, then opens from it and Escape returns to More settings', async () => {
    await shell.open({ start: false });
    await page.viewport(390, 844);
    await userEvent.click(button('More settings'));
    await expect.element(page.getByRole('button', { name: /Keyboard shortcuts/ })).toBeVisible();
    expect(page.getByRole('button', { name: 'Provenance' }).elements()).toHaveLength(0);
    await userEvent.keyboard('{Escape}');
    shell.close();

    await shell.open();
    await page.viewport(390, 844);
    await userEvent.click(button('More settings'));
    await userEvent.click(button('Provenance'));
    const dialog = await dialogArrived('Provenance');
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    expect(dialog.parentElement).toBe(shell.target);
    expect(dialog.textContent).toContain('Neuropsychological domains');
    expect(dialog.textContent).toContain(
      domainName(shell.app.world!.engine.model.domains!.domains[0]!, 'en'),
    );
    expect(dialog.hasAttribute('data-instant')).toBe(false);
    // The files it lists are the loaded anatomy's own manifest and the site's index.
    const hrefs = [...dialog.querySelectorAll('a')].map((link) => new URL(link.href).pathname);
    expect(hrefs).toContain(`${ASSET_BASE}models/cdmd/manifest.json`);
    expect(hrefs).toContain(`${ASSET_BASE}models/anatomies.json`);
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(button('More settings').element()));
  });

  test('phone: Feedback opens from the menu as a dialog, sends the view on screen, and Escape returns to More settings', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ success: 'true' }), { status: 200 }));
    await shell.open();
    await page.viewport(390, 844);
    await userEvent.click(button('More settings'));
    await userEvent.click(button('Feedback'));
    const dialog = dialogNamed('Feedback');
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    // The title takes focus, so the phone keyboard waits for the reader to pick a field.
    expect(document.activeElement).toBe(dialog.querySelector('h2'));
    await userEvent.fill(page.getByRole('textbox', { name: 'Your feedback' }), 'Hello');
    await userEvent.click(button('Send'));
    await expect
      .poll(() => dialog.querySelector('.feedback-said')?.textContent)
      .toBe('Thank you, your feedback was sent.');
    expect(document.activeElement).toBe(dialog.querySelector('.feedback-said'));
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).view).toBe(location.href);
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(button('More settings').element()));
  });

  test('the tract reference has its own Provenance rows, from the Tracts panel’s links', async () => {
    await shell.open({ tractAnatomy: 'reference-subject' });
    shell.app.world!.excursions.chooseExplorer('diffusion');
    flushSync();
    await page.viewport(390, 844);
    await userEvent.click(button('More settings'));
    await userEvent.click(button('Provenance'));
    const dialog = await dialogArrived('Provenance');
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    const labels = [...dialog.querySelectorAll('dt')].map((term) => term.textContent);
    expect(labels).toEqual([t('en', 'footer').tractReference, t('en', 'footer').sources]);
    const links = [...dialog.querySelectorAll('dd a')].map((a) => a.textContent!.trim());
    expect(links).toHaveLength(2);
    expect(links[0]).toContain(tractCatalog('reference-subject').text.en.source);
    expect(links[1]).toContain(t('en', 'diffusion').outlineProvenance);
    // The dataset's source, and the brain outline's provenance file (data/diffusion-cdmd.yaml).
    expect([...dialog.querySelectorAll('dd a')].map((a) => (a as HTMLAnchorElement).href)).toEqual([
      'https://doi.org/10.6084/m9.figshare.c.5315474.v1',
      new URL(`${ASSET_BASE}diffusion/cdmd-sub-013/brain-outline.json`, location.href).href,
    ]);
  });
});

describe('Copy link to this view', () => {
  test('copies the view on screen at once, not the address the link writer has yet to update', async () => {
    await shell.open();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const { anatomy, link } = shell.app.world!;
    anatomy.setCortexOpacity(0.5);
    flushSync();
    // The writer's delayed write has not come yet.
    link.cancel();
    expect(location.hash).not.toContain('opacity');
    await userEvent.click(button('Share this view'));
    // Synchronous, so no pointer round trip lets the writer's own delayed write come first.
    (button('Copy link to this view').element() as HTMLElement).click();
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('opacity=0.5'));
  });

  test('leaves the address of a link still being applied as it is', async () => {
    await shell.open();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const { anatomy, link } = shell.app.world!;
    const before = location.href;
    link.hold(() => true);
    anatomy.setHemisphere('left');
    flushSync();
    await userEvent.click(button('Share this view'));
    await userEvent.click(button('Copy link to this view'));
    expect(write).toHaveBeenCalledExactlyOnceWith(before);
    expect(location.href).toBe(before);
  });
});
