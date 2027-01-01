package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const (
	defaultListenAddr     = ":8090"
	defaultBackendURL     = "http://backend:8000"
	defaultStorageDir     = "/mnt/storage"
	defaultHLSRamDir      = "/mnt/hls-ram"
	defaultStreamBurst    = 32 * 1024 * 1024
	defaultCacheTTLVideo       = 15 * time.Second
	defaultCacheTTLMeta        = 30 * time.Second
	maxResolveCacheSize        = 4096
	defaultDriveUpstreamPrefix = "https://www.googleapis.com/drive/v3/files/"
)

var (
	errUnsatisfiableRange = errors.New("unsatisfiable byte range")
	rangeHeaderRe         = regexp.MustCompile(`(?i)^bytes=(\d*)-(\d*)$`)
	hlsSegmentNameRe      = regexp.MustCompile(`^(?:init\.mp4|seg_\d{1,6}\.m4s)$`)
	safeIDRe              = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
	copyBufPool           = sync.Pool{
		New: func() any {
			buf := make([]byte, 256*1024)
			return &buf
		},
	}
)

func etagMatches(ifNoneMatch, etag string) bool {
	if ifNoneMatch == "" || etag == "" {
		return false
	}
	cleanTarget := strings.TrimPrefix(strings.TrimSpace(etag), "W/")
	for _, part := range strings.Split(ifNoneMatch, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" {
			return true
		}
		if strings.TrimPrefix(cand, "W/") == cleanTarget {
			return true
		}
	}
	return false
}

type streamerConfig struct {
	ListenAddr       string
	BackendURL       string
	JWTSecretKey     string
	StorageDir       string
	HLSRamDir        string
	DisableAuth      bool
	StreamBurstBytes int64
}

func loadConfig() streamerConfig {
	listen := strings.TrimSpace(os.Getenv("LISTEN_ADDR"))
	if listen == "" {
		listen = defaultListenAddr
	}
	backend := strings.TrimRight(strings.TrimSpace(os.Getenv("BACKEND_URL")), "/")
	if backend == "" {
		backend = defaultBackendURL
	}
	storage := strings.TrimSpace(os.Getenv("STORAGE_DIR"))
	if storage == "" {
		storage = defaultStorageDir
	}
	hlsDir := strings.TrimSpace(os.Getenv("HLS_RAM_DIR"))
	if hlsDir == "" {
		hlsDir = defaultHLSRamDir
	}
	disableAuth := strings.EqualFold(strings.TrimSpace(os.Getenv("DISABLE_AUTH")), "true")
	burst := int64(defaultStreamBurst)
	if rawBurst := strings.TrimSpace(os.Getenv("STREAM_BURST_BYTES")); rawBurst != "" {
		if parsed, err := strconv.ParseInt(rawBurst, 10, 64); err == nil && parsed > 0 {
			burst = parsed
		}
	}
	return streamerConfig{
		ListenAddr:       listen,
		BackendURL:       backend,
		JWTSecretKey:     os.Getenv("JWT_SECRET_KEY"),
		StorageDir:       storage,
		HLSRamDir:        hlsDir,
		DisableAuth:      disableAuth,
		StreamBurstBytes: burst,
	}
}

func computeInternalSecret(jwtSecret string) string {
	mac := hmac.New(sha256.New, []byte(jwtSecret))
	mac.Write([]byte("driveconnector:go-streamer:v1"))
	return hex.EncodeToString(mac.Sum(nil))
}

func mediaSigDigest(videoID, username, exp, scope string, jwtSecret string) string {
	msg := fmt.Sprintf("%s:%s:%s:%s", videoID, username, scope, exp)
	mac := hmac.New(sha256.New, []byte(jwtSecret))
	mac.Write([]byte(msg))
	return hex.EncodeToString(mac.Sum(nil))
}

func verifySignedMediaParams(videoID, username, exp, sig, scope, jwtSecret string, nowUnix int64) bool {
	if videoID == "" || username == "" || exp == "" || sig == "" || jwtSecret == "" {
		return false
	}
	expTS, err := strconv.ParseInt(exp, 10, 64)
	if err != nil || expTS < nowUnix {
		return false
	}
	expected := mediaSigDigest(videoID, username, strconv.FormatInt(expTS, 10), scope, jwtSecret)
	return hmac.Equal([]byte(expected), []byte(sig))
}

type jwtHeader struct {
	Alg string `json:"alg"`
}

type jwtClaims struct {
	Sub string `json:"sub"`
	SID string `json:"sid"`
	Typ string `json:"typ"`
	Exp int64  `json:"exp"`
}

