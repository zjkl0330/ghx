#!/usr/bin/env bash
# 下载目录账本（DownloadStore）的真跑测试。
#
# 只碰 java.io，不需要模拟器：建一个临时目录，摆上成品 / 半截 / 账本，
# 断言「删该删的、留下正在写的」。跑完自动清掉临时目录。
#
#   bash scripts/test-dlstore.sh
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/javac" ]; then
  JAVAC="$JAVA_HOME/bin/javac"
  JAVA="$JAVA_HOME/bin/java"
else
  JAVAC="$(command -v javac)"
  JAVA="$(command -v java)"
fi

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

"$JAVAC" -encoding UTF-8 -d "$OUT" \
  android/app/src/main/java/dev/zjkl/ghx/DownloadStore.java \
  android/test-jvm/dev/zjkl/ghx/DownloadStoreTest.java

"$JAVA" -cp "$OUT" dev.zjkl.ghx.DownloadStoreTest
