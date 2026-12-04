#!/usr/bin/env bash
# scripts/remote/mac.sh — executa comandos no Mac mini na worktree da branch.
#
# Uso:
#   scripts/remote/mac.sh [-b BRANCH] [-n] [-s] -- COMANDO [ARGS...]
#   scripts/remote/mac.sh --prune
#
# Modelo (ROADMAP §6.1): o Acer edita; o Mac executa. O clone principal do Mac
# (/Volumes/Ext2TB/Projects/dsh-plugin-btw) fica SEMPRE na main; cada branch roda
# numa git worktree própria em /Volumes/Ext2TB/Projects/dsh-plugin-btw.worktrees/<slug>
# (slug = branch com "/" -> "__"), com locks fora da worktree — paralelo-seguro.
#
# Contrato do comando:
#   - 1 argumento após "--" = snippet de shell enviado verbatim (aceita &&, ;, |, >, aspas);
#   - 2+ argumentos          = argv exato (cada argumento é citado com printf '%q');
#   - prefixos de ambiente valem nos dois modos (VAR=valor ...).
#
# Opções:
#   -b BRANCH  branch a sincronizar/rodar (padrão: branch atual do Acer)
#   -n         não faz push (a branch já deve existir no origin)
#   -s         strict: aborta se houver mudanças não commitadas
#   --prune    remove worktrees de branches mescladas/apagadas e limpas
#
# O exit code é o do comando remoto. Nunca imprime segredos nem o ?token=.
set -euo pipefail

REMOTE="${MACMINI_HOST:-macmini}"
M=/Volumes/Ext2TB/Projects/dsh-plugin-btw
STATE=/Volumes/Ext2TB/State/dsh-plugin-btw
BRANCH=""
NO_PUSH=0
STRICT=0
PRUNE=0
HAS_CMD=0
ARGS=()

die() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit 1; }
usage() { sed -n '2,22p' "$0"; }

while (($#)); do
  case "$1" in
    -b)
      (($# >= 2)) || die "-b exige um valor" "use -b <branch>"
      BRANCH=$2
      shift 2
      ;;
    -n) NO_PUSH=1; shift ;;
    -s) STRICT=1; shift ;;
    --prune) PRUNE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --)
      HAS_CMD=1
      shift
      ARGS=("$@")
      break
      ;;
    *) die "argumento inesperado: $1" "use -- antes do comando (veja --help)" ;;
  esac
done

# ---- resolução e validação da branch -------------------------------------
if ((PRUNE)); then
  ((HAS_CMD)) && die "--prune não aceita comando" "use mac.sh --prune sozinho"