func verifyHS256JWT(rawToken, jwtSecret string, nowUnix int64) (string, string, bool) {
	if rawToken == "" || jwtSecret == "" {
		return "", "", false
	}
	parts := strings.Split(rawToken, ".")
	if len(parts) != 3 {
		return "", "", false
	}
	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return "", "", false
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil || hdr.Alg != "HS256" {
		return "", "", false
	}
	mac := hmac.New(sha256.New, []byte(jwtSecret))
	mac.Write([]byte(parts[0] + "." + parts[1]))
	expectedSig := mac.Sum(nil)
	gotSig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !hmac.Equal(expectedSig, gotSig) {
		return "", "", false
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", "", false
	}
	var claims jwtClaims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return "", "", false
	}
	if claims.Typ == "refresh" || (claims.Typ != "" && claims.Typ != "access") || claims.Sub == "" {
		return "", "", false
	}
	if claims.Exp <= 0 || claims.Exp < nowUnix {
		return "", "", false
	}
	return claims.Sub, claims.SID, true
}

type requestAuth struct {
	Mode       string
	Username   string
	SID        string
	StatusCode int
	ErrDetail  string
}

func extractRequestAuth(r *http.Request, resourceID, scope, jwtSecret string, disableAuth bool, nowUnix int64) requestAuth {
	q := r.URL.Query()
	sig := strings.TrimSpace(q.Get("sig"))
	exp := strings.TrimSpace(q.Get("exp"))
	u := strings.TrimSpace(q.Get("u"))
	signedAttempted := sig != "" && exp != "" && u != ""
	if signedAttempted {
		if verifySignedMediaParams(resourceID, u, exp, sig, scope, jwtSecret, nowUnix) {
			return requestAuth{Mode: "signed", Username: u}
		}
		// Fall through to Bearer / access_token cookie if the signed URL expired in an open tab
	}

	rawToken := ""
	authHdr := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authHdr) > 7 && strings.EqualFold(authHdr[:7], "Bearer ") {
		rawToken = strings.TrimSpace(authHdr[7:])
	} else if t := strings.TrimSpace(q.Get("token")); t != "" {
		rawToken = t
	} else if c, err := r.Cookie("access_token"); err == nil && strings.TrimSpace(c.Value) != "" {
		rawToken = strings.TrimSpace(c.Value)
	}

	if rawToken != "" {
		sub, sid, ok := verifyHS256JWT(rawToken, jwtSecret, nowUnix)
		if !ok {
			return requestAuth{StatusCode: http.StatusUnauthorized, ErrDetail: "Invalid authentication credentials"}
		}
		return requestAuth{Mode: "jwt", Username: sub, SID: sid}
	}

	if signedAttempted {
		return requestAuth{StatusCode: http.StatusUnauthorized, ErrDetail: "Invalid or expired signed media URL"}
	}
	if disableAuth {
		return requestAuth{Mode: "anon"}
	}
	return requestAuth{StatusCode: http.StatusUnauthorized, ErrDetail: "Authentication required to stream or access media"}
}

func selectByteRange(header string, hasHeader bool, size int64, maxRange int64) (int64, int64, bool, error) {
	if size < 0 || maxRange <= 0 {
		return 0, 0, false, errors.New("invalid stream size or range limit")
	}
	if !hasHeader {
		return 0, 0, false, nil
	}
	if len(header) > 128 {
		return 0, 0, false, errUnsatisfiableRange
	}
	matches := rangeHeaderRe.FindStringSubmatch(strings.TrimSpace(header))
	if len(matches) != 3 || size == 0 {
		return 0, 0, false, errUnsatisfiableRange
	}
	first, last := matches[1], matches[2]
	if first == "" && last == "" {
		return 0, 0, false, errUnsatisfiableRange
	}
	if first == "" {
		suffix, err := strconv.ParseInt(last, 10, 64)
		if err != nil || suffix <= 0 {
			return 0, 0, false, errUnsatisfiableRange
		}
		bounded := suffix
		if bounded > maxRange {
			bounded = maxRange
		}
		start := size - bounded
		if start < 0 {
			start = 0
		}
		return start, size - 1, true, nil
	}
	start, err := strconv.ParseInt(first, 10, 64)
	if err != nil || start >= size {
		return 0, 0, false, errUnsatisfiableRange
	}
	end := size - 1
	if last != "" {
		parsedEnd, err := strconv.ParseInt(last, 10, 64)
		if err != nil {
			return 0, 0, false, errUnsatisfiableRange
		}
		if parsedEnd < end {
			end = parsedEnd
		}
	}
	if end < start {
		return 0, 0, false, errUnsatisfiableRange
	}
	if end > start+maxRange-1 {
		end = start + maxRange - 1
	}
	return start, end, true, nil
}

