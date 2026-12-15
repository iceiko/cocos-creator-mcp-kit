/* 领域工具登记表。新增领域：在本目录加一个文件（defineDomain），在这里登记，并在 test/ 里补测试。 */
"use strict";

const DOMAINS = [require("./editor"), require("./scene"), require("./view"), require("./animation"), require("./spine"), require("./text"), require("./ui"), require("./knowledge")];

module.exports = { DOMAINS };
