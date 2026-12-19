#!/usr/bin/env bash
# Включает защиту main и настройки безопасности публичного репозитория на GitHub.
# Повторный запуск безопасен: существующие правила обновляются, а не дублируются.
# Нужен gh с правами администратора репозитория. Запуск: bash scripts/github/protect-repository.sh
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
RULESETS_DIR=.github/rulesets

if [ "$(gh repo view "$REPO" --json visibility --jq .visibility)" != "PUBLIC" ]; then
  echo "Репозиторий $REPO ещё приватный: на бесплатном тарифе правила веток работают только у публичных." >&2
  exit 1
fi

apply_ruleset() {
  local file=$1 name id
  name=$(python -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["name"])' "$file")
  id=$(gh api "repos/$REPO/rulesets" --jq ".[] | select(.name == \"$name\") | .id")
  if [ -n "$id" ]; then
    gh api --method PUT "repos/$REPO/rulesets/$id" --input "$file" > /dev/null
    echo "Обновлено правило: $name"
  else
    gh api --method POST "repos/$REPO/rulesets" --input "$file" > /dev/null
    echo "Создано правило: $name"
  fi
}

for file in "$RULESETS_DIR"/*.json; do
  apply_ruleset "$file"
done

# Ветки после слияния удаляются, auto-merge выключен
gh api --method PATCH "repos/$REPO" \
  -F delete_branch_on_merge=true \
  -F allow_auto_merge=false > /dev/null

# Поиск секретов в пушах и блокировка пуша с найденным секретом
gh api --method PATCH "repos/$REPO" --input - > /dev/null <<'JSON'
{
  "security_and_analysis": {
    "secret_scanning": { "status": "enabled" },
    "secret_scanning_push_protection": { "status": "enabled" }
  }
}
JSON

# Оповещения об уязвимых зависимостях, PR с исправлениями и закрытые отчёты об уязвимостях
gh api --method PUT "repos/$REPO/vulnerability-alerts" > /dev/null
gh api --method PUT "repos/$REPO/automated-security-fixes" > /dev/null
gh api --method PUT "repos/$REPO/private-vulnerability-reporting" > /dev/null

# Workflow из форков ждут одобрения владельца, токен Actions только на чтение
gh api --method PUT "repos/$REPO/actions/permissions/fork-pr-contributor-approval" \
  -f approval_policy=all_external_contributors > /dev/null
gh api --method PUT "repos/$REPO/actions/permissions/workflow" \
  -f default_workflow_permissions=read \
  -F can_approve_pull_request_reviews=false > /dev/null

echo "Готово: защита main и настройки безопасности применены к $REPO"
