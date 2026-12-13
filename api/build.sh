#!/usr/bin/env bash
# Build api/dist/lambda.zip for the python3.13 arm64 Lambda runtime. Terraform deploys this zip.
# Runtime dependencies come from uv.lock; boto3 is left out (the Lambda runtime provides it).
set -euo pipefail
cd "$(dirname "$0")"

BUILD=build/lambda
rm -rf build dist
mkdir -p "$BUILD" dist

echo "==> exporting locked runtime dependencies"
uv export --frozen --no-dev --no-emit-project --no-hashes --format requirements-txt -o build/requirements.txt >/dev/null

# manylinux_2_28: Pillow ships no manylinux2014 wheel for CPython 3.13. The python3.13 Lambda runtime is Amazon
# Linux 2023 (glibc 2.34), so every 2_28 (and older) wheel runs there.
echo "==> installing for Linux arm64 / CPython 3.13 (binary wheels only)"
uv pip install \
  --quiet \
  --python-platform aarch64-manylinux_2_28 \
  --python-version 3.13 \
  --only-binary=:all: \
  --no-deps \
  --target "$BUILD" \
  -r build/requirements.txt

echo "==> adding the app"
cp -R src/home_api "$BUILD/"
find "$BUILD" -name '__pycache__' -type d -prune -exec rm -rf {} +

echo "==> zipping"
# Fixed timestamps so an unchanged build gives an unchanged zip hash (no needless Lambda updates).
find "$BUILD" -exec touch -t 202601010000 {} +
(cd "$BUILD" && find . -type f | LC_ALL=C sort | zip -q -X -D ../../dist/lambda.zip -@)

ls -lh dist/lambda.zip
