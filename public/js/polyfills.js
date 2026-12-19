// Runtime APIs that vendored code uses and Chromium 69 lacks. Loaded as a
// classic script before the modules.
(function () {
  if (typeof window.queueMicrotask !== 'function') {
    window.queueMicrotask = function (fn) { Promise.resolve().then(fn) }
  }
})()
