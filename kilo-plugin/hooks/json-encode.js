#!/usr/bin/env node
// JSON encode helper for shell scripts - properly escapes strings for JSON

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: json-encode.js <string1> [string2] ...');
  process.exit(1);
}

// Output each argument as a properly JSON-encoded string, one per line
for (const arg of args) {
  console.log(JSON.stringify(arg));
}
