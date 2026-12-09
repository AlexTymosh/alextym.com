# Битва капитанов — план разработки и приёмки

Одна ветка `feat/sameplace-battle-of-captains`, один Draft PR до полной реализации. Все этапы — логические коммиты/checkpoints, не отдельные feature-ветки. Синхронизация с актуальным `origin/main` перед изменениями общих контрактов и после слияния Domino/Oligarch. Не публиковать игру до приёмки; отдельный game ENV flag не создаётся (ADR 0016). Не изменять чужие ветки. См. [workflow](BOC00_WORKFLOW.ru.md).

| Этап | Работа | Условие завершения |
|---|---|---|
| BOC00 | Документы, audit, визуальный референс, решения, workflow | Пакет проверен, владелец принимает, CI на ветке подтверждён |
| BOC01 | Pure domain: карта, движение, контуры, ownership, смерть, победа, deterministic bots; простая техническая визуализация при необходимости | Все доменные векторы, invariants, seeded replay, baseline microbench; никаких SDK/Firestore зависимостей |
| BOC02 | Opt-in Realtime SDK: lifecycle, virtual seats, authorization/fences, RAM runtime, single socket, snapshot/delta, interruption | SDK tests, security/continuity, no per-tick storage, no regression; согласованная схема и лимиты |
| BOC03 | Мультиплеер, боты, latency/reconnect, observer, pause, rematch, real transport | 1–8 slots; network faults, slow consumers, deterministic conflicts, 30s grace, tests |
| BOC04 | Graphics asset manifest и PixiJS renderer, карта, controls, animation, tutorial | Художественная приёмка по референсу, 8 цветов/узоров, keyboard/mouse, resource cleanup |
| BOC05 | Каталог, template/ready, видео/радио, room navigation, результат/рейтинг | Полный room→game→room journey, 4 video modes, permissions and history, no duplicate media/WS |
| BOC06 | Grafana, resource budget, profiling, optimization | Measured baseline vs game, queues, CPU/RAM, bandwidth/FPS, zero per-tick Firestore, regression tests |
| BOC07 | Emulator, browser/real AV, soak, final review/private pilot | All required evidence, full CI, no production enablement without separate approval; one squash merge |

## Актуализация после PR #374

Новый стандарт: [ADR 0016](../../adr/0016-unified-activity-registration.md), [общий гайд](../../MODULE_DEVELOPMENT_GUIDE.md). Регистрация — одна декларация в `module_catalog.py`, одна статическая запись в `client-adapters.tsx`, локализация, генерация wire-контрактов и проверка соответствия между слоями. Метки Firestore/Grafana берутся из деклараций. Публикация через администратора, по умолчанию `coming_soon`, `room_opt_in`, free; без отдельной переменной Render. Существующие persisted overrides проверить перед релизом. Незавершённый runtime остаётся test-only, без фабрики в production-реестре.

BOC02 CP1–CP5: внутренний runtime, lifecycle, транзакции, virtual slots, Hub grants. CP6: транзакционный rebind и адаптация документов к ADR 0016. Следующая обязательная работа BOC02 — фактический dispatch общего ActivityHost, сериализованный владелец runtime, pre-commit invalidation для ACL, retirement/organizer/restart, один WS с ограниченным input/snapshot и авторизованным финальным send. Никаких новых каталогов, комнат, соединений или политик доступа. После безопасного запуска — регистрация в едином реестре и соответствующий реальный frontend adapter; в BOC05 завершить UX, медиа, rematch и правила. Пошаговые игры не рефакторить без необходимости.

Снятие публикации и выключение выбора комнаты влияют только на новые запуски; существующие партии могут переподключаться при сохранении membership/licence. Прекращение прав — отдельная операция с отзывом runtime-доступа. Проверить обе ситуации в тестах полного SDK. См. [CP6](BOC02_CHECKPOINT_6.md).

## Domain acceptance (BOC01)