func safePathWithin(candidate, root string) (string, error) {
	if candidate == "" || root == "" {
		return "", errors.New("empty path")
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	if evalRoot, err := filepath.EvalSymlinks(absRoot); err == nil {
		absRoot = evalRoot
	}
	absCand, err := filepath.Abs(candidate)
	if err != nil {
		return "", err
	}
	evalCand, err := filepath.EvalSymlinks(absCand)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(absRoot, evalCand)
	if err != nil {
		return "", err
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errors.New("path traversal outside boundary")
	}
	return evalCand, nil
}

func mediaMimeType(pathOrName string) string {
	switch strings.ToLower(filepath.Ext(pathOrName)) {
	case ".mp4":
		return "video/mp4"
	case ".mkv":
		return "video/x-matroska"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".avi":
		return "video/x-msvideo"
	case ".m4v":
		return "video/x-m4v"
	case ".flv":
		return "video/x-flv"
	case ".ts":
		return "video/mp2t"
	case ".m4s":
		return "video/iso.segment"
	case ".m4a":
		return "audio/mp4"
	case ".aac":
		return "audio/aac"
	case ".mp3":
		return "audio/mpeg"
	case ".vtt":
		return "text/vtt; charset=utf-8"
	case ".srt":
		return "text/plain; charset=utf-8"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	default:
		return "application/octet-stream"
	}
}

type resolveResult struct {
	Allowed            bool   `json:"allowed"`
	StatusCode         int    `json:"status_code"`
	Detail             string `json:"detail"`
	FallbackProxy      bool   `json:"fallback_proxy"`
	LocalPath          string `json:"local_path"`
	WebPPath           string `json:"webp_path"`
	MimeType           string `json:"mime_type"`
	ETag               string `json:"etag"`
	ContentDisposition string `json:"content_disposition"`
	SessionDir         string `json:"session_dir"`
	UpstreamURL        string `json:"upstream_url"`
	UpstreamBearer     string `json:"upstream_bearer"`
}

type resolveCacheEntry struct {
	result    resolveResult
	expiresAt time.Time
}

type resolveCache struct {
	mu      sync.RWMutex
	entries map[string]resolveCacheEntry
}

func newResolveCache() *resolveCache {
	return &resolveCache{entries: make(map[string]resolveCacheEntry)}
}

func (c *resolveCache) get(key string, now time.Time) (resolveResult, bool) {
	c.mu.RLock()
	entry, ok := c.entries[key]
	c.mu.RUnlock()
	if !ok || now.After(entry.expiresAt) {
		return resolveResult{}, false
	}
	return entry.result, true
}

func (c *resolveCache) set(key string, res resolveResult, ttl time.Duration, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= maxResolveCacheSize {
		c.entries = make(map[string]resolveCacheEntry)
	}
	c.entries[key] = resolveCacheEntry{
		result:    res,
		expiresAt: now.Add(ttl),
	}
}

func (c *resolveCache) delete(key string) {
	c.mu.Lock()
	delete(c.entries, key)
	c.mu.Unlock()
}

type streamByteSample struct {
	at    time.Time
	bytes int64
}

type streamActivityTracker struct {
	mu      sync.Mutex
	recent  map[string]time.Time
	samples []streamByteSample
}

func newStreamActivityTracker() *streamActivityTracker {
	return &streamActivityTracker{
		recent: make(map[string]time.Time),
	}
}

func (t *streamActivityTracker) record(streamKey string, bytesSent int64, now time.Time) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if streamKey != "" {
		t.recent[streamKey] = now
	}
	if bytesSent > 0 {
		t.samples = append(t.samples, streamByteSample{at: now, bytes: bytesSent})
	}
	cutoffRecent := now.Add(-20 * time.Second)
	if len(t.recent) > 64 {
		for k, ts := range t.recent {
			if ts.Before(cutoffRecent) {
				delete(t.recent, k)
			}
		}
	}
	cutoffBW := now.Add(-10 * time.Second)
	drop := 0
	for drop < len(t.samples) && t.samples[drop].at.Before(cutoffBW) {
		drop++
	}
	if drop > 0 {
		t.samples = append(t.samples[:0], t.samples[drop:]...)
	}
}

