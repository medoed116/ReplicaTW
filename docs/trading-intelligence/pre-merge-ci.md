# CI перед слиянием

`.github/workflows/ci.yml` запускается при opened/synchronize/reopened pull_request в main и вручную через workflow_dispatch. Workflow называется `CI`, единственный job — `test-and-build`; отображение в PR — `CI / test-and-build`. Имена должны оставаться стабильными для правил защиты ветки.

Ubuntu runner устанавливает Node24 и Bun1.4.5 через те же версии Actions, что существующий pages.yml: checkout@v5, setup-node@v5, setup-bun@v2. Последовательно выполняются bun install --frozen-lockfile, bun test и bun run build. Ошибка любого шага делает проверку неуспешной. Для PR явно checkout-ится github.event.pull_request.head.sha; это тестирование точного HEAD, а не синтетического merge ref. Ручной запуск проверяет выбранный commit/ref (github.sha).

Permissions ограничены contents:read, checkout не сохраняет credentials. Secrets, MOEX-запросы, публикация и pull_request_target не используются. Existing pages.yml не меняется и продолжает отдельную публикацию/обновление данных. Concurrency группируется по workflow и номеру PR (для ручного запуска — ref), cancel-in-progress отменяет устаревшие запуски этого PR.

Перед слиянием требуется успешная проверка актуального HEAD. После push старый зелёный результат больше не подтверждает новый commit. Проверяй последний commit PR и связанный с ним успешный CI run. Pending/cancelled/skipped/отсутствующая проверка не удовлетворяют проектному правилу. Наличие этого документа само по себе не включает серверный запрет merge. Если правила требуют проверки интеграции со свежей main, дополнительно включи Require branches to be up to date before merging; workflow тестирует HEAD, а не разрешает автоматически конфликт с main.

## Настройка владельцем main

Если план/видимость репозитория и права владельца предоставляют Rulesets или Branch protection:

1. Дождись первого запуска нового CI (обычно из PR, который добавляет workflow), чтобы GitHub увидел имя проверки. При необходимости одобри выполнение Actions для PR внешнего участника. Workflow dispatch появится в интерфейсе после появления workflow на default branch.
2. Открой репозиторий → Settings → Rules → Rulesets → New branch ruleset (либо Settings → Branches → Add branch protection rule).
3. Назначь правило ветке main. Включи Require a pull request before merging и Require status checks to pass before merging.
4. Выбери job `test-and-build` от GitHub Actions, который в PR отображается как `CI / test-and-build`. Не выбирай одноимённый check другого workflow/приложения. GitHub может показывать в selector только job name; точный API status context — `test-and-build`.
5. При необходимости включи требование актуальности относительно main, ограничь bypass и включи enforcement/Active. Сохрани правило.
6. В следующем PR проверь, что pending/failed CI блокирует merge, а новый push требует новый успешный run. Проверяй актуальный HEAD даже при разрешённом администраторском bypass.

Если настройка недоступна, серверный required check установить нельзя без изменения прав/плана; проектное требование из AGENTS.md остаётся обязательным для ручного принятия PR. В рамках этой задачи настройки репозитория не изменялись: документируется порядок настройки владельцем.

Локальная проверка этой задачи — git diff --check и просмотр workflow. Фактический GitHub Actions результат нужно проверить в Checks PR; локальный diff-check не доказывает успешного CI.
