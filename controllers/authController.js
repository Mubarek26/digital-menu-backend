const catchAsync = require("../utils/catchAsync");
const jwt = require("jsonwebtoken");
const User = require("../models/UserModel");
const AppError = require("../utils/appError");
const promisify = require("util").promisify;
const crypto = require("crypto");
const sendEmail = require("../utils/email");
const validator = require("validator");
const path = require("path");
const { ADMINS, hasRole } = require("../middlewares/requireRole");
const singToken = async (id) => {
  return jwt.sign({ id: id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN,
  });
};

const tokenFrom = (req) => {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.split(" ")[1];
  return req.cookies?.jwt;
};

const createSendToken = catchAsync(async (user, statusCode, res) => {
  const token = await singToken(user._id);
  // remove password from output
  user.password = undefined;
  const isProduction = process.env.NODE_ENV === "production";
  const cookieOptions = {
    expires: new Date(
      Date.now() + process.env.JWT_COOKIE_EXPIRES_IN * 24 * 60 * 60 * 1000
    ),
    secure: isProduction,
    httpOnly: true,
    sameSite: isProduction ? "none" : "lax",
    path: "/"
  };
  res.cookie("jwt", token, cookieOptions);
  res.status(statusCode).json({
    status: "success",
    token,
    data: {
      user,
    },
  });
});
// Finds whose token this is, or returns null when it is missing or not valid.
const userFromToken = async (token) => {
  if (!token) return null;
  try {
    const decoded = await promisify(jwt.verify)(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select("+active");
    if (!user || !user.active || user.changedPasswordAfter(decoded.iat)) {
      return null;
    }
    return user;
  } catch (err) {
    return null;
  }
};

// The dashboard adds staff through this same route, so a role is accepted only
// from a logged-in administrator. Everyone else becomes a customer.
const roleForNewUser = async (req) => {
  const requested = req.body.role;
  if (!requested || requested === "user") return "user";

  const actor = await userFromToken(tokenFrom(req));
  if (!hasRole(actor, ADMINS)) {
    throw new AppError("Only an administrator can create staff accounts", 403);
  }
  if (requested === "superadmin" && !hasRole(actor, ["superadmin"])) {
    throw new AppError("Only a superadmin can create a superadmin", 403);
  }
  return requested;
};

exports.userFromToken = userFromToken;

exports.signup = catchAsync(async (req, res, next) => {
  const photoFilename = req.file ? req.file.filename : req.body.photo;

  const email = String(req.body.email || "").trim().toLowerCase();
  const phoneNumber = String(req.body.phoneNumber || "")
    .trim()
    .replace(/^\+/, "");
  if (!validator.isEmail(email) || !/^\d+$/.test(phoneNumber)) {
    return next(
      new AppError("Please provide a valid email and phone number", 400)
    );
  }

  const userExists = await User.findOne({ $or: [{ email }, { phoneNumber }] });

  if (userExists) {
    return next(
      new AppError("User with this email or phone number already exists", 400)
    );
  }

  const newUser = await User.create({
    name: req.body.name,
    email,
    password: req.body.password,
    passwordConfirm: req.body.passwordConfirm,
    photo: photoFilename || "https://res.cloudinary.com/domm1m4dm/image/upload/v1767001113/296fe121-5dfa-43f4-98b5-db50019738a7_zyqlo9.jpg", // Default photo if not provided
    phoneNumber,
    // passwordChangedAt: req.body.passwordChangedAt || Date.now(),
    role: await roleForNewUser(req),
  });
  createSendToken(newUser, 200, res);
});

exports.login = catchAsync(async (req, res, next) => {
  const { email, phoneNumber, identifier, password } = req.body;

  // Accept either email or phone number (identifier acts as a combined field)
  var loginField = (email || phoneNumber || identifier || "").toString().trim();

  if (!loginField || !password) {
    return next(
      new AppError("Please provide email or phone number and password!", 400)
    );
  }

  if (loginField.startsWith("+")) {
    loginField = loginField.slice(1);
  }

  let query;
  if (validator.isEmail(loginField)) {
    query = { email: loginField.toLowerCase() };
  } else if (/^\d+$/.test(loginField)) {
    query = { phoneNumber: loginField };
  } else {
    return next(
      new AppError("Please provide a valid email or phone number!", 400)
    );
  }

  const user = await User.findOne(query).select("+password +active");

  // The same answer for an unknown account and a wrong password, so that nobody
  // can find out who has an account.
  if (!user || !(await user.correctPassword(String(password), user.password))) {
    return next(new AppError("Incorrect credentials", 401));
  }

  if (!user.active) {
    return next(
      new AppError("This account is deactivated. Please contact support.", 403)
    );
  }

  createSendToken(user, 200, res);
});

exports.logout = catchAsync(async (req, res, next) => {
  res.clearCookie("jwt", {
    httpOnly: true,
    secure: false, // true if HTTPS
    sameSite: "lax", // careful: none requires secure:true in browsers
    path: "/", // must match original cookie path
  });
  res.send("Cookie cleared!");
});

exports.protect = catchAsync(async (req, res, next) => {
  const token = tokenFrom(req);
  if (!token) {
    return next(
      new AppError("you are not logged in! please login to get access", 401)
    );
  }

  const decoded = await promisify(jwt.verify)(token, process.env.JWT_SECRET);
  if (!decoded) {
    return next(new AppError("Invalid token! Please login again.", 401));
  }
  // check the user still exists
  const freshUser = await User.findById(decoded.id).select("+active");
  if (!freshUser) {
    return next(
      new AppError(
        "The user belonging to this token does no longer exist.",
        401
      )
    );
  }
  // Check if user changed password after the token was issued
  if (freshUser.changedPasswordAfter(decoded.iat)) {
    return next(
      new AppError("User recently changed password! Please log in again.", 401)
    );
  }
  // check if the current user is active
  if (!freshUser.active) {
    return next(
      new AppError(
        "Your account is deactivated or deleted. Please contact support.",
        403
      )
    );
  }
  req.user = freshUser; // Attach the user to the request object

  next();
});

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (req.user && req.user.role === "superadmin") {
      return next();
    }
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError("You do not have permision to access this!", 403)
      );
    }
    next();
  };
};