func (t *streamActivityTracker) snapshot(now time.Time) (int, float64) {
	if t == nil {
		return 0, 0
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	cutoffRecent := now.Add(-20 * time.Second)
	for k, ts := range t.recent {
		if ts.Before(cutoffRecent) {
			delete(t.recent, k)
		}
	}
	activeCount := len(t.recent)
	cutoffBW := now.Add(-10 * time.Second)
	drop := 0
	for drop < len(t.samples) && t.samples[drop].at.Before(cutoffBW) {
		drop++
	}
	if drop > 0 {
		t.samples = append(t.samples[:0], t.samples[drop:]...)
	}
	if len(t.samples) == 0 {
		return activeCount, 0
	}
	var totalBytes int64
	for _, s := range t.samples {
		totalBytes += s.bytes
	}
	spanSec := now.Sub(t.samples[0].at).Seconds() + 0.5
	if spanSec < 1.0 {
		spanSec = 1.0
	} else if spanSec > 10.0 {
		spanSec = 10.0
	}
	mbs := (float64(totalBytes) / spanSec) / (1024.0 * 1024.0)
	rounded := float64(int64(mbs*100.0+0.5)) / 100.0
	return activeCount, rounded
}

type streamerMetrics struct {
	bytesServed      atomic.Int64
	directServes     atomic.Int64
	proxiedFallbacks atomic.Int64
	cacheHits        atomic.Int64
	activeStreams    atomic.Int64
}

type streamerServer struct {
	cfg                 streamerConfig
	internalSecret      string
	secretMu            sync.RWMutex
	cachedJWTSecret     string
	cachedInternalAuth  string
	secretCheckedAt     time.Time
	startedAt           time.Time
	httpClient          *http.Client
	driveClient         *http.Client
	driveUpstreamPrefix string
	proxy               *httputil.ReverseProxy
	cache               *resolveCache
	activity            *streamActivityTracker
	metrics             streamerMetrics
	nowFn               func() time.Time
}

func newStreamerServer(cfg streamerConfig) (*streamerServer, error) {
	targetURL, err := url.Parse(cfg.BackendURL)
	if err != nil {
		return nil, fmt.Errorf("invalid BACKEND_URL: %w", err)
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}
	rp := httputil.NewSingleHostReverseProxy(targetURL)
	rp.FlushInterval = -1
	rp.Transport = &http.Transport{
		DialContext:           dialer.DialContext,
		MaxIdleConns:          128,
		MaxIdleConnsPerHost:   64,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
	}
	rp.ErrorHandler = func(w http.ResponseWriter, r *http.Request, proxyErr error) {
		if errors.Is(proxyErr, context.Canceled) || r.Context().Err() != nil {
			return
		}
		log.Printf("[go-streamer] backend proxy error (%s %s): %v", r.Method, r.URL.Path, proxyErr)
		writeJSONError(w, http.StatusBadGateway, "Upstream backend unavailable")
	}

	return &streamerServer{
		cfg:                cfg,
		internalSecret:     computeInternalSecret(cfg.JWTSecretKey),
		cachedJWTSecret:    cfg.JWTSecretKey,
		cachedInternalAuth: computeInternalSecret(cfg.JWTSecretKey),
		startedAt:          time.Now(),
		httpClient: &http.Client{
			Timeout: 10 * time.Second,
			Transport: &http.Transport{
				DialContext:         dialer.DialContext,
				MaxIdleConns:        64,
				MaxIdleConnsPerHost: 32,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		driveClient: &http.Client{
			Transport: &http.Transport{
				DialContext:           dialer.DialContext,
				ForceAttemptHTTP2:     true,
				DisableCompression:    true,
				MaxIdleConns:          128,
				MaxIdleConnsPerHost:   64,
				IdleConnTimeout:       90 * time.Second,
				ResponseHeaderTimeout: 30 * time.Second,
			},
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("stopped after 5 redirects")
				}
				if len(via) > 0 {
					orig := via[0]
					if strings.EqualFold(orig.URL.Scheme, "https") && !strings.EqualFold(req.URL.Scheme, "https") {
						return errors.New("refusing HTTPS downgrade redirect")
					}
					if !strings.EqualFold(req.URL.Host, orig.URL.Host) {
						req.Header.Del("Authorization")
					}
				}
				return nil
			},
		},
		driveUpstreamPrefix: defaultDriveUpstreamPrefix,
		proxy:               rp,
		cache:               newResolveCache(),
		activity:            newStreamActivityTracker(),
		nowFn:               time.Now,
	}, nil
}

func writeJSON(w http.ResponseWriter, statusCode int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, statusCode int, detail string) {
	writeJSON(w, statusCode, map[string]string{"detail": detail})
}

func resolveCacheKey(kind, id string, auth requestAuth, track int, asset string) string {
	return fmt.Sprintf("%s|%s|%s|%s|%s|%d|%s", kind, id, auth.Mode, auth.Username, auth.SID, track, asset)
}

func drainAndCloseBody(body io.ReadCloser) {
	if body == nil {
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(body, 16*1024))
	_ = body.Close()
}

func (s *streamerServer) activeSecrets() (string, string) {
	now := s.nowFn()
	s.secretMu.RLock()
	if !s.secretCheckedAt.IsZero() && now.Sub(s.secretCheckedAt) < 2*time.Second && s.cachedJWTSecret != "" {
		jwtKey := s.cachedJWTSecret
		internalKey := s.cachedInternalAuth
		s.secretMu.RUnlock()
		return jwtKey, internalKey
	}
	s.secretMu.RUnlock()

	jwtKey := s.cfg.JWTSecretKey
	if s.cfg.StorageDir != "" {
		keyPath := filepath.Join(s.cfg.StorageDir, "config", ".jwt_secret")
		if raw, err := os.ReadFile(keyPath); err == nil {
			trimmed := strings.TrimSpace(string(raw))
			if len(trimmed) >= 32 {
				jwtKey = trimmed
			}
		}
	}
	internalKey := computeInternalSecret(jwtKey)
	s.secretMu.Lock()
	s.cachedJWTSecret = jwtKey
	s.cachedInternalAuth = internalKey
	s.secretCheckedAt = now
	s.secretMu.Unlock()
	return jwtKey, internalKey
}

func (s *streamerServer) resolveResource(ctx context.Context, kind, id string, auth requestAuth, track int, asset string, ttl time.Duration) (resolveResult, error) {
	cacheKey := resolveCacheKey(kind, id, auth, track, asset)
	now := s.nowFn()
	if cached, ok := s.cache.get(cacheKey, now); ok {
		s.metrics.cacheHits.Add(1)
		return cached, nil
	}

	q := url.Values{}
	q.Set("kind", kind)
	q.Set("id", id)
	q.Set("username", auth.Username)
	q.Set("sid", auth.SID)
	q.Set("auth_mode", auth.Mode)
	if kind == "audio" {
		q.Set("track", strconv.Itoa(track))
	}
	if asset != "" {
		q.Set("asset", asset)
	}
	resolveURL := fmt.Sprintf("%s/internal/stream-resolve?%s", s.cfg.BackendURL, q.Encode())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, resolveURL, nil)
	if err != nil {
		return resolveResult{}, err
	}
	_, internalKey := s.activeSecrets()
	req.Header.Set("X-Internal-Auth", internalKey)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return resolveResult{}, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return resolveResult{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return resolveResult{}, fmt.Errorf("resolver HTTP %d", resp.StatusCode)
	}
	var res resolveResult
	if err := json.Unmarshal(body, &res); err != nil {
		return resolveResult{}, err
	}
	if res.Allowed && ttl > 0 {
		cacheTTL := ttl
		if res.FallbackProxy && cacheTTL > 8*time.Second {
			cacheTTL = 8 * time.Second
		}
		s.cache.set(cacheKey, res, cacheTTL, now)
	}
	return res, nil
}

