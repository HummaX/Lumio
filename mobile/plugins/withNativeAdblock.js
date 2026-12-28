const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withAndroidStyles, withDangerousMod, withMainApplication } = require('@expo/config-plugins');

const SENTINEL = 'CLOUDCINEMA_NATIVE_ADBLOCK';
const DOWNLOAD_SENTINEL = 'CLOUDCINEMA_NATIVE_DOWNLOAD_INTERCEPT';
const ANDROID_SRC_DIR = path.join(__dirname, 'android-src');

function resolveBuildAllowedServerHost() {
  const raw = String(process.env.EXPO_PUBLIC_SERVER_URL || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = (u.hostname || '').toLowerCase().replace(/^www\./, '');
    return /^[a-z0-9.-]+$/.test(host) ? host : '';
  } catch {
    return '';
  }
}

const BUILD_ALLOWED_SERVER_HOST = resolveBuildAllowedServerHost();

function loadAndroidTemplate(filename, replacements = {}) {
  const srcPath = path.join(ANDROID_SRC_DIR, filename);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing Android native source template: ${srcPath}`);
  }
  let out = fs.readFileSync(srcPath, 'utf8');
  for (const [token, value] of Object.entries(replacements)) {
    out = out.split(token).join(value);
  }
  return out;
}

function patchRncWebViewClient(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Expected react-native-webview file not found: ${filePath}`);
  }
  let src = fs.readFileSync(filePath, 'utf8');
  if (src.includes(SENTINEL)) {
    return;
  }

  const pageStartedHook = 'super.onPageStarted(webView, url, favicon);';
  if (!src.includes(pageStartedHook)) {
    throw new Error('Could not find onPageStarted hook in RNCWebViewClient.java');
  }
  src = src.replace(
    pageStartedHook,
    `${pageStartedHook}\n      CCAdBlockEngine.ensureLoaded(webView.getContext().getApplicationContext()); /* ${SENTINEL} */`
  );

  const classDecl = 'public class RNCWebViewClient extends WebViewClient {';
  if (!src.includes(classDecl)) {
    throw new Error('Could not find RNCWebViewClient class declaration');
  }
  const interceptMethod = `${classDecl}
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse blocked = CCAdBlockEngine.maybeBlock(request);
        if (blocked != null) {
            return blocked;
        }
        CCAdBlockEngine.inspectMediaRequest(request);
        return super.shouldInterceptRequest(view, request);
    }`;

  src = src.replace(classDecl, interceptMethod);
  fs.writeFileSync(filePath, src, 'utf8');
}

