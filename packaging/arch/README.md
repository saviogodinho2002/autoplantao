# AutoPlantão no Arch Linux (e derivados)

O PKGBUILD empacota o `.deb` do release (extrai o `data.tar.*`).

```bash
cd packaging/arch
DEB_FILE=/caminho/para/AutoPlantao_0.1.0_amd64.deb makepkg -si
```

Sem `DEB_FILE`, baixa o `.deb` do release no GitHub (`PKGVER=0.1.0 makepkg -si`). No aarch64 use o `.deb` arm64.
