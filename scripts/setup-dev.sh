#!/usr/bin/env bash
# Prepara o ambiente de desenvolvimento do app desktop (Tauri v2). Idempotente.
set -euo pipefail
cd "$(dirname "$0")/.."

info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33maviso:\033[0m %s\n' "$*"; }

SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"

if [ "$(uname -s)" = "Darwin" ]; then
  info "macOS detectado."
  if ! xcode-select -p >/dev/null 2>&1; then
    info "Instalando as Command Line Tools (siga a janela que abrir)..."
    xcode-select --install || true
    warn "Termine a instalação das Command Line Tools e rode este script de novo."
    exit 1
  fi
else
  . /etc/os-release
  ids=" ${ID:-} ${ID_LIKE:-} "
  case "$ids" in
    *" debian "*|*" ubuntu "*)
      info "Debian/Ubuntu e derivados: instalando pacotes com apt..."
      $SUDO apt-get update
      $SUDO apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
        libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev ;;
    *" arch "*)
      info "Arch e derivados: instalando pacotes com pacman..."
      $SUDO pacman -S --needed --noconfirm webkit2gtk-4.1 base-devel curl wget file openssl \
        appmenu-gtk-module libappindicator-gtk3 librsvg xdotool ;;
    *" fedora "*|*" rhel "*)
      info "Fedora: instalando pacotes com dnf..."
      $SUDO dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
        libappindicator-gtk3-devel librsvg2-devel libxdo-devel
      $SUDO dnf group install -y c-development ;;
    *)
      warn "Distribuição não reconhecida (${ID:-?}). Instale manualmente os pré-requisitos: https://tauri.app/start/prerequisites/" ;;
  esac
fi

if ! command -v cargo >/dev/null 2>&1; then
  if [ -x "$HOME/.cargo/bin/cargo" ]; then
    export PATH="$HOME/.cargo/bin:$PATH"
  else
    info "Instalando Rust (rustup)..."
    curl https://sh.rustup.rs -sSf | sh -s -- -y
    export PATH="$HOME/.cargo/bin:$PATH"
  fi
else
  info "Rust já instalado ($(cargo --version))."
fi

if command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; then
  info "Node $(node -v) ok."
else
  warn "Node 22 ou mais novo não encontrado. Instale em https://nodejs.org/ (ou via nvm: https://github.com/nvm-sh/nvm) e rode de novo."
  exit 1
fi

info "Instalando dependências do npm..."
npm install
(cd server && npm install)

info "Pronto. Rode: npm run tauri dev"
