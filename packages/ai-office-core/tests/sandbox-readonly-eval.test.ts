/** Falsos positivos del analizador (D12, plan 00 §4) sin relajar escrituras. */
import { describe, it, expect } from "vitest"
import { analyzeShellCommand } from "../src/sandbox.js"

const hard = (command: string) => analyzeShellCommand(command).filter((c) => !c.uncertain).map((c) => c.target)

describe("node -e nunca se concede como solo lectura", () => {
  // Una heurística de "este script solo lee" tuvo una evasión nueva en cada
  // review. No hay excepción: todo eval de intérprete cuenta como escritura.
  it.each([
    `node -e "require('fs').readFileSync('src/a.ts')"`,
    `node -e "1" -e "require('fs').rmSync('a.ts')"`,
    `node -e "1;""require('fs').rmSync('a.ts')"`,
    `node -e "var child_process; var log = Object.values(child_process).slice(5).find(Boolean); log('touch a.ts')"`,
  ])("%s", (command) => {
    expect(analyzeShellCommand(command).length).toBeGreaterThan(0)
  })
})

describe("dry-run de gestores de paquetes", () => {
  it.each([
    "npm install --dry-run --prefix C:/Users/x/AppData/Local/Temp/probe",
    "pnpm install some-pkg --dry-run",
  ])("no escribe: %s", (command) => {
    expect(hard(command)).toEqual([])
  })

  it("sin --dry-run, o con --dry-run=false, el destino sigue contando", () => {
    expect(hard("npm install --prefix /tmp/probe")).toContain("/tmp/probe")
    expect(hard("npm install --dry-run=false --prefix /tmp/probe")).toContain("/tmp/probe")
  })

  it("--dry-run no tapa al install de coreutils ni a otro comando de la línea", () => {
    // el destino de coreutils ya era incierto antes; solo se comprueba que sigue visible
    expect(analyzeShellCommand("install --dry-run a.txt /etc/a.txt").map((c) => c.target)).toContain("/etc/a.txt")
    expect(hard("npm install --dry-run; cp a /etc/b")).toContain("/etc/b")
    expect(hard("npm install --dry-run > log/x.txt")).toContain("log/x.txt")
  })
})

describe("destinos con variables de shell", () => {
  it.each([
    ['OUT=src/gen; mkdir -p $OUT', "src/gen"],
    ['OUT="src/gen"\necho hi > ${OUT}/a.txt', "src/gen/a.txt"],
    ["$out = 'src/a.txt'; 'hi' | Out-File $out", "src/a.txt"],
    ["T=/etc; echo x > $T/passwd", "/etc/passwd"],
  ])("resuelve una asignación literal inicial: %s", (command, target) => {
    expect(hard(command)).toContain(target)
  })

  it.each([
    "$out='src/a.txt'; $OUT='C:/x/evil.txt'; 'x' > $out",
    "$out='src/a.txt'; Set-Variable OUT C:/x/evil.txt; 'x' > $out",
    "$out='src/a.txt'; $a, $Out = 1, 'C:/x/evil.txt'; 'x' > $out",
    "$out='src/a.txt'; foreach ($OUT in 'C:/x') { }; 'x' > $out",
  ])("F2 PowerShell no distingue mayúsculas: %s", (command) => {
    expect(hard(command)).toContain("$out")
  })

  it("F2 en PowerShell la referencia con otra capitalización también resuelve; en sh no", () => {
    expect(hard("$out='src/a.txt'; 'x' > $OUT")).toContain("src/a.txt")
    expect(hard("out=src/a.txt; echo x > $OUT")).toContain("$OUT")
  })

  it.each([
    "X=src/a; X=/etc; echo > $X",
    "X=src/a echo hi > $X",
    "echo '; X=src/a;'; echo > $X",
    "X=src/a; read X; echo > $X",
    "X=src/a; eval \"$Y\"; echo > $X",
    "(X=src/a); echo > $X",
  ])("no inventa el valor cuando puede ser otro: %s", (command) => {
    expect(hard(command)).toContain("$X")
  })
})
