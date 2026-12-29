const multer = require("multer");
const AppError = require("../utils/appError");
const { MAX_IMAGE_BYTES, imageFileName, isImage } = require("../utils/imageFile");

// Set up storage for uploaded files
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/foods");
  },
  filename: (req, file, cb) => {
    cb(null, imageFileName(file));
  },
});

// file filter
const fileFilter = (req, file, cb) => {
  if (isImage(file)) {
    cb(null, true); // Accept the file
  } else {
    // send error
    cb(new AppError("Invalid file type. Only images are allowed.", 400), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: MAX_IMAGE_BYTES },
});
const uploadImage = upload.single("image");
module.exports = uploadImage;
