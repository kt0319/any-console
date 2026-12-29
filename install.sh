#!/usr/bin/env bash
# any-console のバイナリ配布インストーラ。
#
# GitHub Releases から自分の OS/arch 向けの tarball を取得し、
# ~/.any-console へ展開する（Rust/cargo/Node/npm/Python venv の事前準備は不要。
# 実行時に git・tmux のみが必要）。
#
# 使い方:
#   curl -fsSL https://raw.githubusercontent.com/kt0319/any-console/main/install.sh | bash
#
# 冪等: 既存の ~/.any-console に対して再実行すると、data/・config.json・certs/
# には一切触れずバイナリ・スクリプト・agent_manifests のみを最新版へ差し替える
# （= アップデート導線もこのスクリプトの再実行に一本化している。
# `./any-console update` もバイナリ配布モードでは内部的にこのスクリプトを
# 再実行する）。サービスが既に登録済みなら（=更新シナリオ）反映のため
# 自動で再起動する。
#
# 新規インストールでは、使うポートを1回聞き、続けてサービスの登録と起動まで進んで、
# ブラウザで初回設定を開く。ANY_CONSOLE_NO_SERVICE=1 を付けると登録しない。登録しない条件は
# should_register_service にまとめてある。
set -euo pipefail

REPO="kt0319/any-console"
INSTALL_DIR="${ANY_CONSOLE_INSTALL_DIR:-$HOME/.any-console}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

info() { echo -e "${GREEN}$1${NC}"; }
warn() { echo -e "${YELLOW}$1${NC}"; }
error() { echo -e "${RED}Error: $1${NC}" >&2; exit 1; }

detect_target() {
  local os arch
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os" in
    Linux) os="unknown-linux-gnu" ;;
    Darwin) os="apple-darwin" ;;
    *) error "Unsupported OS: $os (any-console supports Linux and macOS)" ;;
  esac
  case "$arch" in
    x86_64|amd64) arch="x86_64" ;;
    aarch64|arm64) arch="aarch64" ;;
    *) error "Unsupported architecture: $arch" ;;
  esac
  echo "${arch}-${os}"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || error "$1 is required but not found. Please install it first."
}

require_runtime_cmds() {
  local missing=() cmd hint="sudo apt-get install -y"
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null 2>&1 || missing+=("$cmd")
  done
  [ ${#missing[@]} -eq 0 ] && return
  [ "$(uname -s)" = "Darwin" ] && hint="brew install"
  error "Missing commands: ${missing[*]}. Install them first (e.g. $hint ${missing[*]}), then re-run this installer."
}

sha256_of_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    error "Neither sha256sum nor shasum found — cannot verify checksum"
  fi
}

verify_checksum() {
  local file="$1" checksum_file="$2" expected actual
  expected="$(awk '{print $1}' "$checksum_file")"
  [ -n "$expected" ] || error "Checksum file is empty or malformed: $checksum_file"
  actual="$(sha256_of_file "$file")"
  if [ "$expected" != "$actual" ]; then
    error "Checksum mismatch for $(basename "$file"): expected $expected, got $actual"
  fi
  info "Checksum verified"
}

# 一時パスへコピーしてから rename する（同一ファイルシステム内の mv は
# atomic）。ダウンロード直後の展開物から INSTALL_DIR へ反映する際、コピー
# 途中でプロセスが落ちても INSTALL_DIR 側の既存ファイルが破損した状態で
# 中途半端に残らないようにするため。
atomic_install_file() {
  local src="$1" dest="$2" tmp
  tmp="${dest}.new.$$"
  cp "$src" "$tmp"
  mv "$tmp" "$dest"
}

atomic_install_dir() {
  local src="$1" dest="$2" tmp old
  tmp="${dest}.new.$$"
  rm -rf "$tmp"
  cp -R "$src" "$tmp"
  old="${dest}.old.$$"
  if [ -d "$dest" ]; then
    mv "$dest" "$old"
  fi
  mv "$tmp" "$dest"
  [ -d "$old" ] && rm -rf "$old"
  return 0
}

# curl | bash では標準入力がパイプなので、人が見ている端末があるかは /dev/tty で確かめる。
has_terminal() {
  [ "${CI:-}" != "true" ] && (: < /dev/tty) 2>/dev/null
}

# このスクリプトは main から、本体はリリースから配られるため、本体が対応していないことがある。
release_supports() {
  case "$(./any-console help)" in *"$1"*) return 0 ;; esac
  return 1
}

# サービスの登録まで進めるか（$1 は、置き換える前に入っていた版。新規なら空）。
should_register_service() {
  # 更新では、サービスを使わずに動かしている人の分を勝手に登録しない。
  [ -z "$1" ] || return 1
  [ -z "${ANY_CONSOLE_NO_SERVICE:-}" ] && has_terminal || return 1
  # 別の場所（ソースなど）から登録済みのサービスを、置き換えない。
  ! ./any-console is-registered 2>/dev/null || return 1
  release_supports --register-service
}

print_setup_command() {
  echo ""
  echo "  cd $INSTALL_DIR && ./any-console setup"
}

print_run_command() {
  echo ""
  echo "Or start it without a service (then run './any-console open' in another terminal):"
  echo ""
  echo "  cd $INSTALL_DIR && ./any-console run"
}

print_next_command() {
  echo "To finish setup and start any-console as a background service, run:"
  print_setup_command
  [ -z "${ANY_CONSOLE_NO_SERVICE:-}" ] || print_run_command
}

