// Adds android.permission.CALL_PHONE so the child phone can auto-dial the
// guardian after an SOS (lib/autoDial.ts, panel comment 2026-12-03).
// Uses the config-plugin helper so the permissions other plugins add
// (location, notifications) are kept.
const { AndroidConfig } = require("expo/config-plugins");

module.exports = function withCallPhone(config) {
  return AndroidConfig.Permissions.withPermissions(config, ["android.permission.CALL_PHONE"]);
};
