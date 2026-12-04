const interval = 30_000;
const rapidInterval = 15_000;
const maxDelay = 300_000;
const requestTimeout = 10_000;

type Poll = (signal: AbortSignal) => Promise<void>;

export function createMarketPoller(onError: (error: unknown) => void) {
  let task: Poll | undefined;
  let rapid = false;
  let timer: number | undefined;
  let running: AbortController | undefined;
  let delay = interval;
  let retryAt = 0;

  function cancel(): void {
    window.clearTimeout(timer);
    const previous = running;
    running = undefined;
    previous?.abort();
  }

  function schedule(wait: number): void {
    if (!task || document.hidden) return;
    timer = window.setTimeout(() => {
      if (task && !document.hidden) void run(task);
    }, wait);
  }

  async function run(poll: Poll): Promise<void> {
    const started = Date.now();
    const controller = new AbortController();
    running = controller;
    const timeout = window.setTimeout(() => controller.abort(), requestTimeout);
    try {
      await poll(controller.signal);
      if (running !== controller) return;
      delay = interval;
      retryAt = 0;
    } catch (error) {
      if (running !== controller) return;
      if (!rapid) {
        delay = Math.min(delay * 2, maxDelay);
        retryAt = Date.now() + delay;
      }
      onError(error);
    } finally {
      window.clearTimeout(timeout);
      if (running === controller) {
        running = undefined;
        schedule(rapid ? Math.max(0, rapidInterval - (Date.now() - started)) : delay);
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    cancel();
    if (!document.hidden) schedule(Math.max(0, retryAt - Date.now()));
  });

  return {
    checkNow(): void {
      if (running) return;
      window.clearTimeout(timer);
      schedule(0);
    },
    setTask(next?: Poll, immediate = false): void {
      cancel();
      delay = interval;
      retryAt = 0;
      task = next;
      schedule(immediate ? 0 : rapid ? rapidInterval : interval);
    },
    setRapid(value: boolean): void {
      rapid = value;
      delay = interval;
      retryAt = 0;
      window.clearTimeout(timer);
      if (!running) schedule(rapid ? rapidInterval : interval);
    },
  };
}
