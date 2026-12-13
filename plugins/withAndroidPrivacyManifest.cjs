const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const MUKI_BACKUP_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Strict on-device privacy: disable Android <=11 Auto Backup for all domains -->
<full-backup-content>
  <exclude domain="root" path="."/>
  <exclude domain="file" path="."/>
  <exclude domain="database" path="."/>
  <exclude domain="sharedpref" path="."/>
  <exclude domain="external" path="."/>
</full-backup-content>
`;

const MUKI_DATA_EXTRACTION_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Strict on-device privacy: disable Android 12+ cloud backup & device transfer -->
<data-extraction-rules>
  <cloud-backup disableIfNoEncryptionCapabilities="true">
    <exclude domain="root" path="."/>
    <exclude domain="file" path="."/>
    <exclude domain="database" path="."/>
    <exclude domain="sharedpref" path="."/>
    <exclude domain="external" path="."/>
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" path="."/>
    <exclude domain="file" path="."/>
    <exclude domain="database" path="."/>
    <exclude domain="sharedpref" path="."/>
    <exclude domain="external" path="."/>
  </device-transfer>
</data-extraction-rules>
`;

/**
 * Enforces Muki's strict local-only privacy promise in AndroidManifest.xml:
 * - android:allowBackup="false"
 * - Excludes all app data domains from Android Auto Backup & Android 12+ Cloud Backup
 * - Cleanly overrides expo-secure-store's default backup attributes via tools:replace
 */
module.exports = function withAndroidPrivacyManifest(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    const app = manifest.application?.[0];
    if (app && app.$) {
      app.$['android:allowBackup'] = 'false';
      app.$['android:fullBackupContent'] = '@xml/muki_backup_rules';
      app.$['android:dataExtractionRules'] = '@xml/muki_data_extraction_rules';

      const existingReplace = String(app.$['tools:replace'] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const attr of [
        'android:allowBackup',
        'android:fullBackupContent',
        'android:dataExtractionRules',
      ]) {
        if (!existingReplace.includes(attr)) {
          existingReplace.push(attr);
        }
      }
      app.$['tools:replace'] = existingReplace.join(',');
    }

    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const xmlDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, 'muki_backup_rules.xml'), MUKI_BACKUP_RULES_XML, 'utf8');
      fs.writeFileSync(
        path.join(xmlDir, 'muki_data_extraction_rules.xml'),
        MUKI_DATA_EXTRACTION_RULES_XML,
        'utf8'
      );
      return mod;
    },
  ]);

  return config;
};
