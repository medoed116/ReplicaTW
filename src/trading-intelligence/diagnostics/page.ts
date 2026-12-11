export {};
const start = document.querySelector<HTMLButtonElement>('#start')!, cancel = document.querySelector<HTMLButtonElement>('#cancel')!, copy = document.querySelector<HTMLButtonElement>('#copy')!, adapter = document.querySelector<HTMLSelectElement>('#adapter')!, size = document.querySelector<HTMLSelectElement>('#size')!, report = document.querySelector<HTMLTextAreaElement>('#report')!, status = document.querySelector<HTMLElement>('#status')!;
let controller: AbortController | undefined;
start.addEventListener('click', async () => {
    if (controller)
        return;
    controller = new AbortController();
    const active = controller;
    start.disabled = true;
    cancel.disabled = false;
    copy.disabled = true;
    adapter.disabled = true;
    size.disabled = true;
    status.textContent = 'Выполняется…';
    const rows: unknown[] = [], header = { format: 'pricesketch-mobile-diagnostics', version: 1, time: new Date().toISOString(), userAgent: navigator.userAgent, viewport: { width: innerWidth, height: innerHeight }, physicalPhoneConfirmed: false, transport: 'bounded-v1', note: 'No quotes, storage or account data; Worker RAM not measured' };
    const render = () => { report.value = JSON.stringify({ ...header, results: rows }, null, 2); };
    render();
    try {
        const { runMobileDiagnostics } = await import('./runner');
        await runMobileDiagnostics(adapter.value, Number(size.value), active.signal, r => { rows.push(r); render(); });
        status.textContent = active.signal.aborted ? 'Остановлено.' : 'Готово. Скопируйте результаты для проверки.';
    }
    catch (e) {
        rows.push({ status: 'error', reason: String(e) });
        render();
        status.textContent = 'Проверка завершилась с ошибкой.';
    }
    finally {
        controller = undefined;
        start.disabled = false;
        cancel.disabled = true;
        adapter.disabled = false;
        size.disabled = false;
        copy.disabled = false;
    }
});
cancel.addEventListener('click', () => controller?.abort());
copy.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(report.value);
        status.textContent = 'Отчёт скопирован.';
    }
    catch {
        report.focus();
        report.select();
        status.textContent = 'Выделен отчёт. Используйте системную команду «Копировать».';
    }
});
addEventListener('pagehide', () => controller?.abort());
