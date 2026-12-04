import { existsSync, readdirSync, readFileSync } from 'node:fs';

// Runs after the package build: the typecheck and the tests read the sources, so only this sees what a project installs.
const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as {
  name: string;
  exports: Record<string, Record<string, string>>;
};

// The handover is reached only from the server until its trigger and state store are settled.
const PRIVATE = ['submitOrder', 'planHandover', 'HandoverOrder', 'HandoverState', 'HandoverStore'];

const failures: string[] = [];

for (const [subpath, targets] of Object.entries(pkg.exports)) {
  for (const [condition, target] of Object.entries(targets)) {
    if (!existsSync(new URL(target, root)))
      failures.push(`exports["${subpath}"].${condition} points at ${target}, which the build did not write`);
  }
}

// A self-reference resolves through `exports`, as a project's import does. Node loads them natively here, which is
// stricter than a bundler: the module reads the settings validator from the built runtime at build time.
const nuxtModule = (await import(pkg.name)) as { default?: unknown };
if (typeof nuxtModule.default !== 'function') failures.push(`${pkg.name} exports no Nuxt module as its default`);
const runtime = (await import(`${pkg.name}/runtime`)) as Record<string, unknown>;

const tokenDir = new URL('src/runtime/shared/tokens/', root);
for (const file of readdirSync(tokenDir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
  const source = (await import(new URL(file, tokenDir).href)) as Record<string, unknown>;
  for (const name of Object.keys(source)) {
    if (!(name in runtime)) failures.push(`${pkg.name}/runtime does not export ${name} of shared/tokens/${file}`);
  }
}

for (const name of PRIVATE) {
  if (name in runtime) failures.push(`${pkg.name}/runtime exports ${name}, which is not public`);
}

if (failures.length) {
  process.stderr.write(`${failures.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`${pkg.name}: every export resolves; ./runtime carries ${Object.keys(runtime).length} names.\n`);
