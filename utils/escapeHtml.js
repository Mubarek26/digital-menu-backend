const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

module.exports = (value) =>
  String(value).replace(/[&<>"']/g, (character) => ENTITIES[character]);
