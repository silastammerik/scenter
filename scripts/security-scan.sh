#!/usr/bin/env bash
# Scan de vulnerabilidades local — pré-deploy na VM. FASE 1 (report mode).
#
# Roda os MESMOS scanners do CI (.github/workflows/security.yml), via Docker,
# sem depender de nada instalado no host além do próprio Docker:
#   • OSV-Scanner → pnpm-lock.yaml
#   • Trivy       → imagens scenter/backend:local e scenter/frontend:local
#   • pnpm audit  → opcional (--audit), roda num container node:22-alpine
#
# Uso:
#   scripts/security-scan.sh            # escaneia lockfile + imagens já buildadas
#   scripts/security-scan.sh --build    # builda as imagens antes de escanear
#   scripts/security-scan.sh --audit    # inclui o pnpm audit (mais lento)
#
# Fluxo sugerido de deploy:
#   docker compose build && scripts/security-scan.sh && docker compose up -d
#
# FASE 1: sempre sai 0 (só reporta). Pra travar o deploy (fase 2), troque o
# `exit 0` do final por `exit "$fail"` e ligue `--exit-code 1` no Trivy.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Imagens oficiais pinadas por digest (mesmas do workflow). Tags de referência:
# osv-scanner v2.3.0 · trivy 0.65.0.
OSV_IMG="ghcr.io/google/osv-scanner@sha256:6421cdd773a54fad5fd991895b4f3840beba55a2f30a8182185919e13979a2c8"
TRIVY_IMG="ghcr.io/aquasecurity/trivy@sha256:a22415a38938a56c379387a8163fcb0ce38b10ace73e593475d3658d578b2436"

DO_BUILD=0
DO_AUDIT=0
for arg in "$@"; do
  case "$arg" in
    --build) DO_BUILD=1 ;;
    --audit) DO_AUDIT=1 ;;
    *) echo "arg desconhecido: $arg" >&2; exit 2 ;;
  esac
done

fail=0
hr() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }

hr "OSV-Scanner (pnpm-lock.yaml)"
docker run --rm -v "$ROOT:/src" -w /src "$OSV_IMG" \
  scan source --lockfile=pnpm-lock.yaml || fail=1

if [ "$DO_AUDIT" = 1 ]; then
  hr "pnpm audit (prod, high+)"
  docker run --rm -v "$ROOT:/repo" -w /repo node:22-alpine \
    sh -c 'corepack enable && pnpm audit --prod --audit-level=high' || fail=1
fi

scan_image() {
  local svc="$1" dockerfile="$2" img="scenter/$1:local"
  if [ "$DO_BUILD" = 1 ]; then
    hr "Build $img"
    docker build -f "$dockerfile" -t "$img" "$ROOT" || { fail=1; return; }
  fi
  if ! docker image inspect "$img" >/dev/null 2>&1; then
    echo "⚠  imagem $img não existe — rode com --build ou 'docker compose build $svc'" >&2
    fail=1; return
  fi
  hr "Trivy $img"
  # --exit-code 0: FASE 1 imprime a tabela mas não falha por achado.
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock "$TRIVY_IMG" \
    image --severity HIGH,CRITICAL --ignore-unfixed --no-progress \
    --exit-code 0 "$img" || fail=1
}

scan_image backend  apps/backend/Dockerfile
scan_image frontend apps/frontend/Dockerfile

hr "Resumo"
if [ "$fail" = 0 ]; then
  echo "✓ scanners rodaram sem erro de execução."
else
  echo "⚠ algum scanner reportou achados ou falhou na execução (veja acima)."
fi

# FASE 1 — report mode: não bloqueia o deploy.
exit 0
