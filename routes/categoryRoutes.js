const categoryController = require("../controllers/categoryController");
const express = require("express");
const router = express.Router();
const authController = require("../controllers/authController");
const { requireManagement } = require("../middlewares/requireRole");
router
    .route('/')
    .post(authController.protect, requireManagement, categoryController.createCategory);
    
router
    .route('/')
    .get(authController.protect, categoryController.getAllCategories);
router
    .route('/:id')
    .patch(authController.protect, requireManagement, categoryController.updateCategory)
    .delete(authController.protect, requireManagement, categoryController.deleteCategory);
module.exports = router;
