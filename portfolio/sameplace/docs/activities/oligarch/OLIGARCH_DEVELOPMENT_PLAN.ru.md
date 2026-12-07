# Детальный план разработки — Олигарх: любимый город

Дата 07.12.2026. Версия 1.1. Актуальный baseline `main@b6854af38242e739b169c4d4ca66e035668a03f0`. **Одна продуктовая ветка `feat/sameplace-oligarch`, один PR в `main`, этапы OLI00–OLI05 — логические контрольные точки, а не отдельные PR.** До итоговой приёмки не сливать продуктовую ветку. Согласование деталей выполняется по мере необходимости до реализации зависимых механик. Общий SDK, если его изменение требуется другим параллельным модулям, может обновляться независимыми небольшими PR по согласованной очереди; переиспользовать уже слитые изменения Domino/Captain, не создавать дубликаты. Не начинать код автоматически в OLI00. См. [OLI00_WORKFLOW.ru.md](OLI00_WORKFLOW.ru.md).

## 0. Решения и зависимости

OLI00 — текущий пакет. Ветка `feat/sameplace-oligarch`; только новые документы. Первый коммит и открытие единственного продуктового PR; не сливать после OLI00. Сохранить черновик 40 клеток/32 карт и список оставшихся решений; утверждать конкретные механики до их кодирования, а исторические фото и визуальный moodboard — до окончательного арта OLI03. Не считать черновики принятыми. Текущие 129+8 ответов зафиксированы; не требовать повторного общего опроса. Планируемые идентификатор и имена веток не считаются опубликованными. Уточнить актуальный Realtime SDK дизайн «Битвы капитанов» из её отдельной документации перед общими изменениями; в remote на момент аудита ветки нет. Прочитать actual SDK после каждого merge. Не добавлять неподтверждённые функции как capabilities. Пользовательские расширения через data schema.

| Поток | Можно начать | До чего зависит |
|---|---|---|
| Домен OLI01 | после OLI00, текущий main | не зависит от DOM02/Captain |
| Визуальный прототип | параллельно домену | утверждённая карта/графический бюджет, без shared runtime |
| SDK S1–S5 | согласовать общую очередь | фактические DOM02 и Captain-контракты; см. audit |
| Adapter OLI02 | после домена, согласованного SDK | immutable edition, deadline/pause, retirement+replacement, neutral entry |
| OLI03 visual integration | после test-only adapter | renderer readiness, locale, current shared interfaces |
| OLI04 pilot/release | после необходимых gates | emulator, browser AV, asset rights, metrics |
| OLI05 editor/editions | после стабильного core | moderation/upload/publishing quota and rights |

## OLI01 — универсальный домен и экономика

Та же ветка `feat/sameplace-oligarch`. Назначение: чистый Python без изменения shared SDK. Только тестовая конфигурация и будущие адаптерные fixtures; никаких производственных загрузчиков, provider reads и новых сетей.

| Коммит | Задачи | Критерий |
|---|---|---|
| `✨ feat(oligarch): define edition and rules schema` | schema, validators, immutable data refs, базовая конфигурация, second synthetic country profile | одинаковый engine для двух размеров/городов; schema invalid rejects |
| `✨ feat(oligarch): implement deterministic turn and card resolution` | порядок, кубики, старт, дубли, тюрьма, колоды, effects | T/J/C vectors, deterministic seed, conservation |
| `✨ feat(oligarch): implement ownership and property economy` | рента, инвентарь, стройка, залог, масштабирование | M/P/B/L vectors, conservation, integer bounds |
| `✨ feat(oligarch): implement auctions and atomic trade intents` | аукционы, резерв, private offers, off-turn actions, exact acceptance | A/X vectors, no partial mutation, stale inputs |
| `✨ feat(oligarch): implement debt bankruptcy and results` | обязательства, ликвидация, выбывание, express/net worth, stats | D/E vectors and ranking family |
| `✨ feat(oligarch): implement logical clocks and bounded ledger` | три clock класса, counter, pause/rebase model, 32-row pages, stable IDs | S/H vectors, >1000 rows, no lost ledger |
| `🧪 test(oligarch): verify rules invariants and simulated balance` | property/fuzz, headless simulations, profile fixtures | 10k+ seeded matches target, report censored, full CI |

