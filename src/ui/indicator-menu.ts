/** Меняется только представление: контролы остаются в прежних data-kind/Wolfe контейнерах. */
export function installIndicatorMenu(): void {
  const hunter = document.querySelector<HTMLDetailsElement>('#hunter-card > details');
  if (hunter) hunter.open = true;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-settings-open]')) {
    const target = document.getElementById(button.dataset.settingsOpen!) as HTMLDialogElement | null;
    if (!target) continue;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', target.id);
    button.addEventListener('click', () => {
      if (!target.open) target.showModal();
      target.querySelector<HTMLElement>('.settings-fields')?.scrollTo(0, 0);
    });
  }
  for (const [opener, target] of [['indicators-toggle', 'indicators'], ['strategies-open', 'strategies']]) {
    document.getElementById(opener)?.addEventListener('click', () => {
      document.querySelector<HTMLElement>(`#${target} > .indicator-scroll, #${target} > .strategy-list`)?.scrollTo(0, 0);
    });
  }
  for (const menu of document.querySelectorAll<HTMLDialogElement>('#indicators, #strategies')) {
    menu.addEventListener('close', () => {
      for (const child of menu.querySelectorAll<HTMLDialogElement>('dialog[open]')) child.close();
    });
  }
}
