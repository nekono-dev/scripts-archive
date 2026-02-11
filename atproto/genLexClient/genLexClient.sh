#!/usr/bin/env bash
# Generate lexicon client code
# NO external dependencies (Cloudflare Workers compatible)

set -euo pipefail

OUTPUT_DIR="${1:-./src/client/atproto}"

echo "Generating lexicon code..."

npx tsx ./genLexClient "$OUTPUT_DIR" \
  ./lexicons/com/example/* \

echo "✅ Lexicon generation completed!"
