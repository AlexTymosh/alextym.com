# SP-UX — согласованные русские формулировки

Исходные формулировки из SP_UX_PROGRESS.md (коммит `74a28898`). Перенесены для соблюдения проверки репозитория; требования и утверждённый текст не изменены. Основной журнал: [SP_UX_PROGRESS.md](SP_UX_PROGRESS.md).

## Возобновление работы

Resume instruction: «Продолжи SP-UX. Прочитай portfolio/sameplace/docs/SP_UX_PROGRESS.md, проверь текущую ветку, Draft PR и результаты CI. Продолжай с первого незавершённого checkpoint.»

## UX04 — проигрыватель

Remove visible «Прямой эфир · перемотка недоступна» and «Воспроизведение» labels; retain accessible disabled seek for live radio. Stable player/timeline dimensions and mounted elements when switching radio ↔ songs; no flicker, no restart due to cosmetic state. Tabs: Радио, star icon only (accessible Избранное), list icon + «Общий», user playlists/owners in established order. No changes to playlist semantics, favorites storage, selection or permissions. Replace music-note icon with recognizable treble clef 𝄞 via shared SVG, including toolbar; remove separate green dot; whole glyph gently pulses/neon when authoritative room music is playing, not dependent on local mute. No rapid flashes; reduced-motion static highlight. Check `WinampPlayer.ru.tsx`, `WinampPlaylist.ru.tsx`, `MusicToolbar.ru.tsx`, `RoomIcon.tsx`, relevant CSS and all skins. Stable bounding rect, radio disabled seek, keyboard/accessibility and tests in CI.

## UX05A — интерфейс домино

- Notebook: move Full History/paging controls to top; remove count on miniature and header; center miniature table. Retain score_adjust reason and exact reversal mechanism (`reverses`), hide global reason field, per-entry undo icon opens reason + confirm. No «Компенсировать №…» visible label. Prevent repeated reversal, preserve audit/ACL/archived records; reason is required.

- Rename game settings to «Визуализация» with palette icon, «Фокус» → «Компактные аватары», «Звук» → «Звуки игры», retain animation. «Дубли первые» as accessible switch. Remove «Выбор хода с клавиатуры» toggle only; preserve equivalent accessible keyboard action path. «Восстановить исходные настройки» restores presentation defaults and automatic sorting, not game rules/room state/AV. Review exact reset scope incl. zoom and local preferences before implementation.

## UX05B — визуализация

Owner explicitly requires ADDITIONAL mode. Keep existing 2D and 2.5D (default remains current 2.5D); propose third label «2,5D Realistic» / «2,5D реалистичный» (provisional UI name). Use same authorized projection, scene layout, hit targets, board metrics, drag and game engine. New artwork variant only: richer bevel, thickness, recessed pips, consistent lighting, subtle patina/contact and cast shadows. No replacement of old mode render path or forced migration. Toggle instantly during game without restarting media, clearing hand/draft, changing board state or requests. Shared UX05A changes apply to all modes. Make reusable renderer/material seam, no new heavy 3D engine. Browser screenshot comparisons old modes vs baseline, new mode performance, no overlap and reduced effects. If new visual regresses, user can select old mode.

## UX06 — GamePrompt

Reuse/extend Activity SDK overlay; one presentation contract for actionable prompts, confirmation, hint, notification, announcement. Anchored overlay above hand, not layout-changing scroll rail; do not indiscriminately make prompts blocking modals. Critical dialogs remain accessible; overlay respects safe areas, small viewports, focus, escape semantics and membership/revision. Inventory existing double selection/closure, redeal, draw hints, undo and other contextual messages; retain controls and server-authorized actions. «Добавить ещё дубль» first, remain able to add while valid legal moves exist, moving/reordering tile must not destroy draft; keep limits/validation/confirm. Center «Перетащи сюда костяшки…» on lit target. Acceptance: small screen no unnecessary scrollbars or board resize, correct focus/pointer behavior, stale authority invalidates prompt, multi-double drag, cancellation/recovery.

## UX07 — Тамада

Rename «ИИ помощник» → «ИИ Тамада», heading «Цифровой Тамада». Approved greeting (orthography corrected, release only when claims verified):

> Привет, я Цифровой Тамада.

> Я могу видеть, кто в комнате, кого не хватает, видеть счёт игры, знаю доступные вам занятия и ваш опыт. Если, конечно, вы дали разрешение и заполнили свои анкеты.

> Лёха ещё не разъяснил, когда мне вмешиваться, шутить и что делать, и не включил мой голос и визуализацию.

> Поэтому, пока Лёха работает над моим обучением на этом портале, можете поболтать со мной просто так.

## UX08 — анимация

Approved: expressive comic cartoon goat, hoof stamping, dust, smooth run along rounded table perimeter in actual player turn order, barrier at returning player's avatar, impact, fall on rump, extended hoof and head lowered («ходи»), annoyed bleat. Text «От топота копыт пыль по полю летит». Total 5–6 seconds; hoof/impact/bleat controlled by game sound preference. No external asset dependency; original sprites/approved assets, size budget. Event based on confirmed server-authorized sequence where all other active players passed without draw/stock and same mover gets next turn; verify actual `pass`/advance/end semantics. Not inferred from private hands. No animation on terminal fish, undo, stale/reconnect replay. Dedupe per activity/round/event, cancel on scope/reset, no game commands or per-frame network traffic. Render non-interactive overlay above board, avoid controls, no layout shift or clock delay, reduced motion fallback and animation-off behavior. Geometry from table and seats, adapt row seating. SDK generic animation event/lifecycle, goat scene module-specific. Tests for all-pass vs partial pass, no stock, next actor, disconnect/re-entry, rapid next move, reduced motion and sound controls. If a new event contract is needed, preserve existing schema compatibility and ask before adding persisted domain data.
