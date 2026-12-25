# Platform File Storage — техническое задание v1.0

Дата: 2026-12-15. Статус: согласованная архитектура, проектирование PFS00.
Код и облачная инфраструктура ещё не изменены.

- [ADR-0002](../adr/0002-platform-object-storage.md)
- [Главный журнал восстановления](../architecture/PLATFORM_FILE_STORAGE_PROGRESS.md)
- Проверенный baseline: `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1` (`main`, #424).
- Единая ветка: `feat/platform-file-storage`; один Draft PR до финальной приёмки.

## 1. Цель, границы и приоритеты

Общая инфраструктурная подсистема сайта, а не часть SamePlace. Она предоставляет
хранение файлов, жизненный цикл, обработку, контроль расходов, аудит и безопасный
доступ. Приложения сохраняют собственные модели данных и правила авторизации.
Первый вертикальный сценарий — фотографии аккаунтов. Затем Friends Notebook
Premium, Memories, пользовательские интерьеры. Fleet и Workforce подключаются
отдельными задачами. Поддержка реальных документов сотрудников и клиентов не
входит в PFS00–PFS06. Внедрение FNP не входит в этот Draft PR.

| Потребитель | Категория | Политика |
|---|---|---|
| Host accounts | `account.avatar`, `account.portrait` | Текущая политика отображения аккаунта |
| SamePlace | `sameplace.gallery` | Владелец, разрешённые контакты; блокировка учитывается |
| SamePlace | `sameplace.memory`, `sameplace.room_asset` | Доступ к конкретной встрече или комнате, согласие |
| Fleet | `fleet.attachment` | Текущая роль и право на запись/дефект |
| Workforce | `workforce.attachment` | Персональная идентичность и предметные полномочия |
| Host public, RAG | будущие отдельные категории | Явная публикация/импорт, отдельное решение |

Для `demo-member` (общий пароль Workforce) персональные загрузки запрещены.
В будущем демонстрационные файлы разрешаются только в изолированном синтетическом
режиме. Не переносить базы SQLite/Firestore/Qdrant, живые игровые данные,
пользовательскую музыку (локальная библиотека/P2P), статические ресурсы сборки
или документы публичного RAG. Не отправлять приватные файлы в RAG без отдельного
явного согласования. Не использовать R2 как единственную резервную копию.

## 2. Архитектура и границы импорта

Один существующий Next.js/Vercel, один FastAPI/Render. Модуль в хосте:

```text
backend/app/platform_storage/
  domain.py          # types, state machine, policy-free value objects
  ports.py           # ObjectStorage, MetadataRepository, QuotaLedger
  providers/         # memory.py, r2.py
  repositories/      # memory.py, firestore.py
  quota/             # policy, reservation, operation credits, reconciliation
  services/          # upload, read, lifecycle, recovery
  processing/        # image profiles and validation
  integration.py     # host composition and injected project capabilities
backend/app/api/platform_files.py
backend/tests/test_platform_storage_*.py
frontend/lib/platform-files/
frontend/app/settings/storage/    # proposed host route, Owner only
```

Это целевая структура; создавать только реально используемые файлы по этапам.
Host composition root регистрирует публичные адаптеры проектов и ограниченные
capabilities. Проект не импортирует `app.platform_storage` напрямую; при
необходимости использует локальный `Protocol` с совместимыми типами или малый
нейтральный пакет, подключённый через существующие публичные entry points.
Не вводить `shared/` только ради гипотетического расширения; при создании нового
пакета обновить uv, Docker и проверку границ. Запретить прямые вызовы R2 из
проектов, обход governor и импорт другого проекта. Router остаётся тонким.

Поток strict mode: браузер → существующий авторизованный host/BFF transport →
FastAPI authorization → Storage service → Quota Governor → R2 adapter. При
чтении поток байтов проходит через шлюз, не выдаются прямые ссылки. Проверить
текущий формат FirebaseSession/Bearer и cookie BFF; не принимать UID из тела.
Никаких вызовов R2 в `/api/health/live`; readiness хранилища отдельна и не
выводит из строя основной сайт. Cloudflare Worker, очередь, фоновые серверы,
мультипарт и прямые загрузки в первом релизе не нужны.

### 2.1. Поставщик

`ObjectStorage` — минимальный порт: `put_new`, `head`, `open_read`, `delete`,
`list_page` (только контролируемая сверка). Типы результата: размер, MIME,
ETag как непрозрачный маркер, checksum при проверенной поддержке, поток чтения.
Отдельные ошибки: not found, transient, ambiguous, forbidden, invalid.
ETag не считать SHA-256. Использовать собственную SHA-256 для целостности.
У R2 SDK `boto3` с `region_name=auto`, правильным jurisdiction endpoint и
bucket-scoped credentials. Синхронные SDK-вызовы выполняются в ограниченном
thread pool вне event loop. SDK auto retries отключить (`total_max_attempts=1`),
повтор разрешён только через новый учтённый вызов governor. Не использовать
transfer manager, скрывающий дополнительные операции. Проверить реальные
условные PUT/immutability семантики на тестовом bucket; ключи уникальны на
попытку, перезаписи готовых объектов нет. В CI — fake/stub, никаких облачных ключей.

Смена поставщика: добавить адаптер, проверить контракт и стоимость, скопировать
ограниченными порциями в рамках двойного бюджета, сверить SHA-256, изменить
locator транзакционно с revision, затем удалить старый объект после приёмки.
Не переключать глобальный provider и не терять существующие locator. Без
автоматического failover или dual-write в первом релизе.

## 3. R2: конфигурация и изоляция

| Bucket (имя примерное) | Назначение | Этап |
|---|---|---|
| `platform-storage-dev` | Синтетическая проверка | PFS06 |
| `platform-accounts-prod` | Фото общего аккаунта | PFS06, после gate |
| `platform-sameplace-prod` | Галереи/интерьеры/встречи | Последующий потребитель |
| `platform-fleet-prod`, `platform-workforce-prod` | Документы проектов | По необходимости |

Все приватные, Standard. Отдельные ключи на bucket и окружение, секреты только
в Render или локальном игнорируемом окружении; Preview никогда не получает
production credentials. Отключить r2.dev, публичные custom domains, анонимные
листинги. CORS R2 не требуется при gateway-only. Для персональных данных
рассмотреть EU jurisdiction; подтвердить её доступность и договорные условия
до создания bucket (location hint не равен jurisdiction). Не менять DNS сайта.
Ключи: `<purpose>/<asset_uuid>/<revision_or_attempt_uuid>/<variant>.webp`.
Запрещены UID/email/имена, исходный filename, произвольные пути клиента.

Пример будущей конфигурации (не реальные настройки):

```dotenv
PLATFORM_STORAGE_ENABLED=false
STORAGE_PROVIDER=memory
STORAGE_BILLING_MODE=strict
STORAGE_ALLOW_PAID_USAGE=false
STORAGE_HARD_STOP_PERCENT=90
STORAGE_INTERNAL_FREE_SHARE_PERCENT=70
STORAGE_R2_ACCOUNT_ID=
STORAGE_R2_ENDPOINT=
STORAGE_R2_ACCESS_KEY_ID=
STORAGE_R2_SECRET_ACCESS_KEY=
STORAGE_ENVIRONMENT=dev
```

На PFS01 выбрать типизированные настройки и конкретные имена переменных;
невалидные/неполные настройки не должны включать R2. При включении без
подтверждённой квоты — fail closed. Отдельный ручной kill switch хранится
в durable control plane. Никакого переключателя платного режима в UI.

## 4. Бюджет: обязательный строгий режим

На 2026-12-15 документация R2 Standard указывает 10 GB-month, 1 млн Class A,
10 млн Class B в месяц бесплатно, без платы за исходящий трафик R2. Хранение
измеряется не только текущими байтами, но и средним по дневным пикам за период;
собственный предел текущего физического объёма консервативен только при учёте
всех объектов и их одновременного существования. Не смешивать GB и GiB.
Cloudflare объявила изменение цены хранения в 2027 году; не рассчитывать на
вечные тарифы. Встроенный hard spending cap для данного аккаунта не подтверждён.

| Ресурс | Free | Внутренний бюджет (70%) | Hard stop (90% внутреннего) |
|---|---:|---:|---:|
| Физический объём | 10 GB-month | 7 000 000 000 B | 6 300 000 000 B |
| Class A / период | 1 000 000 | 700 000 | 630 000 |
| Class B / период | 10 000 000 | 7 000 000 | 6 300 000 |

Это верхние пределы при полностью доступной бесплатной квоте. Они не являются
планируемой нагрузкой. Учитывать все bucket аккаунта, включая dev и ручные
операции. Если существуют другие потребители, вычислить меньший доступный
бюджет; при невозможности изолировать и учесть их — не активировать R2.
При уменьшении бесплатной квоты лимиты автоматически уменьшаются после проверки
новой конфигурации; неизвестные тарифы или период — freeze. Не повышать лимиты
в UI выше зафиксированного safety ceiling. Изменение ceiling — отдельное
согласованное изменение политики и проверка.

### 4.1. Пороговая политика

Для каждого бюджета (global, project, user, category, daily и downstream)
применять самый строгий из лимитов; пороги 50/70/80/90% от внутреннего бюджета.
50%: предупреждение; 70%: усиленный контроль; 80%: запрещены необязательные
операции и агрессивные prefetch; 90%: жёсткий запрет новых операций данного
ресурса. До отправки запроса атомарно проверить, что `effective_used + cost <=
hard_stop`; операция, доводящая до границы, может завершиться в уже выделенном
резерве, следующая запрещается. Размер не округлять вниз. Для storage считать
READY, staging, orphan, in-flight, uncertain, deleting и зарезервированные,
не дублируя одну и ту же величину. Удаление освобождает bytes только после
достоверного подтверждения. Class A/B считать попытки, включая timeout/404,
SDK retries и проверки, по консервативной карте тарификации.

При переполнении storage запретить запись, но не чтение существующих файлов
при наличии независимого бюджета чтения. При переполнении Class B запретить
новые фактические GET/HEAD соответствующего класса; не обходить через direct
URL. Платные категории maintenance тоже входят в предел. Для reconciliation
выделить небольшой заранее учтённый подбюджет внутри ceiling, а не сверх него.
Проверенное бесплатное DELETE разрешено отдельным контролируемым путём даже
при исчерпании Class A/B, если оно не требует нового платного HEAD/list и
доступны квоты зависимостей; иначе оставить tombstone и возобновить после
проверки. Kill switch или неизвестное состояние может остановить и удаление
байтов, но логический отзыв доступа должен оставаться возможным при доступном
metadata store. Никакого автоматического удаления пользовательских данных
ради освобождения бюджета.

### 4.2. Атомарный governor

Firestore — durable ledger. Операции резервирования storage и metadata
проводятся транзакционно с idempotency key, revision и scope; глобальные,
проектные и пользовательские лимиты учитываются вместе. Внешний I/O запрещён
внутри ретраящихся транзакций. При неопределённом исходе записи резерв не
освобождается до подтверждения. Транзакционные конфликты — bounded retry,
неопределённость — отказ. При старте новый process не восстанавливает credits
из RAM и не обнуляет ledger.

Для высокочастотных R2-операций избегать Firestore write на каждый GET.
Durable ledger заранее выделяет небольшие непересекающиеся credit blocks
процессу (например 16 GET, не окончательный параметр), включая соответствующий
Class A/B, egress и project budget. Блок полностью списан из global budget при
выделении; в RAM счётчик расходуется атомарно до каждого dispatch. Неиспользованные
credits после crash/expiry считаются потраченными до конца периода; не возвращать
автоматически. Для read byte budget резервировать верхнюю границу известного
варианта, не полагаться на предоставленный клиентом Content-Length. Весь поток
ограничен, неизвестный размер — отказ. Storage bytes резервируются долговечно
на каждую операцию, не блоками в RAM. Система не нуждается в глобальном lock
вокруг сетевого I/O. Single-process старт не отменяет необходимость теста
нескольких экземпляров. User rate limits и concurrent upload limits проверяются
до выделения provider credits, durable где требуются межпроцессные гарантии.

Control epoch, TTL и kill switch: лимиты и enablement имеют durable generation.
Процесс перед dispatch проверяет актуальный короткоживущий admission permit;
если не удаётся подтвердить его действительность — отказ. Установить измеряемый
максимум окна применения stop (предварительно <=5 секунд для новых вызовов,
точное значение после нагрузочного теста). При необходимости более строгого
отзыва получать durable разрешение на каждый вызов; учитывать его стоимость.
Выделенный блок заранее учтён в лимите; после hard stop новые блоки и операции
сверх уже допущенного резерва запрещены. Уже отправленный запрос невозможно
гарантированно отменить; in-flight ограничен. Указанное окно не является
обещанием мгновенного прекращения внешних вызовов.

Период учёта подтверждается по реальному billing cycle провайдера, а не по
локальным часам. При rollover запретить выдачу credits до проверки нового
периода и завершения старых in-flight; спорные операции учитывать в обоих
периодах либо выдерживать безопасное окно. Storage переносится между периодами.
Не считать автоматический reset из календаря достаточным доказательством.

### 4.3. Сверка и downstream

Периодически (не пользовательским polling) сравнивать inventory/метрики R2 и
собственный upper-bound ledger. Отдельно отображать provider estimate, время
измерения, ledger committed/reserved/burned и unexplained usage. Сверка не
уменьшает счётчики запросов на основании отстающего provider dashboard. При
необъяснимом расхождении, невалидном периоде, старой конфигурации или недоступности
ledger — freeze соответствующих операций. До PFS06 утвердить freshness policy
(предварительно максимум 24 часа для независимой проверки при непрерывном
durable учёте и отсутствии посторонних операций; фактический лаг проверить).
Manual reconcile доступен только Owner; ограниченные страницы, dry-run,
explicit confirmation для очистки. Cron/scheduler выбрать после проверки
существующей инфраструктуры; не надеяться на постоянно работающий Render Free.

Дополнительные ограничения нужны на Firestore, Render и Vercel, поскольку R2
бесплатный egress не делает бесплатным шлюз. Firestore Standard free квота
дневная и общая с другими функциями: 50k reads, 20k writes, 20k deletes в
документации; подтвердить edition, текущий тариф, usage и reset. Ввести
отдельный pilot budget (предложение, не проверенный лимит аккаунта): не более
1 000 R2 reads и 100 uploads в сутки, 500 MB media transfer/сутки и 2 GB/месяц
через шлюз, не более 2 000 дополнительных Firestore reads и 500 writes/сутки,
включая проверку прав, транзакции, повторы, maintenance. Применять 90% hard stop
и к утверждённым внутренним pilot budgets. Суммарный host usage может потребовать
ещё меньших лимитов; фактические значения утверждаются до PFS06. Для backend
и Firebase учитывать также другие функции сайта; без доступного остатка
пилот не включать. Измерить cold start, memory, transfer в обоих хостах,
request size, concurrent streaming, rate-limit cost и lease contention.

**Нулевая стоимость:** strict mode обеспечивает ограничение приложения, а не
гарантию счета провайдера. Кража credentials, внешние операции, ошибки
счётчика, изменение тарифа и трафик за пределами gateway могут привести к
расходам. Если абсолютная гарантия обязательна, production остаётся выключенным
до подтверждения внешнего hard cap/небиллингового аккаунта или отдельного
решения Owner о допустимом остаточном риске. Сигнал billing alert не является
блокировкой. Альтернатива: проверенный бесплатный аккаунт B2/Oracle с иными
ограничениями; без автоматического переключения провайдера.

## 5. Модель данных и жизненный цикл

Предлагаемые Firestore collections с отдельным namespace `platform_storage_*`;
названия уточнить при PFS01. Серверные IAM с минимальными разрешениями;
запретить прямой доступ браузера. Встроенный документ не должен бесконтрольно
расти; metadata и refs отдельно, bounded queries, индексы под реальные запросы.

| Entity | Обязательные поля |
|---|---|
| FileAsset | opaque UUID, project, purpose, owner UID, scope type/id, status, revision, policy version, created/updated/expiry, deletion state |
| FileVariant | asset ID, immutable variant/revision, provider, bucket alias, object key, MIME, byte size, width/height, SHA-256, state |
| FileReference | project, resource type/id, asset ID, slot, revision, creation timestamp |
| Operation | actor, idempotency key hash, request fingerprint, status, reservation ID, attempts, error category, fencing token |
| QuotaLedger | resource scope, billing period, limits, reserved/committed/burned, generation, reconciliation checkpoint |
| AuditEvent | actor/scope, action, result, request ID, timestamp, minimal safe fields |

Client projection не включает raw UID других людей, bucket, object key,
provider credentials или внутренние операции. Owner ID и scope определяет
сервер; идентификатор не является авторизацией. Не делать ACL на основе
копии дружбы/членства, которую невозможно своевременно отозвать. Текущая
domain policy — источник истины. Изменение ссылки/прав и upload commit
используют revision/epoch; при необходимости прикрепления к другому
доменному хранилищу использовать saga и явный reconciliation, не обещать
общую атомарность.

```text
RESERVED -> PROCESSING -> STORED -> READY -> DELETING -> DELETED
                |           |
                +-----------+--> FAILED / UNCERTAIN -> recovery
```

Резервируется верхняя граница обеих версий и временного физического объёма.
Новый уникальный key на попытку; READY только после проверки всех вариантов
и фиксации metadata, ссылки и текущих разрешений. Если объект записан, но
metadata commit не подтверждён — не выдавать bytes, сохранить reservation и
восстановить/очистить по операции. Отмена и удаление сначала делают файл
недоступным в metadata, затем удаляют физические объекты; при timeout сохраняют
учёт. Delete идемпотентен; отсутствие объекта подтверждается средствами
провайдера в рамках отдельного бюджета. Не удалять неизвестные объекты по
одному результату list: проверить ссылки, операции, revision, grace period
и повторную сверку. Блокировать cleanup активных загрузок. Reconcile batches
имеют limits, fencing и dry-run; orphan и pending delete не исчезают из бюджета.

## 6. API и авторизация

Предлагаемый v1, не существующие endpoints:

| Method / route | Назначение |
|---|---|
| POST `/api/platform/files/v1/uploads` | Создать bounded upload (для первого релиза можно единый multipart endpoint, но сначала pre-admission) |
| PUT `/api/platform/files/v1/uploads/{operation_id}/content` | Передать bounded bytes, process и finalize |
| GET `/api/platform/files/v1/uploads/{operation_id}` | Статус только инициатора |
| GET `/api/platform/files/v1/assets/{asset_id}` | Разрешённые metadata |
| GET `/api/platform/files/v1/assets/{asset_id}/variants/{variant}` | Authenticated bounded streaming |
| DELETE `/api/platform/files/v1/assets/{asset_id}` | Отзыв доступа и контролируемое удаление |
| GET `/api/platform/files/v1/admin/usage` | Owner usage без приватных фото |
| POST `/api/platform/files/v1/admin/control` | Owner kill switch/понижение квот, revision и аудит |
| POST `/api/platform/files/v1/admin/reconcile` | Owner bounded dry-run/approved execution |

Domain-specific операции выбора портрета/добавления фото вызывают capability
с проверенным actor/scope; не предоставлять универсальный endpoint, в котором
достаточно передать `project_id` и `scope_id`. Проверять token/session, admission,
project role, права на ресурс, friendship/block/meeting policy, readiness и
квоту. BFF не единственный guard: прямой Render origin также проверяет auth.
Cookie mutations требуют существующей защиты Origin/CSRF. Не логировать токены,
binary body, исходные filename, приватные URL, подписи и пользовательские данные.
Недоступный/чужой asset возвращает унифицированный 404; 401 для invalid session,
403 для известной запрещённой операции, 409 revision/idempotency conflict,
413 размер, 415 тип, 422 invalid content, 429 лимит/rate, 503 disabled ledger/
provider unavailable (без raw exception). Не раскрывать существование чужих
asset. Все mutation request IDs обязательны; повтор с тем же fingerprint
возвращает тот же результат, с другим — конфликт.

Read gateway: no presigned URLs; private `Cache-Control: no-store`, корректный
MIME, `X-Content-Type-Options: nosniff`, sanitized disposition; no public Next
Image optimization, CDN cache, redirects to R2 или unsafe SVG/HTML. Только
известные размеры и варианты, ограничение concurrency/timeouts, закрытие stream
при disconnect, без Range в MVP (или одна строго ограниченная и учтённая Range
операция в будущей версии). Каждый новый запрос проверяет действующие права;
уже скачанные байты невозможно отозвать. Кеширование байтов/ETag позже только
после доказанной account/scope/revision изоляции, без обхода auth и quota.

## 7. Обработка, приватность и лимиты файлов

PFS03 поддерживает только JPEG/PNG/WebP images (без SVG/HTML, GIF/video/PDF/
archives). Проверить magic bytes + decoder, orientation, limits размера и
пикселей (предварительно upload 4 MiB, 16 MP, max dimension 8192; измерить
лимиты реального BFF и memory). Ограничить body до буферизации на входе и
читать поток с byte cap, не доверять Content-Length или расширению. При
ошибке clean up temp; не сохранять оригинал по умолчанию. Pillow с ограничением
decompression bombs, bounded processing concurrency, ограниченный CPU и memory;
проверить, что EXIF/IPTC/XMP/GPS и встроенные thumbnails не переносится.
Результат только re-encoded WebP. Размеры и качество подбираются по измерениям,
если целевой budget не достигнут — отклонить или уменьшить разрешение по политике.

| Profile | Output (предложение) | Максимум байтов |
|---|---|---:|
| avatar | 256x256 WebP | 80 KiB |
| portrait | до 1280 px WebP | 250 KiB |
| gallery_thumb | до 480 px | 60 KiB |
| gallery_display | до 1600 px | 290 KiB |
| memory_photo | до 2560 px | 800 KiB |
| room_texture | до 2048 px | 500 KiB |

Первые два профиля могут образовать варианты одного asset; gallery, memories,
texture зарезервированы для дальнейших потребителей. FNP сохраняет лимит 8
фотографий и 5 видимых на развороте, не более 3 MB на галерею; будущий отдельный
контракт FNP уточняет размер и разрешения. Фотографии встречи требуют согласия,
политики доступа и удаления; retention устанавливается доменом. Не обещать
соответствие GDPR одним выбором региона. В PFS06 проверить обработчиков,
DPA, юрисдикцию, retention, процедуру удаления аккаунта, backup/export и
ограничения сторонних данных. Файлы и backup не хранить бесконечно по умолчанию.
Обработка документов, антивирус, quarantine, скачивание с attachment disposition
и политики реальных рабочих данных — отдельный этап за рамками текущего PR.

## 8. Интеграция аккаунта и UX

Текущий профиль содержит небольшой 256x256 WebP; не ломать `/auth/profile`,
публичную проекцию и SamePlace directory. Новый nullable asset reference плюс
revision, dual-read с fallback на legacy. Legacy остаётся источником аватарки
до доказанной совместимости всех потребителей; не хранить временный URL в
profile. Существующие изображения не мигрировать массово. Для PFS05 — opt-in
новая загрузка или ограниченная миграция собственного профиля; conditional
update по текущему profile revision. Старое фото не удалять до успешного
нового commit и проверки rollback. Account merge/deletion должен учитывать
ownership, references, quota и revoke; не переносить asset по непроверенному UID.
Новая библиотека не меняет музыкальный модуль или интерфейс игровых комнат.

`/settings/storage` — Owner-only usage/config view: общие и проектные budgets,
committed/reserved/uncertain, реальные provider counters с timestamp и
индикатором расхождения, in-flight, ошибки, switch, bounded cleanup dry-run.
Не выдавать пользователю административные права на чужие фотографии. Обычному
пользователю показывать понятный quota/error message, без внутренних ID.
Запретить автоматическую активацию платного тарифа и изменение верхних лимитов
через UI. Метрики Prometheus с ограниченной cardinality (project/purpose/result,
не UID или asset ID); аудит security/admin операций с ограниченной retention.
Никаких фоновых запросов из каждой открытой вкладки. Текущие мониторинг и
логирование использовать вместо новых платных сервисов.

## 9. Этапы одного Draft PR

| Checkpoint | Доставляемый результат | Gate |
|---|---|---|
| PFS00 | ADR, ТЗ, recovery ledger | Документы согласованы, hygiene |
| PFS01 | Порты, модели, memory fake, R2 adapter, disabled config, repository contracts | Fake/stub tests, boundary, clean uv lock; реальных вызовов нет |
| PFS02 | Durable quota ledger, reservation, credit blocks, stop, reset, policy tests | Concurrency, crash, threshold, billing rollover, no hidden retries |
| PFS03 | Image validation, auth gateway, lifecycle, upload/read/delete, recovery | Security negatives, fault injection, bounded processing |
| PFS04 | Usage, reconciliation, metrics, Owner UI, flags | No unbounded polling, dry-run/kill switch, UI access |
| PFS05 | Account profile integration + legacy fallback/rollback | Existing avatar/auth/SamePlace projection regression |
| PFS06 | Isolated dev R2 pilot, provider/host budget verification, runbook, release decision | Explicit Owner approval, cloud smoke, full CI, measured budgets, rollback |

Не открывать новые PR для каждого checkpoint. Держать draft до PFS06;
не сливать только потому, что отдельный commit зелёный. Production flag по
умолчанию false даже после merge; отдельная активация после прохождения gate.
Изменения общих Taskfile, uv.lock, host settings и profile API делать только
по необходимости, сверяя параллельные PR. Слияние свежего `origin/main` допустимо,
если нет конфликтов; не требовать точного равенства первоначальному SHA.

## 10. Тестирование и CI

Файлы `backend/tests/test_platform_storage_*.py` автоматически собираются
существующим `backend:test` (`uv run python -m pytest`) по `testpaths`.
`backend:check` уже включает sync, Ruff, format-check, imports, compile и pytest;
`scripts/run-ci.mjs` запускает backend:check в `task ci`, GitHub workflow —
тот же backend:check. Не добавлять дублирующий тяжёлый workflow. При новых
путях или frontend tests явно доказать discovery: `pytest --collect-only` по
умолчанию, существующий frontend/e2e registration; расширить Taskfile/checker
только если реально требуется. CI не обращается к платным сервисам и реальному
R2. На PFS00 Python/TS кода нет, Ruff и runtime tests не нужны; выполняются
проверка документов, raw Cyrillic guard и git diff hygiene. В дальнейших
checkpoint давать `ruff check --fix`/`ruff format` только по изменённым Python
файлам и короткие целевые тесты, не требовать локальный полный `task ci`.

| Набор | Обязательные сценарии |
|---|---|
| Provider contracts | put/read/delete/list/stub, invalid key, no SDK retries, ambiguous errors, stream closes |
| Quota | точные пороги, 90%, parallel reservations, multi-instance credits, crash/restart, no re-credit, stale ledger, reset, provider discrepancy, kill switch, maintenance budget |
| Lifecycle | отказ на каждом переходе, partial variants, replay/conflict, deletion retry, stale revision, orphan dry-run, READY only |
| Security | no auth, revoked grants, blocked friend, cross-project/UID/asset ID, shared demo, CSRF, content type, oversized, malformed/bomb, no metadata leaks |
| Resource | Firestore reads/writes incl retries, bytes, CPU, concurrency, SDK attempts, no polling; direct origin access negative |
| Integration | legacy avatar, opt-in upload, account change/logout/merge/delete, fallback on storage outage, other projects unaffected |
| Frontend | disabled state, quota indicator, Owner UI, keyboard/mobile, loading/error, no direct R2 calls |
| Real smoke (manual) | synthetic isolated bucket, create/read/delete, billing/usage reconciliation, strict gateway, no public access, kill switch, rollback |

PFS06 acceptance requires real provider account evidence, not only fake tests.
Full GitHub CI green on final head, review of changes since baseline, and
no cloud calls from automated CI. If provider settings cannot be verified,
release code disabled; do not mark production activation complete.

## 11. Развёртывание, откат и эксплуатация

PFS06 runbook должен перечислять точные шаги: проверить тарифы/платёжный режим
и все bucket аккаунта, создать отдельный dev bucket в утверждённой jurisdiction,
scope credentials, выставить secret env в Render, не передавать их Vercel/CI,
установить disabled flag, проверить deny-public, синтетический smoke, зафиксировать
измерения и очистить test objects. Production keys отдельно, не копировать dev.
Подключение существующей платёжной подписки и создание bucket требуют отдельного
действия Owner; не передавать секреты через чат. Проверить Render/Vercel transfer
и Firebase usage/квоты; при необходимости остановить или переоценить gateway
(Worker с собственным проверенным бюджетом — отдельное решение).

Откат: выключить upload/read gateway flags, отозвать credentials при инциденте,
вернуть legacy avatar fallback без удаления READY объектов, сохранить ledger
и tombstones. При rollback нельзя обнулять quota state, запускать повторное
безусловное удаление или менять provider locator. Для data recovery определить
объём копий, срок хранения и процедуру восстановления; не включать платное
копирование автоматически. Owner должен понимать остаточный финансовый риск.

## 12. Источники и открытые вопросы

Проверены исходники и документация GitHub: `AGENTS.md`, `SESSION_NOTES.md`,
`docs/architecture.md`, `docs/architecture/portfolio.md`, `docs/deployment.md`,
`docs/security-privacy.md`, `docs/api-contract.md`, `Taskfile.yml`,
`scripts/run-ci.mjs`, `.github/workflows/ci.yml`, `backend/pyproject.toml`.

Публичные документы (проверены 2026-12-15, перед activation перечитать):

- [R2 Pricing](https://developers.cloudflare.com/r2/pricing/)
- [2027 pricing update](https://developers.cloudflare.com/changelog/post/2026-12-08-r2-pricing-update/)
- [S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
- [Presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [Data location](https://developers.cloudflare.com/r2/reference/data-location/)
- [Firestore usage and limits](https://firebase.google.com/docs/firestore/quotas)
- [Firestore transaction contention](https://firebase.google.com/docs/firestore/transaction-data-contention)
- [Render outbound bandwidth](https://render.com/docs/outbound-bandwidth)
- [Vercel limits](https://vercel.com/docs/limits)

Не проверены текущие bucket, тарифы и общий usage конкретных аккаунтов, exact
billing period, реальная пропускная способность BFF и IAM. Это не блокирует
PFS01/PFS02 с fake, но блокирует включение real R2. Предлагаемые pilot budgets,
TTL, размеры фото, дерево пакетов и API могут уточняться с фиксацией в ADR и
журнале. Не допускается ослабление hard stop без явного согласования Owner.