main() {
  require_cmd curl
  require_cmd tar
  # git・tmux は setup でも確認するが、配置後に失敗すると再実行が「already up to date」で
  # 終わり setup へ進めないため、配置前に止める。
  require_runtime_cmds git tmux

  local target
  target="$(detect_target)"
  info "Detected platform: $target"

  local tag
  if [ -n "${ANY_CONSOLE_VERSION:-}" ]; then
    tag="$ANY_CONSOLE_VERSION"
  else
    info "Looking up the latest release..."
    tag="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | grep -o '"tag_name": *"[^"]*"' | head -1 | cut -d'"' -f4)"
    [ -n "$tag" ] || error "Could not determine the latest release tag. Check https://github.com/$REPO/releases"
  fi

  local current_version=""
  [ -f "$INSTALL_DIR/VERSION" ] && current_version="$(cat "$INSTALL_DIR/VERSION")"
  # 新規導入が setup の途中で中断されていたら、新規としてやり直す。中断のあとに自分で setup や run を
  # 実行した人（トークンがある）は、導入済みとして扱う。
  local setup_pending="$INSTALL_DIR/.setup-pending"
  if [ -f "$setup_pending" ] && [ ! -f "${ANY_CONSOLE_DATA_DIR:-$INSTALL_DIR/data}/auth.json" ]; then
    info "The previous installation was interrupted, so it starts over."
    current_version=""
  fi
  if [ "$current_version" = "$tag" ] && [ "${ANY_CONSOLE_FORCE:-}" != "1" ]; then
    info "any-console is already up to date ($tag)"
    if ! (cd "$INSTALL_DIR" && ./any-console is-registered) 2>/dev/null; then
      print_next_command
    fi
    return
  fi
  info "Installing any-console $tag${current_version:+ (currently $current_version)}"

  local asset="any-console-${tag}-${target}.tar.gz"
  local url="https://github.com/$REPO/releases/download/$tag/$asset"
  local checksum_url="${url}.sha256"
  # EXIT トラップは main を抜けた後に走るため、local にすると未定義変数エラーになる。
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT

  info "Downloading $asset..."
  curl -fsSL -o "$tmp_dir/$asset" "$url" || error "Download failed: $url"
  info "Downloading checksum..."
  curl -fsSL -o "$tmp_dir/$asset.sha256" "$checksum_url" || error "Checksum download failed: $checksum_url"
  verify_checksum "$tmp_dir/$asset" "$tmp_dir/$asset.sha256"

  info "Extracting..."
  tar xzf "$tmp_dir/$asset" -C "$tmp_dir"
  local stage="$tmp_dir/any-console-${tag}-${target}"
  [ -d "$stage" ] || error "Unexpected archive layout (missing $stage)"

  mkdir -p "$INSTALL_DIR"
  [ -n "$current_version" ] || touch "$setup_pending"
  # data/・config.json・certs/ には一切触れず、配布物のみを差し替える。
  atomic_install_file "$stage/any-console-server" "$INSTALL_DIR/any-console-server"
  atomic_install_file "$stage/any-console" "$INSTALL_DIR/any-console"
  atomic_install_file "$stage/VERSION" "$INSTALL_DIR/VERSION"
  atomic_install_dir "$stage/agent_manifests" "$INSTALL_DIR/agent_manifests"
  # scripts/（Claude Code hooks 用）は同梱を始めた版から入る。古い tarball
  # には無いため存在チェック付きで反映する。
  if [ -d "$stage/scripts" ]; then
    atomic_install_dir "$stage/scripts" "$INSTALL_DIR/scripts"
    chmod +x "$INSTALL_DIR/scripts/"*.sh
  fi
  chmod +x "$INSTALL_DIR/any-console-server" "$INSTALL_DIR/any-console"

  info "Installed to $INSTALL_DIR"

  cd "$INSTALL_DIR"
  echo ""
  # 選んだポートは setup が保存するため、サービスを登録しない人にも聞く。
  local port=""
  if [ -z "$current_version" ] && has_terminal && release_supports ask-port; then
    port="$(./any-console ask-port < /dev/tty)"
    echo ""
  fi
  if should_register_service "$current_version"; then
    info "Setting up any-console as a background service..."
    echo "(To install without a service, press Ctrl+C now and set ANY_CONSOLE_NO_SERVICE=1.)"
    # 標準入力には、このスクリプトの残りが流れている。sudo のパスワードは /dev/tty から読まれる。
    if ./any-console setup --register-service ${port:+--port "$port"} < /dev/null; then
      echo ""
      info "=== Install complete ($tag) ==="
      echo "Run ./any-console commands from: $INSTALL_DIR"
    else
      echo ""
      warn "=== Installed ($tag), but any-console is not running as a service yet ==="
      echo "The files are in place. Once the problem above is fixed, continue with:"
      print_setup_command
      print_run_command
    fi
  else
    info "Running non-interactive setup (dependency check, default bind)..."
    ./any-console setup --non-interactive ${port:+--port "$port"}

    echo ""
    if ./any-console is-registered 2>/dev/null; then
      info "Restarting the any-console service to apply the update..."
      if ./any-console restart; then
        info "=== Update complete ($tag) ==="
      else
        warn "Could not restart automatically — run: cd $INSTALL_DIR && ./any-console restart"
      fi
    else
      info "=== Install complete ($tag) ==="
      echo ""
      print_next_command
    fi
  fi
  rm -f "$setup_pending"
  echo ""
  echo "To update later, just re-run this installer (or run './any-console update'):"
  echo ""
  echo "  curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | bash"
}

main "$@"
