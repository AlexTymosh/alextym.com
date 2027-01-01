# BOC00 — единая ветка, PR и контроль качества

Ветка: `feat/sameplace-battle-of-captains`. Один Draft PR от BOC00 до BOC07; коммиты по этапам. Параллельные Domino, Oligarch и UI остаются в своих ветках. Не выполнять merge других feature branches в эту: получать только утверждённые изменения из `origin/main`. Shared SDK изменения обратно совместимы; если понадобится исключение (отдельный инфраструктурный PR), сначала согласовать с Owner, не создавать автоматически.

## 1. Переключение / создание

Из корня checkout (PowerShell); сначала проверить `git status --short`, при незакоммиченных изменениях другой задачи остановиться, не stash/reset автоматически.

```powershell
git fetch origin
git switch feat/sameplace-battle-of-captains
```

Если локальной ветки ещё нет, но есть удалённая: `git switch --track origin/feat/sameplace-battle-of-captains`. Если нет ни локальной, ни удалённой: `git switch -c feat/sameplace-battle-of-captains origin/main`. Если ветка уже открыта в другом worktree, перейти в тот каталог; не принуждать checkout. В начале каждого пакета работ повторять проверку и команду переключения. Работать в отдельном worktree удобно, но не обязательно. Не менять main напрямую.

## 2. Синхронизация

```powershell
git fetch origin
git merge origin/main
```

После значимых main merges и до изменений shared registry/transport/ActivityHost/Taskfile. Не использовать force push, не переписывать публичную историю; при конфликте проверить обе стороны, не брать wholesale ours/theirs. Сохранить изменения других игр, повторить регрессии. Проверить текущий SHA и scope перед каждым push. Не смешивать несвязанные локальные файлы в commit.

## 3. BOC00 package

Архив содержит только новую директорию `portfolio/sameplace/docs/activities/battle_of_captains/` с документацией и одним референсом. Распаковать в отдельную временную папку и проверить отсутствие существующего целевого каталога; затем скопировать каталог целиком, не перезаписывая чужие файлы. Исторический v0.1 сохранён дословно. Текущий код, Taskfile, зависимости, конфигурация и production flags не меняются. Проверить `git status`, `git add` только указанной директории, `git diff --cached --check`, затем review staged diff/stat. Commit: `📝 docs(sameplace): define Battle of Captains and realtime SDK plan`.

## 4. Ruff и CI

В текущем Taskfile подтверждены `task backend:lint` (Ruff check), `task backend:format-check` (Ruff format --check), `task ci` (полные free checks), `task pre-pr` (format + CI). Для Python этапов обязательно форматировать только изменённые/новые файлы средствами `uv run ruff check --fix <paths>` и `uv run ruff format <paths>` из backend, затем проверить scoped Ruff и полные задачи. Не запускать массовый formatter без контроля diff. Не добавлять ignore/noqa ради прохождения CI. На документационном этапе Python файлов нет; Ruff новых файлов неприменим, полный GitHub CI всё равно обязателен. При предпочтении GitHub checks: выполнить diff check, commit, push, открыть один Draft PR, наблюдать checks на exact head. Если CI workflow не срабатывает на draft, проверить настройки workflow/branch triggers, не придумывать зелёный статус. GitHub CI не заменяет Emulator, реальную видеосвязь и soak. На финале полные обязательные проверки должны быть подтверждены; при ошибках чинить в той же ветке.

## 5. Шаблон PR

Title: `✨ feat(sameplace): implement Battle of Captains realtime game`

## Summary

Implement Battle of Captains as an isolated realtime game module using the existing SamePlace room and media infrastructure, with a backward-compatible realtime Activity SDK extension.

## Changes

- [x] BOC00 — Product rules, technical and visual specifications, SDK design and roadmap.
- [ ] BOC01 — Independent deterministic game engine.
- [ ] BOC02 — Realtime Activity SDK extension.
- [ ] BOC03 — Multiplayer synchronization and bots.
- [ ] BOC04 — PixiJS presentation and artwork.
- [ ] BOC05 — SamePlace integration, video and room results.
- [ ] BOC06 — Grafana, resource limits and optimization.
- [ ] BOC07 — Final acceptance and private pilot.

## Testing

- [x] Documentation package structure and local references validated (package generation only).
- [ ] Ruff lint and format checks.
- [ ] GitHub CI.
- [ ] task ci.
- [ ] Domain and SDK regression tests.
- [ ] Firestore Emulator and multiplayer browser acceptance.
- [ ] Real AV, visual, performance and soak acceptance.

## Release policy

One feature branch and one Draft PR until final acceptance; no production availability or billing changes without explicit approval. Update checkboxes only after actual evidence. Final squash merge after full review; keep production gate off until separate activation decision.
