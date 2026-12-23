#!/usr/bin/env bash
# 可重复、幂等的用户级安装器：构建当前仓库，先拍快照，再原子替换 PREFIX。
#
#   tools/install-local.sh                    # 安装/更新到 ~/.local/opt/linuxqq-wayland-fix
#   tools/install-local.sh --rollback         # 回滚到最近一次安装前的快照
#   tools/install-local.sh --rollback <目录>  # 回滚到指定快照
#   PREFIX=/some/prefix tools/install-local.sh
#
# 只动 PREFIX、PREFIX 的备份目录和仓库构建产物；
# 不修改 ~/.local/bin 下的启动包装器，不写 ~/.config/QQ。
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="${PREFIX:-$HOME/.local/opt/linuxqq-wayland-fix}"
PREFIX="${PREFIX%/}"
PARENT="$(dirname "$PREFIX")"
STAMP="$(date +%Y%m%d-%H%M%S)"
STAGE=""
TMP_PREFIX=""
HAD_PREFIX=0
REPLACED=0
INSTALL_OK=0
BACKUP=""

log() { echo "== $* =="; }
die() { echo "错误：$*" >&2; exit 1; }

cleanup() {
    [[ -n "$STAGE" && -e "$STAGE" ]] && rm -rf "$STAGE"
}

finish_on_exit() {
    if [[ "$REPLACED" == 1 && "$INSTALL_OK" != 1 ]]; then
        if [[ "$HAD_PREFIX" == 1 && -d "$BACKUP" ]]; then
            echo "安装未完成，已恢复安装前目录：$PREFIX" >&2
            rm -rf "$PREFIX"
            mv "$BACKUP" "$PREFIX"
        elif [[ "$HAD_PREFIX" == 0 ]]; then
            rm -rf "$PREFIX"
        fi
    fi
    cleanup
}
trap finish_on_exit EXIT

rollback() {
    local snap="${1:-}"
    if [[ -z "$snap" ]]; then
        snap="$(find "$PARENT" -maxdepth 1 -type d -name "$(basename "$PREFIX").rollback-*" -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -1 | cut -d' ' -f2-)"
    fi
    [[ -n "$snap" && -d "$snap" ]] || die "找不到快照${1:+：$1}"
    log "回滚：$snap -> $PREFIX"
    TMP_PREFIX="$PREFIX.failed-$STAMP"
    if [[ -e "$PREFIX" ]]; then mv "$PREFIX" "$TMP_PREFIX"; fi
    if ! mv "$snap" "$PREFIX"; then
        [[ -e "$TMP_PREFIX" ]] && mv "$TMP_PREFIX" "$PREFIX"
        die "回滚失败，原目录已还原"
    fi
    "$PREFIX/bin/linuxqq-wayland-fix" --version
    echo "回滚完成；原目录保留在 $TMP_PREFIX"
}

if [[ "${1:-}" == "--rollback" ]]; then
    rollback "${2:-}"
    exit 0
fi

[[ -d "$REPO/.git" ]] || die "不在仓库里：$REPO"

# 包管理器所有权检查：PREFIX 下的文件如果是 pacman 包的，就直接停下，不要覆盖。
if command -v pacman >/dev/null 2>&1 && [[ -e "$PREFIX/bin/linuxqq-wayland-fix" ]]; then
    owner="$(pacman -Qoq "$PREFIX/bin/linuxqq-wayland-fix" 2>/dev/null || true)"
    [[ -z "$owner" ]] || die "$PREFIX/bin/linuxqq-wayland-fix 属于 pacman 包 $owner，不能用用户级安装覆盖"
fi

# PATH 检查：提醒最终命中的是哪个命令。
resolved="$(command -v linuxqq-wayland-fix || true)"
if [[ -n "$resolved" && "$resolved" != "$HOME/.local/bin/linuxqq-wayland-fix" ]]; then
    echo "提醒：PATH 里先命中的是 $resolved，确认它最终会调用 $PREFIX/bin/linuxqq-wayland-fix" >&2
fi

log "构建"
# 版本号变了的时候 Makefile 不一定知道要重生成启动器，先 clean 保证版本一致。
make -C "$REPO" clean >/dev/null
make -C "$REPO" -j"$(nproc 2>/dev/null || echo 2)" PREFIX="$PREFIX" all
VERSION="$(make -C "$REPO" --no-print-directory print-version)"
echo "版本：$VERSION"

