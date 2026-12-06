/**
 * Turn a `pnpm audit --json` report into pnpm overrides (and direct-dependency
 * floor bumps) for the patched versions. Stays on the installed major, and on
 * the installed 0.x minor, so an unattended run cannot jump mongoose 9 to 10
 * or force every 0.x of a package onto one release.
 *
 * Usage: node scripts/apply-security-overrides.mjs audit.json [package.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function parts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function cmp(a, b) {
  const pa = parts(a);
  const pb = parts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** Selector that matches the installed line, not a newer major or 0.x minor. */
export function overrideSelector(name, version) {
  const parsed = parts(version);
  if (!parsed) return null;
  const [major, minor] = parsed;
  if (major === 0) return `${name}@^0.${minor}.0`;
  return `${name}@${major}`;
}

function floors(patched) {
  if (!patched) return [];
  return [...String(patched).matchAll(/>=\s*(\d+\.\d+\.\d+)/g)].map((match) => match[1]);
}

function maxVersion(a, b) {
  if (!a) return b;
  return cmp(a, b) >= 0 ? a : b;
}

/**
 * @param {object} audit pnpm audit JSON
 * @param {object} pkg package.json
 * @returns {{ selector: string, name: string, target: string }[]}
 */
export function planSecurityOverrides(audit, pkg) {
  const advisories = audit?.advisories ?? {};
  /** @type {Map<string, { name: string, target: string, installed: string[] }>} */
  const groups = new Map();

  for (const advisory of Object.values(advisories)) {
    const name = advisory?.module_name;
    if (!name) continue;
    const patched = floors(advisory.patched_versions);
    if (patched.length === 0) continue;
    for (const finding of advisory.findings ?? []) {
      const installed = finding?.version;
      if (!parts(installed)) continue;
      const selector = overrideSelector(name, installed);
      if (!selector) continue;
      let target = null;
      for (const floor of patched) {
        if (overrideSelector(name, floor) !== selector) continue;
        if (cmp(installed, floor) >= 0) continue;
        target = maxVersion(target, floor);
      }
      if (!target) continue;
      const existing = groups.get(selector);
      if (!existing) {
        groups.set(selector, { name, target, installed: [installed] });
      } else {
        existing.target = maxVersion(existing.target, target);
        existing.installed.push(installed);
      }
    }
  }

  return [...groups.entries()]
    .map(([selector, group]) => ({ selector, name: group.name, target: group.target, installed: group.installed }))
    .sort((a, b) => a.selector.localeCompare(b.selector));
}

function bumpSpec(spec, installedVersions, target) {
  if (typeof spec !== 'string') return spec;
  if (spec.startsWith('workspace:') || spec.startsWith('npm:') || spec.startsWith('file:') || spec.startsWith('link:')) {
    return spec;
  }
  for (const installed of installedVersions) {
    if (spec === installed) return target;
    if (spec === `^${installed}` || spec === `~${installed}`) return spec[0] + target;
  }
  return spec;
}

function barePinMatches(pin, name, target) {
  if (typeof pin !== 'string' || !parts(pin)) return false;
  return overrideSelector(name, pin) === overrideSelector(name, target) && cmp(pin, target) < 0;
}

/**
 * @param {object} pkg parsed package.json
 * @param {ReturnType<typeof planSecurityOverrides>} plan
 * @returns {object} a new package.json object
 */
export function applySecurityPlan(pkg, plan) {
  const next = structuredClone(pkg);
  next.pnpm = next.pnpm ?? {};
  next.pnpm.overrides = { ...(next.pnpm.overrides ?? {}) };

  for (const item of plan) {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      const deps = next[field];
      if (!deps || !(item.name in deps)) continue;
      deps[item.name] = bumpSpec(deps[item.name], item.installed, item.target);
    }

    const overrides = next.pnpm.overrides;
    if (barePinMatches(overrides[item.name], item.name, item.target)) {
      overrides[item.name] = item.target;
      continue;
    }
    const current = overrides[item.selector];
    if (typeof current === 'string' && parts(current) && cmp(current, item.target) >= 0) continue;
    overrides[item.selector] = item.target;
  }

  return next;
}

function readAudit(path) {
  const raw = readFileSync(path, 'utf8');
  const start = raw.indexOf('{');
  if (start === -1) throw new Error(`No JSON object in ${path}`);
  return JSON.parse(raw.slice(start));
}

function main() {
  const auditPath = process.argv[2];
  const pkgPath = process.argv[3] || 'package.json';
  if (!auditPath) {
    console.error('Usage: node scripts/apply-security-overrides.mjs <audit.json> [package.json]');
    process.exit(2);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const plan = planSecurityOverrides(readAudit(auditPath), pkg);
  if (plan.length === 0) {
    console.log('No same-major security patches to apply.');
    return;
  }
  const next = applySecurityPlan(pkg, plan);
  writeFileSync(pkgPath, `${JSON.stringify(next, null, 2)}\n`);
  for (const item of plan) {
    console.log(`- \`${item.name}\` ${item.installed.join(', ')} → ${item.target}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