func (s *streamerServer) serveRangeFile(w http.ResponseWriter, r *http.Request, filePath, mimeType, etag, cacheControl, contentDisposition string, fullRange bool) {
	f, err := os.Open(filePath)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Media file not found")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeJSONError(w, http.StatusNotFound, "Media file not found")
		return
	}
	size := stat.Size()
	if mimeType == "" {
		mimeType = mediaMimeType(filePath)
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", cacheControl)
	if etag != "" {
		w.Header().Set("ETag", etag)
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Served-By", "go-streamer")
	if contentDisposition != "" {
		w.Header().Set("Content-Disposition", contentDisposition)
	}

	_, hasRangeHeader := r.Header["Range"]
	if !hasRangeHeader && etag != "" && etagMatches(r.Header.Get("If-None-Match"), etag) {
		s.metrics.directServes.Add(1)
		w.WriteHeader(http.StatusNotModified)
		return
	}

	if r.Method == http.MethodHead {
		s.metrics.directServes.Add(1)
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusOK)
		return
	}

	if size == 0 {
		if hasRangeHeader {
			w.Header().Set("Content-Range", "bytes */0")
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		s.metrics.directServes.Add(1)
		w.Header().Set("Content-Length", "0")
		w.WriteHeader(http.StatusOK)
		return
	}

	burstCap := s.cfg.StreamBurstBytes
	if fullRange {
		burstCap = size
	}
	start, end, isPartial, err := selectByteRange(r.Header.Get("Range"), hasRangeHeader, size, burstCap)
	if err != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return
	}

	s.metrics.directServes.Add(1)
	s.metrics.activeStreams.Add(1)
	defer s.metrics.activeStreams.Add(-1)
	bufPtr := copyBufPool.Get().(*[]byte)
	defer copyBufPool.Put(bufPtr)

	if !isPartial {
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusOK)
		n, _ := io.CopyBuffer(w, io.LimitReader(f, size), *bufPtr)
		s.metrics.bytesServed.Add(n)
		s.activity.record("file:"+filePath, n, s.nowFn())
		return
	}

	if _, err := f.Seek(start, io.SeekStart); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Failed to seek media file")
		return
	}
	contentLen := end - start + 1
	w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
	w.Header().Set("Content-Length", strconv.FormatInt(contentLen, 10))
	w.WriteHeader(http.StatusPartialContent)
	n, _ := io.CopyBuffer(w, io.LimitReader(f, contentLen), *bufPtr)
	s.metrics.bytesServed.Add(n)
	s.activity.record("file:"+filePath, n, s.nowFn())
}

