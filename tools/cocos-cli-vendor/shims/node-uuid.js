/* node-uuid 的替身：移植的代码只用到 v4。 */
"use strict";

const crypto = require("node:crypto");

module.exports = { v4: () => crypto.randomUUID() };