function patchRncWebViewManager(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Expected react-native-webview file not found: ${filePath}`);
  }
  let src = fs.readFileSync(filePath, 'utf8');
  if (src.includes(DOWNLOAD_SENTINEL)) {
    return;
  }

  const downloadAnchor = `        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimetype, contentLength ->
            webView.setIgnoreErrFailedForThisURL(url)`;
  if (!src.includes(downloadAnchor)) {
    throw new Error('Could not find setDownloadListener hook in RNCWebViewManagerImpl.kt');
  }

  const downloadIntercept = `        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimetype, contentLength ->
            /* ${DOWNLOAD_SENTINEL} */
            webView.setIgnoreErrFailedForThisURL(url)
            try {
                var fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                fileName = fileName.replace(invalidCharRegex, "_")
                val payload = JSONObject()
                payload.put("url", url ?: "")
                payload.put("userAgent", userAgent ?: "")
                payload.put("contentDisposition", contentDisposition ?: "")
                payload.put("mimetype", mimetype ?: "")
                payload.put("fileName", fileName)
                payload.put("pageUrl", webView.url ?: "")
                payload.put("pageTitle", webView.title ?: "")
                payload.put("contentLength", contentLength)
                webView.reactApplicationContext
                    .getJSModule(com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("CCWebViewDownload", payload.toString())
                return@DownloadListener
            } catch (e: Throwable) {
                Log.w(TAG, "CloudCinema download intercept failed, falling back", e)
            }`;

  src = src.replace(downloadAnchor, downloadIntercept);
  fs.writeFileSync(filePath, src, 'utf8');
}

const withNativeAdblock = (config) => {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const platformRoot = modConfig.modRequest.platformProjectRoot;
      const androidPackage = modConfig.android?.package || 'com.cloudcinema.app';

      // 1. Copy bundled domain list into Android assets
      const srcDomains = path.join(projectRoot, 'assets', 'adblock_domains.txt');
      if (!fs.existsSync(srcDomains)) {
        throw new Error(`Missing adblock domain asset at ${srcDomains}. Run node scripts/update-adblock-list.mjs first.`);
      }
      const destAssetsDir = path.join(platformRoot, 'app', 'src', 'main', 'assets');
      fs.mkdirSync(destAssetsDir, { recursive: true });
      fs.copyFileSync(srcDomains, path.join(destAssetsDir, 'adblock_domains.txt'));

      // 2. Write CCAdBlockEngine.java & patch RNCWebViewClient / RNCWebViewManagerImpl inside react-native-webview
      const rncDir = path.join(
        projectRoot,
        'node_modules',
        'react-native-webview',
        'android',
        'src',
        'main',
        'java',
        'com',
        'reactnativecommunity',
        'webview'
      );
      if (!fs.existsSync(rncDir)) {
        throw new Error(`react-native-webview Android directory missing: ${rncDir}`);
      }
      fs.writeFileSync(
        path.join(rncDir, 'CCAdBlockEngine.java'),
        loadAndroidTemplate('CCAdBlockEngine.java', {
          __ALLOWED_SERVER_HOST__: BUILD_ALLOWED_SERVER_HOST,
        }),
        'utf8'
      );
      patchRncWebViewClient(path.join(rncDir, 'RNCWebViewClient.java'));
      patchRncWebViewManager(path.join(rncDir, 'RNCWebViewManagerImpl.kt'));

      // 3. Write Kotlin native bridge, foreground service, and package in Android app package
      const appPkgDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        ...androidPackage.split('.')
      );
      fs.mkdirSync(appPkgDir, { recursive: true });
      const pkgVars = { __ANDROID_PACKAGE__: androidPackage };
      fs.writeFileSync(
        path.join(appPkgDir, 'CCBrowserBridgeModule.kt'),
        loadAndroidTemplate('CCBrowserBridgeModule.kt', pkgVars),
        'utf8'
      );
      fs.writeFileSync(
        path.join(appPkgDir, 'CCDownloadService.kt'),
        loadAndroidTemplate('CCDownloadService.kt', pkgVars),
        'utf8'
      );
      fs.writeFileSync(
        path.join(appPkgDir, 'CCBrowserBridgePackage.kt'),
        loadAndroidTemplate('CCBrowserBridgePackage.kt', pkgVars),
        'utf8'
      );

      // 4. Write FileProvider path XML for in-app APK updates
      const xmlDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'cc_apk_paths.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <external-files-path name="apk_downloads" path="Download/" />
</paths>
`,
        'utf8'
      );

      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const app = manifest.application && manifest.application[0];
    if (app) {
      app.$ = app.$ || {};
      app.$['android:allowBackup'] = 'false';
      app.provider = app.provider || [];
      const authority = '${applicationId}.ccapkprovider';
      const exists = app.provider.some(
        (p) => p.$ && p.$['android:authorities'] === authority
      );
      if (!exists) {
        app.provider.push({
          $: {
            'android:name': 'androidx.core.content.FileProvider',
            'android:authorities': authority,
            'android:exported': 'false',
            'android:grantUriPermissions': 'true',
          },
          'meta-data': [
            {
              $: {
                'android:name': 'android.support.FILE_PROVIDER_PATHS',
                'android:resource': '@xml/cc_apk_paths',
              },
            },
          ],
        });
      }

      app.service = app.service || [];
      const svcExists = app.service.some(
        (s) => s.$ && s.$['android:name'] === '.CCDownloadService'
      );
      if (!svcExists) {
        app.service.push({
          $: {
            'android:name': '.CCDownloadService',
            'android:foregroundServiceType': 'dataSync',
            'android:exported': 'false',
          },
        });
      }
    }
    return modConfig;
  });

  config = withAndroidStyles(config, (modConfig) => {
    const styles = modConfig.modResults.resources?.style || [];
    const appTheme = styles.find((s) => s.$ && s.$.name === 'AppTheme');
    if (appTheme) {
      appTheme.item = appTheme.item || [];
      const cutoutKey = 'android:windowLayoutInDisplayCutoutMode';
      const existing = appTheme.item.find((it) => it.$ && it.$.name === cutoutKey);
      if (existing) {
        existing._ = 'shortEdges';
      } else {
        appTheme.item.push({ $: { name: cutoutKey }, _: 'shortEdges' });
      }
    }
    return modConfig;
  });

  config = withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('CCBrowserBridgePackage')) {
      if (contents.includes('return packages')) {
        contents = contents.replace(
          'return packages',
          'packages.add(CCBrowserBridgePackage())\n            return packages'
        );
      } else {
        throw new Error('Could not locate "return packages" inside MainApplication');
      }
      modConfig.modResults.contents = contents;
    }
    return modConfig;
  });

  return config;
};

module.exports = withNativeAdblock;