func (s *streamerServer) serveAssetFile(w http.ResponseWriter, r *http.Request, filePath, cacheControl, varyHeader string) {
	f, err := os.Open(filePath)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Asset not found")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeJSONError(w, http.StatusNotFound, "Asset not found")
		return
	}

	w.Header().Set("Content-Type", mediaMimeType(filePath))
	w.Header().Set("Cache-Control", cacheControl)
	if varyHeader != "" {
		w.Header().Set("Vary", varyHeader)
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Served-By", "go-streamer")

	s.metrics.directServes.Add(1)
	if r.Method != http.MethodHead {
		s.metrics.bytesServed.Add(stat.Size())
	}
	http.ServeContent(w, r, stat.Name(), stat.ModTime(), f)
}

func (s *streamerServer) fallbackProxy(w http.ResponseWriter, r *http.Request) {
	s.metrics.proxiedFallbacks.Add(1)
	s.proxy.ServeHTTP(w, r)
}

func (s *streamerServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path

	if strings.HasPrefix(path, "/internal/") || path == "/internal" || path == "/api/metrics" {
		writeJSONError(w, http.StatusNotFound, "Not found")
		return
	}

	if path == "/healthz" {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			writeJSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
			return
		}
		recentActive, bwMbs := s.activity.snapshot(s.nowFn())
		writeJSON(w, http.StatusOK, map[string]any{
			"status":                "connected",
			"engine":                "go-streamer",
			"uptime_seconds":        int64(time.Since(s.startedAt).Seconds()),
			"bytes_served":          s.metrics.bytesServed.Load(),
			"direct_serves":         s.metrics.directServes.Load(),
			"proxied_fallbacks":     s.metrics.proxiedFallbacks.Load(),
			"cache_hits":            s.metrics.cacheHits.Load(),
			"active_streams":        s.metrics.activeStreams.Load(),
			"recent_active_streams": recentActive,
			"bandwidth_mbs":         bwMbs,
		})
		return
	}

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		s.proxy.ServeHTTP(w, r)
		return
	}

	// 1. Video Range stream: /api/media/{video_id}/stream
	if strings.HasPrefix(path, "/api/media/") && strings.HasSuffix(path, "/stream") {
		inner := strings.TrimSuffix(strings.TrimPrefix(path, "/api/media/"), "/stream")
		if safeIDRe.MatchString(inner) {
			s.handleVideoStream(w, r, inner)
			return
		}
	}

	// 2. Extracted multi-track audio: /api/media/{video_id}/audio/{track}
	if strings.HasPrefix(path, "/api/media/") {
		rest := strings.TrimPrefix(path, "/api/media/")
		if parts := strings.Split(rest, "/"); len(parts) == 3 && parts[1] == "audio" && safeIDRe.MatchString(parts[0]) {
			if trackIdx, err := strconv.Atoi(parts[2]); err == nil && trackIdx >= 0 {
				s.handleAudioStream(w, r, parts[0], trackIdx)
				return
			}
		}
	}

	// 3. RAM-backed HLS segments: /api/hls/{session_id}/{filename}
	if strings.HasPrefix(path, "/api/hls/") {
		rest := strings.TrimPrefix(path, "/api/hls/")
		if parts := strings.Split(rest, "/"); len(parts) == 2 && safeIDRe.MatchString(parts[0]) {
			if parts[1] == "playlist.m3u8" {
				// Let FastAPI touch the session & rewrite signed playlist URLs
				s.fallbackProxy(w, r)
				return
			}
			if hlsSegmentNameRe.MatchString(parts[1]) {
				s.handleHLSSegment(w, r, parts[0], parts[1])
				return
			}
		}
	}

	// 4. Protected metadata assets: /metadata/{video_id}/{asset...}
	if strings.HasPrefix(path, "/metadata/") {
		rest := strings.TrimPrefix(path, "/metadata/")
		if idx := strings.IndexByte(rest, '/'); idx > 0 && idx < len(rest)-1 {
			videoID := rest[:idx]
			assetPath := rest[idx+1:]
			if safeIDRe.MatchString(videoID) {
				s.handleMetadataAsset(w, r, videoID, assetPath)
				return
			}
		}
	}

	// 5. Direct Google Drive streaming: /api/sync/accounts/{account_id}/files/{file_id}/stream
	if strings.HasPrefix(path, "/api/sync/accounts/") && strings.HasSuffix(path, "/stream") {
		rest := strings.TrimSuffix(strings.TrimPrefix(path, "/api/sync/accounts/"), "/stream")
		if parts := strings.Split(rest, "/"); len(parts) == 3 && parts[1] == "files" && safeIDRe.MatchString(parts[0]) && safeIDRe.MatchString(parts[2]) {
			s.handleDriveStream(w, r, parts[0], parts[2])
			return
		}
	}

	s.proxy.ServeHTTP(w, r)
}

