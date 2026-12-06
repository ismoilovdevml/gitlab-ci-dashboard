#!/usr/bin/env node
// Copies the packages the container needs outside the Next.js server (the migrate and seed
// scripts and the Prisma CLI they run) plus everything they depend on, from node_modules
// into a separate tree. The runtime image gets this tree instead of the full dev install.
//
// Usage: node scripts/collect-runtime-deps.mjs <outDir> <package> [package...]
//
// Resolution follows Node: a dependency is looked up in the requiring package's own
// node_modules first, then in each parent node_modules. Optional dependencies that are not
// installed are skipped; a missing required one is an error.

import { cpSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const NODE_MODULES = path.join(ROOT, 'node_modules');

function readManifest(dir) {
  return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
}

// Finds `name` the way require() would from inside the package at `fromDir`.
function resolvePackage(name, fromDir) {
  for (let dir = fromDir; dir.startsWith(ROOT); dir = path.dirname(dir)) {
    if (path.basename(dir) === 'node_modules') continue;
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (dir === ROOT) break;
  }
  return null;
}

// Peer dependencies are not followed: the packages listed on the command line are the hosts
// here, and following peers would drag in React and TypeScript (Prisma Studio's and the
// Prisma client generator's peers), which migrate and seed never load.
function dependenciesOf(manifest) {
  const deps = [];
  for (const name of Object.keys(manifest.dependencies ?? {})) deps.push({ name, optional: false });
  for (const name of Object.keys(manifest.optionalDependencies ?? {})) deps.push({ name, optional: true });
  return deps;
}

function collect(roots) {
  const found = new Set();
  const queue = roots.map((name) => {
    const dir = path.join(NODE_MODULES, name);
    if (!existsSync(dir)) throw new Error(`${name} is not installed in ${NODE_MODULES}`);
    return dir;
  });

  while (queue.length > 0) {
    const dir = queue.shift();
    if (found.has(dir)) continue;
    found.add(dir);
    if (!existsSync(path.join(dir, 'package.json'))) continue; // e.g. generated .prisma/client
    const manifest = readManifest(dir);
    for (const dep of dependenciesOf(manifest)) {
      const depDir = resolvePackage(dep.name, dir);
      if (depDir) {
        queue.push(depDir);
      } else if (!dep.optional) {
        throw new Error(`${manifest.name} needs ${dep.name}, which is not installed`);
      }
    }
  }
  return [...found].sort();
}

function main() {
  const [outDir, ...roots] = process.argv.slice(2);
  if (!outDir || roots.length === 0) {
    console.error('Usage: node scripts/collect-runtime-deps.mjs <outDir> <package> [package...]');
    process.exit(2);
  }

  const packages = collect(roots);
  for (const dir of packages) {
    const target = path.join(path.resolve(outDir), path.relative(ROOT, dir));
    // Nested node_modules are copied only for the packages the walk actually reached.
    cpSync(dir, target, {
      recursive: true,
      filter: (src) => path.relative(dir, src).split(path.sep)[0] !== 'node_modules',
    });
  }
  console.log(`Copied ${packages.length} packages to ${outDir}`);
}

main();
