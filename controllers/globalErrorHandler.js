const AppError = require("../utils/appError");

// Turns known library errors into answers that a person can act on.
const toAppError = (err) => {
  if (err.isOperational) return err;
  if (err.name === "CastError") {
    return new AppError(`Invalid value for ${err.path}.`, 400);
  }
  if (err.code === 11000) {
    return new AppError("This email, phone number or name is already in use.", 400);
  }
  if (err.name === "ValidationError") {
    const messages = Object.values(err.errors || {}).map((e) => e.message);
    return new AppError(messages.join(" ") || "Invalid data.", 400);
  }
  if (err.name === "JsonWebTokenError") {
    return new AppError("Invalid token. Please log in again.", 401);
  }
  if (err.name === "TokenExpiredError") {
    return new AppError("Your token has expired. Please log in again.", 401);
  }
  if (err.name === "MulterError") {
    return new AppError(
      err.code === "LIMIT_FILE_SIZE" ? "This picture is too large." : err.message,
      400
    );
  }
  if (err.type === "entity.parse.failed") {
    return new AppError("The request is not valid JSON.", 400);
  }
  if (err.message === "CORS origin not allowed") {
    return new AppError(err.message, 403);
  }
  return null;
};

// Every request gets an answer, whatever NODE_ENV is set to. Only development
// sees what went wrong inside.
module.exports = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const known = toAppError(err);
  if (!known) console.error("Unexpected error:", err);

  const statusCode = known?.statusCode || 500;
  const body = {
    status: known?.status || "error",
    statusCode,
    message: known && statusCode < 500 ? known.message : "Something went wrong",
  };
  if (process.env.NODE_ENV === "development") {
    body.message = err.message;
    body.stack = err.stack;
  }
  res.status(statusCode).json(body);
};