else
  ((HAS_CMD)) || die "comando ausente" "use -- <comando> (veja --help)"
  ((${#ARGS[@]})) || die "comando vazio" "passe um comando após --"
fi

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "não é um repositório git" "rode dentro do repositório do projeto"

if [[ -z $BRANCH ]] && ((!PRUNE)); then
  BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || die "não foi possível descobrir a branch" "use -b <branch>"
  [[ $BRANCH != HEAD ]] || die "HEAD destacado (detached)" "troque para uma branch antes de executar"
fi
if ((!PRUNE)); then
  [[ $BRANCH =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || die "branch inválida: '$BRANCH'" "use apenas letras, números, . _ / -"
  [[ $BRANCH != *..* && $BRANCH != */ && $BRANCH != *//* ]] || die "branch inválida: '$BRANCH'" "sem '..', sem barra final e sem '//'"
fi

# ---- composição do comando ------------------------------------------------
if ((!PRUNE)); then
  if ((${#ARGS[@]} == 1)); then
    CMD_TEXT=${ARGS[0]}
  else
    PARTS=()
    for a in "${ARGS[@]}"; do PARTS+=("$(printf '%q' "$a")"); done
    CMD_TEXT="${PARTS[*]}"
  fi
  CMD_TEXT=$(printf '%s' "$CMD_TEXT" | sed -E 's/[[:space:]]+$//')
  [[ -n $CMD_TEXT ]] || die "comando vazio" "passe um comando após --"
  CMD_B64=$(printf '%s' "$CMD_TEXT" | base64 | tr -d '\n')
fi

# ---- sincronização da branch (push no Acer) -------------------------------
if ((!PRUNE)); then
  if ((STRICT)); then
    [[ -z $(git status --porcelain) ]] || die "há mudanças não commitadas" "commite antes ou rode sem -s"
  elif [[ -n $(git status --porcelain) ]]; then
    printf '[mac] aviso: mudanças não commitadas no Acer NÃO serão enviadas ao Mac\n' >&2
  fi
  if ((!NO_PUSH)) && [[ $BRANCH != main ]]; then
    if ! PUSH_OUT=$(git push -u origin "$BRANCH" 2>&1); then
      if grep -qiE 'rejected|non-fast-forward|fetch first' <<<"$PUSH_OUT"; then
        die "push rejeitado (a branch local diverge do origin)" "rode git push --force-with-lease origin $BRANCH manualmente (o script nunca forço)"
      fi
      printf '%s\n' "$PUSH_OUT" >&2
      die "falha ao enviar a branch $BRANCH" "verifique rede/credenciais do git no Acer"
    fi
  fi

  SLUG=${BRANCH//\//__}
  if [[ $BRANCH == main ]]; then WT=$M; else WT="$M.worktrees/$SLUG"; fi

  DISPLAY_CMD=$(printf '%s' "$CMD_TEXT" | tr '\n\t' '  ')
  DISPLAY_CMD=$(printf '%s' "$DISPLAY_CMD" | sed -E 's/(^|[[:space:]])[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*/\1VAR=…/g')
  if ((${#DISPLAY_CMD} > 160)); then DISPLAY_CMD="${DISPLAY_CMD:0:157}…"; fi
  printf '[mac] branch=%s worktree=%s commit=%s cmd=%s\n' "$BRANCH" "$WT" "$(git rev-parse --short HEAD)" "$DISPLAY_CMD" >&2

  REMOTE_SCRIPT=$(cat <<'REMOTE_EOF'
set -u
CMD_B64="$1"
BRANCH="$2"
SLUG="$3"
M=/Volumes/Ext2TB/Projects/dsh-plugin-btw
STATE=/Volumes/Ext2TB/State/dsh-plugin-btw
LOCKDIR="$STATE/locks"
fail() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit "${3:-1}"; }
mkdir -p "$LOCKDIR" 2>/dev/null || fail "não foi possível criar $LOCKDIR" "verifique o HD externo (/Volumes/Ext2TB) e o TCC/FDA do SSH"
CUR=$(git -C "$M" branch --show-current 2>/dev/null || true)
[ "$CUR" = main ] || fail "o clone principal não está na main" "git -C $M switch main"
if [ "$BRANCH" = main ]; then WT="$M"; else WT="$M.worktrees/$SLUG"; fi
LK="$LOCKDIR/$SLUG.d"
GITLK="$LOCKDIR/_git.d"
GIT_HELD=0
lock_try() {
  local dir="$1" p
  if mkdir "$dir" 2>/dev/null; then printf '%s\n' $$ > "$dir/pid"; return 0; fi
  p=$(cat "$dir/pid" 2>/dev/null || true)
  if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then return 1; fi
  rm -rf "$dir" 2>/dev/null || true
  if mkdir "$dir" 2>/dev/null; then printf '%s\n' $$ > "$dir/pid"; return 0; fi
  return 1
}
cleanup() {
  rm -rf "$LK" 2>/dev/null || true
  if [ "$GIT_HELD" = 1 ]; then rm -rf "$GITLK" 2>/dev/null || true; fi
}
trap cleanup EXIT INT TERM
i=0
while ! lock_try "$LK"; do
  i=$((i+1))
  [ "$i" -ge 30 ] && fail "outra execução usa esta worktree" "aguarde ou use outro nome de branch" 2
  sleep 1
done
g=0
while ! lock_try "$GITLK"; do
  g=$((g+1))
  [ "$g" -ge 30 ] && fail "outra execução está no bloco de git do clone principal" "aguarde alguns segundos e repita" 2
  sleep 1
done
GIT_HELD=1
if ! git -C "$M" fetch origin --prune; then
  fail "git fetch falhou no Mac" "verifique credenciais/rede do git no Mac"
fi
if [ "$BRANCH" = main ]; then
  if ! git -C "$M" pull --ff-only; then
    fail "pull --ff-only da main falhou" "a main local divergiu: resolva manualmente no Mac (o script nunca força)"
  fi
  W="$M"
else
  W="$M.worktrees/$SLUG"
  if [ ! -d "$W" ]; then
    git -C "$M" rev-parse --verify -q "refs/remotes/origin/$BRANCH" >/dev/null 2>&1 || fail "origin/$BRANCH não existe" "rode sem -n, que envia a branch"
    if git -C "$M" rev-parse --verify -q "refs/heads/$BRANCH" >/dev/null 2>&1; then
      git -C "$M" merge-base --is-ancestor "$BRANCH" "origin/$BRANCH" 2>/dev/null || fail "a branch local $BRANCH tem commits que o origin não tem" "envie-os (git push) ou remova a branch à mão"
      git -C "$M" worktree add "$W" "$BRANCH" || fail "git worktree add falhou para $BRANCH" "a branch pode estar em outra worktree: git -C $M worktree list"
    else
      git -C "$M" worktree add -b "$BRANCH" "$W" "origin/$BRANCH" || fail "git worktree add -b falhou para $BRANCH" "veja git -C $M worktree list"
      NEW=1
    fi
  fi
fi
rm -rf "$GITLK" 2>/dev/null || true
GIT_HELD=0
NEW=${NEW:-0}
CURW=$(git -C "$W" branch --show-current 2>/dev/null || true)
[ "$CURW" = "$BRANCH" ] || fail "a worktree $W está em outra branch ($CURW)" "git -C $W switch $BRANCH"
if [ "$BRANCH" != main ]; then
  if ! git -C "$W" pull --ff-only origin "$BRANCH"; then
    fail "pull --ff-only origin $BRANCH falhou" "a worktree tem commits locais ou divergiu: resolva manualmente"
  fi
fi
cd "$W" || fail "não foi possível entrar em $W" "verifique o caminho"
if [ "$NEW" = 1 ] && [ -f package.json ]; then
  if [ -f pnpm-lock.yaml ]; then
    if ! pnpm install --frozen-lockfile; then fail "pnpm install --frozen-lockfile falhou na worktree nova" "veja a saída acima"; fi
    if ! pnpm run --if-present setup:dev; then fail "pnpm run setup:dev falhou na worktree nova" "veja a saída acima"; fi
  else
    printf '[mac] aviso: pnpm-lock.yaml ainda não existe; pulando pnpm install\n' >&2
  fi
fi
CMD_TEXT=$(printf '%s' "$CMD_B64" | base64 -d)
[ -n "$CMD_TEXT" ] || fail "comando vazio" "passe um comando após --"
set +e
eval "$CMD_TEXT"
RC=$?
exit "$RC"
REMOTE_EOF
)
  set +e
  printf '%s\n' "$REMOTE_SCRIPT" | ssh -o BatchMode=yes -o ConnectTimeout=15 "$REMOTE" "zsh -l -s -- '$CMD_B64' '$BRANCH' '$SLUG'"
  RC=$?
  set -e
  exit "$RC"
fi

# ---- --prune --------------------------------------------------------------
printf '[mac] prune de worktrees mescladas/apagadas no Mac\n' >&2
PRUNE_SCRIPT=$(cat <<'PRUNE_EOF'
set -u
M=/Volumes/Ext2TB/Projects/dsh-plugin-btw
STATE=/Volumes/Ext2TB/State/dsh-plugin-btw
LOCKDIR="$STATE/locks"
fail() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit "${3:-1}"; }
mkdir -p "$LOCKDIR" 2>/dev/null || fail "não foi possível criar $LOCKDIR" "verifique o HD externo (/Volumes/Ext2TB)"
CUR=$(git -C "$M" branch --show-current 2>/dev/null || true)
[ "$CUR" = main ] || fail "o clone principal não está na main" "git -C $M switch main"
git -C "$M" fetch origin --prune || fail "git fetch falhou no Mac" "verifique credenciais/rede do git no Mac"
LIST=$(git -C "$M" worktree list --porcelain | python3 -c 'import sys
path=None; branch=None; out=[]
for line in sys.stdin:
    line=line.rstrip("\n")
    if line.startswith("worktree "): path=line[9:]
    elif line.startswith("branch "):
        branch=line[7:]
        if branch.startswith("refs/heads/"): branch=branch[11:]
    elif line == "":
        if path and branch: out.append(path+"\t"+branch)
        path=None; branch=None
if path and branch: out.append(path+"\t"+branch)
print("\n".join(out))')
while IFS=$'\t' read -r W BR; do
  [ -n "$W" ] || continue
  [ "$W" = "$M" ] && continue
  [ -n "$BR" ] || continue
  SLUG2="${BR//\//__}"
  LK2="$LOCKDIR/$SLUG2.d"
  if ! mkdir "$LK2" 2>/dev/null; then
    P=$(cat "$LK2/pid" 2>/dev/null || true)
    if [ -n "$P" ] && kill -0 "$P" 2>/dev/null; then printf 'PULAR   %s (execução em andamento)\n' "$BR"; continue; fi
    rm -rf "$LK2" 2>/dev/null || true
    mkdir "$LK2" 2>/dev/null || { printf 'PULAR   %s (lock)\n' "$BR"; continue; }
  fi
  if [ -n "$(git -C "$W" status --porcelain 2>/dev/null)" ]; then
    printf 'PULAR   %s (mudanças não commitadas em %s)\n' "$BR" "$W"
    rm -rf "$LK2" 2>/dev/null || true
    continue
  fi
  MERGED=0
  if git -C "$M" merge-base --is-ancestor "$BR" origin/main 2>/dev/null; then MERGED=1; fi
  if [ "$MERGED" = 0 ]; then
    if ! git -C "$M" rev-parse --verify -q "refs/remotes/origin/$BR" >/dev/null 2>&1; then
      MERGED=1
    else
      N=$(gh pr list --head "$BR" --state merged --json number --jq length 2>/dev/null || echo 0)
      [ "${N:-0}" -ge 1 ] 2>/dev/null && MERGED=1
    fi
  fi
  if [ "$MERGED" = 1 ]; then
    if git -C "$M" worktree remove "$W" 2>/dev/null; then
      git -C "$M" branch -d "$BR" >/dev/null 2>&1 || true
      printf 'REMOVIDA %s\n' "$BR"
    else
      printf 'PULAR   %s (git worktree remove falhou)\n' "$BR"
    fi
  else
    printf 'MANTER  %s (não mesclada e ainda no remoto)\n' "$BR"
  fi
  rm -rf "$LK2" 2>/dev/null || true
done <<< "$LIST"
git -C "$M" worktree prune
exit 0
PRUNE_EOF
)
set +e
printf '%s\n' "$PRUNE_SCRIPT" | ssh -o BatchMode=yes -o ConnectTimeout=15 "$REMOTE" 'zsh -l -s'
RC=$?
set -e
exit "$RC"
