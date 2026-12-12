const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Ensures Windows CMake/Ninja builds never hit the 260-char MAX_PATH limit
 * by using a short staging directory (e.g. C:\m) and CMAKE_OBJECT_PATH_MAX=100.
 */
module.exports = function withWindowsCmakeFix(config) {
  return withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('CMAKE_OBJECT_PATH_MAX')) {
      const anchor = 'buildConfigField "String", "REACT_NATIVE_RELEASE_LEVEL"';
      const idx = contents.indexOf(anchor);
      if (idx !== -1) {
        const lineEnd = contents.indexOf('\n', idx);
        const injection =
          '\n        externalNativeBuild {\n            cmake {\n                arguments "-DCMAKE_OBJECT_PATH_MAX=128"\n            }\n        }';
        contents = contents.slice(0, lineEnd) + injection + contents.slice(lineEnd);
      }
    }
    if (!contents.includes('buildStagingDirectory')) {
      const signingAnchor = '    signingConfigs {';
      const idx = contents.indexOf(signingAnchor);
      if (idx !== -1) {
        const staging =
          '    externalNativeBuild {\n        cmake {\n            buildStagingDirectory = file("${rootDir.toPath().root}m")\n        }\n    }\n';
        contents = contents.slice(0, idx) + staging + contents.slice(idx);
      }
    }
    mod.modResults.contents = contents;
    return mod;
  });
};
