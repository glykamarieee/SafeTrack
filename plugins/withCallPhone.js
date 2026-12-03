// Adds android.permission.CALL_PHONE so the child phone can auto-dial the
// guardian after an SOS (lib/autoDial.ts, panel comment 2026-12-03).
// Uses the config-plugin helper so the permissions other plugins add
// (location, notifications) are kept.
const { AndroidConfig } = require("expo/config-plugins");

const { withAndroidManifest } = require("expo/config-plugins");

// Android 11+ hides apps that handle "tel:" unless the app declares it, which
// made Linking.openURL("tel:...") fail silently. Declare the dial query too.
function withTelQuery(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.queries = manifest.queries ?? [{}];
    const q = manifest.queries[0];
    q.intent = q.intent ?? [];
    const has = q.intent.some((i) => (i.data ?? []).some((d) => d.$?.["android:scheme"] === "tel"));
    if (!has) {
      q.intent.push({ action: [{ $: { "android:name": "android.intent.action.DIAL" } }], data: [{ $: { "android:scheme": "tel" } }] });
    }
    return cfg;
  });
}

module.exports = function withCallPhone(config) {
  return withTelQuery(AndroidConfig.Permissions.withPermissions(config, ["android.permission.CALL_PHONE"]));
};
