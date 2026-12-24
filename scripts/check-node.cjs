// Run first by start.sh and start.bat, with whatever Node.js is installed: says clearly when it is a version the app does not support.
// Plain CommonJS and old syntax on purpose, so that it runs on an old Node too. Supported: the `engines` of package.json.
'use strict';

/** True for 22.12 or later, 24, and 26 and up (Vite and Vitest do not support 23 or 25). */
function supported(version) {
  var parts = String(version).replace(/^v/, '').split('.');
  var major = Number(parts[0]);
  var minor = Number(parts[1]);
  if (major === 22) return minor >= 12;
  return major === 24 || major >= 26;
}

module.exports = { supported: supported };

if (require.main === module) {
  if (!supported(process.versions.node)) {
    console.log('Node.js ' + process.versions.node + ' is not supported. Install Node.js 22.12 or later (22, 24, or 26 and up; not 23 or 25): https://nodejs.org');
    process.exit(1);
  }
}
