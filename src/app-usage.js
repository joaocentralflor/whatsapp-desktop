function aggregateAppUsage(metrics, totalMemoryBytes, logicalProcessorCount) {
  const cpuPercent = metrics.reduce((total, metric) => total + metric.cpu.percentCPUUsage, 0);
  const memoryBytes = metrics.reduce((total, metric) => total + metric.memory.workingSetSize * 1024, 0);
  const processorCount = Math.max(1, logicalProcessorCount);

  return {
    cpuPercent: Math.min(100, cpuPercent / processorCount),
    memoryBytes,
    memoryPercent: totalMemoryBytes > 0 ? (memoryBytes / totalMemoryBytes) * 100 : 0,
  };
}

module.exports = { aggregateAppUsage };
