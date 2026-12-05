// Express 4 не ловит ошибки async-обработчиков сам.
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
