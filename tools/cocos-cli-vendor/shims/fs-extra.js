/* fs-extra 的替身：移植的代码只用到 remove。 */
"use strict";

const fs = require("node:fs");

exports.remove = (target) => fs.promises.rm(target, { recursive: true, force: true });
