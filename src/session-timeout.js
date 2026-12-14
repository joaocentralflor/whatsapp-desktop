const DEFAULT_SESSION_TIMEOUT_MINUTES = 30;
const MIN_SESSION_TIMEOUT_MINUTES = 1;
const MAX_SESSION_TIMEOUT_MINUTES = 1440;

function validateSessionTimeoutMinutes(value) {
  if (
    !Number.isInteger(value)
    || value < MIN_SESSION_TIMEOUT_MINUTES
    || value > MAX_SESSION_TIMEOUT_MINUTES
  ) {
    throw new Error(
      `O tempo de bloqueio deve ser um número inteiro entre ${MIN_SESSION_TIMEOUT_MINUTES} e ${MAX_SESSION_TIMEOUT_MINUTES} minutos.`,
    );
  }
  return value;
}

function createInactivityTimer(onTimeout) {
  let timer;

  function start(timeoutMs) {
    clearTimeout(timer);
    const deadline = Date.now() + timeoutMs;
    timer = setTimeout(() => {
      timer = undefined;
      onTimeout();
    }, Math.max(0, deadline - Date.now()));
    return deadline;
  }

  return {
    start,
    cancel() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

module.exports = {
  DEFAULT_SESSION_TIMEOUT_MINUTES,
  MAX_SESSION_TIMEOUT_MINUTES,
  MIN_SESSION_TIMEOUT_MINUTES,
  createInactivityTimer,
  validateSessionTimeoutMinutes,
};
