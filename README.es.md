<div align="center">

<img src="docs/assets/banner.es.svg" width="100%" alt="AI-OFFICE: terminado significa que los tests pasan">

[![CI](https://img.shields.io/github/actions/workflow/status/SOCRAMbt/AI-OFFICE/ci.yml?style=for-the-badge&label=CI)](https://github.com/SOCRAMbt/AI-OFFICE/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ai-office-cli?style=for-the-badge&color=cb3837)](https://www.npmjs.com/package/ai-office-cli)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?style=for-the-badge)](https://nodejs.org)

### Que tu agente de código demuestre que terminó. Un proyecto, cuatro hosts.

**[Claude Code](#claude-code) · [OpenCode](#opencode) · [Codex](#codex) · [Antigravity](#antigravity)** · [English](README.md)

</div>

## Empieza en 30 segundos (Claude Code)

```bash
claude plugin marketplace add SOCRAMbt/AI-OFFICE
claude plugin install ai-office@ai-office
```

Abre una sesión nueva y escribe `/ai-office:run arregla el test que falla`.

<p align="center"><img src="docs/assets/demo.gif" width="900" alt="Una sesión real: el gate falla, Claude arregla el bug, el gate pasa"><br><sub>Una sesión real de Claude Code, reproducida y resumida.</sub></p>

> **Estado:** Claude Code está verificado en una sesión real. OpenCode carga y falta verificar una corrida completa. Codex y Antigravity son beta. npm todavía publica `5.0.5`, así que los instaladores por `npx` entregan esa versión hasta que salga la `5.3.0`.

<div align="center">

<img src="docs/assets/office.es.svg" width="100%" alt="Dos agentes trabajan en dos escritorios; el tercero no pasa hasta que se libera uno">

<br>

<img src="docs/assets/receipt.es.svg" width="100%" alt="Un recibo que imprime el resultado del gate">

</div>

## Pedirlo no es imponerlo

| | Una regla en el prompt | AI-OFFICE en Claude Code |
|:---|:---|:---|
| "No termines con tests rotos" | El modelo puede olvidarla | Un hook ejecuta el test y bloquea el cierre |
| "Usa máximo 2 agentes" | Es una sugerencia | El tercero se deniega |
| "Muéstrame que funciona" | Un párrafo que dice que sí | `gate.log` con código de salida |
| Cuando no se logra | Puede decir "listo" igual | La corrida dice **NOT VERIFIED** |

## Elige tu host

<img src="docs/assets/hosts.es.svg" width="100%" alt="Claude Code, OpenCode, Codex, Antigravity">

| Capacidad | Claude Code | OpenCode | Codex | Antigravity |
|:---|:---:|:---:|:---:|:---:|
| Se niega a dar por hecho lo no verificado | ✅ al terminar | ✅ al cerrar la card | ➖ | ➖ |
| Limita agentes en paralelo | ✅ | ✅ | ➖ | ➖ |
| Cards, roles y bus de mensajes | ➖ | ✅ | ➖ | ➖ |
| Evidencia guardada en disco | ✅ | ✅ | ➖ | ➖ |
| Verificado en una sesión real | ✅ | ➖ carga | ❌ | ❌ |

✅ se cumple por código · ➖ solo instrucciones o no disponible · ❌ todavía no

---

## Claude Code

**Instalación**

```bash
claude plugin marketplace add SOCRAMbt/AI-OFFICE
claude plugin install ai-office@ai-office
```

**Uso.** Abre una sesión nueva en tu proyecto:

```text
/ai-office:run --maxagents 2 arregla el test que falla en el checkout
```

| Flag | Por defecto | Efecto |
|:---|:---:|:---|
| `--maxagents N` | `2` | Subagentes a la vez. El siguiente se **deniega**. `0` los desactiva. |
| `--maxtotal N` | — | Subagentes en toda la corrida. |
| `--gate "cmd"` | `npm test` | Comando que debe salir con 0 para que Claude pueda terminar. Corta a los 9 minutos. |

Sin `--gate`, tu `package.json` necesita un script `test`; si no, la corrida termina **NOT VERIFIED**. Las flags van **antes** de la tarea. También valen `--maxagents2` y `--maxagents=2`.

```text
/ai-office:run --maxagents 1 --maxtotal 3 --gate "pytest -q" arregla el test que falla en el checkout
```

- Nada se activa hasta que escribes `/ai-office:run`.
- Tras 3 gates fallidos Claude queda libre y la corrida se informa como **NOT VERIFIED**.
- Evidencia: `.oficina/artifacts/cc-<sesión>/gate.log`.
- El gate ejecuta tu comando en tu shell. Úsalo solo en proyectos de confianza.

**Desinstalar**: `claude plugin uninstall ai-office@ai-office`

---

## OpenCode

**Instalación**

```bash
npx ai-office-cli install --platform opencode
cd ~/.config/opencode
npm install ai-office-core ai-office-host-opencode @opencode/plugin
```

**Uso.** Reinicia OpenCode y pide con tus palabras:

```text
Usa las tools de oficina para planificar y ejecutar: agregar validación al formulario de registro.
Limítalo a 2 agentes en paralelo.
```

| Etapa | Tools |
|:---|:---|
| Planificar y asignar | `oficina_plan` `oficina_dispatch` `oficina_spawn` `oficina_assign` `oficina_next` |
| Coordinar | `oficina_brief` `oficina_ficha` `oficina_bus` `oficina_bus_cleanup` `oficina_escalate` |
| Verificar | `oficina_submit` `oficina_evidence` `oficina_gate` `oficina_review` |
| Observar y frenar | `oficina_status` `oficina_board` `oficina_mesa` `oficina_stop` |

- Una card no se cierra sin un gate en verde y evidencia por cada criterio.
- Por defecto hay 2 agentes en paralelo (`maxParallelAgents`).
- El estado y la evidencia viven en `.oficina/`.

**Desinstalar**: borra `~/.config/opencode/plugins/oficina.js` y ejecuta `npm uninstall ai-office-core ai-office-host-opencode @opencode/plugin` en `~/.config/opencode`.

---

## Codex

> **Beta.** Instala y pasa los tests del paquete. Falta verificarlo en una sesión real, y no impone gates como Claude Code u OpenCode.

**Instalación**

```bash
npx ai-office-cli install --platform codex --target ~
```

**Uso.** Activa el plugin en el explorador de plugins de Codex, escribe una card en `.oficina/artifacts/<card-id>/card.md` y pide:

```text
Usa la skill ai-office para trabajar la card T-01.
```

Incluye la skill `ai-office`. Su hook de inicio solo agrega contexto si ya existe una oficina (`.oficina/state.json`); una card escrita a mano no la crea. La skill pide salida real de comandos como evidencia; Codex la sigue, pero nada lo obliga.

**Desinstalar**: borra `~/.codex/plugins/ai-office` y su entrada en `~/.agents/plugins/marketplace.json`.

---

## Antigravity

> **Beta.** Instala y pasa los tests del paquete. Falta verificarlo en una sesión real, y no impone gates como Claude Code u OpenCode.

**Instalación**

```bash
# este proyecto
npx ai-office-cli install --platform antigravity

# todos los proyectos
npx ai-office-cli install --platform antigravity --target ~
```

**Uso.** Escribe una card en `.oficina/artifacts/<card-id>/card.md` y pide:

```text
Usa la skill ai-office para trabajar la card T-01.
```

Incluye una skill, reglas, y un subagente `reviewer`. También trae un hook de cierre, pero en este flujo no actúa: necesita `.oficina/state.json` y no está confirmado en un Antigravity real.

**Desinstalar**: borra la carpeta `ai-office` en `.agents/plugins/` o `~/.gemini/config/plugins/`.

---

## Cómo funciona

```mermaid
flowchart LR
    A["Tu tarea"] --> B["Plan y límites"]
    B --> C["El agente trabaja"]
    C --> D{"Gate"}
    D -- "FAIL" --> C
    D -- "PASS" --> E["Terminado + evidencia"]
    D -- "3 fallos (Claude Code)" --> F["NOT VERIFIED"]
```

Un gate en verde prueba que tus tests pasan. No prueba que sean buenos, ni que nadie los haya editado. Revisa el diff.

## Cualquier otro agente

```bash
npx skills add SOCRAMbt/AI-OFFICE --skill proof-of-done
```

## Paquetes

| Paquete | Función |
|:---|:---|
| [`ai-office-cli`](packages/ai-office-cli) | Instalador y línea de comandos |
| [`ai-office-core`](packages/ai-office-core) | Motor: estado, gates, bus |
| [`ai-office-host-claudecode`](packages/ai-office-host-claudecode) | Claude Code |
| [`ai-office-host-opencode`](packages/ai-office-host-opencode) | OpenCode |
| [`ai-office-host-codex`](packages/ai-office-host-codex) | Codex |
| [`ai-office-host-antigravity`](packages/ai-office-host-antigravity) | Antigravity |

## Desarrollo

```bash
git clone https://github.com/SOCRAMbt/AI-OFFICE && cd AI-OFFICE
npm ci && npm run build && npm test
```

<div align="center">

[Contribuir](CONTRIBUTING.md) · [Seguridad](SECURITY.md) · [Arquitectura](docs/ARCHITECTURE.md) · [Cambios](CHANGELOG.md) · MIT

</div>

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
