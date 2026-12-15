/* lodash 的替身：移植的代码只用到 findLast。 */
"use strict";

function findLast(list, predicate) {
    if (!list) return undefined;
    for (let index = list.length - 1; index >= 0; index--) {
        if (predicate(list[index], index, list)) return list[index];
    }
    return undefined;
}

module.exports = findLast;
module.exports.findLast = findLast;
module.exports.default = findLast;
