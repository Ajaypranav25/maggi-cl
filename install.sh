#!/bin/sh
# Install engram from a prebuilt release binary: macOS, Linux, or Windows (Git Bash).
#
#   curl -fsSL https://raw.githubusercontent.com/Ajaypranav25/for_my_claude/main/install.sh | sh
#
# Options (pass them after `sh -s --` when piping):
#   --version X.Y.Z   install that release instead of the latest
#   --dir DIR         install into DIR (default: ~/.local/bin)
#   --to FILE         write the binary to exactly FILE (the plugin launcher uses this)
#   --no-skill        skip the Claude Code skill (~/.claude/skills/engram/SKILL.md)
#   --quiet           print errors only
set -eu

repo="Ajaypranav25/for_my_claude"
version="" dir="" to="" skill=1 quiet=0

die() { echo "engram install: $*" >&2; exit 1; }
say() { if [ "$quiet" = 0 ]; then echo "$*" >&2; fi; }

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || die "--version needs a value"; version=${2#v}; shift 2 ;;
    --dir) [ $# -ge 2 ] || die "--dir needs a value"; dir=$2; shift 2 ;;
    --to) [ $# -ge 2 ] || die "--to needs a value"; to=$2; shift 2 ;;
    --no-skill) skill=0; shift ;;
    --quiet) quiet=1; shift ;;
    *) die "unknown option: $1" ;;
  esac
done

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  MINGW* | MSYS* | CYGWIN*) os=windows ;;
  *) die "no prebuilt binary for $(uname -s); build from source: https://github.com/$repo#from-source" ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) die "no prebuilt binary for $(uname -m); build from source: https://github.com/$repo#from-source" ;;
esac
# An x64 shell under Rosetta on Apple Silicon should still get the native build.
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi

if [ "$os" = windows ]; then
  # Windows on Arm runs the x64 build under emulation. engram uses %USERPROFILE% as home.
  asset=engram-windows-x64.zip exe=.exe
  home=$(cygpath -u "${USERPROFILE:-$HOME}" 2>/dev/null || echo "$HOME")
else
  asset=engram-$os-$arch.gz exe=''
  home=$HOME
fi

if [ -n "$version" ]; then
  base="https://github.com/$repo/releases/download/v$version"
else
  base="https://github.com/$repo/releases/latest/download"
fi
explicit_to=$to
[ -n "$to" ] || to="${dir:-$home/.local/bin}/engram$exe"

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL --retry 2 -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  die "needs curl or wget"
fi
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

tmp=$(mktemp -d 2>/dev/null || mktemp -d -t engram)
trap 'rm -rf "$tmp"' EXIT
trap 'rm -rf "$tmp"; exit 130' INT TERM

say "engram: downloading $asset${version:+ v$version} from github.com/$repo"
fetch "$base/$asset" "$tmp/$asset" || die "download failed: $base/$asset"
fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || die "download failed: $base/SHA256SUMS"
want=$(awk -v a="$asset" '$2 == a || $2 == "*" a { print $1 }' "$tmp/SHA256SUMS")
if [ -z "$want" ] || [ "$want" != "$(sha256 "$tmp/$asset")" ]; then
  die "checksum mismatch for $asset; not installing"
fi

bin="$tmp/engram$exe"
if [ "$os" = windows ]; then unzip -p "$tmp/$asset" engram.exe > "$bin"; else gunzip -c "$tmp/$asset" > "$bin"; fi
chmod +x "$bin"
mkdir -p "$(dirname -- "$to")"
# A running engram.exe on Windows can be renamed but not overwritten.
if [ -e "$to" ]; then mv -f "$to" "$to.old" 2>/dev/null || true; fi
mv -f "$bin" "$to" || die "could not write $to"
rm -f "$to.old" 2>/dev/null || true
installed=$("$to" --version 2>/dev/null) || die "$to was written but does not run on this machine"
say "engram: installed $installed at $to"

if [ "$skill" = 1 ]; then
  skills="${CLAUDE_CONFIG_DIR:-$home/.claude}/skills/engram"
  if fetch "https://raw.githubusercontent.com/$repo/v${installed##* }/skills/engram/SKILL.md" "$tmp/SKILL.md"; then
    mkdir -p "$skills" && mv -f "$tmp/SKILL.md" "$skills/SKILL.md"
    say "engram: installed the Claude Code skill at $skills/SKILL.md"
  else
    say "engram: could not fetch the skill file; the CLI works without it"
  fi
fi

if [ -z "$explicit_to" ]; then
  case ":$PATH:" in
    *":$(dirname -- "$to"):"*) ;;
    *) say "engram: $(dirname -- "$to") is not on your PATH; add it, e.g. export PATH=\"$(dirname -- "$to"):\$PATH\"" ;;
  esac
  say "next: run 'engram index', then 'engram brief' inside a repo you have used Claude Code in"
fi
