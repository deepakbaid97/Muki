const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
} = require('expo/config-plugins');

const PACKAGE_NAME = 'app.muki.assistant';

const TILE_SERVICE_KT = `package ${PACKAGE_NAME}

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Zero-battery-drain Android Quick Settings Tile for instant Muki Voice Capture.
 * Opens Muki directly into the Voice Capture overlay via muki://capture?mode=voice.
 * Handles Android 14+ (API 34) PendingIntent requirement cleanly.
 */
class MukiCaptureTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        qsTile?.let { tile ->
            tile.state = Tile.STATE_INACTIVE
            tile.label = getString(R.string.qs_tile_muki_capture)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                tile.subtitle = getString(R.string.qs_tile_muki_subtitle)
            }
            tile.updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        val launchCapture = Runnable {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("muki://capture?mode=voice")).apply {
                setPackage(packageName)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val pendingIntent = PendingIntent.getActivity(
                    this,
                    1001,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                startActivityAndCollapse(pendingIntent)
            } else {
                @Suppress("DEPRECATION")
                startActivityAndCollapse(intent)
            }
        }
        unlockAndRun(launchCapture)
    }
}
`;

const IC_QS_MIC_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12,14c1.66,0 3,-1.34 3,-3V5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6C9,12.66 10.34,14 12,14z" />
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M17,11c0,2.76 -2.24,5 -5,5s-5,-2.24 -5,-5H5c0,3.53 2.61,6.43 6,6.92V21h2v-3.08c3.39,-0.49 6,-3.39 6,-6.92H17z" />
</vector>
`;

const IC_SHORTCUT_MIC_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#2D5A7B"
        android:pathData="M12,14c1.66,0 3,-1.34 3,-3V5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6C9,12.66 10.34,14 12,14z" />
    <path
        android:fillColor="#2D5A7B"
        android:pathData="M17,11c0,2.76 -2.24,5 -5,5s-5,-2.24 -5,-5H5c0,3.53 2.61,6.43 6,6.92V21h2v-3.08c3.39,-0.49 6,-3.39 6,-6.92H17z" />
</vector>
`;

const IC_SHORTCUT_NOTE_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#2D5A7B"
        android:pathData="M3,17.25V21h3.75L17.81,9.94l-3.75,-3.75L3,17.25zM20.71,7.04c0.39,-0.39 0.39,-1.02 0,-1.41l-2.34,-2.34c-0.39,-0.39 -1.02,-0.39 -1.41,0l-1.83,1.83 3.75,3.75 1.83,-1.83z" />
</vector>
`;

const SHORTCUTS_XML = `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
    <shortcut
        android:shortcutId="voice_capture"
        android:enabled="true"
        android:icon="@drawable/ic_muki_shortcut_mic"
        android:shortcutShortLabel="@string/shortcut_voice_short"
        android:shortcutLongLabel="@string/shortcut_voice_long">
        <intent
            android:action="android.intent.action.VIEW"
            android:targetPackage="${PACKAGE_NAME}"
            android:targetClass="${PACKAGE_NAME}.MainActivity"
            android:data="muki://capture?mode=voice" />
    </shortcut>
    <shortcut
        android:shortcutId="text_capture"
        android:enabled="true"
        android:icon="@drawable/ic_muki_shortcut_note"
        android:shortcutShortLabel="@string/shortcut_text_short"
        android:shortcutLongLabel="@string/shortcut_text_long">
        <intent
            android:action="android.intent.action.VIEW"
            android:targetPackage="${PACKAGE_NAME}"
            android:targetClass="${PACKAGE_NAME}.MainActivity"
            android:data="muki://capture?mode=text" />
    </shortcut>
</shortcuts>
`;

const STRINGS = {
  qs_tile_muki_capture: 'Muki Voice',
  qs_tile_muki_subtitle: 'Quick Capture',
  shortcut_voice_short: 'Voice thought',
  shortcut_voice_long: 'Capture a voice thought',
  shortcut_text_short: 'Type note',
  shortcut_text_long: 'Type a quick note',
};

function withPixelQuickCapture(config) {
  config = withStringsXml(config, (mod) => {
    const resources = mod.modResults.resources;
    if (!resources.string) resources.string = [];
    for (const [name, value] of Object.entries(STRINGS)) {
      const existing = resources.string.find((s) => s.$?.name === name);
      if (existing) {
        existing._ = value;
      } else {
        resources.string.push({ $: { name }, _: value });
      }
    }
    return mod;
  });

  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (!app) return mod;

    // 1. Register Quick Settings Tile service
    if (!app.service) app.service = [];
    const hasTile = app.service.some((s) => s.$?.['android:name'] === '.MukiCaptureTileService');
    if (!hasTile) {
      app.service.push({
        $: {
          'android:name': '.MukiCaptureTileService',
          'android:exported': 'true',
          'android:icon': '@drawable/ic_muki_qs_mic',
          'android:label': '@string/qs_tile_muki_capture',
          'android:permission': 'android.permission.BIND_QUICK_SETTINGS_TILE',
        },
        'intent-filter': [
          {
            action: [
              {
                $: {
                  'android:name': 'android.service.quicksettings.action.QS_TILE',
                },
              },
            ],
          },
        ],
      });
    }

    // 2. Attach static App Shortcuts metadata to MainActivity
    const mainActivity = app.activity?.find((a) => a.$?.['android:name'] === '.MainActivity');
    if (mainActivity) {
      if (!mainActivity['meta-data']) mainActivity['meta-data'] = [];
      const hasShortcuts = mainActivity['meta-data'].some(
        (m) => m.$?.['android:name'] === 'android.app.shortcuts'
      );
      if (!hasShortcuts) {
        mainActivity['meta-data'].push({
          $: {
            'android:name': 'android.app.shortcuts',
            'android:resource': '@xml/shortcuts',
          },
        });
      }
    }

    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.platformProjectRoot;
      const javaDir = path.join(projectRoot, 'app', 'src', 'main', 'java', ...PACKAGE_NAME.split('.'));
      const drawableDir = path.join(projectRoot, 'app', 'src', 'main', 'res', 'drawable');
      const xmlDir = path.join(projectRoot, 'app', 'src', 'main', 'res', 'xml');

      fs.mkdirSync(javaDir, { recursive: true });
      fs.mkdirSync(drawableDir, { recursive: true });
      fs.mkdirSync(xmlDir, { recursive: true });

      fs.writeFileSync(path.join(javaDir, 'MukiCaptureTileService.kt'), TILE_SERVICE_KT, 'utf8');
      fs.writeFileSync(path.join(drawableDir, 'ic_muki_qs_mic.xml'), IC_QS_MIC_XML, 'utf8');
      fs.writeFileSync(path.join(drawableDir, 'ic_muki_shortcut_mic.xml'), IC_SHORTCUT_MIC_XML, 'utf8');
      fs.writeFileSync(path.join(drawableDir, 'ic_muki_shortcut_note.xml'), IC_SHORTCUT_NOTE_XML, 'utf8');
      fs.writeFileSync(path.join(xmlDir, 'shortcuts.xml'), SHORTCUTS_XML, 'utf8');

      return mod;
    },
  ]);

  return config;
}

module.exports = withPixelQuickCapture;
