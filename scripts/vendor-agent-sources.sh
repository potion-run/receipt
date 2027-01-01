#!/usr/bin/env bash
# Vendor shallow git source mirrors under .agent_sources/github.com/<owner>/<repo>.
# Reference-only — never a runtime dependency. Refresh: ./scripts/vendor-agent-sources.sh --refresh
#
# Effect is the library this repo is built on, and its ref is derived from the catalog in
# pnpm-workspace.yaml, so bumping a pin and re-running the script keeps the mirror matched.
# dinero.js is reference-only for money, rounding and allocation; it carries its own pin beside
# its clone entry. A ref with no upstream tag fails instead of vendoring a guess.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="${ROOT}/.agent_sources/github.com"
REFRESH=false

for arg in "$@"; do
  case "$arg" in
    --refresh) REFRESH=true ;;
    -h | --help)
      echo "Usage: $0 [--refresh]"
      exit 0
      ;;
    *)
      echo "Unknown arg: $arg" >&2
      exit 1
      ;;
  esac
done

# Read one pin from the catalog block of pnpm-workspace.yaml — the single place a version lives.
catalog_pin() {
  awk -v key="$1" '
    /^catalog:[[:space:]]*$/ { inside = 1; next }
    inside && /^[^[:space:]#]/ { exit }
    inside {
      line = $0
      sub(/^[[:space:]]+/, "", line)
      if (index(line, ":") == 0) next
      name = substr(line, 1, index(line, ":") - 1)
      gsub(/["\047]/, "", name)
      if (name != key) next
      value = substr(line, index(line, ":") + 1)
      sub(/#.*/, "", value)
      gsub(/["\047[:space:]]/, "", value)
      print value
      exit
    }
  ' "${ROOT}/pnpm-workspace.yaml"
}

# The catalog stores ranges; the upstream tag names the floor of that range.
catalog_version() {
  local pin
  pin="$(catalog_pin "$1")"
  if [[ -z "$pin" ]]; then
    echo "No catalog pin for $1 in pnpm-workspace.yaml." >&2
    exit 1
  fi
  echo "${pin}" | sed -E 's/^[[:space:]]*[~^>=<]+//'
}

require_tag() {
  local owner="$1" repo="$2" remote="$3" tag="$4"
  if ! git ls-remote --exit-code --refs "${remote}" "refs/tags/${tag}" >/dev/null; then
    echo "Cannot resolve ${owner}/${repo} tag ${tag}; fix the pin before vendoring." >&2
    exit 1
  fi
}

require_version() {
  local owner="$1" repo="$2" package_path="$3" want="$4"
  local got
  got="$(node -p "require('${PREFIX}/${owner}/${repo}/${package_path}/package.json').version")"
  if [[ "$got" != "$want" ]]; then
    echo "${owner}/${repo} mirror is at ${got}, expected ${want}; refresh the mirror." >&2
    exit 1
  fi
}

clone_source() {
  local owner="$1" repo="$2" remote="$3" ref="$4" note="${5:-}"
  local dest="${PREFIX}/${owner}/${repo}"
  local metadata="${dest}/.agent-source.json"
  local commit=""

  if [[ -d "${dest}/.git" ]]; then
    if [[ "$REFRESH" != true ]]; then
      echo "skip ${owner}/${repo} (exists; pass --refresh to replace)"
      return 0
    fi
    rm -rf "$dest"
  elif [[ -e "$dest" ]]; then
    rm -rf "$dest"
  fi

  mkdir -p "$(dirname "$dest")"
  echo "clone ${owner}/${repo} @ ${ref}"
  git clone --depth 1 --branch "$ref" "$remote" "$dest"
  if [[ -f "${dest}/.gitmodules" ]]; then
    git -C "$dest" submodule update --init --recursive --depth 1
  fi
  commit="$(git -C "$dest" rev-parse HEAD)"

  cat >"$metadata" <<EOF
{
  "type": "github-repo-source",
  "owner": "${owner}",
  "repo": "${repo}",
  "remote": "${remote}",
  "ref": "${ref}",
  "commit": "${commit}",
  "addedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "note": "${note:-Project-local shallow git source mirror. Refresh: ./scripts/vendor-agent-sources.sh --refresh}"
}
EOF

  echo "  -> ${dest} (${commit})"
}

EFFECT_VERSION="$(catalog_version effect)"

EFFECT_REF="effect@${EFFECT_VERSION}"

require_tag Effect-TS effect https://github.com/Effect-TS/effect.git "${EFFECT_REF}"

clone_source Effect-TS effect https://github.com/Effect-TS/effect.git "${EFFECT_REF}" \
  "Effect v4 monorepo matching the catalog effect pin ${EFFECT_VERSION}. Read packages/effect/src/ and AGENTS.md."

require_version Effect-TS effect packages/effect "${EFFECT_VERSION}"

# Reference-only. dinero.js is read for its money, rounding and allocation semantics and is never
# imported. Bump this pin deliberately; the checkout must match the tag before the mirror is replaced.
DINERO_VERSION="2.0.2"

DINERO_REF="v${DINERO_VERSION}"

require_tag dinerojs dinero.js https://github.com/dinerojs/dinero.js.git "${DINERO_REF}"

clone_source dinerojs dinero.js https://github.com/dinerojs/dinero.js.git "${DINERO_REF}" \
  "Reference-only dinero.js ${DINERO_VERSION}: read for money, rounding and allocation semantics. Never a dependency."

require_version dinerojs dinero.js . "${DINERO_VERSION}"

# Reference-only. ReceiptPrinterEncoder (MIT) is read for ESC/POS, StarLine and StarPRNT byte
# command semantics and is never imported.
PRINTER_ENCODER_VERSION="4.0.0"

PRINTER_ENCODER_REF="v${PRINTER_ENCODER_VERSION}"

require_tag at-point-of-sale ReceiptPrinterEncoder https://github.com/at-point-of-sale/ReceiptPrinterEncoder.git "${PRINTER_ENCODER_REF}"

clone_source at-point-of-sale ReceiptPrinterEncoder https://github.com/at-point-of-sale/ReceiptPrinterEncoder.git "${PRINTER_ENCODER_REF}" \
  "Reference-only ReceiptPrinterEncoder ${PRINTER_ENCODER_VERSION} (MIT): read for ESC/POS, StarLine and StarPRNT encoding semantics. Never a dependency."

require_version at-point-of-sale ReceiptPrinterEncoder . "${PRINTER_ENCODER_VERSION}"

# Reference-only. QR-Code-generator (MIT) is read for ISO/IEC 18004 QR matrix encoding semantics
# and test vectors, and is never imported.
QR_CODE_GENERATOR_VERSION="1.8.0"

QR_CODE_GENERATOR_REF="v${QR_CODE_GENERATOR_VERSION}"

require_tag nayuki QR-Code-generator https://github.com/nayuki/QR-Code-generator.git "${QR_CODE_GENERATOR_REF}"

clone_source nayuki QR-Code-generator https://github.com/nayuki/QR-Code-generator.git "${QR_CODE_GENERATOR_REF}" \
  "Reference-only QR-Code-generator ${QR_CODE_GENERATOR_VERSION} (MIT): read for ISO/IEC 18004 QR matrix encoding semantics and test vectors. Never a dependency."

# Reference-only. JsBarcode (MIT) is read for 1D barcode encoding semantics (CODE128, EAN, UPC,
# CODE39, ITF14) and test vectors, and is never imported.
JSBARCODE_VERSION="3.12.3"

JSBARCODE_REF="v${JSBARCODE_VERSION}"

require_tag lindell JsBarcode https://github.com/lindell/JsBarcode.git "${JSBARCODE_REF}"

clone_source lindell JsBarcode https://github.com/lindell/JsBarcode.git "${JSBARCODE_REF}" \
  "Reference-only JsBarcode ${JSBARCODE_VERSION} (MIT): read for 1D barcode encoding semantics and test suites. Never a dependency."

require_version lindell JsBarcode . "${JSBARCODE_VERSION}"

# Reference-only. python-escpos (MIT) is read for battle-tested ESC/POS and vendor-specific
# printer behavior, device profiles, and command coverage, and is never imported.
PYTHON_ESCPOS_VERSION="3.1"

PYTHON_ESCPOS_REF="v${PYTHON_ESCPOS_VERSION}"

require_tag python-escpos python-escpos https://github.com/python-escpos/python-escpos.git "${PYTHON_ESCPOS_REF}"

clone_source python-escpos python-escpos https://github.com/python-escpos/python-escpos.git "${PYTHON_ESCPOS_REF}" \
  "Reference-only python-escpos ${PYTHON_ESCPOS_VERSION} (MIT): read for battle-tested ESC/POS printer behavior, capabilities, and command coverage. Never a dependency."

echo "done — agent sources under ${PREFIX}"
