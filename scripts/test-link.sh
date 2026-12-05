#!/usr/bin/env bash
# 外链判定的 JVM 测试。
#
# LinkTarget 不依赖 android.*，所以不需要模拟器：
# 「什么算网页」「什么算应用自己的页面」「地址栏显示哪个主机」全是字符串判断。
# 手表上没有浏览器这件事没法在模拟器里复现，但这部分可以一条条钉死。
#
#   bash scripts/test-link.sh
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
  android/app/src/main/java/dev/zjkl/ghx/LinkTarget.java \
  android/test-jvm/dev/zjkl/ghx/LinkTargetTest.java

"$JAVA" -cp "$OUT" dev.zjkl.ghx.LinkTargetTest
