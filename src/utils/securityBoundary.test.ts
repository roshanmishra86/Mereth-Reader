import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getPdfSecuritySettings,
  scanPdfActions,
  interceptExternalLink,
  validateCspConfiguration,
  readTauriCsp,
  auditCapabilityFile,
  sanitizeDocumentTextAsData,
  TAURI_EXPECTED_CSP,
  ALLOWED_TAURI_PERMISSIONS,
} from './securityBoundary';

const repoRoot = process.cwd();
const tauriConfPath = path.resolve(repoRoot, 'src-tauri', 'tauri.conf.json');
const capabilitiesPath = path.resolve(repoRoot, 'src-tauri', 'capabilities', 'default.json');
const corpusDir = path.resolve(repoRoot, 'corpus');

describe('Task 5.1 PDF & Webview Security Lockdown (PRD §15.3, FR-8.8, FR-12.14)', () => {
  it('enforces disableScripting and isEvalSupported=false in PDF rendering options', () => {
    const settings = getPdfSecuritySettings();
    expect(settings.disableScripting).toBe(true);
    expect(settings.isEvalSupported).toBe(false);
  });

  it('scans PDF structure and rejects embedded JS, executable launch, and auto actions', () => {
    const cleanPdf = '%PDF-1.7 ... 1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj';
    const cleanScan = scanPdfActions(cleanPdf);
    expect(cleanScan.isSafe).toBe(true);
    expect(cleanScan.blockedActions).toEqual([]);

    const maliciousPdf =
      '%PDF-1.7 ... /JS (app.alert("hacked")) /OpenAction << /S /Launch /F (cmd.exe) >>';
    const maliciousScan = scanPdfActions(maliciousPdf);
    expect(maliciousScan.isSafe).toBe(false);
    expect(maliciousScan.blockedActions).toContain('embedded_javascript');
    expect(maliciousScan.blockedActions).toContain('executable_launch');
    expect(maliciousScan.blockedActions).toContain('automatic_action');
    expect(maliciousScan.rejectedReason).toContain('Hostile action(s) detected');
  });

  it('exercises the real hostile /JS corpus fixture through the action scanner', () => {
    const hostileBytes = fs.readFileSync(path.join(corpusDir, 'hostile_javascript.pdf'));
    const scan = scanPdfActions(hostileBytes.toString('latin1'));
    expect(scan.isSafe).toBe(false);
    expect(scan.blockedActions).toContain('embedded_javascript');
    expect(scan.blockedActions).toContain('automatic_action');
  });

  it('intercepts external link URLs, allowing http/https and blocking unsafe protocols', () => {
    const httpLink = interceptExternalLink('https://example.gov/opinions/23-123.pdf');
    expect(httpLink.allow).toBe(true);
    expect(httpLink.sanitizedUrl).toBe('https://example.gov/opinions/23-123.pdf');

    const fileLink = interceptExternalLink('file:///C:/Windows/System32/cmd.exe');
    expect(fileLink.allow).toBe(false);
    expect(fileLink.reason).toContain("Blocked unsafe protocol 'file:'");

    const jsLink = interceptExternalLink('javascript:alert(document.cookie)');
    expect(jsLink.allow).toBe(false);
    expect(jsLink.reason).toContain("Blocked unsafe protocol 'javascript:'");

    const dataLink = interceptExternalLink('data:text/html,<script>alert(1)</script>');
    expect(dataLink.allow).toBe(false);
    expect(dataLink.reason).toContain("Blocked unsafe protocol 'data:'");

    const emptyLink = interceptExternalLink('   ');
    expect(emptyLink.allow).toBe(false);
    expect(emptyLink.reason).toContain('empty');
  });

  it('validates the CSP read from tauri.conf.json (not a constant against itself)', () => {
    const realCsp = readTauriCsp(tauriConfPath);
    expect(realCsp).not.toBeNull();
    expect(validateCspConfiguration(realCsp as string)).toBe(true);
    expect(realCsp).toBe(TAURI_EXPECTED_CSP);

    const unsafeCsp = "default-src 'self' 'unsafe-eval'; script-src *";
    expect(validateCspConfiguration(unsafeCsp)).toBe(false);
  });

  it('audits Tauri capabilities file and verifies minimal permissions without broad fs or shell access', () => {
    const audit = auditCapabilityFile(capabilitiesPath);
    expect(audit.isMinimal).toBe(true);
    expect(audit.violations).toEqual([]);
    expect(audit.allowedPermissions).toContain('dialog:allow-save');
    expect(audit.allowedPermissions).toEqual([...ALLOWED_TAURI_PERMISSIONS]);
  });

  it('restricts updater traffic and commands to the signed GitHub release flow', () => {
    const config = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
    expect(config.plugins.updater.endpoints).toEqual([
      'https://github.com/roshanmishra86/Mereth-Reader/releases/latest/download/latest.json',
    ]);
    expect(config.plugins.updater.windows.installMode).toBe('passive');
    expect(config.bundle.createUpdaterArtifacts).toBe(true);
    expect(ALLOWED_TAURI_PERMISSIONS).not.toContain('updater:allow-download-and-install');
    expect(ALLOWED_TAURI_PERMISSIONS.some((permission) => permission.startsWith('process:'))).toBe(false);
  });

  it('verifies document text is treated as data and control injection is sanitized (FR-12.14)', () => {
    const dirtyText = "Normal text\x00with null byte and\x1Bescape sequences\r\nand clean text.";
    const sanitized = sanitizeDocumentTextAsData(dirtyText);
    expect(sanitized).toBe("Normal textwith null byte andescape sequences\r\nand clean text.");
    expect(sanitized).not.toContain('\x00');
    expect(sanitized).not.toContain('\x1B');
  });
});