Гейт: все утверждённые правила и граничные сценарии в матрице, no hidden RNG state projected, pure domain no SDK imports, deterministic simulation report and exact fixtures, no live catalogue. Контрольный заголовок этапа (не отдельное слияние): `✨ feat(oligarch): implement reusable economic game engine`.

## Shared SDK PR(s) — только необходимые изменения

Предложенные ветки `feat/sameplace-sdk-active-seat-lifecycle`, `feat/sameplace-sdk-activity-deadlines`, `feat/sameplace-sdk-edition-content`, при необходимости `refactor/sameplace-sdk-presentation-registry`. Сначала проверить, что уже включено DOM02. Не привязывать реализацию к имени `oligarch`, `domino`, `captain`; никаких обязательных полей v1 для старых модулей. Каждый shared PR тестирует Preferans, Domino и synthetic new consumer; при появлении Captain — соответствующий контракт. Если Captain разрабатывает высокочастотный realtime lane, не пересаживать туда пошаговую игру. Замена + retirement — явный блокер заявленной возможности; single deadline nearest + pause restore — явный gate; edition resolver — обязательный для полного data-driven пакета; история retired/read-only, neutral renderer и localization — проверка. Приватная голосовая переговорная — отдельный Room SDK PR только после согласования и безопасного протокола; текстовая сделка не зависит от неё. Не расширять глобальные JSON лимиты и не обходить ACL. Общие ветки не включают игровые арты.

## OLI02 — Activity SDK adapter and room integration (test-only)

Та же ветка `feat/sameplace-oligarch`; влить свежий `origin/main` после необходимых общих SDK PR, не потерять OLI01. Цель — полностью рабочий headless game through ActivityHost; production catalogue disabled.

| Коммит | Задачи/приёмка |
|---|---|
| `🔌 feat(oligarch): register versioned activity adapter` | manifest, codec, legal_actions, pure projection, rule_excerpt, pause/resume, test registry, classic_2d descriptor; exact versions and caps |
| `🔒 feat(oligarch): integrate authorized trades and retirement` | current actor, ACL, retirement+safe replacement, rule digest, role/history, offer privacy; no admin money commands |
| `⏱️ feat(oligarch): integrate server deadlines and financial archive` | earliest deadlines and restart semantics, atomic pages with receipt, exact paging, stable IDs, ranking once, no per-second I/O |
| `🧪 test(oligarch): verify host concurrency and saved-session recovery` | actual host/MemoryStore + Emulator and fixture compatibility, 2–6 seat tests, legacy suite |

Гейт: confirmed end-to-end legal commands, exact receipt replay, 3 clocks freeze/resume, retiring observer does not pause, safe replacement, no leaks, archive no new reads on ordinary turns, task ci, GitHub CI. All required host tests executed, not stub-only. Контрольный заголовок этапа (не отдельное слияние): `✨ feat(sameplace): integrate Oligarch with Activity SDK`.

## OLI03 — Zaporizhzhia presentation and graphics

Та же ветка `feat/sameplace-oligarch`. До начала выбрать арт на основе 2–3 визуальных концепций и рабочей performance demo. Утвердить точный исторический список, локализацию, фото и источники/права. Изометрия плюс доступный 2D, ни одна сцена не управляет состоянием.

| Коммит | Задачи/приёмка |
|---|---|
| `🎨 feat(oligarch): add Zaporizhzhia edition and licensed assets` | immutable manifest and 40 cells/32 cards, asset provenance and rights, three locales, city resolver |
| `✨ feat(oligarch): implement accessible 2d board and player panels` | 40 positions, video persistent, property cards, dice/actions, bank/ledger, focus/touch |
| `🎨 feat(oligarch): introduce isometric city diorama renderer` | prototype measured, lazy atlas/LOD, route anchors, layered models, day/night, fallback |
| `✨ feat(oligarch): animate committed gameplay events` | dice/movement/building/money/card/auction, duplicate revision handling, local speed/reduced motion, sounds |
| `✨ feat(oligarch): implement auctions trading and debt interface` | private offers, public result, timer/counter, exact amounts/confirmation, conflict handling |
| `🔌 feat(oligarch): integrate catalogue setup and room reentry` | consent, presets, three languages, no extra WebSocket, current DOM02 shared renderer entry, pause/rejoin/lobby |
| `🧪 test(oligarch): validate mobile accessibility and renderer performance` | screenshots with actual UI, 2/6 AV, desktop/mobile, fallback, memory cleanup |

