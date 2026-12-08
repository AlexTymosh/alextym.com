# Олигарх — передача контекста разработки пользовательских редакций

**Дата решения:** 08.12.2026. **Статус:** разработка OLI05 заморожена до стабилизации игры в Private Alpha. **Ответственный за решение о возобновлении:** Owner.

Базовая версия до пакета заморозки: `706258fdce43c9c3c2d1c54577494fed448b2aef`, ветка `feat/sameplace-oligarch`, PR [#369](https://github.com/AlexTymosh/alextym.com/pull/369), main `b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd`. CI 48183889560 и PR workflow 48183882593 успешны. Статус относится именно к базовой версии, не к ещё не принятому пакету заморозки. После squash использовать SHA фактического merge и историю PR, не возобновлять работу со старой feature-ветки.

## 1. Почему остановились и что должно работать сейчас

Owner принял решение сначала проверить основную игру с реальными участниками. Универсальный движок уже поддерживает разные структуры поля и экономики; редактор может создавать переносимые черновики, но пользовательский черновик **не является доступной для игры редакцией**. Не инвестировать дальше в динамическую загрузку, графику и публикацию, пока не собраны замечания по правилам, интерфейсу, AV, стабильности и экономике.

В Private Alpha разрешены только зарегистрированные неизменяемые редакции Запорожья и Украины в отдельно допущенных комнатах. Украина — экспериментальная модель, а не утверждённая экономика. Обычный выбор редакции, параметры партии и шаблоны правил остаются доступны; не путать шаблон правил SDK с пакетом городской редакции. Код редактора не удалять, ранее сохранённые данные не трогать. Сохранить право декодирования всех ранее зарегистрированных версий и digest.

## 2. Техническая карта текущей реализации

Все пути ниже относительно `portfolio/sameplace/`.

| Компонент | Файл/каталог | Назначение |
|---|---|---|
| Чистый домен | `backend/src/sameplace/games/oligarch/domain/` | Деньги, поле, карточки, экономика, сделки, таймеры, журнал |
| Схема черновика | `backend/src/sameplace/games/oligarch/editions/authoring.py` | `read_json`, `validate_package`, `from_builtin`, `reviewed`, `frontend_entry` |
| Первая редакция | `.../games/oligarch/editions/zaporizhzhia.py` | Исходная экономика и локализованный manifest |
| Статический каталог | `.../games/oligarch/editions/reviewed.py`, `_reviewed.py` | Проверенные разработчиком неизменяемые пакеты |
| SDK-адаптер | `.../games/oligarch_activity/{adapter,codec,registration,board_projection,handoff}.py` | Точная идентичность версии; декодирование сохранений; авторизованная проекция |
| CLI | `tools/oligarch/edition_tool.py` | seed, validate, simulate, compile-reviewed, editor |
| Локальный редактор | `tools/oligarch/edition_editor.py` | Tk; редактирование и локальное хранение; без провайдеров |
| Личная библиотека | `backend/src/sameplace/activities/edition_library.py` | ACL, транзакционное сохранение, история, квоты, повтор запросов |
| HTTP | `backend/src/sameplace/activities/edition_api.py`, `rooms/api.py` | Пять маршрутов authoring, общий identity и rate limiter |
| Web UI | `frontend/src/activities/oligarch-ui/EditionWorkshop.ru.tsx`, `edition-library-model.ts` | Редактор и импорт/экспорт; не запуск произвольного пакета |
| Выбор редакции | `frontend/src/activities/oligarch-ui/{edition-catalog,rules-model,city-model}.ts`, `OligarchRules.ru.tsx` | Статический каталог; точное соответствие ID/version/digest |
| Общий вход | `frontend/src/activities/RulesEditor.tsx`, `frontend/src/room-transport.ts` | Встроенная панель и allowlist BFF |
| Мониторинг | `backend/src/sameplace/rooms/storage_metrics.py` | `edition_library`, без UID и пользовательских данных в метках |

Исторические документы (не переписывать как будто прошлые ограничения были закрыты): [OLI05_CHECKPOINT.md](OLI05_CHECKPOINT.md), [OLI05_LIBRARY_CHECKPOINT.md](OLI05_LIBRARY_CHECKPOINT.md), [OLIGARCH_CITY_EDITION_STANDARD.md](OLIGARCH_CITY_EDITION_STANDARD.md), [OLIGARCH_DEVELOPMENT_PLAN.ru.md](OLIGARCH_DEVELOPMENT_PLAN.ru.md), [OLIGARCH_ENGINE_SPECIFICATION.md](OLIGARCH_ENGINE_SPECIFICATION.md), [OLIGARCH_PRIVATE_ALPHA.ru.md](OLIGARCH_PRIVATE_ALPHA.ru.md).

## 3. Формат и инварианты

- Пакет schema_version=1: `economy`, `titles`, `historical_period`, `cell_labels`, `card_labels`, `artwork`, опциональный при редактировании `content_hash` (при экспорте обязателен по проверенному процессу). Экономика содержит id/version/schema_version, currency, initial_cash, salary, jail_fee, ordinary_stock, final_stock, cells, decks. Точные поля берутся из dataclass Edition/Cell/Card/Deck; не из этой краткой сводки.
- `economic_digest` фиксирует экономический объект. `content_hash` полного пакета и `content_hash` presentation manifest — **разные** контрольные суммы. Хеш не доказывает право доступа, авторство, отсутствие вреда или факт модерации. Нельзя менять содержимое опубликованной пары ID/version. Даже изменение только названия/изображения должно иметь новую неизменяемую версию и корректное связывание метаданных.
- Схема авторинга: до 128 КиБ UTF-8, 8–40 клеток, 1–4 колоды, до 64 карточек суммарно; три локали ru/uk/en; точные ключи и ссылки, ограничения целых чисел, отсутствие внешних URL, HTML, управляющих символов; только разрешённый `{guest}` в персонализированной карте; `artwork=[]` обязательно. Реальный домен проверяет экономику, группы, карты и циклы. Нельзя заменять серверную валидацию клиентской. Внутренний движок имеет собственные, не всегда равные этим, ограничения.
- Запорожье v1: 40 клеток, 22 объекта недвижимости, 8 групп, 4 транспорта, 2 коммунальных объекта, 2×16 карточек. Economic digest `c90933b0bbfc215031b049ce72bb06d4e3aa2e556c0a1692f504b98f17fe224d`; manifest hash `5866bbb0c0e35ca7310f49df260a9bbf13485eda98b87e7b97e2f1c476d21efd`.
- Украина v1: 24 клетки, 12 объектов недвижимости, 6 групп, 2 транспорта, 2 коммунальных объекта, 2×8 карточек; stock 24/8. Economic digest `e7f0a0407de8bf43fcc998eec2d29590238a4c8f2c22d44f3e82ac0433f374e5`; hash экспортированного пакета `3b38a6c7e5e58d9470b4910f2c99104d61a8649ed81e537e9e8036b5f15f74bb`. 80 симуляций: 75 завершены, 5 достигли лимита, gate true; детальный отчёт не получен. Это доказательство работы второго формата, не human balance. 10 000 симуляций относятся к Запорожью, а не Украине.
- Roster.config ограничен 8 КиБ, содержит ссылки на точную редакцию и параметры партии. Состояние и SDK не рассчитаны на передачу туда произвольного пакета. `EditionCatalog` статически разрешает digest и точную пару ID/version. Никаких request-derived import, динамического кода, произвольных сетевых URL или чтения библиотеки из чистого домена.

## 4. Что именно сделано для личной библиотеки

До заморозки: пять POST операций `rooms/{slug}/oligarch/{list,seed,read,validate,save}`, существующие identity/BFF same-origin, общий POST limiter, storage circuit, ACL активной комнаты + organizer + `allows_new()` для Oligarch. UID берётся из server identity. Organizer другой комнаты не получает доступа к чужим черновикам. Один пользователь может открыть свои черновики в другой разрешённой комнате. Отзыв grant блокирует обращения из конкретной комнаты, не удаляет данные. Никакого отдельного auth или client-side доступа к Firestore.

Хранение через существующий `Store` / `FirestoreStore` в `sameplace_room_core_v1`:

- `oligarch_library_v1_<sha256(uid)>` — личный индекс, метаданные и ограниченные receipts.
- `oligarch_revision_v1_<sha256(uid+NUL+library_id)>_<revision>` — неизменяемая версия с канонической JSON-строкой. Library revision и edition version независимы.
- 6 личных редакций × 8 ревизий × 128 КиБ = не более 6 МиБ полезных пакетов на аккаунт, плюс метаданные. Квоты консервативные, не бизнес-тариф. Индекс + версия пишутся атомарно. Expected revision защищает от потери правок, повтор `request_id` с идентичным содержимым возвращает receipt; конфликтующий повтор отклоняется. После перезагрузки UI pending request ID может быть утрачен: сначала сверить историю, не повторять создание вслепую.
- В активном authoring только validate/save использовали увеличенный внешний JSON лимит 260 КиБ; остальные — 16 КиБ. Inner JSON передаётся строкой, чтобы сервер мог отклонить дубли ключей. Никаких фоновых сохранений/опросов. Оценка чтений: list ~4, save ~5 + 2 writes; возможны дополнительные reads при entitlement и retries. Не измеренный счёт провайдера. Ноль новых обращений на игровой ход из этой библиотеки по конструкции.
- Нет delete/archive, sharing, публичной модерации, upload, пользовательского запуска или per-edition ACL. Не открывать публичный сервис до реализации жизненного цикла данных и удаления.

## 5. Механизм заморозки — пакет Private Alpha

Пакет, сопровождающий этот документ, предполагает три независимых ограничения (приёмку ещё выполнить):

1. `frontend/src/room-transport.ts`: `OLIGARCH_AUTHORING_ENABLED=false`; `roomOperation` и `roomJsonLimit` по умолчанию не допускают пять authoring путей и не увеличивают лимит тела. Явный третий аргумент `true` (для лимита — второй) сохраняет тестирование будущего контракта, не связан с данными клиента. Хост BFF вызывает функции по умолчанию.
2. `frontend/src/activities/RulesEditor.tsx`: `EditionWorkshop` не монтируется при выключенном флаге. Стандартный OligarchRules и шаблоны правил SDK не скрываются.
3. `backend/src/sameplace/rooms/api.py`: `make_room_router(..., edition_workshop_enabled=False)` по умолчанию не регистрирует пять маршрутов. Явное включение возможно только через доверенный Python composition/test harness. Production `social/composition.py` не передаёт этот параметр. Нет env-флага, публичного переключателя или скрытого API для его изменения.

Проверка: [test_oligarch_authoring_freeze.py](../../../tests/test_oligarch_authoring_freeze.py) (404 без auth/storage, explicit test opt-in, обычные маршруты сохранены), `tests/oligarch-edition-library.test.mjs` (закрытый и изолированный разрешённый transport), существующие тесты библиотеки остаются. Никаких изменений схемы Firestore, статического каталога, игровых состояний, режима лицензирования, платёжной модели. Не открывать только UI в обход backend. Не возвращать API через env для production, пока не завершены проверки ниже. Локальные CLI/Tk по-прежнему работают.

## 6. Доказательства на момент остановки

| Проверка | Подтверждённое состояние до заморозки |
|---|---|
| CI на 9ff3170 / 6465483 / 706258f | Все пять jobs успешны на каждом из этих этапов |
| Локальный OLI05 | Ruff, 59 Python, 9 Node, TS typecheck прошли |
| Серверная библиотека | 12 Python с включённым Firestore Emulator, 7.42 с, 1 deprecation warning; TS typecheck прошёл |
| Изолированная библиотека при подготовке | 11 Python / 3 Node (часть зависимостей была заменена тестовыми аналогами) |
| Реальная интеграция UI/браузера библиотеки | Не подтверждена полноценной визуальной приёмкой |
| Последний отчёт симуляции Украины | Виден терминальный итог 75/80; JSON отчёта отсутствует |
| Новый пакет заморозки | Изолированно 4/4 Node на точном GitHub transport и 2/2 ASGI на точном `rooms/api.py` (неиспользуемые collaborators заменены тестовыми аналогами); полный checkout, typecheck, Emulator и CI ещё нужны |

## 7. Порядок возобновления — только после Private Alpha

Не переписывать движок и не делать ещё один общий модуль игр. Сначала собрать реальные пользовательские сценарии: что именно хотят менять (город/число клеток/цены/карты/фон/правила), насколько администратору нужна публикация и совместная работа. Зафиксировать актуальный main, прочитать ADR SDK, проверить issues #380 и #385, новые PR и текущую документацию. Отдельная feature-ветка и PR после завершения #369. Дальше — согласовать ADR и критерии, не реализовывать всё одновременно.

| Порядок | Работа | Критерий готовности |
|---|---|---|
| A | Жизненный цикл черновиков и приватность | Удаление/архивирование по политике; ограничение накопления; экспорт владельца; ACL и история без утечки; обработка запросов удаления с учётом существующих партий |
| B | Immutable reviewed package registry | Развести draft, submitted, approved, revoked/retained; запись неизменяемого identity + проверенный content hash; moderation; room grant отдельной редакции; атомарность approve, reject на конфликте |
| C | Подключение к ActivityHost/SDK | Сервер разрешает package reference на подготовке/старте, проверяет ACL/согласие и фиксирует точный snapshot. Изменение draft не меняет начатую игру. Готовый session decoder доступен после перезапуска даже при отзыве публикации. Ограниченный cache с hydration и проверкой целостности; не доверять локальному cache при проверке доступа. Не загружать пакет на каждый ход; cold load bounded, измерить storage metrics |
| D | Frontend | Только разрешённые редакции из авторизованного серверного каталога. Надёжная связь presentation hash с exact economy digest; никаких приватных данных в общем JS bundle. Не переименовывать автоматически чужую версию. Согласованная review-панель всех игроков; не отправлять неавторизованный пакет наблюдателю |
| E | Sharing и moderation | Экспорт/импорт копии без UID/токенов; права и лицензия автора; controlled review + отзыв; тест IDOR, lost ACL, конфликт версий и room transfer. No default public discovery |
| F | Графические материалы | Сначала выбрать хранилище и оценить стоимость. Ограничения байтов/пикселей/типа, server decode/re-encode растровых изображений, очистка EXIF, no remote fetch / active SVG / arbitrary URL. Access-controlled retrieval, quotas, удаление и право использования; не хранить бинарные изображения в документах Firestore |
| G | Приёмка | MemoryStore + реальный Emulator, race/retry/cold restart/old save/revocation/multiroom, 2/6 клиентов и browser UI, security review, measured reads/writes, экономическая кампания для каждой новой утверждённой версии. Включить API и UI только после явного разрешения Owner |

Вариант C — проектное направление, не утверждённая реализация. Прежде чем выбирать модель hydration, проверить текущее устройство `ActivityHost`, registry/codec, транзакционных границ, admission и retention. Требования: никакого скрытого provider IO в домене, никаких дополнительных чтений **на каждом игровом ходу**; не ослаблять авторизацию ради кеша; не менять ранее сохранённую идентичность, не отказываться от сохранённого декодера. Изменить эти ограничения можно только обоснованным ADR.

## 8. Локальные команды и правила безопасности

Из `backend/`:

```powershell
$tool = "../portfolio/sameplace/tools/oligarch/edition_tool.py"
uv run --locked --extra dev python $tool editor
uv run --locked --extra dev python $tool seed ukraine "$HOME/Downloads/oligarch-ukraine-v1-new.json"
uv run --locked --extra dev python $tool validate "$HOME/Downloads/oligarch-ukraine-v1-new.json"
uv run --locked --extra dev python $tool simulate "$HOME/Downloads/oligarch-ukraine-v1-new.json" --samples 80 --report "$HOME/Downloads/oligarch-ukraine-simulation-new.json"
```

`compile-reviewed <package.json> --approved --report <new-report.json>` — developer-only CLI после review, не API и не способ публиковать приватный контент. Не запускать для уже установленной Украины v1. Изменения generated backend и frontend должны идти вместе и проходить parity CI. Не компилировать пользовательские имена/фото в публичный frontend. Локальный editor имеет лимит 12 файлов в `~/Documents/OligarchEditions`; это локальная папка и её приватность зависит от OS/синхронизации, не серверная библиотека.

Результаты Private Alpha, открытые риски и условия слияния находятся в соседнем документе. Ни этот handover, ни успешное сохранение черновика не являются разрешением на публичный запуск.
