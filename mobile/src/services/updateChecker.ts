import { APP_GIT_COMMIT, APP_VERSION } from '../buildInfo';
import {
  AppUpdateStatus,
  GitHubReleaseAsset,
  GitHubReleasePayload,
  parseReleaseUpdateStatus,
} from '../utils/updateParser';

export type { AppUpdateStatus, GitHubReleaseAsset, GitHubReleasePayload };
export { parseReleaseUpdateStatus };

const RELEASE_ENDPOINTS = [
  'https://api.github.com/repos/HummaX/Lumio/releases/tags/android-latest',
  'https://api.github.com/repos/HummaX/Lumio/releases/latest',
];

export async function checkForAppUpdate(): Promise<AppUpdateStatus> {
  let lastError: Error | null = null;
  for (const endpoint of RELEASE_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(endpoint, {
        headers: {
          Accept: 'application/vnd.github+json',
        },
        signal: controller.signal,
      });
      if (!resp.ok) {
        lastError = new Error(`HTTP ${resp.status}`);
        if (resp.status === 404) continue;
        throw lastError;
      }
      const data = (await resp.json()) as GitHubReleasePayload;
      return parseReleaseUpdateStatus(data, APP_GIT_COMMIT, APP_VERSION);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Update check failed');
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('Update check failed');
}
