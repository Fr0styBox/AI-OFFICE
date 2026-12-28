<div align="center">

<img src="docs/assets/banner.svg" width="100%" alt="AI-OFFICE: done means the tests pass">


A test gate and strict subagent limits for AI coding agents. Enforced by code, not by asking nicely.

[![CI](https://img.shields.io/github/actions/workflow/status/SOCRAMbt/AI-OFFICE/ci.yml?style=for-the-badge&label=CI)](https://github.com/SOCRAMbt/AI-OFFICE/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ai-office-cli?style=for-the-badge&color=cb3837)](https://www.npmjs.com/package/ai-office-cli)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?style=for-the-badge)](https://nodejs.org)

[Install](#install) · [Flags](#flags) · [How it works](#how-it-works) · [Hosts](#hosts) · [Español](README.es.md)

<br><br>

<img src="docs/assets/guarantees.svg" width="100%" alt="">

</div>

<br>

## Install

```bash
claude plugin marketplace add SOCRAMbt/AI-OFFICE
claude plugin install ai-office@ai-office
```

Open a new session in your project and run:

```text
/ai-office:run --maxagents 2 fix the failing checkout test
```

## Flags

| Flag | Default | Effect |
|:---|:---:|:---|
| `--maxagents N` | `2` | Subagents running at once. The next one is **denied**. `0` disables them. |
| `--maxtotal N` | — | Subagents for the whole run. |
| `--gate "cmd"` | `npm test` | Command that must exit 0 before Claude can finish. |

Flags go **before** the task. `--maxagents2` and `--maxagents=2` also work.

```text
/ai-office:run --maxagents 1 --maxtotal 3 --gate "pytest -q" fix the failing checkout test
```

## How it works

```mermaid
flowchart LR
    A["/ai-office:run"] --> B["Claude works"]
    B --> C{"Spawn an agent?"}
    C -- "over limit" --> D["Denied"]
    D --> B
    B --> E{"Gate"}
    E -- "FAIL" --> B
    E -- "PASS" --> F["Done + gate.log"]
```

## What it guarantees, and what it does not

- Nothing runs until you type `/ai-office:run`. Other sessions are untouched.
- After **3 failed gates** Claude is released and the run is reported as **NOT VERIFIED**.
- Evidence: `.oficina/artifacts/cc-<session>/gate.log`.
- The gate runs your command in your shell. Use it only in projects you trust.
- A passing gate proves your tests pass. It does not prove your tests are good, or that nobody edited them. Review the diff.

## Hosts

| Host | Status | Install |
|:---|:---|:---|
| **Claude Code** | Gate and limits verified live | [Above](#install) |
| **OpenCode** | Plugin and tools load; full gated run not yet verified | [Guide](#opencode) |
| **Codex** | Beta, not verified live | `npx ai-office-cli install --platform codex` |
| **Antigravity** | Beta, not verified live | `npx ai-office-cli install --platform antigravity` |

### OpenCode

```bash
npx ai-office-cli install --platform opencode
cd ~/.config/opencode
npm install ai-office-core ai-office-host-opencode @opencode/plugin
```

Restart OpenCode and ask: *"Use the oficina tools to plan and run: add input validation"*.

### Any other agent (instructions only, nothing enforced)

```bash
npx skills add SOCRAMbt/AI-OFFICE --skill proof-of-done
```

## Troubleshooting

- **`/ai-office:run` not found:** run `claude plugin list`, then start a new session.
- **"No test command found":** add an npm `test` script or pass `--gate`.
- **Uninstall:** `claude plugin uninstall ai-office@ai-office`

## Development

```bash
git clone https://github.com/SOCRAMbt/AI-OFFICE && cd AI-OFFICE
npm ci && npm run build && npm test
```

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Architecture](docs/ARCHITECTURE.md) · [Changelog](CHANGELOG.md) · MIT

<details>
<summary>Project facts</summary>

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