func (s *streamerServer) handleVideoStream(w http.ResponseWriter, r *http.Request, videoID string) {
	jwtKey, _ := s.activeSecrets()
	auth := extractRequestAuth(r, videoID, "media", jwtKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "video", videoID, auth, 0, "", defaultCacheTTLVideo)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusNotFound
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	if res.FallbackProxy || res.LocalPath == "" {
		s.fallbackProxy(w, r)
		return
	}
	safePath, err := safePathWithin(res.LocalPath, s.cfg.StorageDir)
	if err != nil {
		s.cache.delete(resolveCacheKey("video", videoID, auth, 0, ""))
		s.fallbackProxy(w, r)
		return
	}
	if st, statErr := os.Stat(safePath); statErr != nil || st.IsDir() {
		// Local file was evicted/removed (e.g., 85% Auto-Evict Guard -> REMOTE_ONLY):
		// drop stale resolveCache entry and seamlessly fall back to FastAPI cloud streaming.
		s.cache.delete(resolveCacheKey("video", videoID, auth, 0, ""))
		s.fallbackProxy(w, r)
		return
	}
	download := strings.EqualFold(r.URL.Query().Get("download"), "true") || r.URL.Query().Get("download") == "1"
	cacheControl := "private, max-age=3600"
	disposition := ""
	if download {
		cacheControl = "no-store"
		disposition = res.ContentDisposition
	}
	s.serveRangeFile(w, r, safePath, res.MimeType, res.ETag, cacheControl, disposition, download)
}

func (s *streamerServer) handleAudioStream(w http.ResponseWriter, r *http.Request, videoID string, trackIdx int) {
	jwtKey, _ := s.activeSecrets()
	auth := extractRequestAuth(r, videoID, "media", jwtKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "audio", videoID, auth, trackIdx, "", defaultCacheTTLVideo)
	if err != nil || !res.Allowed {
		if res.StatusCode != 0 && !res.Allowed {
			writeJSONError(w, res.StatusCode, res.Detail)
			return
		}
		s.fallbackProxy(w, r)
		return
	}
	if res.FallbackProxy || res.LocalPath == "" {
		s.fallbackProxy(w, r)
		return
	}
	safePath, err := safePathWithin(res.LocalPath, s.cfg.StorageDir)
	if err != nil {
		s.cache.delete(resolveCacheKey("audio", videoID, auth, trackIdx, ""))
		s.fallbackProxy(w, r)
		return
	}
	if st, statErr := os.Stat(safePath); statErr != nil || st.IsDir() {
		// Local file was evicted/removed (e.g., 85% Auto-Evict Guard -> REMOTE_ONLY):
		// drop stale resolveCache entry and seamlessly fall back to FastAPI cloud streaming.
		s.cache.delete(resolveCacheKey("audio", videoID, auth, trackIdx, ""))
		s.fallbackProxy(w, r)
		return
	}
	s.serveRangeFile(w, r, safePath, res.MimeType, res.ETag, "private, max-age=86400", "", false)
}

func (s *streamerServer) handleHLSSegment(w http.ResponseWriter, r *http.Request, sessionID, filename string) {
	jwtKey, _ := s.activeSecrets()
	auth := extractRequestAuth(r, sessionID, "hls", jwtKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "hls", sessionID, auth, 0, "", defaultCacheTTLVideo)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusNotFound
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	if res.SessionDir == "" {
		s.fallbackProxy(w, r)
		return
	}
	safeSegPath, err := safePathWithin(filepath.Join(res.SessionDir, filename), s.cfg.HLSRamDir)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "HLS segment not found.")
		return
	}
	s.serveAssetFile(w, r, safeSegPath, "private, max-age=60", "")
}

func (s *streamerServer) handleMetadataAsset(w http.ResponseWriter, r *http.Request, videoID, assetPath string) {
	jwtKey, _ := s.activeSecrets()
	auth := extractRequestAuth(r, videoID, "media", jwtKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "metadata", videoID, auth, 0, assetPath, defaultCacheTTLMeta)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusNotFound
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	if res.FallbackProxy || res.LocalPath == "" {
		s.fallbackProxy(w, r)
		return
	}
	chosen := res.LocalPath
	if assetPath == "poster.jpg" && res.WebPPath != "" && strings.Contains(strings.ToLower(r.Header.Get("Accept")), "image/webp") {
		chosen = res.WebPPath
	}
	safePath, err := safePathWithin(chosen, s.cfg.StorageDir)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Metadata asset not found")
		return
	}
	s.serveAssetFile(w, r, safePath, "private, max-age=86400", "Accept")
}

