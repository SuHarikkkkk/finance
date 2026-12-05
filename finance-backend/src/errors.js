export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Ошибки PostgreSQL → понятные HTTP-ответы.
// Триггеры схемы бросают RAISE EXCEPTION с русским текстом (сверенный период,
// несовпадение типа статьи и т.д.) — его показываем пользователю как есть.
export function toHttpError(e) {
  if (e instanceof HttpError) return e;
  switch (e?.code) {
    case '23514': // check_violation
      return new HttpError(
        422,
        e.routine === 'exec_stmt_raise' ? e.message : 'Нарушено ограничение данных',
        e.constraint ? { constraint: e.constraint } : undefined,
      );
    case '23503': // foreign_key_violation
      return new HttpError(409, 'Связанная запись не найдена или используется', { constraint: e.constraint });
    case '23505': // unique_violation
      return new HttpError(409, 'Такая запись уже существует', { constraint: e.constraint });
    case '22P02': // invalid_text_representation
    case '22003': // numeric_value_out_of_range
    case '22007': // invalid_datetime_format
      return new HttpError(400, 'Некорректное значение');
    default:
      return new HttpError(500, 'Внутренняя ошибка сервера');
  }
}