log "在临时根目录暂存安装内容"
mkdir -p "$PARENT"
STAGE="$(mktemp -d "$PARENT/.linuxqq-wayland-fix-stage.XXXXXX")"
make -C "$REPO" PREFIX="$PREFIX" DESTDIR="$STAGE" install
STAGED_ROOT="$STAGE$PREFIX"
[[ -d "$STAGED_ROOT" ]] || die "暂存目录里没找到安装结果：$STAGED_ROOT"

# 写入安装清单（在暂存目录里算，安装后再复核一次）。
mkdir -p "$STAGED_ROOT/share/linuxqq-wayland-fix"
MANIFEST="$STAGED_ROOT/share/linuxqq-wayland-fix/install-manifest.txt"
{
    echo "installed_at=$(date -Is)"
    echo "source_repo=$REPO"
    echo "source_commit=$(git -C "$REPO" rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "source_dirty_files=$(git -C "$REPO" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
    echo "version=$VERSION"
    echo "prefix=$PREFIX"
    echo "---files---"
    (cd "$STAGED_ROOT" && find . -type f ! -path './share/linuxqq-wayland-fix/install-manifest.txt' -print0 | sort -z | xargs -0 sha256sum)
} > "$MANIFEST"

# 保留安装前快照。
if [[ -e "$PREFIX" ]]; then
    HAD_PREFIX=1
    BACKUP="$PREFIX.rollback-$STAMP"
    [[ ! -e "$BACKUP" ]] || die "备份目录已存在：$BACKUP"
    log "保存安装前快照到 $BACKUP"
    cp -a "$PREFIX" "$BACKUP"
fi

log "替换 $PREFIX"
mkdir -p "$PARENT"
REPLACED=1
[[ ! -e "$PREFIX" ]] || mv "$PREFIX" "$PREFIX.old-$STAMP"
if ! mv "$STAGED_ROOT" "$PREFIX"; then
    [[ -e "$PREFIX.old-$STAMP" ]] && mv "$PREFIX.old-$STAMP" "$PREFIX"
    die "替换安装目录失败"
fi
rm -rf "$PREFIX.old-$STAMP"
STAGE=""

log "校验"
"$PREFIX/bin/linuxqq-wayland-fix" --version | grep -q "linuxqq-wayland-fix $VERSION$" ||
    die "安装后的 --version 与构建版本不一致"
bash -n "$PREFIX/bin/linuxqq-wayland-fix"
grep -q "LIBDIR=\"$PREFIX/lib/linuxqq-wayland-fix\"" "$PREFIX/bin/linuxqq-wayland-fix" ||
    die "启动器里的 LIBDIR 不对"
for f in \
    lib/linuxqq-wayland-fix/libqq-inject.so \
    lib/linuxqq-wayland-fix/inject/main.cjs \
    lib/linuxqq-wayland-fix/inject/store.cjs \
    lib/linuxqq-wayland-fix/inject/store-core.cjs \
    lib/linuxqq-wayland-fix/inject/store-renderer.js \
    lib/linuxqq-wayland-fix/inject/litelloader.cjs \
    lib/linuxqq-wayland-fix/inject/ll-preload-api.js \
    lib/linuxqq-wayland-fix/inject/ll-preload-module.js \
    lib/linuxqq-wayland-fix/inject/ll-renderer-bootstrap.js \
    lib/linuxqq-wayland-fix/store/index.json \
    lib/linuxqq-wayland-fix/store/packages/mint-scroll-1.0.0.tar.gz \
    lib/linuxqq-wayland-fix/store/packages/demo-badge-1.0.0.tar.gz; do
    test -r "$PREFIX/$f" || die "缺少安装文件：$f"
done
# 安装内容与暂存清单逐文件比对
INSTALLED_MANIFEST="$PREFIX/share/linuxqq-wayland-fix/install-manifest.txt"
if ! diff -u <(sed -n '/^---files---$/,$p' "$INSTALLED_MANIFEST" | tail -n +2) \
    <(cd "$PREFIX" && find . -type f ! -path './share/linuxqq-wayland-fix/install-manifest.txt' -print0 | sort -z | xargs -0 sha256sum) >/dev/null; then
    die "安装文件校验和与暂存清单不一致"
fi
if [[ -f "$BACKUP/share/linuxqq-wayland-fix/install-manifest.txt" ]]; then
    echo "回滚快照：$BACKUP"
fi
echo "PATH 命中的命令：$(command -v linuxqq-wayland-fix || echo 未找到)"
echo "安装完成：$PREFIX（版本 $VERSION）"
INSTALL_OK=1
