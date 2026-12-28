# Windows / PowerShell

Cuándo aplica: el host es Windows.

Reglas operativas:
- Rutas con espacios: SIEMPRE entre comillas dobles (`& "C:\ruta\file.ts"`).
- Separador de comandos: usar `;` en lugar de `&&` (PowerShell clásico no lo soporta). O ejecutar comandos separados en sesiones distintas.
- NUNCA `Set-Content -Encoding utf8` en PowerShell 5.1 para archivos que parsea JSON: escribe BOM y rompe `JSON.parse`.
- Para temporales usá `$env:TEMP`, no una ruta fija.
- Las rutas tipo `/usr/bin/...` pueden no existir: para ubicar un comando usá `where.exe <cmd>`.
- Preferir Bash (Git Bash) o Node para scripts que no dependan de la sesión.
- `.git` en Windows: cuidado con `core.symlinks=false` y enlaces simbólicos.
