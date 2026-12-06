"use strict";

const { promisify } = require("util");
const real = require("@isaacs/glob-real");

function glob(pattern, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = undefined;
  }
  const promise = real.glob(pattern, options);
  if (typeof callback !== "function") return promise;
  promise.then(
    (matches) => callback(null, matches),
    (error) => callback(error),
  );
}

glob[promisify.custom] = (pattern, options) => real.glob(pattern, options);

for (const key of Object.keys(real)) {
  if (key !== "glob") glob[key] = real[key];
}
glob.glob = glob;
glob.sync = real.sync;

module.exports = glob;
