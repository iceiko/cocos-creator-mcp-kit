/* @cocos/asset-db 的替身：缺失资源报告只调用 queryMissingInfo，无头环境没有资源库，返回空。 */
"use strict";

exports.queryMissingInfo = () => null;
