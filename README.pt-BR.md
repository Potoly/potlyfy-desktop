# Potlyfy Desktop

[English](README.md) · **Português (BR)**

[![Release](https://img.shields.io/github/v/release/Potoly/potlyfy-desktop?style=flat-square&label=release&color=18181b)](https://github.com/Potoly/potlyfy-desktop/releases/latest)
[![Plataforma](https://img.shields.io/badge/plataforma-Windows%2010%2F11%20x64-18181b?style=flat-square)](#compatibilidade)
[![Licença](https://img.shields.io/github/license/Potoly/potlyfy-desktop?style=flat-square&color=18181b)](LICENSE)

Cliente desktop personalizado do YouTube Music para Windows com visual One UI + Liquid Glass, cores dinâmicas da capa, efeito Liquid Wave, volume linear de 1% e instalador completo.

<p>
  <a href="https://github.com/Potoly/potlyfy-desktop/releases/latest/download/Potlyfy-Setup.exe">
    <img src="https://img.shields.io/badge/Download-Potlyfy--Setup.exe-0f172a?style=for-the-badge&logo=windows&logoColor=white" alt="Baixar Potlyfy-Setup.exe" />
  </a>
</p>

> Prefere a versão portátil? Baixe [`Potlyfy-Desktop-v1.0.0-portable.zip`](https://github.com/Potoly/potlyfy-desktop/releases/latest) na última release.

---

## Funcionalidades

- **Motor de cores dinâmicas (`Potlyfy.user.js`)**: Extrai as cores da capa via canvas (sem CORS) com transição suave de 1,1s.
- **Tema One UI + Liquid Glass (`Potlyfy-2.css`)**: Superfícies translúcidas, cantos arredondados e hierarquia visual limpa no player, navegação e filas.
- **Liquid Wave e seletor Capa / Clipe (`Potlyfy-Player.js`)**: Barra de reprodução aprimorada com alternância rápida entre capa e vídeo.
- **Barra lateral redimensionável (`Potlyfy-Guia.js`)**: Capas reais persistentes e largura ajustável.
- **Volume linear de 1%**: Desativa `exponential-volume` e configura `precise-volume` com passos lineares de 1% e atalhos pelas setas.
- **Painel de aparência**: Acesse a qualquer momento com `Ctrl+Shift+P`.
- **Instalador autocontido**: `Potlyfy-Setup.exe` já inclui Electron, binários, tema e scripts — sem downloads extras durante a instalação.

## Download

| Pacote | Tipo | Recomendado para |
| :--- | :--- | :--- |
| **`Potlyfy-Setup.exe`** | Instalador Windows (x64) | Maioria dos usuários — inclui dependências, atalhos e desinstalador |
| **`Potlyfy-Desktop-v1.0.0-portable.zip`** | ZIP Portátil (x64) | Uso sem instalação |

Todos os arquivos estão disponíveis na aba [Releases](https://github.com/Potoly/potlyfy-desktop/releases/latest).

## Instalação

### Instalador (recomendado)

1. Baixe **`Potlyfy-Setup.exe`** na [última release](https://github.com/Potoly/potlyfy-desktop/releases/latest).
2. Execute `Potlyfy-Setup.exe` (não exige privilégios de administrador).
3. Siga o assistente para instalar em `%LOCALAPPDATA%\Potlyfy-Desktop` e criar os atalhos no Menu Iniciar e na Área de Trabalho.
4. Abra o **Potlyfy** e entre na sua conta do YouTube Music.

### ZIP Portátil

1. Baixe e extraia **`Potlyfy-Desktop-v1.0.0-portable.zip`** em qualquer pasta.
2. Execute `YouTube Music.exe`.
3. Para ativar o tema Potlyfy no modo portátil, aponte `options.themes` em `%APPDATA%\YouTube Music\config.json` para o caminho de `Potlyfy-2.css` extraído (ou execute `installer\configure-potlyfy.ps1 -InstallDir "<pasta-extraida>"`).

### Alternativa: instalação via PowerShell (1 comando)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/Potoly/potlyfy-desktop/main/install.ps1 | iex"
```

## Atualização

1. Baixe o novo **`Potlyfy-Setup.exe`** em [Releases](https://github.com/Potoly/potlyfy-desktop/releases/latest).
2. Execute diretamente por cima da instalação atual.
3. Instâncias abertas são fechadas automaticamente, os arquivos são atualizados no mesmo diretório e seus dados são preservados:
   - `%APPDATA%\YouTube Music` (login, cookies de sessão, cache e preferências) **nunca é apagada**.
   - `%APPDATA%\YouTube Music\config.json` recebe backup em `config.json.potlyfy.bak` antes do ajuste das opções do Potlyfy.
   - Seu idioma, proxy, configurações de bandeja e outros temas personalizados são mantidos.

## Desinstalação

1. Abra **Configurações do Windows → Aplicativos → Aplicativos instalados**.
2. Selecione **Potlyfy Desktop** e clique em **Desinstalar**.

Isso remove `%LOCALAPPDATA%\Potlyfy-Desktop` e os atalhos criados. A pasta `%APPDATA%\YouTube Music` é mantida para preservar sua sessão; remova-a manualmente se desejar uma limpeza completa.

## Estrutura do Repositório

```text
potlyfy-desktop/
├── installer/
│   ├── Potlyfy-Setup.iss       # Script do instalador Inno Setup 6
│   └── configure-potlyfy.ps1   # Mescla e backup de config.json (preserva dados)
├── Potlyfy-2.css               # Tema One UI + Liquid Glass
├── Potlyfy-Guia.js             # Barra lateral e capas persistentes
├── Potlyfy-Player.js           # Recursos do player e Liquid Wave
├── Potlyfy.user.js             # Motor de cores dinâmicas da capa
├── Potlyfy.ico                 # Ícone do aplicativo
├── install.ps1                 # Instalador opcional via PowerShell
└── LICENSE                     # Licença MIT e créditos upstream
```

## Tecnologias

- **Base**: Electron (empacotado via [`th-ch/youtube-music`](https://github.com/th-ch/youtube-music) v3.11.0)
- **Interface e Scripts**: CSS3, JavaScript puro
- **Instalador**: Inno Setup 6, PowerShell

## Compatibilidade

- **Sistema**: Windows 10 / Windows 11 (64-bit / x64)
- **Permissões**: Usuário padrão (instalação em `%LOCALAPPDATA%`)
- **Conta**: Conta YouTube Music (opcional)

## Créditos e Licença

O Potlyfy Desktop é baseado no [`th-ch/youtube-music`](https://github.com/th-ch/youtube-music) (v3.11.0), distribuído sob a licença MIT (incluída em `resources/app/license`).

Os temas, scripts e arquivos do instalador do Potlyfy são distribuídos sob a [Licença MIT](LICENSE) © 2026 Potoly.
