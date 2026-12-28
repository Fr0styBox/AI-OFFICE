# TypeScript (strict)

Cuándo aplica: el repo tiene `tsconfig.json` con `"strict": true` o equivalente.

Reglas operativas:
- `unknown` donde modelás datos externos; castear solo con una guarda o un tipo brand.
- Nunca `any` para cerrar el loop: `unknown` + narrowing.
- `readonly` por defecto en propiedades que no mutan.
- Cada función exportada necesita firma explícita de retorno.
- `exactOptionalPropertyTypes`: `string | undefined` es distinto de opcional.
- Tests y typecheck deben pasar: si no compila en strict, no hay "hecho".
