package com.reactnativecommunity.webview;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

public final class CCAdBlockEngine {
    public interface MediaListener {
        void onMediaDetected(String url, String kind, String referer, String origin, String userAgent);
    }
    private static final Set<String> DEFAULT_DOMAINS = new HashSet<>(Arrays.asList(
            "doubleclick.net", "googlesyndication.com", "pagead2.googlesyndication.com",
            "tpc.googlesyndication.com", "googleadservices.com", "google-analytics.com",
            "googletagmanager.com", "googletagservices.com", "adservice.google.com",
            "imasdk.googleapis.com", "2mdn.net", "amazon-adsystem.com",
            "trafficjunky.net", "trafficjunky.com", "adtng.com", "hubtraffic.com",
            "etahub.com", "exoclick.com", "exosrv.com", "realsrv.com",
            "syndication.realsrv.com", "magsrv.com", "a.magsrv.com", "pemsrv.com",
            "tsyndicate.com", "tsyndicate.net", "juicyads.com", "jads.co",
            "trafficstars.com", "trafficfactory.biz", "ero-advertising.com",
            "plugrush.com", "adspyglass.com", "adxadserv.com", "crakrevenue.com",
            "xlirdr.com", "mnaspm.com", "go.oclasrv.com", "betterbannerscloud.com",
            "popads.net", "popcash.net", "propellerads.com", "propellerclick.com",
            "propu.sh", "adsterra.com", "adsterratech.com", "highperformanceformat.com",
            "topcreativeformat.com", "hilltopads.net", "monetag.com", "clickadu.com",
            "admaven.com", "adcash.com", "criteo.com", "criteo.net",
            "taboola.com", "outbrain.com", "mgid.com", "revcontent.com",
            "pubmatic.com", "openx.net", "rubiconproject.com", "adnxs.com",
            "adsrvr.org", "teads.tv", "spotxchange.com", "spotx.tv",
            "springserve.com", "innovid.com", "moatads.com", "doubleverify.com",
            "adsafeprotected.com", "scorecardresearch.com", "quantserve.com",
            "stripchat.com", "chaturbate.com", "bongacams.com", "livejasmin.com",
            "exdynsrv.com", "wpadmngr.com", "s.pemsrv.com", "clickadilla.com", "adskeeper.com",
            "hotjar.com", "hotjar.io", "mouseflow.com", "freshmarketer.com", "luckyorange.com",
            "luckyorange.net", "stats.wp.com", "bugsnag.com", "sentry.io", "sentry-cdn.com",
            "getsentry.com", "adtago.s3.amazonaws.com", "analyticsengine.s3.amazonaws.com",
            "analytics.s3.amazonaws.com", "advice-ads.s3.amazonaws.com", "analytics.google.com",
            "app-measurement.com", "ads.yahoo.com", "analytics.yahoo.com", "geo.yahoo.com",
            "udcm.yahoo.com", "analytics.query.yahoo.com", "partnerads.ysm.yahoo.com",
            "log.fc.yahoo.com", "gemini.yahoo.com", "adtech.yahooinc.com", "mc.yandex.ru",
            "mc.yandex.com", "metrika.yandex.ru", "adfox.yandex.ru", "an.yandex.ru",
            "appmetrica.yandex.ru", "adfstat.yandex.ru", "extmaps-api.yandex.net",
            "pixel.facebook.com", "an.facebook.com", "ads-twitter.com", "ads-api.twitter.com",
            "ads.linkedin.com", "analytics.pointdrive.linkedin.com", "ads.pinterest.com",
            "log.pinterest.com", "analytics.pinterest.com", "trk.pinterest.com",
            "events.reddit.com", "events.redditmedia.com", "ads.youtube.com", "ads.tiktok.com",
            "ads-api.tiktok.com", "analytics.tiktok.com", "ads-sg.tiktok.com",
            "analytics-sg.tiktok.com", "business-api.tiktok.com", "log.byteoversea.com",
            "bat.bing.com", "ads.bing.com", "media.net", "adcolony.com", "unityads.unity3d.com",
            "samsungads.com", "smetrics.samsung.com", "nmetrics.samsung.com",
            "samsung-com.112.2o7.net", "analytics-api.samsunghealthcn.com", "iadsdk.apple.com",
            "metrics.icloud.com", "metrics.mzstatic.com", "api-adservices.apple.com",
            "books-analytics-events.apple.com", "weather-analytics-events.apple.com",
            "notes-analytics-events.apple.com", "api.ad.xiaomi.com", "data.mistat.xiaomi.com",
            "data.mistat.india.xiaomi.com", "data.mistat.rus.xiaomi.com", "sdkconfig.ad.xiaomi.com",
            "sdkconfig.ad.intl.xiaomi.com", "tracking.rus.miui.com", "adsfs.oppomobile.com",
            "adx.ads.oppomobile.com", "ck.ads.oppomobile.com", "data.ads.oppomobile.com",
            "iot-eu-logser.realme.com", "iot-logser.realme.com", "bdapi-ads.realmemobile.com",
            "bdapi-in-ads.realmemobile.com", "metrics.data.hicloud.com", "metrics2.data.hicloud.com",
            "grs.hicloud.com", "logservice.hicloud.com", "logservice1.hicloud.com",
            "logbak.hicloud.com", "click.oneplus.cn", "open.oneplus.net"
    ));

