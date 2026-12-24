// Freeze each event direction/name and each whole-map subscription per file.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const rootDir = fileURLToPath(new URL("../../", import.meta.url));
const ts = createRequire(join(rootDir, "apps/desktop/package.json"))("typescript");
const hot = new Set(["runsById", "sessionsById"]);

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["dist", "target", "node_modules", "__pycache__", "research"].includes(entry.name))
        yield* sources(path);
    } else if (/\.(?:tsx?|[cm]ts)$/.test(path) && !path.includes(".generated.")) {
      yield path;
    }
  }
}

function unwrap(node) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) node = node.expression;
  return node;
}

function property(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression.text;
}

function unwrapSelector(arg, shallowBindings) {
  let node = unwrap(arg);
  while (node && ts.isCallExpression(node)) {
    const callee = unwrap(node.expression);
    const isShallow =
      (ts.isIdentifier(callee) && shallowBindings.has(callee.text)) ||
      property(callee) === "useShallow";
    if (!isShallow) break;
    node = unwrap(node.arguments[0]);
  }
  return node;
}

function resolveBindings(source) {
  const storeBindings = new Set(["useAgentThreadsStore"]);
  const shallowBindings = new Set(["useShallow"]);
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || stmt.importClause?.isTypeOnly) continue;
    const moduleName = ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : "";
    const named = stmt.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const el of named.elements) {
      if (el.isTypeOnly) continue;
      const imported = (el.propertyName ?? el.name).text;
      if (
        imported === "useAgentThreadsStore" &&
        /(?:^|\/)useAgentThreadsStore(?:\.[cm]?[jt]s)?$/.test(moduleName)
      ) {
        storeBindings.add(el.name.text);
      } else if (imported === "useShallow" && moduleName.startsWith("zustand")) {
        shallowBindings.add(el.name.text);
      }
    }
  }
  return { storeBindings, shallowBindings };
}

function subscription(call, report, shallowBindings) {
  const selector = unwrapSelector(call.arguments[0], shallowBindings);
  if (!selector) {
    const parent = call.parent;
    if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) {
      for (const binding of parent.name.elements) {
        const name = (binding.propertyName ?? binding.name).text;
        if (hot.has(name)) report("whole-map", name);
      }
    } else {
      const name = property(parent);
      if (hot.has(name)) report("whole-map", name);
    }
    return;
  }
  if (!ts.isArrowFunction(selector) && !ts.isFunctionExpression(selector)) return;
  const paramName = selector.parameters[0]?.name;
  if (!paramName) return;
  const stateId = ts.isIdentifier(paramName) ? paramName.text : undefined;
  const destructured = new Map();
  if (ts.isObjectBindingPattern(paramName)) {
    for (const el of paramName.elements) {
      if (el.dotDotDotToken) continue;
      const orig = el.propertyName
        ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName)
            ? el.propertyName.text
            : undefined)
        : (ts.isIdentifier(el.name) ? el.name.text : undefined);
      if (orig && hot.has(orig) && ts.isIdentifier(el.name)) {
        destructured.set(el.name.text, orig);
      }
    }
    if (!destructured.size) return;
  } else if (!stateId) {
    return;
  }
  function returned(value) {
    const expr = unwrap(value);
    if (!expr) return;
    if (stateId) {
      const name = property(expr);
      if (hot.has(name) && unwrap(expr.expression)?.text === stateId) report("whole-map", name);
    } else if (ts.isIdentifier(expr) && destructured.has(expr.text)) {
      report("whole-map", destructured.get(expr.text));
    }
  }
  if (!ts.isBlock(selector.body)) return returned(selector.body);
  function visit(node) {
    if (ts.isReturnStatement(node)) returned(node.expression);
    else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  }
  visit(selector.body);
}

function inspect(source, report) {
  const { storeBindings, shallowBindings } = resolveBindings(source);
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      const name = property(callee) ?? (ts.isIdentifier(callee) ? callee.text : undefined);
      const isStoreCall =
        (ts.isIdentifier(callee) && storeBindings.has(callee.text)) ||
        property(callee) === "useAgentThreadsStore";
      const arg = unwrap(node.arguments[0]);
      if (isStoreCall) subscription(node, report, shallowBindings);
      if (name === "addEventListener" || name === "dispatchEvent") {
        let event = arg;
        if (name === "dispatchEvent") {
          event = arg && ts.isNewExpression(arg) &&
            (property(arg.expression) ?? arg.expression.text) === "CustomEvent"
            ? arg.arguments?.[0] : undefined;
        }
        if (event && (ts.isStringLiteralLike(event) || ts.isTemplateExpression(event))) {
          const key = ts.isTemplateExpression(event) ? event.head.text + "*" : event.text;
          if (key.startsWith("mc:")) report(name, key);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

export function collect(root) {
  const counts = new Map();
  for (const file of sources(join(root, "apps/desktop/src"))) {
    const path = relative(root, file).split(sep).join("/");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    inspect(source, (kind, name) => {
      const key = [path, kind, name].join(" ");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  }
  return new Map([...counts].sort());
}

function main() {
  const { values } = parseArgs({ options: {
    root: { type: "string", default: rootDir }, prune: { type: "boolean" },
  } });
  const root = resolve(values.root);
  const file = join(root, "config/ratchets/frontend-boundaries.baseline");
  const limits = new Map();
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.trim() || line.startsWith("#")) continue;
      const match = line.match(/^(.+) (\d+)$/);
      if (!match) throw new Error("Invalid baseline entry: " + line);
      limits.set(match[1], Number(match[2]));
    }
  }
  let errors = 0;
  let kept = "";
  const counts = collect(root);
  for (const [key, count] of counts) {
    const ceiling = limits.get(key) ?? 0;
    if (count > ceiling) {
      const fix = key.includes(" whole-map ") ? "Select by entity ID." : "Use store updates.";
      console.error(key + ": " + count + " > " + ceiling + ". " + fix);
      errors++;
    }
    if (ceiling) kept += key + " " + Math.min(ceiling, count) + "\n";
  }
  if (values.prune && existsSync(file)) writeFileSync(file, kept);
  console.log("frontend boundaries:", counts.size, "entries,", errors, "errors");
  return errors ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main();
