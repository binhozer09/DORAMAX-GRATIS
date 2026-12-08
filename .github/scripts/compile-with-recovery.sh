#!/usr/bin/env bash
set -Eeuo pipefail

mkdir -p build/auto-recovery
LOG_FILE="build/auto-recovery/compile.log"
MAX_ATTEMPTS=2

run_compile() {
  : > "$LOG_FILE"
  echo "Iniciando validacao Kotlin..."
  gradle :app:compileDebugKotlin :admin:compileDebugKotlin --no-daemon --stacktrace 2>&1 | tee "$LOG_FILE"
}

apply_safe_fixes() {
  local changed=0
  local pilot="app/src/main/java/com/meuplayer/app/NativeCatalogPilotActivity.kt"

  # Correcao deterministica e restrita: propriedade incorreta do EditText no piloto.
  # Nunca altera player, atualizador, manifestos ou arquivos de release.
  if [[ -f "$pilot" ]] &&
     grep -Eq "Unresolved reference: singleLine|Unresolved reference 'singleLine'" "$LOG_FILE" &&
     grep -Fq "singleLine = true" "$pilot"; then
    sed -i 's/singleLine = true/setSingleLine(true)/' "$pilot"
    echo "Auto-correcao segura aplicada em $pilot: singleLine -> setSingleLine(true)"
    changed=1
  fi

  if [[ "$changed" -eq 1 ]]; then
    return 0
  fi
  return 1
}

if run_compile; then
  echo "Validacao concluida na primeira tentativa."
  exit 0
fi

echo "Primeira compilacao falhou. Analisando correcoes seguras conhecidas..."
if apply_safe_fixes; then
  echo "Uma correcao segura foi aplicada. Iniciando nova compilacao..."
  if run_compile; then
    echo "Validacao concluida apos auto-correcao."
    exit 0
  fi
  echo "A compilacao continuou falhando apos a auto-correcao."
  exit 1
fi

echo "Nenhuma correcao automatica segura correspondeu ao erro. Tentando novamente uma vez para descartar falha transitoria do ambiente..."
sleep 8
if run_compile; then
  echo "Validacao concluida na segunda tentativa."
  exit 0
fi

echo "Falha persistente. Nenhum codigo foi alterado automaticamente porque o erro nao corresponde a uma correcao segura conhecida."
echo "Log completo: $LOG_FILE"
exit 1
