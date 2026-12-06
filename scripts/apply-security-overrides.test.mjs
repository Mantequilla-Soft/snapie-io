import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySecurityPlan,
  overrideSelector,
  planSecurityOverrides,
} from './apply-security-overrides.mjs';

function advisory(name, patched, versions) {
  return {
    module_name: name,
    patched_versions: patched,
    findings: versions.map((version) => ({ version })),
  };
}

const pkg = {
  dependencies: {
    mongoose: '^9.6.3',
    next: '15.5.28',
    swiper: '^12.0.3',
  },
  devDependencies: {
    eslint: '^8',
  },
  pnpm: {
    overrides: {
      jsdom: '^24.0.0',
      glob: '10.5.0',
      dompurify: '3.4.16',
    },
    patchedDependencies: {
      '@hiveio/content-renderer@2.3.1': 'patches/@hiveio__content-renderer@2.3.1.patch',
    },
  },
};

test('picks the highest same-line floor and bumps the direct range', () => {
  const plan = planSecurityOverrides({
    advisories: {
      a: advisory('mongoose', '>=9.9.2', ['9.6.3']),
      b: advisory('mongoose', '>=9.12.2', ['9.6.3']),
    },
  }, pkg);
  assert.deepEqual(plan.map((item) => [item.selector, item.target]), [['mongoose@9', '9.12.2']]);
  const next = applySecurityPlan(pkg, plan);
  assert.equal(next.dependencies.mongoose, '^9.12.2');
  assert.equal(next.pnpm.overrides['mongoose@9'], '9.12.2');
  assert.equal(next.pnpm.overrides.jsdom, '^24.0.0');
  assert.equal(next.pnpm.patchedDependencies['@hiveio/content-renderer@2.3.1'], pkg.pnpm.patchedDependencies['@hiveio/content-renderer@2.3.1']);
});

test('keeps 0.x minors apart and replaces a vulnerable exact pin', () => {
  const plan = planSecurityOverrides({
    advisories: {
      a: advisory('@xmldom/xmldom', '>=0.8.15', ['0.8.10']),
      b: advisory('dompurify', '>=3.5.0', ['3.4.16']),
      c: advisory('dompurify', '>=3.5.1', ['3.4.16']),
    },
  }, pkg);
  const next = applySecurityPlan(pkg, plan);
  assert.equal(next.pnpm.overrides['@xmldom/xmldom@^0.8.0'], '0.8.15');
  assert.equal(next.pnpm.overrides.dompurify, '3.5.1');
  assert.equal(overrideSelector('@xmldom/xmldom', '0.9.12'), '@xmldom/xmldom@^0.9.0');
});

test('overrides each major on its own and ignores a major-only fix', () => {
  const plan = planSecurityOverrides({
    advisories: {
      ws8: advisory('ws', '>=8.23.0', ['8.18.3']),
      ws7: advisory('ws', '>=7.5.14', ['7.5.13']),
      glob: advisory('glob', '>=14.0.6', ['10.5.0']),
    },
  }, pkg);
  assert.deepEqual(plan.map((item) => item.selector).sort(), ['ws@7', 'ws@8']);
  const next = applySecurityPlan(pkg, plan);
  assert.equal(next.pnpm.overrides['ws@8'], '8.23.0');
  assert.equal(next.pnpm.overrides['ws@7'], '7.5.14');
  assert.equal(next.pnpm.overrides.glob, '10.5.0');
});

test('leaves a package that is already at the patched version', () => {
  const plan = planSecurityOverrides({
    advisories: {
      a: advisory('next', '>=15.5.29', ['15.5.29']),
    },
  }, pkg);
  assert.deepEqual(plan, []);
});

test('bumps an exact direct pin', () => {
  const plan = planSecurityOverrides({
    advisories: {
      a: advisory('next', '>=15.5.29', ['15.5.28']),
    },
  }, pkg);
  const next = applySecurityPlan(pkg, plan);
  assert.equal(next.dependencies.next, '15.5.29');
  assert.equal(next.pnpm.overrides['next@15'], '15.5.29');
});
