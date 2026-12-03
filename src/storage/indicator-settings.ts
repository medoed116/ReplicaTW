const key = 'replicatw.indicators.preferences';
const version = 2;

export function readVolumePreference(): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved?.version === version && typeof saved.volume === 'boolean') return saved.volume;
  } catch {
    // Повреждённые или недоступные настройки заменяются значением по умолчанию.
  }
  saveVolumePreference(false);
  return false;
}

export function saveVolumePreference(volume: boolean): void {
  try {
    localStorage.setItem(key, JSON.stringify({ version, volume }));
  } catch {
    // Индикатор можно переключать и без доступа к хранилищу.
  }
}
