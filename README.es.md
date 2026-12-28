<div align="center">

<img src="docs/assets/banner.es.svg" width="100%" alt="AI-OFFICE: terminado significa que los tests pasan">


Un gate de tests y límites estrictos de subagentes para agentes de código. Se cumplen por código, no por pedirlo por favor.

[![CI](https://img.shields.io/github/actions/workflow/status/SOCRAMbt/AI-OFFICE/ci.yml?style=for-the-badge&label=CI)](https://github.com/SOCRAMbt/AI-OFFICE/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ai-office-cli?style=for-the-badge&color=cb3837)](https://www.npmjs.com/package/ai-office-cli)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?style=for-the-badge)](https://nodejs.org)

[Instalación](#instalación) · [Flags](#flags) · [Cómo funciona](#cómo-funciona) · [Hosts](#hosts) · [English](README.md)

<br><br>

<img src="docs/assets/guarantees.es.svg" width="100%" alt="">

</div>

<br>

## Instalación

```bash
claude plugin marketplace add SOCRAMbt/AI-OFFICE
claude plugin install ai-office@ai-office
```

Abre una sesión nueva en tu proyecto y ejecuta:

```text
/ai-office:run --maxagents 2 arregla el test que falla en el checkout
```

## Flags

| Flag | Por defecto | Efecto |
|:---|:---:|:---|
| `--maxagents N` | `2` | Subagentes a la vez. El siguiente se **deniega**. `0` los desactiva. |
| `--maxtotal N` | — | Subagentes en toda la corrida. |
| `--gate "cmd"` | `npm test` | Comando que debe salir con 0 para que Claude pueda terminar. |

Las flags van **antes** de la tarea. También valen `--maxagents2` y `--maxagents=2`.

```text
/ai-office:run --maxagents 1 --maxtotal 3 --gate "pytest -q" arregla el test que falla en el checkout
```

## Cómo funciona

```mermaid
flowchart LR
    A["/ai-office:run"] --> B["Claude trabaja"]
    B --> C{"¿Crear un agente?"}
    C -- "sobre el límite" --> D["Denegado"]
    D --> B
    B --> E{"Gate"}
    E -- "FAIL" --> B
    E -- "PASS" --> F["Terminado + gate.log"]
```

## Qué garantiza y qué no

- Nada se activa hasta que escribes `/ai-office:run`. Las demás sesiones no cambian.
- Tras **3 gates fallidos** Claude queda libre y la corrida se informa como **NOT VERIFIED**.
- Evidencia: `.oficina/artifacts/cc-<sesión>/gate.log`.
- El gate ejecuta tu comando en tu shell. Úsalo solo en proyectos de confianza.
- Un gate en verde prueba que tus tests pasan. No prueba que sean buenos, ni que nadie los haya editado. Revisa el diff.

## Hosts

| Host | Estado | Instalación |
|:---|:---|:---|
| **Claude Code** | Gate y límites verificados en vivo | [Arriba](#instalación) |
| **OpenCode** | Plugin y tools cargan; falta verificar una corrida con gates | [Guía](#opencode) |
| **Codex** | Beta, sin verificar en vivo | `npx ai-office-cli install --platform codex` |
| **Antigravity** | Beta, sin verificar en vivo | `npx ai-office-cli install --platform antigravity` |

### OpenCode

```bash
npx ai-office-cli install --platform opencode
cd ~/.config/opencode
npm install ai-office-core ai-office-host-opencode @opencode/plugin
```

Reinicia OpenCode y pide: *"Usa las tools de oficina para planificar y ejecutar: agregar validación de inputs"*.

### Cualquier otro agente (solo instrucciones, nada se impone)

```bash
npx skills add SOCRAMbt/AI-OFFICE --skill proof-of-done
```

## Problemas frecuentes

- **No aparece `/ai-office:run`:** ejecuta `claude plugin list` y abre una sesión nueva.
- **"No test command found":** agrega un script `test` de npm o usa `--gate`.
- **Desinstalar:** `claude plugin uninstall ai-office@ai-office`

## Desarrollo

```bash
git clone https://github.com/SOCRAMbt/AI-OFFICE && cd AI-OFFICE
npm ci && npm run build && npm test
```

[Contribuir](CONTRIBUTING.md) · [Seguridad](SECURITY.md) · [Arquitectura](docs/ARCHITECTURE.md) · [Cambios](CHANGELOG.md) · MIT

<details>
<summary>Datos del proyecto</summary>

<!-- BEGIN GENERATED: facts -->
| | |
|---|---|
| **Paquete** | `ai-office` v5.3.0 |
| **Tools** | 18 |
| **Hooks** | 7 |
| **API de plugin** | `@opencode/plugin@2.3.2` |
| **Node** | >=22 |
| **Catálogo** | 258 agentes resolubles en 18 divisiones |
| **Divisiones** | academic, design, engineering, finance, game-development, gis, healthcare, marketing, paid-media, product, project-management, research, sales, spatial-computing, specialized, strategy, support, testing |
<!-- Catalog source: agency-agents @ 4e3ac3c -->
<!-- END GENERATED: facts -->

</details>
