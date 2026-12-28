# Checklist de Seguridad del Repositorio

| Medida | Estado | Detalle |
|--------|--------|---------|
| **Dependencias** | | |
| Lockfile commitido (`package-lock.json`) | ✅ Configurado en código | `npm ci` reproduce exacto |
| `npm audit` en CI | ✅ Configurado en código | GitHub Actions `ci.yml` |
| Overrides listados | ⚠️ Sin auditoría registrada | Lista en `SECURITY.md`; `overrides` en `package.json` |
| **Publicación** | | |
| OIDC Trusted Publishing (6 packages) | ⚠️ Configuración externa por verificar | Configurar en npmjs.com por paquete |
| 2FA obligatorio en npm | ⚠️ Configuración externa por verificar | Requerir en org/settings |
| `NPM_TOKEN` eliminado | ❌ Pendiente | `publish.yml` todavía lo pasa como fallback |
| Provenance + attestations | ❌ Pendiente | 5.3.0 se publicó a mano, sin attestations |
| **CI/CD** | | |
| Actions pinned por SHA | ❌ Pendiente | `ci.yml` usa `@v5`; `publish.yml` y `secret-scan.yml` usan `@v4` |
| `semgrep ci` oficial (no discontinuado) | ❌ Pendiente | `ci.yml` usa `returntocorp/semgrep-action@v1` |
| Permissions por job (mínimos) | ✅ En `ci.yml` | `publish.yml` y `secret-scan.yml` las declaran a nivel workflow |
| Matriz macOS reducida | ✅ Configurado en código | `ci.yml` excluye macOS + Node 24 |
| Escaneo de secretos del historial | ✅ Configurado en código | `secret-scan.yml` (gitleaks) |
| **Código** | | |
| Scope enforcement centralizado | ✅ Solo OpenCode | `sandbox.ts` `checkScope` |
| Process helper (`shell:false`, AbortSignal, tree kill) | ❌ Pendiente | No existe helper central; los adaptadores usan `shell:false` sin timeout general; el gate de Claude Code usa `shell:true` |
| Secret redaction en logs | ❌ Pendiente | Solo se redactan los hallazgos del escaneo; `gates.md` y `gate.log` guardan la salida cruda |
| Idempotencia de eventos | ⚠️ Parcial | El bus acepta `idempotencyKey`; no hay dedup por eventId |
| **Hosts** | | |
| OpenCode hooks | ✅ Configurado en código | Scope, tripwire, auto-continuación. Sin card completa verificada con modelo real |
| Claude Code hooks | ✅ Configurado en código | `hooks/office.mjs`: límites de subagentes y gate de tests |
| Codex SessionStart | ⚠️ Sin verificar | CLI `codex` no disponible |
| Antigravity `agy validate` | ⚠️ Sin verificar | CLI `agy` no disponible |
| **Repositorio** | | |
| Branch protection `main` | ⚠️ Configuración externa por verificar | Requerir CI verde + review |
| Tag protection `v*` | ⚠️ Configuración externa por verificar | Requerir signed commits |
| Private Vulnerability Reporting | ✅ Activado | GitHub Settings |