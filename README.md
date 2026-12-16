# Potlyfy Desktop

Cliente desktop personalizado do YouTube Music com visual **One UI + Liquid Glass**, cores dinâmicas da capa, **Liquid Wave**, seletor **Capa / Clipe**, controle de volume vertical linear de 1%, barra lateral redimensionável com capas reais persistentes e painel de aparência (`Ctrl+Shift+P`).

## Instalação rápida (1 comando no CMD)

Abra o **Prompt de Comando (CMD)** ou **PowerShell** no Windows 10/11 e cole:

```cmd
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/Potoly/potlyfy-desktop/main/install.ps1 | iex"
```

O instalador automaticamente:
1. Baixa o pacote oficial do **Potlyfy Desktop** para `%LOCALAPPDATA%\Potlyfy-Desktop`.
2. Aplica o tema, os scripts, o volume linear de 1% e desativa plugins conflitantes em `%APPDATA%\YouTube Music\config.json` (sem apagar seu login caso já use).
3. Cria os atalhos **Potlyfy** na Área de Trabalho e no Menu Iniciar com o ícone personalizado.
4. Abre o aplicativo pronto para uso.
