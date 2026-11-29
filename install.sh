#!/bin/sh
# Install maggi-cl from a prebuilt release binary: macOS, Linux, or Windows (Git Bash).
#
#   curl -fsSL https://raw.githubusercontent.com/Ajaypranav25/maggi-cl/main/install.sh | sh
#
# Options (pass them after `sh -s --` when piping):
#   --version X.Y.Z   install that release instead of the latest
#   --dir DIR         install into DIR (default: ~/.local/bin)
#   --to FILE         write the binary to exactly FILE (the plugin launcher uses this)
#   --no-skill        skip the Claude Code skill (~/.claude/skills/maggi-cl/SKILL.md)
#   --quiet           print errors only
#
# Everything runs inside main(), called on the last line: if the download that
# feeds `| sh` is cut short, the shell never reaches that call and runs nothing.
set -eu

repo="Ajaypranav25/maggi-cl"

die() { echo "maggi-cl install: $*" >&2; exit 1; }
say() { if [ "$quiet" = 0 ]; then echo "$*" >&2; fi; }

main() {
  version="" dir="" to="" skill=1 quiet=0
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
    # Windows on Arm runs the x64 build under emulation. maggi-cl uses %USERPROFILE% as home.
    asset=maggi-cl-windows-x64.zip exe=.exe
    home=$(cygpath -u "${USERPROFILE:-${HOME:-}}" 2>/dev/null || echo "${HOME:-}")
  else
    asset=maggi-cl-$os-$arch.gz exe=''
    home=${HOME:-}
  fi
  [ -n "$home" ] || [ -n "$to" ] || [ -n "$dir" ] || die "HOME is not set; pass --dir DIR"

  if [ -n "$version" ]; then
    base="https://github.com/$repo/releases/download/v$version"
  else
    base="https://github.com/$repo/releases/latest/download"
  fi
  explicit_to=$to
  [ -n "$to" ] || to="${dir:-$home/.local/bin}/maggi-cl$exe"

  if command -v curl >/dev/null 2>&1; then
    fetch() { curl -fsSL --retry 2 -o "$2" "$1"; }
  elif command -v wget >/dev/null 2>&1; then
    fetch() { wget -q -O "$2" "$1"; }
  else
    die "needs curl or wget"
  fi

  tmp=$(mktemp -d 2>/dev/null || mktemp -d -t maggi-cl)
  staged="$tmp/none"
  trap 'rm -rf "$tmp"; rm -f "$staged"' EXIT
  trap 'rm -rf "$tmp"; rm -f "$staged"; exit 130' INT TERM

  say "maggi-cl: downloading $asset${version:+ v$version} from github.com/$repo"
  fetch "$base/$asset" "$tmp/$asset" || die "download failed: $base/$asset"
  fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || die "download failed: $base/SHA256SUMS"
  want=$(awk -v a="$asset" '$2 == a || $2 == "*" a { print $1 }' "$tmp/SHA256SUMS")
  if [ -z "$want" ] || [ "$want" != "$(sha256 "$tmp/$asset")" ]; then
    die "checksum mismatch for $asset; not installing"
  fi

  bin="$tmp/maggi-cl$exe"
  if [ "$os" = windows ]; then unzip -p "$tmp/$asset" maggi-cl.exe > "$bin"; else gunzip -c "$tmp/$asset" > "$bin"; fi
  chmod +x "$bin"
  # Prove the binary runs here before touching an existing install.
  installed=$("$bin" --version 2>/dev/null) ||
    die "the $asset binary does not run on this machine (on Alpine or other musl systems, build from source: https://github.com/$repo#from-source); nothing was changed"

  # Stage next to the target, then rename: a same-directory rename replaces the file
  # atomically, even while an older maggi-cl is running.
  dest=$(dirname -- "$to")
  mkdir -p "$dest"
  staged="$dest/.maggi-cl-new-$$$exe"
  cp "$bin" "$staged" || die "could not write to $dest"
  chmod +x "$staged"
  if [ "$os" = windows ] && [ -e "$to" ]; then
    # Windows cannot replace a running .exe, but it can rename one out of the way.
    rm -f "$to.old" 2>/dev/null || true
    mv -f "$to" "$to.old" 2>/dev/null || true
  fi
  mv -f "$staged" "$to" || die "could not write $to"
  rm -f "$to.old" 2>/dev/null || true
  say "maggi-cl: installed $installed at $to"

  if [ "$skill" = 1 ]; then
    skills="${CLAUDE_CONFIG_DIR:-$home/.claude}/skills/maggi-cl"
    if fetch "https://raw.githubusercontent.com/$repo/v${installed##* }/skills/maggi-cl/SKILL.md" "$tmp/SKILL.md"; then
      mkdir -p "$skills" && mv -f "$tmp/SKILL.md" "$skills/SKILL.md"
      say "maggi-cl: installed the Claude Code skill at $skills/SKILL.md"
    else
      say "maggi-cl: could not fetch the skill file; the CLI works without it"
    fi
  fi

  if [ -z "$explicit_to" ]; then
    case ":$PATH:" in
      *":$dest:"*) ;;
      *) say "maggi-cl: $dest is not on your PATH; add it, e.g. export PATH=\"$dest:\$PATH\"" ;;
    esac
    say "next: run 'maggi-cl index', then 'maggi-cl brief' inside a repo you have used Claude Code in"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

main "$@"