    private static final Pattern AD_URL_PATTERN = Pattern.compile(
            "(/pagead/|/vast\\.xml|/vast\\?|/vpaid|/popunder|/adserver|/adservice|/ad-provider|/clicktrack|/ad_tag|/preroll|/midroll|/postroll|/bannerad|/gpt/pubads|/imasdk|/trafficjunky|/adtng|/exoclick|/get_ads|/creatives/)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern VIDEO_PAYLOAD_PATTERN = Pattern.compile(
            "\\.(?:mp4|m3u8|mpd|ts|m4s|webm)(?:[?#]|$)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern AD_VIDEO_PATH_PATTERN = Pattern.compile(
            "(/vast|/vpaid|/preroll|/midroll|/postroll|/creatives/|/ads/|/banner)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern EMBED_PAGE_PATTERN = Pattern.compile(
            "((?:^|\\.|//)(?:streamtape|strtape|stape|mixdrop|mxdrop|dood|d0000d|ds2play|doodstream|filemoon|voe|vidoza|upstream|streamwish|vidhide|lulustream|vtube|supervideo|vidmoly|wolfstream)\\.[a-z]{2,6}/(?:e|v|d|f|embed|watch)/|(?:^|/)(?:e|embed)/[A-Za-z0-9_-]{6,}/[^/?#]+\\.(?:mp4|webm|mkv|mov)(?:[?#]|$))",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern NOISE_MEDIA_PATTERN = Pattern.compile(
            "((?:^|/)(?:seg|chunk|frag)[_-]?\\d+[^/]*\\.(?:m4s|ts)(?:[?#]|$)|(?:^|[/_.-])(?:preview|preview[_-]?clips?|thumb|thumbnails?|tmb\\d*|sample|storyboard|mediabook|teaser|hover|preroll|midroll|postroll|bumper|creatives|banner[_-]?video|ad[_-]?video|promo[_-]?clip|subtitles?|caption|audio[_-]?only)(?:$|[/_?.?-])|\\.(?:vtt|bif|srt)(?:[?#]|$))",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern STREAM_ENDPOINT_PATTERN = Pattern.compile(
            "(/get_video\\?|mxcontent\\.net/|tapecontent\\.net/)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern HLS_URL_PATTERN = Pattern.compile("\\.m3u8(?:[?#]|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern DASH_URL_PATTERN = Pattern.compile("\\.mpd(?:[?#]|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern MP4_URL_PATTERN = Pattern.compile("\\.(?:mp4|m4v|webm|mkv|mov)(?:[?#]|$)", Pattern.CASE_INSENSITIVE);

    private static volatile Set<String> blockedDomains = Collections.unmodifiableSet(DEFAULT_DOMAINS);
    private static volatile Set<String> customBlockedDomains = Collections.emptySet();
    private static volatile Set<String> remoteBlockedDomains = Collections.emptySet();
    private static volatile String allowedServerHost = "__ALLOWED_SERVER_HOST__";
    private static final AtomicBoolean loadStarted = new AtomicBoolean(false);
    private static volatile boolean enabled = true;
    private static final AtomicLong blockedCount = new AtomicLong(0);
    private static volatile MediaListener mediaListener = null;
    private static final ConcurrentHashMap<String, Long> recentSniffedMedia = new ConcurrentHashMap<>();

    private CCAdBlockEngine() {}

    public static void setMediaListener(MediaListener listener) {
        mediaListener = listener;
    }

    public static void ensureLoaded(final Context appContext) {
        if (appContext == null || !loadStarted.compareAndSet(false, true)) {
            return;
        }
        Thread loader = new Thread(() -> {
            try {
                Set<String> next = new HashSet<>(DEFAULT_DOMAINS);
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(appContext.getAssets().open("adblock_domains.txt"), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        String clean = cleanHost(line);
                        if (!clean.isEmpty()) {
                            next.add(clean);
                        }
                    }
                }
                blockedDomains = Collections.unmodifiableSet(next);
            } catch (Throwable ignored) {
                // Keep DEFAULT_DOMAINS active if asset read fails
            }
        }, "CCAdBlockLoader");
        loader.setDaemon(true);
        loader.start();
    }

    public static void setEnabled(boolean value) {
        enabled = value;
    }

    public static void setAllowedServerHost(String rawHost) {
        allowedServerHost = cleanHost(rawHost);
    }

    public static void setCustomBlockedDomains(java.util.Collection<String> domains) {
        if (domains == null || domains.isEmpty()) {
            customBlockedDomains = Collections.emptySet();
            return;
        }
        Set<String> next = new HashSet<>();
        for (String raw : domains) {
            String clean = cleanHost(raw);
            if (!clean.isEmpty() && clean.indexOf('.') != -1) {
                next.add(clean);
            }
        }
        customBlockedDomains = Collections.unmodifiableSet(next);
    }

    public static void setRemoteBlockedDomains(java.util.Collection<String> domains) {
        if (domains == null || domains.isEmpty()) {
            remoteBlockedDomains = Collections.emptySet();
            return;
        }
        int capacity = Math.max(16, (domains.size() * 4) / 3 + 1);
        Set<String> next = new HashSet<>(capacity);
        for (String raw : domains) {
            String clean = cleanHost(raw);
            if (!clean.isEmpty() && clean.indexOf('.') != -1) {
                next.add(clean);
            }
        }
        remoteBlockedDomains = Collections.unmodifiableSet(next);
    }

    public static boolean isEnabled() {
        return enabled;
    }

    public static long getBlockedCount() {
        return blockedCount.get();
    }

    private static String cleanHost(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.US);
        if (s.startsWith("www.")) {
            s = s.substring(4);
        }
        return s;
    }

    private static boolean isPrivateOrLocalHost(String host) {
        if (host.isEmpty() || "localhost".equals(host) || "127.0.0.1".equals(host)) {
            return true;
        }
        String serverHost = allowedServerHost;
        if (!serverHost.isEmpty() && (serverHost.equals(host) || host.endsWith("." + serverHost))) {
            return true;
        }
        if (host.startsWith("10.") || host.startsWith("192.168.")) {
            return true;
        }
        if (host.startsWith("172.")) {
            int dot = host.indexOf('.', 4);
            if (dot > 4) {
                try {
                    int second = Integer.parseInt(host.substring(4, dot));
                    if (second >= 16 && second <= 31) return true;
                } catch (NumberFormatException ignored) {}
            }
        }
        return false;
    }

    public static boolean isHostBlocked(String rawHost) {
        String clean = cleanHost(rawHost);
        if (clean.isEmpty()) return false;
        Set<String> set = blockedDomains;
        Set<String> custom = customBlockedDomains;
        Set<String> remote = remoteBlockedDomains;
        if (set.contains(clean) || custom.contains(clean) || remote.contains(clean)) return true;
        int idx = clean.indexOf('.');
        while (idx != -1) {
            String parent = clean.substring(idx + 1);
            if (parent.indexOf('.') == -1) break;
            if (set.contains(parent) || custom.contains(parent) || remote.contains(parent)) return true;
            idx = clean.indexOf('.', idx + 1);
        }
        return false;
    }

    public static WebResourceResponse maybeBlock(WebResourceRequest request) {
        if (!enabled || request == null || request.isForMainFrame()) {
            return null;
        }
        Uri uri = request.getUrl();
        if (uri == null) return null;
        String scheme = uri.getScheme();
        if (scheme == null) return null;
        String lowerScheme = scheme.toLowerCase(Locale.US);
        if (!"http".equals(lowerScheme) && !"https".equals(lowerScheme)) {
            return null;
        }

        String url = uri.toString();
        String host = cleanHost(uri.getHost());
        if (isPrivateOrLocalHost(host)) {
            return null;
        }

        Map<String, String> reqHeaders = request.getRequestHeaders();
        String refererHost = "";
        String accept = "";
        if (reqHeaders != null) {
            for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                String k = entry.getKey();
                if (k == null) continue;
                if ("referer".equalsIgnoreCase(k) && entry.getValue() != null) {
                    try {
                        refererHost = cleanHost(Uri.parse(entry.getValue()).getHost());
                    } catch (Throwable ignored) {}
                } else if ("accept".equalsIgnoreCase(k) && entry.getValue() != null) {
                    accept = entry.getValue().toLowerCase(Locale.US);
                }
            }
        }

        boolean hostBlocked = isHostBlocked(host);
        boolean isVideoPayload = VIDEO_PAYLOAD_PATTERN.matcher(url).find();
        boolean isExplicitAdPath = AD_VIDEO_PATH_PATTERN.matcher(url).find();

        // Protect same-host video payloads unless it is explicitly an ad creative/VAST path or ad domain
        if (!hostBlocked && isVideoPayload && !isExplicitAdPath && !refererHost.isEmpty() && host.equals(refererHost)) {
            return null;
        }

        boolean patternBlocked = !hostBlocked && AD_URL_PATTERN.matcher(url).find();
        if (!hostBlocked && !patternBlocked) {
            return null;
        }

        blockedCount.incrementAndGet();
        Map<String, String> respHeaders = new HashMap<>();
        respHeaders.put("Access-Control-Allow-Origin", "*");
        respHeaders.put("Cache-Control", "no-store");
        boolean isHtml = accept.contains("text/html");
        String mime = isHtml ? "text/html" : "text/plain";
        int statusCode = isHtml ? 200 : 403;
        String reason = isHtml ? "OK" : "Blocked";
        return new WebResourceResponse(
                mime,
                "utf-8",
                statusCode,
                reason,
                respHeaders,
                new ByteArrayInputStream(new byte[0])
        );
    }

    public static void inspectMediaRequest(WebResourceRequest request) {
        MediaListener listener = mediaListener;
        if (listener == null || request == null) return;

        String method = request.getMethod();
        if (method != null && !"GET".equalsIgnoreCase(method)) return;

        Uri uri = request.getUrl();
        if (uri == null) return;
        String scheme = uri.getScheme();
        if (scheme == null) return;
        String lowerScheme = scheme.toLowerCase(Locale.US);
        if (!"http".equals(lowerScheme) && !"https".equals(lowerScheme)) return;

        String url = uri.toString();
        String host = cleanHost(uri.getHost());
        if (host.isEmpty() || isPrivateOrLocalHost(host)) return;

        String referer = "";
        String origin = "";
        String userAgent = "";
        String accept = "";
        String range = "";
        String secFetchDest = "";
        Map<String, String> reqHeaders = request.getRequestHeaders();
        if (reqHeaders != null) {
            for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                String k = entry.getKey();
                String v = entry.getValue();
                if (k == null || v == null) continue;
                if ("referer".equalsIgnoreCase(k)) referer = v.trim();
                else if ("origin".equalsIgnoreCase(k)) origin = v.trim();
                else if ("user-agent".equalsIgnoreCase(k)) userAgent = v.trim();
                else if ("accept".equalsIgnoreCase(k)) accept = v.trim().toLowerCase(Locale.US);
                else if ("range".equalsIgnoreCase(k)) range = v.trim().toLowerCase(Locale.US);
                else if ("sec-fetch-dest".equalsIgnoreCase(k)) secFetchDest = v.trim().toLowerCase(Locale.US);
            }
        }

        if (request.isForMainFrame() && !"video".equals(secFetchDest)) return;
        if ("document".equals(secFetchDest) || "iframe".equals(secFetchDest)
                || "image".equals(secFetchDest) || "script".equals(secFetchDest)
                || "style".equals(secFetchDest) || "font".equals(secFetchDest)) {
            return;
        }
        if (accept.contains("text/html") || accept.contains("application/xhtml")
                || accept.contains("image/") || accept.contains("text/css")) {
            return;
        }

        if (EMBED_PAGE_PATTERN.matcher(url).find() || NOISE_MEDIA_PATTERN.matcher(url).find()) {
            return;
        }
        if (enabled && (isHostBlocked(host) || AD_VIDEO_PATH_PATTERN.matcher(url).find()
                || (AD_URL_PATTERN.matcher(url).find() && !VIDEO_PAYLOAD_PATTERN.matcher(url).find()))) {
            return;
        }

        String kind = null;
        if (HLS_URL_PATTERN.matcher(url).find()) {
            kind = "hls";
        } else if (DASH_URL_PATTERN.matcher(url).find()) {
            kind = "dash";
        } else if (MP4_URL_PATTERN.matcher(url).find()) {
            kind = "mp4";
        } else if (STREAM_ENDPOINT_PATTERN.matcher(url).find() || "video".equals(secFetchDest)) {
            kind = "video";
        } else if (range.startsWith("bytes=")
                && (accept.isEmpty() || accept.contains("*/*") || accept.contains("video/"))
                && !accept.contains("application/json")) {
            kind = "video";
        }

        if (kind == null) return;

        long now = System.currentTimeMillis();
        Long prev = recentSniffedMedia.get(url);
        if (prev != null && (now - prev) < 5000L) {
            return;
        }
        if (recentSniffedMedia.size() >= 256) {
            recentSniffedMedia.clear();
        }
        recentSniffedMedia.put(url, now);

        if (origin.isEmpty() && !referer.isEmpty()) {
            try {
                Uri refUri = Uri.parse(referer);
                if (refUri.getScheme() != null && refUri.getAuthority() != null) {
                    origin = refUri.getScheme() + "://" + refUri.getAuthority();
                }
            } catch (Throwable ignored) {}
        }

        try {
            listener.onMediaDetected(url, kind, referer, origin, userAgent);
        } catch (Throwable ignored) {}
    }
}
