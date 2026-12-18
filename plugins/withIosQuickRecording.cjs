const fs = require('fs');
const path = require('path');
const {
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require('expo/config-plugins');

const APP_GROUP_ID = 'group.app.muki.assistant';
const WIDGET_TARGET_NAME = 'MukiQuickCaptureWidget';
const WIDGET_BUNDLE_ID = 'app.muki.assistant.MukiQuickCaptureWidget';
const IPHONEOS_DEPLOYMENT_TARGET = '16.1';

const MAIN_APP_SOURCE_FILES = [
  { src: ['Shared', 'MukiQuickRecordingShared.swift'], name: 'MukiQuickRecordingShared.swift' },
  { src: ['Shared', 'MukiRecordingIntents.swift'], name: 'MukiRecordingIntents.swift' },
  { src: ['App', 'MukiQuickRecordingCoordinator.swift'], name: 'MukiQuickRecordingCoordinator.swift' },
  { src: ['App', 'MukiIosQuickRecordingModule.swift'], name: 'MukiIosQuickRecordingModule.swift' },
  { src: ['App', 'MukiIosQuickRecordingModule.m'], name: 'MukiIosQuickRecordingModule.m' },
];

const WIDGET_SOURCE_FILES = [
  { src: ['Shared', 'MukiQuickRecordingShared.swift'], name: 'MukiQuickRecordingShared.swift' },
  { src: ['Shared', 'MukiRecordingIntents.swift'], name: 'MukiRecordingIntents.swift' },
  { src: ['Widget', 'MukiQuickCaptureWidgetBundle.swift'], name: 'MukiQuickCaptureWidgetBundle.swift' },
];

const WIDGET_INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>Muki Quick Capture</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
  <key>NSSupportsLiveActivities</key>
  <true/>
</dict>
</plist>
`;

const WIDGET_ENTITLEMENTS_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array>
    <string>${APP_GROUP_ID}</string>
  </array>
</dict>
</plist>
`;

function ensureArrayContains(arr, item) {
  const next = Array.isArray(arr) ? [...arr] : [];
  if (!next.includes(item)) {
    next.push(item);
  }
  return next;
}

function copyDirRecursive(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function withIosQuickRecording(config) {
  // 1. Main app entitlements: App Group for shared temp recording & state handoff
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults['com.apple.security.application-groups'] = ensureArrayContains(
      mod.modResults['com.apple.security.application-groups'],
      APP_GROUP_ID
    );
    return mod;
  });

  // 2. Main app Info.plist: Live Activities, background audio mode, Home Screen Quick Actions
  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSSupportsLiveActivities = true;
    mod.modResults.UIBackgroundModes = ensureArrayContains(
      mod.modResults.UIBackgroundModes,
      'audio'
    );

    const existingShortcuts = Array.isArray(mod.modResults.UIApplicationShortcutItems)
      ? mod.modResults.UIApplicationShortcutItems
      : [];
    const shortcutTypes = new Set(existingShortcuts.map((s) => s && s.UIApplicationShortcutItemType));

    if (!shortcutTypes.has('app.muki.assistant.record_thought')) {
      existingShortcuts.push({
        UIApplicationShortcutItemType: 'app.muki.assistant.record_thought',
        UIApplicationShortcutItemTitle: 'Record a thought',
        UIApplicationShortcutItemIconSymbolName: 'waveform.badge.mic',
        UIApplicationShortcutItemUserInfo: {
          url: 'muki://quick-recording?action=start&source=app',
        },
      });
    }
    if (!shortcutTypes.has('app.muki.assistant.type_note')) {
      existingShortcuts.push({
        UIApplicationShortcutItemType: 'app.muki.assistant.type_note',
        UIApplicationShortcutItemTitle: 'Type a note',
        UIApplicationShortcutItemIconSymbolName: 'square.and.pencil',
        UIApplicationShortcutItemUserInfo: {
          url: 'muki://capture?mode=text',
        },
      });
    }
    mod.modResults.UIApplicationShortcutItems = existingShortcuts;
    return mod;
  });

  // 3. Copy native Swift/ObjC sources into generated ios/ directories
  config = withDangerousMod(config, [
    'ios',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const iosRoot = mod.modRequest.platformProjectRoot;
      const appName = mod.modRequest.projectName || 'Muki';
      const sourceBase = path.join(projectRoot, 'native', 'ios', 'QuickRecording');

      const mainDestDir = path.join(iosRoot, appName, 'QuickRecording');
      const widgetDestDir = path.join(iosRoot, WIDGET_TARGET_NAME);
      fs.mkdirSync(mainDestDir, { recursive: true });
      fs.mkdirSync(widgetDestDir, { recursive: true });

      for (const file of MAIN_APP_SOURCE_FILES) {
        const srcPath = path.join(sourceBase, ...file.src);
        const destPath = path.join(mainDestDir, file.name);
        fs.copyFileSync(srcPath, destPath);
      }

      for (const file of WIDGET_SOURCE_FILES) {
        const srcPath = path.join(sourceBase, ...file.src);
        const destPath = path.join(widgetDestDir, file.name);
        fs.copyFileSync(srcPath, destPath);
      }

      const widgetAssetsSrc = path.join(sourceBase, 'Widget', 'Assets.xcassets');
      const widgetAssetsDest = path.join(widgetDestDir, 'Assets.xcassets');
      copyDirRecursive(widgetAssetsSrc, widgetAssetsDest);

      fs.writeFileSync(path.join(widgetDestDir, 'Info.plist'), WIDGET_INFO_PLIST, 'utf8');
      fs.writeFileSync(
        path.join(widgetDestDir, `${WIDGET_TARGET_NAME}.entitlements`),
        WIDGET_ENTITLEMENTS_PLIST,
        'utf8'
      );

      // Ensure React Native RCTBridgeModule & RCTEventEmitter headers are visible in Swift bridging header
      const bridgingHeaderPath = path.join(iosRoot, appName, `${appName}-Bridging-Header.h`);
      if (fs.existsSync(bridgingHeaderPath)) {
        let bridgingContent = fs.readFileSync(bridgingHeaderPath, 'utf8');
        if (!bridgingContent.includes('React/RCTBridgeModule.h')) {
          bridgingContent += '\n#import <React/RCTBridgeModule.h>\n';
        }
        if (!bridgingContent.includes('React/RCTEventEmitter.h')) {
          bridgingContent += '#import <React/RCTEventEmitter.h>\n';
        }
        fs.writeFileSync(bridgingHeaderPath, bridgingContent, 'utf8');
      }

      return mod;
    },
  ]);

  // 4. Wire Main App sources + MukiQuickCaptureWidget WidgetKit Extension target into Xcode project
  config = withXcodeProject(config, (mod) => {
    const xcodeProject = mod.modResults;
    const appName = mod.modRequest.projectName || 'Muki';
    const appVersion = config.version || '1.1.0';
    const buildNumber = config.ios?.buildNumber || '1';

    const mainTarget = xcodeProject.getFirstTarget();
    const mainTargetUuid = mainTarget?.uuid;
    const mainGroupKey = xcodeProject.getFirstProject().firstProject.mainGroup;

    // 4a. Add main app Swift/ObjC source files to main target.
    // Place the QuickRecording group directly under mainGroup (`ios/`) with path `<appName>/QuickRecording`
    // and add each file by basename so Xcode resolves `ios/<appName>/QuickRecording/<file>` without doubling.
    let appQuickGroupKey = xcodeProject.findPBXGroupKey({ name: 'QuickRecording' });
    if (!appQuickGroupKey) {
      const created = xcodeProject.addPbxGroup(
        [],
        'QuickRecording',
        `${appName}/QuickRecording`
      );
      appQuickGroupKey = created.uuid;
      xcodeProject.addToPbxGroup(appQuickGroupKey, mainGroupKey);
    }

    const appQuickGroup = xcodeProject.getPBXGroupByKey(appQuickGroupKey);
    const existingAppQuickFiles = new Set(
      (appQuickGroup?.children || []).map((c) => c && c.comment)
    );

    for (const file of MAIN_APP_SOURCE_FILES) {
      if (!existingAppQuickFiles.has(file.name)) {
        xcodeProject.addSourceFile(
          file.name,
          { target: mainTargetUuid },
          appQuickGroupKey
        );
      }
    }

    // 4b. Create WidgetKit Extension target if not already present
    const existingWidgetTarget = xcodeProject.pbxTargetByName(WIDGET_TARGET_NAME);
    if (!existingWidgetTarget) {
      const widgetTarget = xcodeProject.addTarget(
        WIDGET_TARGET_NAME,
        'app_extension',
        WIDGET_TARGET_NAME,
        WIDGET_BUNDLE_ID
      );

      const widgetGroup = xcodeProject.addPbxGroup(
        [
          ...WIDGET_SOURCE_FILES.map((f) => f.name),
          'Assets.xcassets',
          'Info.plist',
          `${WIDGET_TARGET_NAME}.entitlements`,
        ],
        WIDGET_TARGET_NAME,
        WIDGET_TARGET_NAME
      );
      xcodeProject.addToPbxGroup(widgetGroup.uuid, mainGroupKey);

      xcodeProject.addBuildPhase(
        WIDGET_SOURCE_FILES.map((f) => `${WIDGET_TARGET_NAME}/${f.name}`),
        'PBXSourcesBuildPhase',
        'Sources',
        widgetTarget.uuid
      );

      xcodeProject.addBuildPhase(
        [`${WIDGET_TARGET_NAME}/Assets.xcassets`],
        'PBXResourcesBuildPhase',
        'Resources',
        widgetTarget.uuid
      );

      xcodeProject.addBuildPhase(
        [
          'WidgetKit.framework',
          'SwiftUI.framework',
          'ActivityKit.framework',
          'AppIntents.framework',
        ],
        'PBXFrameworksBuildPhase',
        'Frameworks',
        widgetTarget.uuid
      );

      // Configure build settings on both Debug & Release configurations for the widget target
      const configurations = xcodeProject.pbxXCBuildConfigurationSection();
      const targetConfigListUuid = widgetTarget.pbxNativeTarget.buildConfigurationList;
      const configList = xcodeProject.pbxXCConfigurationList()[targetConfigListUuid];
      const buildConfigIds = (configList?.buildConfigurations || []).map((c) => c.value);

      for (const configId of buildConfigIds) {
        const cfg = configurations[configId];
        if (!cfg || !cfg.buildSettings) continue;
        cfg.buildSettings.PRODUCT_BUNDLE_IDENTIFIER = `"${WIDGET_BUNDLE_ID}"`;
        cfg.buildSettings.INFOPLIST_FILE = `"${WIDGET_TARGET_NAME}/Info.plist"`;
        cfg.buildSettings.CODE_SIGN_ENTITLEMENTS = `"${WIDGET_TARGET_NAME}/${WIDGET_TARGET_NAME}.entitlements"`;
        cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = IPHONEOS_DEPLOYMENT_TARGET;
        cfg.buildSettings.SWIFT_VERSION = '5.0';
        cfg.buildSettings.MARKETING_VERSION = `"${appVersion}"`;
        cfg.buildSettings.CURRENT_PROJECT_VERSION = `"${buildNumber}"`;
        cfg.buildSettings.TARGETED_DEVICE_FAMILY =
          config.ios?.supportsTablet === false ? '"1"' : '"1,2"';
        cfg.buildSettings.SKIP_INSTALL = 'YES';
        cfg.buildSettings.GENERATE_INFOPLIST_FILE = 'NO';
        cfg.buildSettings.APPLICATION_EXTENSION_API_ONLY = 'YES';
        cfg.buildSettings.SWIFT_ACTIVE_COMPILATION_CONDITIONS = '"$(inherited) MUKI_WIDGET_EXTENSION"';
        cfg.buildSettings.LD_RUNPATH_SEARCH_PATHS =
          '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"';
      }
    }

    return mod;
  });

  return config;
}

module.exports = withIosQuickRecording;
