#!/usr/bin/env bash
# Gera .deb, .rpm e AppImage dentro do Docker, sem instalar nada na máquina.
set -euo pipefail
cd "$(dirname "$0")/.."

IMG=autoplantao-build-linux
docker build -t "$IMG" -f packaging/docker/Dockerfile.build-linux packaging/docker

mkdir -p src-tauri/target node_modules server/node_modules
docker run --rm \
  -v "$PWD":/app \
  -v autoplantao-cargo-registry:/usr/local/cargo/registry \
  -v autoplantao-cargo-git:/usr/local/cargo/git \
  -v autoplantao-target:/app/src-tauri/target \
  -v autoplantao-node-modules:/app/node_modules \
  -v autoplantao-server-node-modules:/app/server/node_modules \
  -e CI=true -e APPIMAGE_EXTRACT_AND_RUN=1 -e NO_STRIP=true \
  "$IMG" bash -c '
    set -euo pipefail
    copy() {
      # copia o resultado do volume nomeado para o projeto e acerta o dono
      # só os pacotes (a pasta AppDir tem links que o cp não copia por cima)
      rm -rf /app/dist-linux/bundle
      shopt -s nullglob
      for kind in deb rpm appimage; do
        mkdir -p /app/dist-linux/bundle/$kind
        for f in /app/src-tauri/target/release/bundle/$kind/*.{deb,rpm,AppImage}; do cp "$f" /app/dist-linux/bundle/$kind/; done
      done
      chown -R '"$(id -u):$(id -g)"' /app/dist-linux /app/dist /app/src-tauri/binaries /app/src-tauri/sidecar /app/.cache 2>/dev/null || true
    }
    npm ci && (cd server && npm ci)
    # o target fica num volume entre builds: pacotes e AppDir antigos sujam o resultado
    rm -rf /app/src-tauri/target/release/bundle
    npx tauri build --bundles deb,rpm
    copy
    # AppImage à parte (reaproveita o binário): se o linuxdeploy falhar, deb e rpm já estão salvos.
    if npx tauri bundle --bundles appimage --verbose; then copy; else echo "AVISO: AppImage falhou (veja acima); .deb e .rpm ok."; fi
  '
echo
echo "Pacotes em: dist-linux/bundle/ (deb, rpm, appimage)"