Гейт: не просто mock, реальные команды и визуал, два режима parity, лицензии, 60 FPS target measured with AV, full CI, production flag off (or authorized private preview only with Owner approval). Контрольный заголовок этапа (не отдельное слияние): `✨ feat(oligarch): introduce Zaporizhzhia game experience`.

## OLI04 — private pilot, reliability and release

Та же ветка `feat/sameplace-oligarch`.

| Коммит | Задачи/приёмка |
|---|---|
| `🧪 test(oligarch): extend multiplayer protocol acceptance` | existing six-context harness, receipt replay, restart, scopes, retirement, trade and clock scenarios |
| `📈 feat(oligarch): instrument bounded game resource metrics` | fixed module allowlist, latency/bytes/Firestore/counts, no IDs, no polling |
| `🔒 feat(oligarch): add restricted pilot availability` | default off, explicit entitled private rooms, saved decoder persists on disable, no public grants |
| `🧪 test(oligarch): verify hosted pilot and release gates` | Emulator, real React/AV, 2 then 6 people, 30-min express, 1h then 5h soak, quota and rollback report |

Гейт: actual reports with commit/flags/test count and provider reconciliation, no acknowledged loss, no privacy leaks, no catastrophic GPU/AV regression, quota budget and 60 FPS target assessed. No automatic paid services. Hosted test URL `https://alextym.com/portfolio/sameplace` after explicit pilot flag/grant; 2 players in separate accounts join room, select Oligarch, configure/ready, purchase/auction/trade, reload/restore, pause/continue, check AV; then 6 people. No claim URL has live game today. Disable new starts on regression; preserve exact saved module version/edition; rollback code only after compatibility review, never delete Firestore. Контрольный заголовок этапа (не отдельное слияние): `✨ feat(oligarch): enable verified private game pilot`.

## OLI05 — editor and new editions (later)

Та же ветка `feat/sameplace-oligarch`. Data-only city editor, private library, copy/share/export/import, bounded licensed user assets, moderation for public content, validation/simulation, Ukraine proof-of-reuse. Keep the editor, upload/moderation/publication implementation in this product branch; split into reviewable commits. Shared platform changes may be separate only if genuinely reusable and coordinated. No dynamic scripts/plugins. Rule profiles versioned; classic/express/custom rankings separated. Private voice channel is optional separately validated platform feature; not a dependency of engine. Bots only after appropriate shared SDK release, outside OLI00–OLI05. No public rollout until naming/asset rights review. Контрольный заголовок этапа (не отдельное слияние): `✨ feat(oligarch): introduce versioned city edition authoring`.

## Testing and release records

PR format: `## Summary`, `## Changes`, `## Testing` with `- [ ] task ci` initially; tick only after actually run. Include base/HEAD, SDK dependencies, test counts/skips, actual evidence and remaining blockers. No artificial splitting into micro PR per commit. Before each push check branch, scoped Ruff for changed Python files, and `git diff --check`. The Owner may choose GitHub CI instead of running full `task ci` locally for each checkpoint; report the actual check name and SHA, not a local run that did not happen. At final acceptance all required CI and explicit integration/operational gates must be satisfied. Shared SDK PRs merge before corresponding feature adapter, never include unmerged Domino/Captain changes wholesale. Existing project architecture/legacy tests stay intact. Use [OLIGARCH_TEST_STRATEGY.md](OLIGARCH_TEST_STRATEGY.md). Current packet is documentation only, no code, image assets, tests, production or billing changes.


## Единственный финальный merge

Название PR и итогового squash-коммита: `✨ feat(sameplace): implement Oligarch city trading game`. Сохранять историю логических коммитов на ветке до финала; squash-merge один раз после OLI00–OLI05, итогового review и актуального зелёного CI на результате интеграции с main. OLI04 — готовность закрытого пилота, не разрешение на промежуточный merge/публикацию. Приёмка графики, браузерных сценариев, AV и Firestore Emulator не заменяется зелёным PR. До слияния hosted pilot возможен только на отдельно разрешённом изолированном окружении без production writes; если такого окружения нет, не обещать live pilot из PR, провести локальные/preview проверки и после merge оставить default-off до явной hosted приёмки.
