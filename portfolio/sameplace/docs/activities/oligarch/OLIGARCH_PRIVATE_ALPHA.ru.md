# Олигарх — план закрытого запуска Private Alpha

**Дата:** 08.12.2026. **Статус:** кандидат на ограниченный пилот, не публичный релиз. **Owner** утверждает каждый переход: merge, deployment, допуск комнаты и последующее расширение. Никаких production-записей, слияний, активации или платных ресурсов без явного разрешения.

Базовый PR [#369](https://github.com/AlexTymosh/alextym.com/pull/369), HEAD до заморозки `706258fdce43c9c3c2d1c54577494fed448b2aef`, main `b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd`, 43 коммита ahead, 0 behind, mergeable. [CI 48183889560](https://github.com/AlexTymosh/alextym.com/actions/runs/48183889560) и [PR 48183882593](https://github.com/AlexTymosh/alextym.com/actions/runs/48183882593) завершены успешно, backend/frontend/docker/project/rag зелёные. Это не CI нового пакета, не deployment и не доказательство production-поведения.

## 1. Цель и границы

Стабилизировать «Олигарх: Запорожье» на реальных участниках до продолжения пользовательских редакций. Опционально проверить установленную экспериментальную Украину; это не обязательное условие каждой встречи. Игра внутри SamePlace, 2–6 участников, классический и экспресс-режим, сохранения, возобновление, рента, сделки, аукцион, банкротство, AV и общение. Сохранить действующие Preferans, Domino и остальные модули. Не менять экономику/правила без воспроизводимого замечания и согласования.

Включён только статический проверяемый каталог. Пользовательский веб-редактор и API authoring отключаются пакетом заморозки на frontend, BFF и backend; сохранённые черновики не удаляются. Остальная разработка OLI05 приостановлена по [handover](OLIGARCH_AUTHORING_HANDOVER.ru.md). Новые изображения, публичная модерация и пользовательский запуск не входят в Alpha. Схематические city-материалы и исторические названия остаются черновыми; не рекламировать игру как готовый публичный коммерческий продукт.

## 2. Состояние доказательств на базовом SHA

| Область | Что подтверждено | Что не доказано |
|---|---|---|
| Домен Запорожья | 10 000 детерминированных симуляций: 8615 complete, 1385 capped, 0 errors; все 5000 express завершены. `OLI04_CAMPAIGN_REPORT.json` | Баланс между людьми, естественная длительность classic без торговли |
| Домен Украины | 80 симуляций: 75 complete, 5 capped, gate true | Детальный JSON, баланс, human acceptance |
| Протокол | Последние OLI04.3: 2 игрока 9/9, 6 игроков 10/10 выполненных сценариев. Exact replay с доступной квотой, stale revision, controller fence, pause/resume, restart пройдены | Доставка receipt при исчерпании лимита, реальная сеть, физические устройства; пропущенные сценарии не считать пройденными |
| Строгий idle | 6 клиентов, 120 с: 12 транзакций/24 reads авторизации, ноль игровых reads/writes; 300 с ранее: 30/60 | Cloud billing, длительный реальный idle |
| Задержки | В локальных прогонах 6 игроков progression p95 267–271 ms; один более ранний 502.75 ms; 2-player fresh-window 584 ms (выше цели 500) | p95 end-to-end production и худшие реальные клиенты |
| AV/browser | 2 и 6 синтетических peers, функциональная приёмка; шестиклиентный 300 s soak; очистка 72 наблюдавшихся tracks | При AV rAF ~30 FPS, без AV ~60; реальное качество связи и 5h стабильность |
| Firestore | 4/4 opt-in игрового движка ранее; 12/12 библиотека с Emulator (7.42s, warning Starlette) | Hosted provider quotas, новый freeze SHA, фактический деплой |
| Тесты OLI05 | 59 Python, 9 Node, typecheck; последующий CI библиотеки зелёный | Полная визуальная приёмка редактора (не нужна для пилота, т.к. отключён) |
| ACL | Явный room grant, выбор комнаты, publication gate; deny ungranted launch, сохранённый decoder | Проверки реального deployment, текущие persisted policy/grant, revocation |

Источники: [OLI04.3](OLI04_CHECKPOINT_3.md), [OLI04.4](OLI04_CHECKPOINT_4.md), [browser](OLI04_CHECKPOINT_2C.md), [симуляции](OLI04_CHECKPOINT_2B.md), [OLI05](OLI05_CHECKPOINT.md), [library](OLI05_LIBRARY_CHECKPOINT.md), предоставленные локальные отчёты и CI. Старые checkpoints сохраняют исторический статус, текущие результаты фиксировать в этом runbook или отдельных отчётах.

**Подготовка пакета заморозки:** 4/4 Node-теста на точных GitHub transport и test source, 2/2 ASGI-теста на точном `rooms/api.py` с тестовыми аналогами неиспользуемых зависимостей. SHA-1 Git blob исходного API, transport и Node test проверены. Это изолированные проверки, не полный интеграционный CI, не реальный frontend и не production.

## 3. Перед слиянием: обязательные ворота

- [ ] Установить пакет заморозки. Проверить staged diff, Ruff, новые backend/Node тесты, полный TS typecheck. Отдельно убедиться, что игровая форма выбора редакции доступна, а веб-мастерская отсутствует. Не менять режим лицензии, экономические digest и backend state schema.
- [ ] Проверить актуальный `origin/main`, разрешить конфликты по смыслу, сохранить изменения соседних игр. Запушить и дождаться **полного** зелёного CI на последнем SHA. Не заменять CI предыдущим успехом. Сверить PR files, freeze diff и отсутствие случайных артефактов/секретов (`firestore-debug.log`, `.env`, локальные библиотеки, чужие данные).
- [ ] Повторить игровые opt-in Emulator тесты после финальных изменений, отдельно проверить библиотеку на изолированном тестовом opt-in, если затронуты зависимости. Только `demo-oligarch`, loopback `127.0.0.1:18080`, никогда production Firestore.
- [ ] Проверить GitHub Security/Dependabot (open alerts и manifest, severity, runtime/dev, возможность эксплуатации). Ранее сообщалось о moderate alerts на default branch; текущий список не подтверждён. Запрос к Dependabot API через доступный connector отклонён, поэтому аудит не считаем выполненным. Проверить `npm audit --omit=dev` из frontend (без автоматического fix, без смены lockfile), Python dependency advisories по фактическому lockfile и доступному утверждённому инструменту. Любые critical/high exploitable runtime либо устраняются, либо пилот не запускается; остальные — документированная оценка, не молчаливое принятие. Не смешивать нерелевантное массовое обновление зависимостей с freeze.
- [ ] Сверить права на используемые материалы, имена и лицензии для ограниченного теста. Не использовать чужие фото без разрешения, не публиковать личные данные, не заявлять о коммерческой лицензии до проверки. Полный аудит названия/графики и трёх локалей перед публичным релизом остаётся открытым.
- [ ] Проверить конфигурации backend/frontend, actual build SHA, лимиты деплоя/Firestore/Render, single-worker realtime, origin allowlist, состояние existing grants, сохранённые декодеры и provider alerts. Не выгружать значения секретов. Подтвердить отсутствие неожиданных production grants и сохранённой политики `published/global`: default `coming_soon` не отменяет уже существующие overrides. Изменения production policy — отдельное явное разрешение.
- [ ] Owner отдельно утверждает squash merge. До него не активировать игру в production и не использовать preview с production backend как изолированный стенд. При необходимости pre-merge hosted pilot — только явно одобренный отдельный backend, test Firestore, preview и test identities. Если такого стенда нет, принять решение о контролируемом post-merge пилоте с game-off deployment; не считать отсутствие стенда пройденным тестом.

### Команды локального pre-merge gate (Windows, PowerShell)

Из корня checkout `alextym-oligarch`:

```powershell
git switch feat/sameplace-oligarch
git fetch origin
git status
git log -1 --oneline
git rev-list --left-right --count origin/main...HEAD
```

При behind >0 синхронизироваться осознанно и повторить проверки. Не запускать `git switch` при незавершённом merge. Из `backend/`:

```powershell
$files = @(
    "../portfolio/sameplace/backend/src/sameplace/rooms/api.py"
    "../portfolio/sameplace/tests/test_oligarch_authoring_freeze.py"
)
uv run --locked --extra dev ruff check --fix $files
uv run --locked --extra dev ruff format $files
uv run --locked --extra dev ruff check $files
uv run --locked --extra dev ruff format --check $files
uv run --locked --extra dev python -m pytest -q --tb=short `
    ../portfolio/sameplace/tests/test_oligarch_authoring_freeze.py `
    ../portfolio/sameplace/tests/test_oligarch_edition_library.py `
    ../portfolio/sameplace/tests/test_oligarch_registration.py `
    ../portfolio/sameplace/tests/test_oligarch_pilot.py `
    ../portfolio/sameplace/tests/test_oligarch_production_lifecycle.py `
    ../portfolio/sameplace/tests/test_sameplace_room_core.py
```

Из корня:

```powershell
node --test `
    portfolio/sameplace/tests/oligarch-edition-library.test.mjs `
    portfolio/sameplace/tests/oligarch-authoring.test.mjs `
    portfolio/sameplace/tests/oligarch-rules.test.mjs `
    portfolio/sameplace/tests/oligarch-city.test.mjs `
    portfolio/sameplace/tests/activity-integration-transport.test.mjs
node portfolio/sameplace/tests/lint-frontend.mjs
cd frontend
npm run typecheck
npm audit --omit=dev
cd ..
```

Проверять `$LASTEXITCODE` после каждого шага. `npm audit` может вернуть nonzero при advisory — сохранить отчёт и оценить, не считать это автоматически ошибкой кода. Если `task` установлен, полный `task ci`; иначе remote CI обязателен. Обычный pytest может пропустить opt-in Emulator — не считать skip успешным. В первом терминале из корня:

```powershell
firebase emulators:start --only firestore --project demo-oligarch --config infra/firebase/firebase.json
```

Во втором из `backend/`:

```powershell
$env:SAMEPLACE_FIRESTORE_EMULATOR = "1"
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:18080"
try {
    uv run --locked --extra dev python -m pytest -q `
        ../portfolio/sameplace/tests/test_oligarch_firestore_emulator.py `
        ../portfolio/sameplace/tests/test_oligarch_edition_library.py
    if ($LASTEXITCODE -ne 0) { throw "Emulator tests failed." }
} finally {
    Remove-Item Env:SAMEPLACE_FIRESTORE_EMULATOR -ErrorAction SilentlyContinue
    Remove-Item Env:FIRESTORE_EMULATOR_HOST -ErrorAction SilentlyContinue
}
```

Остановить Emulator Ctrl+C. Сохранить actual logs, SHA, результат и skips; прежний ориентир 4+12, не обещание будущего количества.

## 4. Merge и deployment — не равны публикации

Рекомендуемый порядок после всех pre-merge gates: единый squash merge #369; не удалять feature-ветку до проверки успешного deployment и сохранения ссылок на handover. Предлагаемый squash subject: `✨ feat(sameplace): implement Oligarch city trading game`. Сохранить тестовую историю в PR и docs. Проверить итоговый main SHA, backend и frontend deployment на совместимых ревизиях. Если авто-deploy заблокирован лимитом, не подменять код старой сборкой и не покупать ресурсы без согласования.

На этапе deployment держать game-off: `coming_soon`/`disabled` по текущей persisted policy, никакой выдачи grant новым комнатам. После запуска убедиться, что Preferans и Domino не пострадали, работают обычные входы/комнаты/AV; авторинг закрыт по всем пяти путям (404 на BFF и backend в контролируемом тесте). Не посылать приватные игровые данные в общедоступные инструменты. Проверить UI выбора Запорожья/Украины после разрешённой активации. Если смешаны frontend/backend версии или наблюдается ошибка startup, не включать игру.

## 5. Активация ровно одной комнаты (после отдельного согласия)

Требуются действующая identity, platform owner, invite-only тестовая комната, проверенный roster, роль organizer у ведущего. Использовать существующие Admin catalogue/licence controls; не подменять документы напрямую в Firestore и не выдавать user-wide grant. Сначала подтвердить текущую политику и отсутствие других grants. При несовпадении названий UI с документацией сверить актуальные API/UI, не угадывать.

1. Оставить licensing `free`, availability `room_opt_in`, publication пока `coming_soon` (или `disabled`). Не менять остальные модули.
2. Выдать **room grant** только выбранной комнате; лицензия здесь техническое разрешение, не платная покупка.
3. Установить `published` для Oligarch в каталоге и явно включить Oligarch в этой комнате. Открыть игры, выбрать Запорожье, проверить правила и число мест. Даже при глобальной политике explicit selection + room grant обязательны по статическому ограничению; не выбирать глобальный режим.
4. Проверить отрицательные сценарии: другая комната с explicit selection без grant не стартует; nonmember не видит состояние и не отправляет команды; nonadmin не выдаёт grant; private offers/held cards/financial history не утекают наблюдателям. Проверить room revoke блокирует новую и prepared-but-not-started игру, после теста вернуть grant только по разрешению. Проверки доступа выполнять тестовыми учётными записями, не обходить auth.
5. Уведомить участников об Alpha, объяснить правила, право выйти из теста и что мониторинг не записывает частные разговоры/токены. Не включать автоматическую запись/снимки, не собирать личный контент без согласия. Записать дату, actual deployment SHA, комнату в приватном отчёте, версию/digest и тестовый roster под псевдонимами.

## 6. План испытаний

| Сессия | Участники | Цель и условия перехода |
|---|---:|---|
| Smoke | 2 отдельных устройства и аккаунта | 10–15 мин, вход/приглашение, настройки, ready/start, order/roll/buy/rent/end, AV, reconnect. Не начинать шестиклиентный тест, если есть блокирующая ошибка |
| Express | 6 отдельных устройств | 30 мин активного времени, проверка окончания текущего хода и ranking, аукцион, деньги, сделки, журнал, интерфейс в двух режимах камеры |
| Recovery | 2/6 | Контролируемое отключение одного клиента, rejoin, явная пауза и resume, сохранённый timer, старая controller generation отклонена, повторный request не дублирует действие. Запланированный backend restart только при согласовании и отсутствии риска для других комнат; лучше на изолированном стенде |
| Medium | 6 | 1 час, смена AV, reconnect, private offer, передача/отзыв, залог/строительство, повторная партия, переходы в lounge. Условия экономики должны позволять реальные операции; не вынуждать участников искусственно проигрывать |
| Long | 6 | До 5 часов после успешных коротких прогонов; provider budget, CPU/RAM, WebRTC и реальный UX. Контрольные замеры каждые 15–30 мин; при stop condition прекратить тест |

### Обязательный сценарный чек-лист

- [ ] Вход в комнату, приглашения, владелец/организатор, 2–6 мест, выбор точной версии, старт после согласия, повторная игра в комнате; не требуется уход с сайта.
- [ ] Order roll, doubles, третий double/тюрьма, прохождение старта, налоги/карты, покупка, обязательный аукцион, автоматическая рента, строительство/залог/выкуп, корректность средств/журнала.
- [ ] Торговля с приватными предложениями и атомарным обменом, отказ/контрпредложение, корректность mortgage fee; отсутствие двойной записи после replay. Задолженность, банкротство, retired seats/наблюдатель, рейтинг; экспресс завершает текущий ход, classic по предусмотренному условию.
- [ ] Пауза при потере участника, reconnect, resume, сохранение игры, очереди, таймеров и private view, UI stale не позволяет ошибочный ход. Пропавшее подтверждение не должно вести к повторной мутации. Не насыщать production rate limiter специально; сценарии исчерпания квоты проверять на изолированном стенде.
- [ ] Реальные микрофоны/камеры, mute/unmute, смена устройств, видимость видео, top/isometric, zoom, отсутствие наложений, читабельность на типовых desktop экранах; mobile smoke по возможности.
- [ ] RU/UK/EN подписи и корректность финансовых величин, доступность кнопок, не мешающие диалоги и результаты. Отдельно записывать user-facing замечания о логике игры, а не только ошибки.

Не считать все редко встречающиеся действия проверенными, если партия их не достигла; воспроизвести отдельными контролируемыми сценариями позже. Не менять экономический баланс по одной партии. Записывать длительность, сделки, распределение средств/собственности, причины банкротства и субъективные оценки каждого игрока.

## 7. Мониторинг и пороги

Использовать существующий Grafana dashboard `infra/observability/grafana/dashboards/sameplace-firestore-efficiency.json`, метрики Render/Backend, browser quality monitor и безопасные client diagnostics. Проверять фактическое наличие панелей и scraping; `transaction p95` не равен action-to-authorized packet latency, последний измерять отдельно. Firestore billing console — источник provider totals, app counters процесс-локальные и сбрасываются при restart. Не считать метрики одной комнаты автоматически из общего process counter при параллельной активности.

| Метрика | Целевой ориентир пилота | Действие при отклонении |
|---|---|---|
| Доступ и приватность | 0 unauthorized reads/commands | Немедленно остановить, P0/security, не продолжать |
| Команды | 0 двойных мутаций или утраченных подтверждённых действий; recoverable stale/retry | Сохранить request/revision/time (без private payload), остановить при потере/необратимом состоянии |
| End-to-end latency p95 | ≤500 ms | Сравнить local/production, фиксировать p50/p95/max и сеть, investigate sustained breach |
| UI rendering | 50–60 FPS (rAF показатель, не физическая частота кадров) | #385 открыта; ~30 FPS само по себе не запрет на короткий пилот, но заметные лаги/неработающие действия — stop |
| WebRTC | Стабильные звук/видео у всех; track cleanup | RTT/loss/fps/freeze/disconnect, отдельный отчёт без записи аудио/видео |
| Firestore idle | Нет дополнительных game reads/writes без действий; ожидаемые reauth reads отдельно | Следить за разными storage scopes; аномальный рост investigate |
| Firestore active | ≤20 000 reads за 5h шестиклиентную встречу, ≤30 000 site reads за billing day (внутренний бюджет, не тариф) | Оценивать расход по факту, в т.ч. другие модули и запас; остановить до риска квоты, не включать billing без согласия |
| Storage / provider | Нет неконтролируемого роста, quota/429/503, retries/failures видимы | Не ослаблять ограничения без анализа; при storage unavailable сохранить отчёт и безопасно остановить |
| Runtime | Нет повторяющихся disconnect всего room, утечки памяти, непреднамеренного restart | Зафиксировать событие, проверить Render logs/Grafana и recovery, не перезапускать production вслепую |

Game scopes `command`, `projection` и общие `activity_host`, `game_projection`, `recovery`, `authorization`; `edition_library` не должна получать authoring-трафик после freeze. Игра не выполняет чтения из пользовательской библиотеки на каждый ход. Ограничение Firestore 20k/5h — бюджет, а не обещание: в synthetic progression было ~41 read/command по глобальным scopes в шестиклиентном тесте; частота команд и другие активности влияют на расход. Не суммировать вложенные метрики дважды.

## 8. Известные риски и stop conditions

- [#380](https://github.com/AlexTymosh/alextym.com/issues/380) P1 reliability: HTTP 429 при гонке/восстановлении и исчерпанном POST-бюджете, известный неуспех, в fresh-window exact replay прошёл. Не закрыт. До длинного пилота убедиться, что короткие встречи не воспроизводят потерю команд; проверка насыщения — отдельно. При подтверждённой потере команды, зависании либо невозможности resume остановить тест, приоритет повышается. Не отключать limiter ради игры.
- [#385](https://github.com/AlexTymosh/alextym.com/issues/385) P2 AV: ~30 FPS при активном WebRTC, ~60 без AV, воспроизведено headless/headed, board hidden и observer off. Корневая причина не установлена. Если реально мешает управлению — P1, остановить длинный тест.
- Неверный баланс, частые классические затяжные партии, неясность интерфейса — обратная связь Alpha. Не закрывать по одному положительному отзыву; отделить дефекты инвариантов от предпочтений правил.
- Немедленный stop: unauthorized access/PII leak, двойная мутация, потеря подтверждённого действия, невосстановимая партия, массовый disconnect, нарушение экономического инварианта, существенный риск provider quota/стоимости, небезопасная зависимость, несогласованный доступ к медиа. При stop сообщить Owner, не продолжать следующую стадию и сохранить минимальные необходимые диагностические данные.

## 9. Отключение/откат

1. Через existing platform admin установить Oligarch publication `disabled` (перед production изменением получить отдельное разрешение, кроме заранее согласованной emergency процедуры). Убедиться, что новый launch и prepared start заблокированы. `coming_soon` тоже закрывает новые старты, но для incident предпочтительнее `disabled`.
2. Текущие игры под free policy не прекращаются автоматически. Безопасно завершить или штатно поставить на паузу; не удалять room/сессии/журнал. Отозвать room grant. Убедиться, что free saved decoder и разрешённые участники остаются совместимыми; отзыв доступа к самой комнате — отдельный moderation flow.
3. Не делать rollback backend до сборки, не знающей сохранённые Oligarch state/version, если уже есть такие партии. Проверить retention и совместимость. При общем сбое планировать rollback вместе с другими SamePlace модулями; предпочтительнее выключение admission и forward fix.
4. После исправления повторить smoke, affected regression и gates; вернуть grant/publication только после Owner approval. Сохранить событие и решения в PR/issue.

## 10. Шаблон отчёта и решение о продолжении

Заполнять после каждой встречи, не вносить неподтверждённый PASS.

```text
Дата/время UTC:
Deployment backend SHA / frontend SHA:
Edition id/version/economic digest:
Тестовая комната (приватный идентификатор), участники (псевдонимы):
Режим, места, actual duration, устройства/браузеры/сеть:
Сценарии passed / failed / skipped (причины):
Action count, latency p50/p95/max, 409/429/503, replay/reconnect:
AV FPS/rAF/RTT/loss, disconnect, runtime CPU/RAM:
Firestore reads/writes/transactions/retries, источник, дневной бюджет:
Экономика и UX (включая длительность, сделки, проблемы):
Инциденты/issue links и severity, воспроизведение:
Решение GO / HOLD / STOP, согласование Owner:
```

**Go/no-go:** до первой реальной встречи — закрыть pre-merge/deployment gates, отдельно согласовать комнату; до 5h — успешные short/medium sessions без stop conditions; до общего релиза — устранить/принять риски с обоснованием, доказать качество и приватность на реальной нагрузке, завершить права/локализацию/аудит. К пользовательским редакциям вернуться только после нескольких реальных партий, стабилизации и письменного решения Owner по handover. Не увеличивать scope Alpha до прохождения этих условий.
