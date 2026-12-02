type Report = (message: string) => void;

function displayUrl(value: string | URL): string {
  try {
    const { origin, pathname } = new URL(value, document.baseURI);
    return origin === window.location.origin ? pathname : origin + pathname;
  } catch {
    return 'некорректный URL';
  }
}

export function describeError(reason: unknown): string {
  if (reason instanceof Error) return reason.message || reason.name;

  try {
    return String(reason);
  } catch {
    return 'неизвестная ошибка';
  }
}

export function installNetworkLog(report: Report): void {
  const fetch = window.fetch;
  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const method = init?.method ?? request?.method ?? 'GET';
    const url = input instanceof Request ? input.url : input;
    const label = `${method.toUpperCase()} ${displayUrl(url)}`;

    try {
      const response = await fetch.call(window, input, init);
      report(`${label} · ${response.status || 'статус недоступен'}`);
      return response;
    } catch (error) {
      report(`${label} · ${describeError(error)}`);
      throw error;
    }
  };

  const xhr = XMLHttpRequest.prototype;
  const open = xhr.open;
  const send = xhr.send;
  const labels = new WeakMap<XMLHttpRequest, string>();

  xhr.open = function (
    method: string,
    url: string | URL,
    isAsync: boolean = true,
    username?: string | null,
    password?: string | null,
  ) {
    open.call(this, method, url, isAsync, username, password);
    labels.set(this, `${method.toUpperCase()} ${displayUrl(url)}`);
  };

  xhr.send = function (body) {
    const label = labels.get(this) ?? 'XHR';
    const onEnd = () => report(`${label} · ${this.status || 'без ответа'}`);
    this.addEventListener('loadend', onEnd, { once: true });

    try {
      send.call(this, body);
    } catch (error) {
      this.removeEventListener('loadend', onEnd);
      report(`${label} · ${describeError(error)}`);
      throw error;
    }
  };

  if (window.PerformanceObserver?.supportedEntryTypes.includes('resource')) {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (entry.initiatorType === 'fetch' || entry.initiatorType === 'xmlhttprequest') continue;
        const status = entry.responseStatus ? ` · ${entry.responseStatus}` : '';
        report(`${entry.initiatorType} ${displayUrl(entry.name)}${status}`);
      }
    });
    observer.observe({ type: 'resource', buffered: true });
  }
}