const DIALOG_MODULE = '@tauri-apps/plugin-dialog';

function listProductionSources(dir: string): string[] {
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.(test|d)\.(ts|tsx)$/.test(file))
    .map((file) => path.join(dir, file));
}

/** Returns the dialog plugin functions (e.g. 'open', 'save') a source file calls. */
function dialogFunctionsCalled(source: string): Set<string> {
  const called = new Set<string>();
  const escaped = DIALOG_MODULE.replace(/[/.-]/g, '\\$&');

  // Named imports, optionally aliased: import { open as openFileDialog, save } from '...'
  const namedImport = new RegExp(`import\\s*(?:type\\s+)?\\{([^}]*)\\}\\s*from\\s*['"]${escaped}['"]`, 'g');
  for (const match of source.matchAll(namedImport)) {
    for (const spec of match[1].split(',')) {
      const [imported, alias] = spec.trim().split(/\s+as\s+/);
      if (!imported) continue;
      const localName = (alias ?? imported).trim();
      if (new RegExp(`(^|[^\\w.$])${localName}\\s*\\(`).test(source)) called.add(imported.trim());
    }
  }

  // Namespace imports and dynamic imports bound to a name: dialog.save(...)
  const namespace = new RegExp(
    `(?:import\\s*\\*\\s*as\\s+(\\w+)\\s+from\\s*|(\\w+)\\s*=\\s*(?:await\\s+)?import\\(\\s*)['"]${escaped}['"]`,
    'g',
  );
  for (const match of source.matchAll(namespace)) {
    const ns = match[1] ?? match[2];
    for (const call of source.matchAll(new RegExp(`\\b${ns}\\.(\\w+)\\s*\\(`, 'g'))) {
      called.add(call[1]);
    }
  }
  return called;
}

function filesCallingDialogFunction(fn: string): string[] {
  return listProductionSources(path.resolve(repoRoot, 'src'))
    .filter((file) => dialogFunctionsCalled(fs.readFileSync(file, 'utf-8')).has(fn))
    .map((file) => path.relative(repoRoot, file).split(path.sep).join('/'));
}

describe('dialog plugin permissions match the calls made from src/', () => {
  const granted = (JSON.parse(fs.readFileSync(capabilitiesPath, 'utf-8')).permissions ?? []) as string[];

  it('detects the known dialog calls, so the checks below cannot pass vacuously', () => {
    expect(filesCallingDialogFunction('save')).toContain('src/utils/nativeExportDestination.ts');
    expect(filesCallingDialogFunction('open')).toContain('src/main.tsx');
  });

  it('grants dialog:allow-save whenever non-test src/ code calls dialog save()', () => {
    const callers = filesCallingDialogFunction('save');
    expect(
      granted.includes('dialog:allow-save') || callers.length === 0,
      `dialog save() is called from ${callers.join(', ')} but capabilities/default.json lacks dialog:allow-save`,
    ).toBe(true);
  });

  it('grants dialog:allow-open whenever non-test src/ code calls dialog open()', () => {
    const callers = filesCallingDialogFunction('open');
    expect(
      granted.includes('dialog:allow-open') || callers.length === 0,
      `dialog open() is called from ${callers.join(', ')} but capabilities/default.json lacks dialog:allow-open`,
    ).toBe(true);
  });
});