exports.forgotPassword = catchAsync(async (req, res, next) => {
  // get user based on posted emaiil
  const email = String(req.body.email || "").trim().toLowerCase();
  const answer = {
    status: "success",
    message: "If an account uses this email, we sent it a reset link.",
  };
  const user = await User.findOne({ email });
  // Do not reveal who has an account.
  if (!user) return res.status(200).json(answer);
  //generate the random reset token

  const resetToken = user.createPasswordResetToken();
  await user.save({ validateBeforeSave: false });
  //send it to user's email
  const resetURL = `${process.env.FRONTEND_URL}/resetPassword/${resetToken}`;
  const message =
    `Forgot your password? Please use the link below to set a new password and confirm it` +
    `Confirm to: ${resetURL}.\nIf you didn't forget your password, please ignore this email!`;
  try {
    await sendEmail({
      email: user.email,
      subject: "Your password reset token (valid for 10 minutes)",
      message,
    });
    return res.status(200).json(answer);
  } catch (err) {
    console.error("Error sending password reset email:", err);
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    await user.save({ validateBeforeSave: false });
    return next(
      new AppError(
        "There was an error sending the email. Try again later!",
        500
      )
    );
  }
});

exports.resetPassword = catchAsync(async (req, res, next) => {
  // 1. Get user based on the token
  const hashedToken = crypto
    .createHash("sha256")
    .update(req.params.token)
    .digest("hex");
  const user = await User.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpires: { $gt: Date.now() }, // Check if token is still valid
  });
  // 2. if the token has not expired, and there is user, set the new password
  if (!user) {
    return next(new AppError("Token is invalid or has expired", 400));
  }
  // 3. Update changedPasswordAt property for the user
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;
  user.resetPasswordToken = undefined;
  user.resetPasswordExpires = undefined;
  await user.save();
  // 4. log the user in, send JWT
  const token = await singToken(user._id);
  // 5. Send response
  res.status(200).json({
    status: "success",
    token,
  });
});

exports.updatePassword = catchAsync(async (req, res, next) => {
  // 1. Get user from collection
  const user = await User.findById(req.user._id).select("+password");
  // 2. Check if POSTed current password is correct
  if (!(await user.correctPassword(req.body.currentPassword, user.password))) {
    return next(new AppError("Your current password is wrong.", 401));
  }
  // 3. If so, update password
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;

  await user.save();
  // 4. Log user in, send JWT
  const token = await singToken(user._id);
  res.status(200).json({
    status: "success",
    token,
  });
});