func (s *streamerServer) handleDriveStream(w http.ResponseWriter, r *http.Request, accountID, fileID string) {
	jwtKey, _ := s.activeSecrets()
	auth := extractRequestAuth(r, fileID, "media", jwtKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	// Google Drive v3 ?alt=media does not support HEAD; delegate HEAD to FastAPI's metadata-backed handler.
	if r.Method == http.MethodHead {
		s.fallbackProxy(w, r)
		return
	}

	res, err := s.resolveResource(r.Context(), "drive", fileID, auth, 0, accountID, 45*time.Second)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusForbidden
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	upstreamPrefix := s.driveUpstreamPrefix
	if upstreamPrefix == "" {
		upstreamPrefix = defaultDriveUpstreamPrefix
	}
	if res.FallbackProxy || res.UpstreamBearer == "" || !strings.HasPrefix(res.UpstreamURL, upstreamPrefix) {
		s.fallbackProxy(w, r)
		return
	}

	upReq, err := http.NewRequestWithContext(r.Context(), http.MethodGet, res.UpstreamURL, nil)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	upReq.Header.Set("Authorization", "Bearer "+res.UpstreamBearer)
	if rng := strings.TrimSpace(r.Header.Get("Range")); rng != "" {
		if len(rng) > 128 || strings.ContainsAny(rng, "\r\n") {
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		upReq.Header.Set("Range", rng)
	}

	upResp, err := s.driveClient.Do(upReq)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		s.fallbackProxy(w, r)
		return
	}

	cacheKey := resolveCacheKey("drive", fileID, auth, 0, accountID)

	if upResp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		if cr := upResp.Header.Get("Content-Range"); cr != "" {
			w.Header().Set("Content-Range", cr)
		}
		drainAndCloseBody(upResp.Body)
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return
	}
	if upResp.StatusCode == http.StatusNotFound {
		drainAndCloseBody(upResp.Body)
		s.cache.delete(cacheKey)
		writeJSONError(w, http.StatusNotFound, "Remote media file not found")
		return
	}
	if upResp.StatusCode != http.StatusOK && upResp.StatusCode != http.StatusPartialContent {
		// Drain and close upstream response BEFORE falling back so no Drive connection leaks
		// during a potentially long-lived FastAPI fallback stream.
		drainAndCloseBody(upResp.Body)
		s.cache.delete(cacheKey)
		if r.Context().Err() != nil {
			return
		}
		s.fallbackProxy(w, r)
		return
	}
	defer upResp.Body.Close()

	mimeType := res.MimeType
	if upCT := strings.TrimSpace(upResp.Header.Get("Content-Type")); upCT != "" && (mimeType == "" || mimeType == "application/octet-stream") {
		mimeType = upCT
	}
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Served-By", "go-streamer-drive")
	if cr := upResp.Header.Get("Content-Range"); cr != "" {
		w.Header().Set("Content-Range", cr)
	}
	if cl := upResp.Header.Get("Content-Length"); cl != "" {
		w.Header().Set("Content-Length", cl)
	}
	download := strings.EqualFold(r.URL.Query().Get("download"), "true") || r.URL.Query().Get("download") == "1"
	if download && res.ContentDisposition != "" {
		w.Header().Set("Content-Disposition", res.ContentDisposition)
	}

	s.metrics.directServes.Add(1)
	s.metrics.activeStreams.Add(1)
	defer s.metrics.activeStreams.Add(-1)

	driveStreamKey := "drive:" + accountID + ":" + fileID + ":" + auth.Username
	s.activity.record(driveStreamKey, 0, s.nowFn())

	w.WriteHeader(upResp.StatusCode)
	bufPtr := copyBufPool.Get().(*[]byte)
	defer copyBufPool.Put(bufPtr)
	n, _ := io.CopyBuffer(w, upResp.Body, *bufPtr)
	s.metrics.bytesServed.Add(n)
	s.activity.record(driveStreamKey, n, s.nowFn())
}

func main() {
	cfg := loadConfig()
	srvHandler, err := newStreamerServer(cfg)
	if err != nil {
		log.Fatalf("[go-streamer] startup failed: %v", err)
	}

	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srvHandler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("[go-streamer] listening on %s -> backend=%s storage=%s hls=%s",
			cfg.ListenAddr, cfg.BackendURL, cfg.StorageDir, cfg.HLSRamDir)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[go-streamer] server error: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
	log.Printf("[go-streamer] shutdown complete")
}
