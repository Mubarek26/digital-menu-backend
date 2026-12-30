const crypto = require("crypto");

// The type that the file is saved and served as. The name that the sender gave
// the file is never used, because it could end in .html and run as a page.
const EXTENSIONS = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const isImage = (file) => Object.hasOwn(EXTENSIONS, file.mimetype);

const imageFileName = (file) =>
  `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${EXTENSIONS[file.mimetype]}`;

module.exports = { MAX_IMAGE_BYTES, imageFileName, isImage };
