const test = require('node:test');
const assert = require('node:assert/strict');
const { aggregateAppUsage } = require('../src/app-usage');

test('aggregates CPU and working-set memory across application processes', () => {
  const usage = aggregateAppUsage([
    { cpu: { percentCPUUsage: 20 }, memory: { workingSetSize: 1024 } },
    { cpu: { percentCPUUsage: 40 }, memory: { workingSetSize: 2048 } },
  ], 8 * 1024 * 1024, 4);

  assert.deepEqual(usage, {
    cpuPercent: 15,
    memoryBytes: 3 * 1024 * 1024,
    memoryPercent: 37.5,
  });
});

test('normalizes CPU and memory values when system metrics are at their limits', () => {
  const usage = aggregateAppUsage([
    { cpu: { percentCPUUsage: 250 }, memory: { workingSetSize: 1024 } },
  ], 0, 0);

  assert.equal(usage.cpuPercent, 100);
  assert.equal(usage.memoryBytes, 1024 * 1024);
  assert.equal(usage.memoryPercent, 0);
});
