// The type files next to the shared code (core/*.d.mts) are written by hand. This finds out when one of them no longer
// fits its module: an export without a type or the other way round, or a function with another number of parameters.
//
// Usage: node scripts/check-core-types.mjs (part of `npm run typecheck`)
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const core = fileURLToPath(new URL('../core/', import.meta.url));
const modules = readdirSync(core).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
const typesOf = (f) => f.replace('.mjs', '.d.mts');
const program = ts.createProgram([...modules, ...modules.map(typesOf)].map((f) => core + f), {
  allowJs: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  strict: true,
  target: ts.ScriptTarget.ES2022,
  types: [],
});
const problems = [];

/** What a file exports: the number of parameters by function name, null for everything else. */
function exportsOf(file) {
  const found = new Map();
  for (const node of program.getSourceFile(core + file).statements) {
    if (ts.isExportDeclaration(node)) {
      for (const name of node.exportClause?.elements.map((e) => e.name.text) ?? [`* from ${node.moduleSpecifier.text}`]) found.set(name, null);
    }
    if (!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(node)) found.set(node.name.text, Math.max(node.parameters.length, found.get(node.name.text) ?? 0));
    if (ts.isClassDeclaration(node)) found.set(node.name.text, null);
    if (ts.isVariableStatement(node)) {
      for (const { name, type, initializer } of node.declarationList.declarations) found.set(name.text, (type ?? initializer).parameters?.length ?? null);
    }
  }
  return found;
}

for (const file of modules) {
  const types = program.getSourceFile(core + typesOf(file));
  if (!types) {
    problems.push(`core/${file} has no type file`);
    continue;
  }
  for (const { messageText, start } of program.getSemanticDiagnostics(types)) {
    problems.push(`core/${typesOf(file)}:${types.getLineAndCharacterOfPosition(start).line + 1}: ${ts.flattenDiagnosticMessageText(messageText, ' ')}`);
  }
  const [real, typed] = [exportsOf(file), exportsOf(typesOf(file))];
  for (const [name, count] of real) {
    if (!typed.has(name)) problems.push(`core/${typesOf(file)} does not know ${name}`);
    else if (typed.get(name) !== count) problems.push(`core/${typesOf(file)}: ${name} takes ${count ?? 'no'} parameters, not ${typed.get(name) ?? 'none'}`);
  }
  for (const name of typed.keys()) if (!real.has(name)) problems.push(`core/${file} does not export ${name}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`the types of all ${modules.length} shared modules fit`);
