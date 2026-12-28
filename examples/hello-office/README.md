# hello-office

Un proyecto de juguete para probar AI-OFFICE en 5 minutos: una lista de tareas de consola, sin dependencias.

| Archivo | Qué hace |
|---|---|
| `todo.js` | La lógica: `load`, `save`, `add`, `format`. |
| `cli.js` | El comando: `node cli.js add "texto"` y `node cli.js list`. |
| `todo.test.js` | 4 tests con `node:test` (viene con Node, no hay nada que instalar). |

Hoy el CLI solo sabe **agregar** y **listar**. La tarea es completarlo.

## Requisitos

- Node 22 o más nuevo.
- Claude Code u OpenCode con AI-OFFICE instalado (ver el [README principal](../../README.es.md)).

## Paso a paso

**1. Copiá el ejemplo fuera de este repo** (la evidencia se escribe en `.oficina/` dentro del proyecto):

```bash
cp -r examples/hello-office ~/hello-office
cd ~/hello-office
```

**2. Comprobá que el proyecto anda antes de empezar:**

```bash
npm test
```

Tiene que terminar con `pass 4` y `fail 0`.

**3a. Con Claude Code** (el plugin se verificó en una sesión real con 2.1.358):

```text
/ai-office:run --maxagents 2 agregá el comando `done <id>`, que marca una tarea como hecha, y la opción `list --pending`, que muestra solo las pendientes, con tests en todo.test.js
```

Claude no puede terminar mientras `npm test` falle. La salida del gate queda en `.oficina/artifacts/cc-<sesión>/gate.log`. Tras 3 gates fallidos la corrida se informa como **NOT VERIFIED**.

**3b. Con OpenCode** (el plugin carga y lanza un subagente; falta verificar el cierre completo de una card. Con npm 5.3.0 no funciona, mira las notas del README principal):

```text
Usa las tools de oficina para planificar y ejecutar: agregar el comando `done <id>` y la opción `list --pending`, con tests en todo.test.js. Limítalo a 2 agentes en paralelo.
```

Ninguna card se cierra sin gate en verde, evidencia por cada criterio y un review aprobado. El estado queda en `.oficina/`.

## Cómo sabés que terminó bien

- `npm test` pasa, con más de 4 tests (los nuevos cubren `done` y `list --pending`).
- Esto funciona a mano:

  ```bash
  node cli.js add "comprar pan"
  node cli.js done 1
  node cli.js list --pending   # no muestra la tarea 1
  node cli.js list             # la muestra como "1. [x] comprar pan"
  ```

`cli.js` guarda las tareas en `todos.json`, en la carpeta donde lo corrés. Borralo cuando termines de probar.