ID | Сценарий | Ожидаемый результат
---|---|---
G01 | Нейтральная зона, простая петля | Площадь меняется только при возврате в свою зону
G02 | Незамкнутый контур | Площадь не меняется
G03 | Агрессивный вход и выход | Чужая вода переходит только после замыкания; база неизменна
G04 | Гостевой транзит, возврат к концу | Старая сеть остаётся уязвимой, физическое продолжение
G05 | Гостевой выход с другой стороны | Попытка отменена, невидимого моста нет
G06 | Внутри гостевого контура чужая вода | Чужой владелец остаётся
G07 | Пересечение собственной сети | Только петля удаляется, prefix сохранён, нет смерти
G08 | Перерезание чужой сети | Жертва теряет лодку/сеть, атакующий продолжает
G09 | Две лодки/остров/край/boost | Отталкивание/скольжение, нет tunneling
G10 | Возврат в изолированную свою область | Захват только при новой реальной замкнутой области
G11 | Несколько областей, старый карман, диагональные щели | Только вновь закрытые области, сохранение ownership invariant
G12 | Чужая база/берег/остров | Не захватывается суша/база, край не заменяет возврат
G13 | Одновременное перерезание/closure | При точном равенстве обе жертвы либо приоритет перерезания по R06
G14 | Одновременный спорный захват | Первая по времени или прежний владелец спорной части; неспорные части засчитаны
G15 | Гибель и respawn | Территория сохранена, 5s + 3s защиты, запрет атак/сетей в защиту
G16 | Последняя лодка | Выбыл, территория остаётся, не победитель; один оставшийся не завершает автоматически
G17 | Все выбыли | Нет победителя
G18 | Порог ровно 50% / выше | Ровно не победа, выше победа; точная площадь без округления
G19 | Захват на/после дедлайна | На дедлайне засчитан; после нет
G20 | Равная площадь | Уничтожения, затем ничья
G21 | Training / 1 human + bots / 8 slots | Правильные места, seed, BOT, без human rating для training/mixed
G22 | Random sequences, repeated seeds | Deterministic replay, sum owned+neutral=water, no invalid paths/cells
G23 | Пауза и boost/respawn/protection | Все игровые таймеры заморожены; реальное время disconnect независимо
G24 | Нет безопасного respawn / изменился endpoint | Без телепорта через препятствия/невидимых сетей; детерминированный безопасный fallback, уточнить на BOC01

Для каждого вектора фиксировать конфигурацию, начальную карту, sequence input/tick/event, точный ожидаемый state/result. Property-based или seeded randomized tests: границы, числовая стабильность, воспроизводимость, conservation, no negative counts. Не считать тесты написанными или пройденными на BOC00.

## Integration and load gates

- BOC02/03: contract and auth matrix из [SDK](REALTIME_ACTIVITY_SDK.md), counted MemoryStore, lifecycle Emulator, multiple tabs, duplicate start/result, replay, wrong child, revoke while sending, reconnect before/after deadline, owner disconnect, paused restart. Existing reliable-command tests remain green. Use existing harness, do not invent a second room transport.
- BOC04/05: test actual renderer and controls, all video layouts, media disabled fallback, route changes without deliberate renegotiation, observer permissions, ready for each rematch, rule template copy, no game CPU while closed, memory/GPU cleanup; desktop 1366×768 and 1920×1080. Browser synthetic harness is not real RTP/AV acceptance.
- BOC06: record CPU, memory, tick p95/p99, queue depth and age, input acknowledgement and actual visible latency, snapshot bytes/sec, FPS, WebRTC RTT/bitrate/loss, TURN use, provider actual reads/writes and app counters. Compare room-only baseline vs identical scenario with game. Tune map/tick/snapshot/bot budget and admission; no weakening security. Define final thresholds with measured evidence before release.
- BOC07: staged 2/4/6/8 users, short tests before soak; 6 people + video for 4–5h with repeated two-minute games, separate 8 people + observers within verified capacity, mixed bots, weak network, TURN if configured, disconnect/rejoin, controlled process restart, repeat rematches. Stop on quota/budget or stability gates; preserve existing operational quota policy. No new paid service. Verify CI on actual current branch head and merge candidate; run `task ci`, Ruff lint/format-check, typecheck, frozen legacy, applicable new test targets; explicit report for tests skipped (Emulator/live AV/soak may require local manual runs).

## Exit / release conditions

All mandatory gates complete or explicit scoped deferral with Owner approval, no unresolved critical security/data-loss/reliability issue. Main synchronized, GitHub checks on exact head green, final diff reviewed. Private pilot disabled by default. Main merge not equivalent to public publication. No destructive Firestore cleanup or provider change. Roll back by reverting merged PR or disabling scoped availability after draining active sessions; no mutation of legacy data. Future enhancements outside MVP require separate approval. BOC00 status: documentation prepared; validation/CI in actual checkout pending. Do not mark remaining stages complete.
