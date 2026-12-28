import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// In Tauri, the dialog plugin makes window.confirm async, so `!window.confirm()`
// is always false and the action runs without consent. Use ConfirmDialog instead.

function findConfirmCalls(fileName: string, code: string): number[] {
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const bare = ts.isIdentifier(callee) && callee.text === 'confirm';
      const global = ts.isPropertyAccessExpression(callee)
        && callee.name.text === 'confirm'
        && /^(window|globalThis|self)$/.test(callee.expression.getText(source));
      if (bare || global) lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

describe('no browser confirm()', () => {
  it('detects the banned forms', () => {
    const code = 'confirm("a");\nwindow.confirm("b");\nglobalThis.confirm?.("c");\n// confirm()\ndialog.confirm();';
    expect(findConfirmCalls('x.ts', code)).toEqual([1, 2, 3]);
  });

  it('has no calls in application code', () => {
    const root = path.resolve(process.cwd(), 'src');
    const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(tsx?|jsx?)$/.test(file) && !/\.test\./.test(file));
    expect(files.length).toBeGreaterThan(20);
    const offenders = files.flatMap((file) =>
      findConfirmCalls(file, fs.readFileSync(path.join(root, file), 'utf8')).map((line) => `${file}:${line}`));
    expect(offenders).toEqual([]);
  });
});
